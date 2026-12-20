/* ============================================================
   game.js — 對局狀態機
   UI 狀態 S、回合/攻勢交換流程、秘密佈局、反應/反擊、動畫、電腦回合。防禦算守方回合。
   全域 script（非 ES module）：載入順序見 index.html，勿任意調換。
   ============================================================ */
/* ---------- UI state ---------- */
var S=null;
var difficulty="easy", assistDots=true, assistThreat=true, flipped=false;
var autoFlip=true, handoffCover=false, assistHint=true;
function difficultyName(d){
  return d==="hard"?"困難":(d==="normal"?"普通":"簡單");
}
var selected=null, selectedMoves=[], hintMove=null, transientMsg=null;
var undoStack=[], gameToken=0, resignArmed=false, restartArmed=false;
var undoArmed=false, modeArmed=null, coverInfo=null, prevMode="play";
var planBoard=null, planQueue=[];      /* secret planning (player burst / counter) */
var burstBanner=null;
var gameHistory=[], reviewIdx=null;        /* review: null = latest position */
var anim=null;                         /* running piece animation (input locked) */
var lastEventMsg=null;                 /* what just happened, shown on your turn */
/* Online authoritative points: {color,value} carried by the move
   action; the normal-move callback adopts it verbatim instead of
   recomputing +1, so both clients land on identical points. */
var authoritativePoints=null;

function newState(){
  return {
    board:initialBoard(), phase:"player", turnNo:1, turnColor:"w",
    draw:false, planColor:null,
    points:{w:0,b:RULES.blackStart}, capturedBy:{w:[],b:[]}, log:[], lastMove:null,
    winner:null, winReason:"", burst:null
  };
}
function pushHistory(notation,lastMove,arrowFail){
  gameHistory.push({
    board:cloneBoard(S.board),
    points:{w:S.points.w,b:S.points.b},
    capturedBy:{w:S.capturedBy.w.slice(),b:S.capturedBy.b.slice()},
    turnNo:S.turnNo, notation:notation,
    lastMove:lastMove?{fr:lastMove.fr,fc:lastMove.fc,tr:lastMove.tr,tc:lastMove.tc}:null,
    arrowFail:!!arrowFail
  });
  /* While reviewing, stay on the reviewed position; new events are
     appended and the review counter total grows, but the view is
     not yanked back to the latest position. */
}
function snapshot(){
  return JSON.stringify({
    board:S.board,turnNo:S.turnNo,turnColor:S.turnColor,points:S.points,capturedBy:S.capturedBy,
    log:S.log,lastMove:S.lastMove,historyLen:gameHistory.length
  });
}
function restore(snap){
  var d=JSON.parse(snap);
  S.board=d.board;S.turnNo=d.turnNo;S.turnColor=d.turnColor==="b"?"b":"w";
  S.points=d.points;S.capturedBy=d.capturedBy;S.draw=false;S.planColor=null;coverInfo=null;undoArmed=false;
  S.log=d.log;S.lastMove=d.lastMove;
  gameHistory.length=d.historyLen;
  reviewIdx=null;lastEventMsg=null;
  S.phase="player";S.burst=null;S.winner=null;S.winReason="";
  selected=null;selectedMoves=[];hintMove=null;transientMsg=null;
  planBoard=null;planQueue=[];burstBanner=null;
}
function is2p(){return mode==="2p";}
function defenderColor(){return S&&S.burst?opp(S.burst.attacker):null;}
/* whose perspective / input the screen currently belongs to */
function activeColor(){
  if(!S)return "w";
  if(isPlanning())return S.planColor||S.turnColor;
  if(S.phase==="counterChoice"||S.phase==="playerReaction")
    return defenderColor()||S.turnColor;
  if(S.phase==="executing"&&S.burst)
    return is2p()?opp(S.burst.attacker):"w";
  if(S.phase==="cover"&&coverInfo&&coverInfo.perspective)
    return coverInfo.perspective;
  return is2p()?S.turnColor:"w";
}
function effFlip(){
  if(is2p()&&autoFlip)return activeColor()==="b";
  return flipped;
}
function syncToggle(id,val){
  var el=document.getElementById(id);
  if(!el)return;
  el.className="btn small playonly"+(id==="tgl-autoflip"||id==="tgl-handoff"?" twoonly":"")+(val?" on":"");
  el.setAttribute("aria-pressed",val?"true":"false");
}
function syncToggles(){
  syncToggle("tgl-dots",assistDots);syncToggle("tgl-threat",assistThreat);
  syncToggle("tgl-hint",assistHint);syncToggle("tgl-autoflip",autoFlip);
  syncToggle("tgl-handoff",handoffCover);
}
function startGame(){
  gameToken++;
  cancelAnim();
  document.body.classList.toggle("two",is2p());
  flipped=false;
  assistHint=!is2p(); /* hint off by default in 2P, for fairness */
  coverInfo=null;undoArmed=false;modeArmed=null;
  S=newState();
  gameHistory=[];reviewIdx=null;lastEventMsg=null;
  pushHistory("開局",null,false);
  undoStack=[snapshot()];
  selected=null;selectedMoves=[];hintMove=null;transientMsg=null;resignArmed=false;restartArmed=false;
  planBoard=null;planQueue=[];burstBanner=null;
  syncToggles();
  render();
}
function later(fn,ms){
  var tok=gameToken;
  setTimeout(function(){if(tok===gameToken)fn();},ms);
}
function isPlanning(){
  return S.phase==="planning"||S.phase==="counterPlanning";
}
function displayBoard(){
  if(reviewIdx!==null&&gameHistory[reviewIdx])return gameHistory[reviewIdx].board;
  return isPlanning()&&planBoard?planBoard:S.board;
}
function displayLastMove(){
  if(reviewIdx!==null&&gameHistory[reviewIdx])return gameHistory[reviewIdx].lastMove;
  if(isPlanning())return planQueue.length?planQueue[planQueue.length-1]:null;
  return S.lastMove;
}
function playerToMove(){
  return S.phase==="player"||S.phase==="playerReaction"||S.phase==="playerResponse";
}
function planCounts(){
  var counts={};
  planQueue.forEach(function(m){counts[m.pieceId]=(counts[m.pieceId]||0)+1;});
  return counts;
}
function costDesc(){
  if(RULES.costMode==="steps")return "每步 1 點";
  if(RULES.costMode==="escalating")
    return "首步免費，之後每多一步更貴（2步1點、3步3點、4步6點、5步10點）";
  return "首步免費，之後每步 1 點";
}
function counterCostDesc(){
  var parts=[];
  for(var i=1;i<=RULES.counterMax;i++)parts.push(i+"步"+counterCost(i)+"點");
  return "首步免費、之後每步 1 點、上限 "+RULES.counterMax+" 步（"+parts.join("、")+"）";
}
function planLimit(){
  /* burst and counter both have a free first step */
  var pts=S.points[S.planColor||activeColor()];
  return S.phase==="counterPlanning"
    ?maxCounterLen(pts)
    :Math.min(RULES.maxQueue,maxQueueLen(pts));
}
function planCost(len){
  return S.phase==="counterPlanning"?counterCost(len):burstCost(len);
}
function planExclude(){
  var counts=planCounts(),exclude={};
  Object.keys(counts).forEach(function(id){if(counts[id]>=RULES.pieceMax)exclude[id]=true;});
  return exclude;
}

/* ---------- piece animation (no teleporting) ---------- */
function pieceHtml(type,color,hidden){
  var elite=type==="e";
  return '<span class="piece '+color+(elite?" elite":"")+(hidden?" hidden":"")+'">'+
    pieceSvg(type,color)+"</span>";
}
function dispRC(r,c){return effFlip()?{r:N-1-r,c:N-1-c}:{r:r,c:c};}
var reducedMotion=window.matchMedia&&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;
/* info: {fr,fc,tr,tc,type,color,capturedType,capturedColor,knight}
   The board state is already updated; render() hides the landed piece
   while the overlay piece slides/hops from origin to destination.
   Input is locked while anim runs; tapping the board skips. */
function animateMove(info,cb){
  var tok=gameToken;
  if(reducedMotion){render();if(cb)cb();return;}
  anim=info;
  render();
  var layer=document.getElementById("animlayer");
  var from=dispRC(info.fr,info.fc), to=dispRC(info.tr,info.tc);
  var dx=to.c-from.c, dy=to.r-from.r;
  var dist=Math.max(Math.abs(dx),Math.abs(dy));
  var dur=info.dur||(info.knight?430:Math.min(480,300+dist*45));
  var html="";
  if(info.capturedType){
    html+='<div class="anim-ghost" style="left:'+(to.c*10)+'%;top:'+(to.r*10)+'%">'+
      pieceHtml(info.capturedType,info.capturedColor,false)+"</div>";
  }
  html+='<div class="anim-piece" style="left:'+(from.c*10)+'%;top:'+(from.r*10)+'%">'+
    pieceHtml(info.type,info.color,false)+"</div>";
  layer.innerHTML=html;
  var el=layer.querySelector(".anim-piece");
  var ghost=layer.querySelector(".anim-ghost");
  var done=false;
  function finish(){
    if(done)return;done=true;
    if(anim===info)anim=null;
    layer.innerHTML="";
    render();
    if(cb&&tok===gameToken)cb();
  }
  info.finish=finish;
  if(el&&el.animate){
    var frames;
    if(info.knight){
      frames=[
        {transform:"translate(0,0) scale(1)"},
        {transform:"translate("+(dx*50)+"%,calc("+(dy*50)+"% - 55%)) scale(1.28)",offset:0.5},
        {transform:"translate("+(dx*100)+"%,calc("+(dy*100)+"% + 6%)) scale(1.05)",offset:0.85},
        {transform:"translate("+(dx*100)+"%, "+(dy*100)+"%) scale(1)"}
      ];
    }else{
      frames=[
        {transform:"translate(0,0) scale(1)"},
        {transform:"translate("+(dx*100)+"%, "+(dy*100)+"%) scale(1.12)",offset:0.8},
        {transform:"translate("+(dx*100)+"%, "+(dy*100)+"%) scale(1)"}
      ];
    }
    var a=el.animate(frames,{duration:dur,easing:"cubic-bezier(.3,.7,.3,1)",fill:"forwards"});
    if(a)a.onfinish=finish;
    setTimeout(finish,dur+120); /* safety */
  }else{
    setTimeout(finish,dur);
  }
  if(ghost&&ghost.animate){
    ghost.animate([
      {opacity:1,transform:"scale(1) rotate(0deg)"},
      {opacity:0,transform:"scale(.35) rotate(28deg)"}
    ],{duration:dur*0.92,easing:"ease-in",fill:"forwards",delay:dur*0.35});
  }
}
function cancelAnim(){
  if(anim){var a=anim;anim=null;a.finish=null;
    document.getElementById("animlayer").innerHTML="";}
}
function skipAnim(){
  if(anim&&anim.finish)anim.finish();
}

/* ---------- move execution ---------- */
function moveLabel(color,type,m,captured,promoted,prefix){
  var name=promoted?(NAMES[type]+"→"+NAMES[promoted]):NAMES[type];
  return (prefix?prefix+" ":"")+(color==="w"?"白":"黑")+" "+name+" "+
    coord(m.fr,m.fc)+"→"+coord(m.tr,m.tc)+(captured?" ×"+NAMES[captured.t]:"");
}
/* Applies the move, records log+gameHistory, animates it, then calls cb. */
function doMove(color,m,prefix,cb,note){
  var piece=S.board[idx(m.fr,m.fc)];
  var captured=S.board[idx(m.tr,m.tc)];
  var res=applyOnBoard(S.board,m,null);
  if(res.captured)S.capturedBy[color].push(res.captured.t);
  var label=moveLabel(color,piece.t,m,captured,res.promoted,prefix)+
    (note?"（"+note+"）":"");
  S.log.push({turn:S.turnNo,text:label,burst:!!prefix});
  S.lastMove={fr:m.fr,fc:m.fc,tr:m.tr,tc:m.tc};
  if(res.winner){
    S.winner=res.winner;
    S.winReason=(mode==="spec"||is2p())
      ?colorName(res.winner)+"吃掉了"+colorName(opp(res.winner))+"的國王"
      :(res.winner==="w"?"你吃掉了黑王":"黑方吃掉了你的國王");
    if(mode!=="spec")S.phase="over";
  }
  pushHistory(label,S.lastMove,false);
  if(is2p()&&!prefix){
    if(captured)lastEventMsg="⚠ "+(color==="w"?"白":"黑")+NAMES[piece.t]+" "+
      coord(m.fr,m.fc)+"→"+coord(m.tr,m.tc)+" 吃掉"+(color==="w"?"黑":"白")+NAMES[captured.t];
    else if(res.promoted)
      lastEventMsg=(color==="w"?"白":"黑")+NAMES[piece.t]+"變成"+NAMES[res.promoted]+"了";
    else lastEventMsg=null;
  }else if(mode!=="spec"&&color==="b"){
    if(captured&&captured.t==="q")
      lastEventMsg="💀 你的后被黑"+NAMES[piece.t]+" "+coord(m.fr,m.fc)+"→"+coord(m.tr,m.tc)+" 吃掉了！";
    else if(captured)
      lastEventMsg="⚠ 黑"+NAMES[piece.t]+" "+coord(m.fr,m.fc)+"→"+coord(m.tr,m.tc)+
        " 吃掉你的"+NAMES[captured.t];
    else if(res.promoted)
      lastEventMsg="黑"+NAMES[piece.t]+"變成"+NAMES[res.promoted]+"了";
    else lastEventMsg=null;
  }
  animateMove({
    fr:m.fr,fc:m.fc,tr:m.tr,tc:m.tc,type:piece.t,color:color,
    capturedType:captured?captured.t:null,
    capturedColor:captured?captured.c:null,
    knight:piece.t==="n",label:label
  },cb);
  return res;
}
function logLine(text,burst,lastMove,arrowFail){
  S.log.push({turn:S.turnNo,text:text,burst:!!burst});
  pushHistory(text,lastMove||null,arrowFail);
}

/* player commits a move: context = normal | planning | defender
   (planning covers both burst planning and counter planning) */
function commitPlayerMove(m,context,color){
  color=color||activeColor();undoArmed=false;
  selected=null;selectedMoves=[];hintMove=null;transientMsg=null;resignArmed=false;
  lastEventMsg=null;
  if(context==="planning"){
    var piece=planBoard[idx(m.fr,m.fc)];
    var captured=planBoard[idx(m.tr,m.tc)];
    /* 預定吃回: destination held by own piece at planning time.
       Simulation replaces it (the scenario being planned for is
       that the opponent captures it first); execution re-checks. */
    var cond=!!(captured&&captured.c===color);
    var res=applyOnBoard(planBoard,m,null);
    var entry={fr:m.fr,fc:m.fc,tr:m.tr,tc:m.tc,pieceId:piece.id,promo:null,
      capT:cond?null:(captured?captured.t:null),
      capId:cond?null:(captured?captured.id:null),
      cond:cond||undefined,ownT:cond?captured.t:undefined,
      ownId:cond?captured.id:undefined,
      label:moveLabel(color,piece.t,m,cond?null:captured,res.promoted,null)+
        (cond?"（預定吃回：若對方先吃掉我方"+NAMES[captured.t]+"，就吃回來）":"")};
    planQueue.push(entry);
    animateMove({
      fr:m.fr,fc:m.fc,tr:m.tr,tc:m.tc,type:piece.t,color:color,
      capturedType:cond?null:(captured?captured.t:null),
      capturedColor:cond?null:(captured?captured.c:null),
      knight:piece.t==="n",label:entry.label
    },null);
    return;
  }
  if(context==="defender"){
    var prefix=S.burst&&S.burst.currentPrefix?S.burst.currentPrefix:"反應";
    doMove(color,m,prefix,function(){
      if(S.phase!=="over")later(nextSeqStep,220);
    });
    return;
  }
  /* normal single move */
  doMove(color,m,null,function(){
    if(S.phase==="over"){authoritativePoints=null;render();return;}
    /* +1 gain happens at the END of a normal move (animation done).
       Online, the action carries the authoritative post-gain value. */
    if(authoritativePoints&&authoritativePoints.color===color){
      S.points[color]=authoritativePoints.value;authoritativePoints=null;
    }else S.points[color]=Math.min(RULES.pointCap,S.points[color]+1);
    if(is2p()){
      if(color==="b")S.turnNo++;
      S.turnColor=opp(color);
      S.phase="player";
      undoStack.push(snapshot());
      if(handoffCover)showCover(turnCoverInfo());
      else render();
      return;
    }
    S.phase="ending";
    render();
    later(computerTurn,320);
  });
}

/* ---------- secret-planned burst ---------- */
function startPlanning(){
  if(S.phase!=="player")return;
  var color=is2p()?S.turnColor:"w";
  if(S.points[color]<2){
    transientMsg="大攻勢需要至少 2 點指揮點，先正常走幾回合集點";
    render();return;
  }
  S.phase="planning";S.planColor=color;
  planBoard=cloneBoard(S.board);
  planQueue=[];
  selected=null;selectedMoves=[];hintMove=null;transientMsg=null;lastEventMsg=null;
  render();
}
function cancelPlanning(){
  if(S.phase==="counterPlanning"){
    /* back to the choice: react for free, or plan the counter again */
    S.phase="counterChoice";S.planColor=null;
    planBoard=null;planQueue=[];
    selected=null;selectedMoves=[];hintMove=null;
    transientMsg="已取消大反擊佈局，重新選擇應對方式";
    render();return;
  }
  S.phase="player";S.planColor=null;
  planBoard=null;planQueue=[];
  selected=null;selectedMoves=[];hintMove=null;
  transientMsg="已取消佈局";
  render();
}
function undoPlanStep(){
  if(!planQueue.length)return;
  planQueue.pop();
  planBoard=cloneBoard(S.board);
  planQueue.forEach(function(m){applyOnBoard(planBoard,m,null);});
  selected=null;selectedMoves=[];hintMove=null;
  render();
}
function clearPlanQueue(){
  if(!planQueue.length)return;
  planQueue=[];planBoard=cloneBoard(S.board);
  selected=null;selectedMoves=[];hintMove=null;
  transientMsg="已清空佈局佇列，重新排";
  render();
}
function confirmPlanning(){
  if(S.phase==="counterPlanning"){
    if(planQueue.length<1){
      transientMsg="大反擊至少排 1 步";
      render();return;
    }
    var cqueue=planQueue.slice();
    planBoard=null;planQueue=[];S.planColor=null;
    defenderDeclareCounter(cqueue);
    return;
  }
  if(planQueue.length<2){
    transientMsg="至少排 2 步才能發動大攻勢";
    render();return;
  }
  var queue=planQueue.slice(), attacker=S.planColor||(is2p()?S.turnColor:"w");
  planBoard=null;planQueue=[];S.planColor=null;
  startBurst(attacker,queue);
}

/* Burst state machine. Attacker queue is secret; defender either
   (a) reacts with 1 free blind move first, then every attacker step
       executes consecutively, or
   (b) counter-bursts （大反擊）: secretly queues 1-4 moves (1 point per
       step, first step not free, capped below the 5-step burst) and the two queues interleave
       starting with the attacker: 攻1 反1 攻2 反2 ...; the shorter
       queue's slots are simply empty.
   S.burst.seq is the execution sequence once the defender has chosen. */
function turnCoverInfo(){
  return {kind:"turnReady",perspective:S.turnColor,
    title:"請交給"+colorName(S.turnColor),
    sub:"第 "+S.turnNo+" 回合，輪到"+colorName(S.turnColor)+"。準備好再點下方按鈕。",
    primary:"我是"+colorName(S.turnColor)+"，開始下棋"};
}
function showCover(info){
  coverInfo=info;
  S.phase="cover";
  selected=null;selectedMoves=[];hintMove=null;transientMsg=null;
  render();
}
function coverPrimary(){
  if(!coverInfo)return;
  var info=coverInfo;
  if(info.kind==="defenderChoice"){
    coverInfo=null;S.phase="counterChoice";
    burstBanner=colorName(info.perspective)+"，對方大攻勢已鎖定（步數與目標保密），先盲選應對方式：";
    render();return;
  }
  if(info.kind==="execution"){
    coverInfo=null;S.phase="executing";
    burstBanner="雙方佈局鎖定，開始交替執行：攻1先行，再反1、攻2、反2…";
    render();later(nextSeqStep,420);return;
  }
  if(info.kind==="resumePlanning"){
    coverInfo=null;S.phase=info.resumePhase;render();return;
  }
  if(info.kind==="turnReady"){
    coverInfo=null;S.phase="player";render();return;
  }
  if(info.kind==="drawShow"){
    coverInfo={kind:"drawDecision",perspective:info.perspective,offerer:info.offerer,
      title:colorName(info.perspective)+"，"+colorName(info.offerer)+"提和",
      sub:"接受就和棋結束；拒絕則回到"+colorName(info.offerer)+"的回合繼續下。",
      primary:"接受和棋",secondary:"拒絕，繼續對局"};
    render();return;
  }
  if(info.kind==="drawDecision"){
    coverInfo=null;S.draw=true;S.winner=null;
    S.winReason="雙方同意和棋";S.phase="over";S.burst=null;
    logLine("雙方同意和棋",true);
    render();return;
  }
}
function coverSecondary(){
  if(!coverInfo||coverInfo.kind!=="drawDecision")return;
  var info=coverInfo;coverInfo=null;S.phase="player";
  transientMsg=colorName(info.perspective)+"拒絕和棋，輪到"+colorName(S.turnColor)+"繼續";
  render();
}
function startBurst(attacker,queue){
  var cost=burstCost(queue.length);
  /* points are deducted when the burst finishes, so the defender
     cannot infer the queue length from the point pips */
  S.burst={attacker:attacker,queue:queue,results:[],counter:null,
    counterResults:[],seq:null,seqIdx:0,currentPrefix:null,
    cost:cost,counterCost:0,
    id:"local-"+S.turnNo+"-"+S.log.length+"-"+attacker};
  selected=null;selectedMoves=[];hintMove=null;transientMsg=null;
  logLine((attacker==="w"?"白":"黑")+" 發動大攻勢（秘密佈局，步數與目標保密）",true);
  if(is2p()){
    /* secrecy handoff: nothing on screen may show steps/count/targets */
    burstBanner=null;
    showCover({kind:"defenderChoice",perspective:opp(attacker),
      title:"佈局完成，請交給"+colorName(opp(attacker)),
      sub:colorName(attacker)+"的大攻勢已秘密鎖定：步數與目標保密，指揮點執行完才扣。"+
        colorName(opp(attacker))+"準備好再點下方按鈕，盲選反應一步或大反擊。",
      primary:"我是"+colorName(opp(attacker))+"，開始應對"});
    return;
  }
  if(attacker==="w"){
    S.phase="aiDecide";
    burstBanner="電腦只知道大攻勢要來——不知道幾步、打哪，思考要反應還是大反擊…";
    render();
    later(computerDefenderDecide,850);
  }else{
    S.phase="counterChoice";
    burstBanner="電腦發動大攻勢！你不知道它排幾步、打哪，先盲選應對方式：";
    render();
  }
}
function buildSeq(){
  var b=S.burst;
  /* both queues locked blind, no replanning; see buildBurstSeq */
  b.seq=buildBurstSeq(b.queue.length,b.counter?b.counter.length:null);
  b.seqIdx=0;
  /* combat rolls decided once at lock time: per queued step an
     array of per-battle uniform rolls in (0,1) (a slide can meet
     up to 4 blockers before its destination within the queen's
     range of 5). The roll — not a boolean — is what gets synced:
     success = roll < combatOdds(attacker,blocker)/100 is resolved
     at execution, when the blocker type is actually known. */
  if(!b.combatFlips){
    b.combatFlips={atk:[],def:[]};
    function stepRolls(){var a=[],i;
      for(i=0;i<4;i++)a.push(0.001+rand()*0.998);return a;}
    b.queue.forEach(function(){b.combatFlips.atk.push(stepRolls());});
    (b.counter||[]).forEach(function(){b.combatFlips.def.push(stepRolls());});
  }
}
/* Cinematic blocked-path combat cut-in (Ludu's design):
   1) attacker slides up to the blocker on the board
   2) cut-in: board blurs/dims, both pieces appear as LARGE sprites
      facing off on the board (no backdrop card), tension pause with
      idle anticipation lean
   3) thick 3D coin (gold king = success, black queen = failure)
      tosses between them, slow-motion hang at the apex
   4) coin lands, result reveal, pause
   5) background turns red, both sprites become pure black
      silhouettes, they DASH through each other swapping sides with
      speed lines; a slash arc / 刀痕 cuts across the loser, impact
      flash + shake
   6) freeze back-to-back, slash line still visible (blank pause =
      tension)
   7) loser splits into two halves along the slash and topples away;
      winner returns to normal colour, unharmed; pause
   8) overlay clears / board unblurs, ONLY THEN is the loser removed
      from the board; after a beat cb() lets the winner continue to
      its destination (or the step ends).
   Result is predetermined (synced online); only timing is local, and
   both clients run the same sequence. */
var COMBAT_TIMING={slide:560,faceoff:550,coin:1750,reveal:350,
  dash:430,freeze:520,split:700,clear:320,result:260};
function combatMs(key){
  if(!reducedMotion)return COMBAT_TIMING[key];
  return {slide:60,faceoff:120,coin:350,reveal:120,dash:90,
    freeze:140,split:180,clear:90,result:80}[key];
}
/* Embossed chess-piece emblem for a coin face: highlight layer offset
   under a darker relief layer, reusing the board piece silhouettes.
   Gold face = king (success), black face = queen (failure). */
function coinEmblem(type){
  var shape=PIECE_PATHS[type]+
    '<rect x="11" y="37" width="23" height="3.6" rx="1.6"/>';
  return '<span class="cf-emblem"><svg viewBox="0 0 45 45" aria-hidden="true">'+
    '<g class="cf-emb-hi" transform="translate(.8,.9)">'+shape+'</g>'+
    '<g class="cf-emb-main">'+shape+'</g></svg></span>';
}
/* Thick coin: two faces offset in Z plus a reeded edge wall built
   from tangent segments around the rim, so the side is visibly
   solid while it flips — not a flat disc. */
function coinHtml(){
  var edge="",i,SEG=40;
  for(i=0;i<SEG;i++)
    edge+='<i class="cf-edge" style="transform:rotateZ('+(i*360/SEG)+
      'deg) translateY(-4.38cqw) rotateX(90deg)"></i>';
  return '<div class="cf-coin3d">'+edge+
    '<div class="cf-face cf-gold">'+coinEmblem("k")+'</div>'+
    '<div class="cf-face cf-black">'+coinEmblem("q")+'</div></div>';
}
/* Large cut-in sprite. The loser is built from two clipped halves
   (diagonal cut matching the slash line) so it can split apart;
   the winner is one whole sprite. Halves stay hidden until split. */
function combatFighterHtml(piece,side,isLoser){
  var svg=pieceSvg(piece.t,piece.c);
  var inner=isLoser
    ?'<div class="cf-half cf-half-top">'+svg+'</div>'+
     '<div class="cf-half cf-half-bot">'+svg+'</div>'
    :'<div class="cf-whole">'+svg+'</div>';
  return '<div class="cf-fighter '+side+(isLoser?" loser":" winner")+'">'+
    '<div class="cf-sprite">'+inner+'</div></div>';
}
function showCombatFlip(combat,cb){
  var tok=gameToken;
  var dr=Math.sign(combat.blocker.r-combat.attacker.r),
      dc=Math.sign(combat.blocker.col-combat.attacker.col);
  var encR=combat.blocker.r-dr, encC=combat.blocker.col-dc;
  combat.encR=encR;combat.encC=encC;
  var atk=S.board[idx(combat.attacker.r,combat.attacker.col)];
  if(atk&&atk.id===combat.attacker.id&&(encR!==combat.attacker.r||encC!==combat.attacker.col)){
    S.board[idx(combat.attacker.r,combat.attacker.col)]=null;
    S.board[idx(encR,encC)]=atk;
  }
  burstBanner="⚔ "+NAMES[combat.attacker.t]+"衝向擋路的"+NAMES[combat.blocker.t]+"…";
  /* noHide: this lock must not hide the attacker at the encounter
     square (render hides anim destinations mid-slide) — both pieces
     stay on the board until the cut-in clears and the loser is
     removed */
  var hold={tr:encR,tc:encC,label:burstBanner,noHide:true};
  function stageCutin(){
    if(tok!==gameToken)return;
    anim=hold; /* input stays locked through the whole sequence */
    var odds=typeof combat.odds==="number"?combat.odds:
      combatOdds(combat.attacker.t,combat.blocker.t);
    burstBanner="⚔ 對峙！"+NAMES[combat.attacker.t]+"衝"+NAMES[combat.blocker.t]+
      "，勝率 "+odds+"%，翻硬幣決鬥…";
    render();
    var layer=document.getElementById("animlayer");
    /* attacker sprite on the left, blocker on the right; the loser
       (known from the synced flip) gets the two-half sprite */
    layer.innerHTML=
      '<div class="cf-cutin">'+
        '<div class="cf-speedlines"></div>'+
        combatFighterHtml(combat.attacker,"atk",!combat.success)+
        combatFighterHtml(combat.blocker,"def",combat.success)+
        '<div class="cf-slash"></div>'+
        '<div class="cf-flash"></div>'+
        '<div class="cf-stage"><div class="cf-shadow"></div>'+
          coinHtml()+'</div>'+
        '<div class="cf-odds">'+NAMES[combat.attacker.t]+' vs '+
          NAMES[combat.blocker.t]+' · 勝率 '+odds+'%</div>'+
        '<div class="cf-banner"></div>'+
      '</div>';
    var cutin=layer.querySelector(".cf-cutin");
    var atkEl=layer.querySelector(".cf-fighter.atk");
    var defEl=layer.querySelector(".cf-fighter.def");
    var loserEl=combat.success?defEl:atkEl;
    var winnerEl=combat.success?atkEl:defEl;
    var coin=layer.querySelector(".cf-coin3d");
    var shadow=layer.querySelector(".cf-shadow");
    var banner=layer.querySelector(".cf-banner");
    var slash=layer.querySelector(".cf-slash");
    var flash=layer.querySelector(".cf-flash");
    var speed=layer.querySelector(".cf-speedlines");
    /* cut-in fades in over the blurred board, face-off pause, then
       the coin tosses between the sprites */
    requestAnimationFrame(function(){cutin.classList.add("show");});
    later(function(){
      if(tok!==gameToken)return;
      var endRot=combat.success?1800:1980;
      var coinMs=combatMs("coin");
      if(coin&&coin.animate&&!reducedMotion){
        coin.animate([
          {transform:"translate(-50%,-50%) translateY(0) scale(.55) rotateX(0deg)",offset:0},
          /* fast rise, growing toward viewer */
          {transform:"translate(-50%,-50%) translateY(-190%) scale(1.55) rotateX(900deg)",offset:.24,easing:"cubic-bezier(.2,.7,.3,1)"},
          /* slow-motion apex: hangs, turns slowly, biggest */
          {transform:"translate(-50%,-50%) translateY(-215%) scale(1.85) rotateX(1170deg)",offset:.58,easing:"cubic-bezier(.4,0,.6,1)"},
          {transform:"translate(-50%,-50%) translateY(-205%) scale(1.8) rotateX(1350deg)",offset:.72,easing:"cubic-bezier(.6,0,.9,.4)"},
          /* fall accelerates, lands */
          {transform:"translate(-50%,-50%) translateY(0) scale(1.05) rotateX("+(endRot-40)+"deg)",offset:.9,easing:"cubic-bezier(.7,0,1,.6)"},
          {transform:"translate(-50%,-58%) scale(1.12) rotateX("+endRot+"deg)",offset:.96},
          {transform:"translate(-50%,-50%) scale(1.08) rotateX("+endRot+"deg)",offset:1}
        ],{duration:coinMs,easing:"linear",fill:"forwards"});
        shadow.animate([
          {transform:"translate(-50%,0) scale(1)",opacity:.45,offset:0},
          {transform:"translate(-50%,0) scale(.45)",opacity:.18,offset:.3},
          {transform:"translate(-50%,0) scale(.4)",opacity:.15,offset:.72},
          {transform:"translate(-50%,0) scale(1.05)",opacity:.5,offset:.9},
          {transform:"translate(-50%,0) scale(1)",opacity:.45,offset:1}
        ],{duration:coinMs,easing:"linear",fill:"forwards"});
      }else if(coin){
        coin.style.transform="translate(-50%,-50%) scale(1.1) rotateX("+endRot+"deg)";
      }
      later(function(){
        if(tok!==gameToken)return;
        /* coin LANDED: reveal result, both sprites still standing */
        banner.textContent=combat.success?"⚔ 成功！":"💀 失敗…";
        banner.className="cf-banner show "+(combat.success?"win":"lose");
        burstBanner="🪙 擋路戰鬥："+(combat.success?
          "成功！吃掉擋路的"+NAMES[combat.blocker.t]:
          "失敗，"+NAMES[combat.attacker.t]+"被吃掉");
        render();
        later(function(){dashPhase();},combatMs("reveal"));
      },coinMs);
    },combatMs("faceoff"));

    /* red silhouette dash: swap sides through each other */
    function dashPhase(){
      if(tok!==gameToken)return;
      cutin.classList.add("red");
      banner.classList.remove("show");
      var stage=layer.querySelector(".cf-stage");
      if(stage)stage.classList.add("gone");
      var oddsEl=layer.querySelector(".cf-odds");
      if(oddsEl)oddsEl.classList.add("gone");
      var dashMs=combatMs("dash");
      /* pixel distance between the two sprite slots */
      var dx=defEl.offsetLeft-atkEl.offsetLeft;
      function dash(el,dir){
        if(!el.animate||reducedMotion){
          el.style.transform="translateX("+(dir*dx)+"px)";
          return;
        }
        el.animate([
          {transform:"translateX(0) translateY(0) scale(1)",offset:0},
          /* crouch/anticipation, then explode through */
          {transform:"translateX("+(-dir*dx*.06)+"px) translateY(2%) scale(.96)",offset:.22,easing:"cubic-bezier(.5,0,.8,.4)"},
          {transform:"translateX("+(dir*dx*.55)+"px) translateY(-6%) scale(1.04)",offset:.62,easing:"cubic-bezier(.2,.8,.3,1)"},
          {transform:"translateX("+(dir*dx)+"px) translateY(0) scale(1)",offset:1}
        ],{duration:dashMs,easing:"linear",fill:"forwards"});
      }
      dash(atkEl,1);dash(defEl,-1);
      if(speed&&speed.animate&&!reducedMotion){
        speed.animate([
          {opacity:0,transform:"translateX(4%)"},
          {opacity:.85,offset:.35},
          {opacity:0,transform:"translateX(-4%)"}
        ],{duration:dashMs,easing:"linear",fill:"forwards"});
      }
      /* impact at the crossing: slash across the loser (who ends on
         the opposite slot), flash, shake */
      later(function(){
        if(tok!==gameToken)return;
        var loserLeft=combat.success?atkEl.offsetLeft:defEl.offsetLeft;
        var w=loserEl.offsetWidth;
        slash.style.left=(loserLeft+w/2)+"px";
        slash.classList.add("show");
        if(flash&&flash.animate&&!reducedMotion){
          flash.animate([{opacity:.9},{opacity:0}],
            {duration:260,easing:"ease-out",fill:"forwards"});
        }
        if(cutin.animate&&!reducedMotion){
          cutin.animate([
            {transform:"translate(0,0)"},
            {transform:"translate(-.7cqw,.4cqw)"},
            {transform:"translate(.6cqw,-.3cqw)"},
            {transform:"translate(-.3cqw,.2cqw)"},
            {transform:"translate(0,0)"}
          ],{duration:300,easing:"ease-out"});
        }
      },Math.round(dashMs*.58));
      /* freeze back-to-back, slash visible — blank pause */
      later(function(){splitPhase();},dashMs+combatMs("freeze"));
    }

    /* loser splits along the slash and topples; winner unharmed */
    function splitPhase(){
      if(tok!==gameToken)return;
      cutin.classList.remove("red");
      winnerEl.classList.add("restored");
      loserEl.classList.add("split");
      slash.classList.add("fade");
      var top=loserEl.querySelector(".cf-half-top");
      var bot=loserEl.querySelector(".cf-half-bot");
      var splitMs=combatMs("split");
      if(top&&top.animate&&!reducedMotion){
        top.animate([
          {transform:"translate(0,0) rotate(0deg)",opacity:1,offset:0},
          {transform:"translate(-3cqw,-2.4cqw) rotate(-14deg)",opacity:1,offset:.45},
          {transform:"translate(-6cqw,7cqw) rotate(-52deg)",opacity:0,offset:1}
        ],{duration:splitMs,easing:"cubic-bezier(.3,.6,.5,1)",fill:"forwards"});
        bot.animate([
          {transform:"translate(0,0) rotate(0deg)",opacity:1,offset:0},
          {transform:"translate(2.6cqw,1.6cqw) rotate(10deg)",opacity:1,offset:.45},
          {transform:"translate(5.4cqw,9cqw) rotate(38deg)",opacity:0,offset:1}
        ],{duration:splitMs,easing:"cubic-bezier(.3,.6,.5,1)",fill:"forwards"});
      }else if(top){
        top.style.opacity="0";bot.style.opacity="0";
      }
      later(function(){clearPhase();},splitMs);
    }

    /* overlay clears / unblurs; only now remove the board loser */
    function clearPhase(){
      if(tok!==gameToken)return;
      cutin.classList.remove("show");
      later(function(){
        if(tok!==gameToken)return;
        var loser=combat.success?
          {r:combat.blocker.r,c:combat.blocker.col,id:combat.blocker.id,
           by:combat.attacker.c}:
          {r:encR,c:encC,id:combat.attacker.id,by:combat.blocker.c};
        var lp=S.board[idx(loser.r,loser.c)];
        if(lp&&lp.id===loser.id){
          S.board[idx(loser.r,loser.c)]=null;
          S.capturedBy[loser.by].push(lp.t);
        }
        layer.innerHTML="";
        if(anim===hold)anim=null;
        render();
        /* beat before the winner continues / next step */
        later(function(){if(tok===gameToken)cb();},combatMs("result"));
      },combatMs("clear"));
    }
  }
  if(reducedMotion||(encR===combat.attacker.r&&encC===combat.attacker.col)){
    anim=hold;render();
    later(stageCutin,combatMs("slide")>200?200:combatMs("slide"));
  }else{
    animateMove({fr:combat.attacker.r,fc:combat.attacker.col,tr:encR,tc:encC,
      type:combat.attacker.t,color:combat.attacker.c,dur:COMBAT_TIMING.slide,
      label:burstBanner},function(){
        anim=hold;render();
        later(stageCutin,120);
      });
  }
}
function defenderChooseReact(){
  buildSeq();
  nextSeqStep();
}
function defenderDeclareCounter(queue){
  var b=S.burst, defender=opp(b.attacker);
  b.counter=queue;
  b.counterCost=counterCost(queue.length);
  logLine((defender==="w"?"白":"黑")+" 大反擊！（秘密佈局，步數保密）",true);
  buildSeq();
  if(is2p()){
    burstBanner=null;
    showCover({kind:"execution",perspective:defender,
      title:"反擊佈局完成，請雙方一起看",
      sub:"雙方佈局都已秘密鎖定、互不知情。點下方按鈕開始交替執行：攻1、反1、攻2、反2…逐步揭曉。",
      primary:"開始執行"});
    return;
  }
  burstBanner=defender==="w"
    ?"⚔ 你宣告大反擊！雙方佈局互不知情，鎖定後攻方先走攻1、再交替對打（攻1、反1、攻2、反2…）"
    :"⚔ 電腦宣告大反擊！你不知道它排幾步，雙方鎖定後你先走攻1、再交替對打";
  S.phase="executing";
  render();
  later(nextSeqStep,950);
}
/* player defender choices */
function playerChooseReact(){
  if(S.phase!=="counterChoice")return;
  reviewIdx=null;
  burstBanner=is2p()
    ?colorName(defenderColor())+"選擇反應一步：先盲猜移動（撤退？補保護？反打？），之後攻方整套連續執行、不能再插手"
    :"你選擇反應一步：先盲猜移動（撤退？補保護？反打？），之後攻方整套連續執行、不能再插手";
  defenderChooseReact();
}
function playerChooseCounter(){
  if(S.phase!=="counterChoice")return;
  var defender=defenderColor();
  reviewIdx=null;
  S.phase="counterPlanning";S.planColor=defender;
  planBoard=cloneBoard(S.board);
  planQueue=[];
  selected=null;selectedMoves=[];hintMove=null;transientMsg=null;
  render();
}
/* computer defender: counter if profitable, else blind reaction */
function computerDefenderDecide(){
  if(S.phase==="over"||!S.burst)return;
  var queue=planCounterQueue(S.board,"b",difficulty,S.points);
  if(queue&&queue.length){
    defenderDeclareCounter(queue);
    return;
  }
  burstBanner="電腦選擇反應一步（盲猜）…";
  render();
  later(defenderChooseReact,650);
}
function nextSeqStep(){
  if(S.phase==="over"||!S.burst)return;
  var b=S.burst;
  if(b.seqIdx>=b.seq.length){finishBurst();return;}
  var item=b.seq[b.seqIdx++];
  b.currentPrefix=item.prefix;
  var defender=opp(b.attacker);
  if(item.kind==="queued"){
    var color=item.side==="atk"?b.attacker:defender;
    var m=(item.side==="atk"?b.queue:b.counter)[item.i];
    S.phase="executing";
    burstBanner=(item.side==="atk"?"大攻勢":"大反擊")+"執行："+item.prefix+
      (!is2p()&&color==="w"&&m.label?" "+m.label:"…");
    render();
    later(function(){executeQueuedStep(item,color,m);},620);
    return;
  }
  /* live defender move */
  if(is2p()||defender==="w"){
    S.phase="playerReaction";
    burstBanner=is2p()
      ?colorName(defender)+"先做一個反應移動（不知道攻勢幾步、打哪）；之後攻方連續執行"
      :"先做一個反應移動（你不知道攻勢幾步、打哪）；之後攻方連續執行";
    render();
    if(!genMoves(S.board,defender,null).length){
      burstBanner=colorName(defender)+"無棋可走，"+item.prefix+"自動跳過";
      logLine(item.prefix+" "+(defender==="w"?"白":"黑")+" 無棋可走，跳過",true);
      render();
      later(nextSeqStep,800);
    }
  }else{
    S.phase="aiReaction";
    burstBanner="電腦"+item.prefix+"中…";
    render();
    later(function(){computerLiveDefenderMove(item.prefix);},600);
  }
}
function executeQueuedStep(item,color,m){
  if(S.phase==="over"||!S.burst)return;
  var b=S.burst;
  var flips=b.combatFlips&&b.combatFlips[item.side];
  var stepFlips=flips?flips[item.i]:undefined;
  /* normalize: phases carry an array of rolls per step; legacy
     phases a single boolean; Firebase may return nested arrays
     as numeric-keyed objects */
  if(stepFlips&&typeof stepFlips==="object"&&!Array.isArray(stepFlips))
    stepFlips=Object.keys(stepFlips).sort(function(x,y){return x-y;})
      .map(function(k){return stepFlips[k];});
  var adapted=adaptQueued(S.board,color,m,{
    combatResults:Array.isArray(stepFlips)?stepFlips:undefined,
    combatResult:(typeof stepFlips==="boolean"||
      typeof stepFlips==="number")?stepFlips:undefined,
    combatSeed:(b.id||"burst")+"|"+item.side+"|"+item.i+"|"+m.pieceId});
  if(!adapted.ok){
    if(item.side==="atk")b.results[item.i]="fail";else b.counterResults[item.i]="fail";
    logLine(item.prefix+"失效："+adapted.reason,true,m,true);
    if(is2p())lastEventMsg="⚠ "+colorName(color)+"的"+item.prefix+"失效："+adapted.reason;
    else if(color==="w")lastEventMsg="⚠ 你的"+item.prefix+"失效："+adapted.reason;
    burstBanner="⚠ "+item.prefix+"失效："+adapted.reason+"，跳過這步";
    render();
    later(nextSeqStep,1050);
    return;
  }
  if(adapted.combats&&adapted.combats.length){
    /* sequential battles: one blocker at a time, in path order.
       Each cut-in must fully clear before the next slide/coin, so
       animations never overlap; the loser of each battle is removed
       exactly once by showCombatFlip's clear phase. */
    var combats=adapted.combats;
    (function runBattle(ci){
      var combat=combats[ci];
      showCombatFlip(combat,function(){
        if(!S.burst)return;
        if(!combat.success){
          var atk=S.board[idx(combat.encR,combat.encC)];
          if(atk&&atk.id===combat.attacker.id){
            S.board[idx(combat.encR,combat.encC)]=null;
            S.capturedBy[opp(color)].push(atk.t);
          }
          if(item.side==="atk")b.results[item.i]="fail";
          else b.counterResults[item.i]="fail";
          var failText=item.prefix+" "+(color==="w"?"白":"黑")+NAMES[combat.attacker.t]+
            (ci?" 連贏"+ci+"場後":"")+"擋路戰鬥失敗，被"+NAMES[combat.blocker.t]+"吃掉";
          logLine(failText,true,{fr:combat.attacker.r,fc:combat.attacker.col,
            tr:combat.blocker.r,tc:combat.blocker.col},true);
          if(combat.attacker.t==="k"){
            S.winner=opp(color);
            S.winReason=colorName(opp(color))+"在擋路戰鬥中吃掉了"+
              colorName(color)+"的國王";
            S.phase="over";
          }
          burstBanner="🪙 "+item.prefix+"戰鬥失敗："+NAMES[combat.attacker.t]+"被吃掉";
          render();
          if(S.phase!=="over")later(nextSeqStep,350);
          return;
        }
        var blk=S.board[idx(combat.blocker.r,combat.blocker.col)];
        if(blk&&blk.id===combat.blocker.id){
          S.board[idx(combat.blocker.r,combat.blocker.col)]=null;
          S.capturedBy[color].push(blk.t);
        }
        if(ci+1<combats.length){
          burstBanner="⚔ 贏了！前方還有擋路的"+
            NAMES[combats[ci+1].blocker.t]+"，繼續衝…";
          render();
          later(function(){runBattle(ci+1);},300);
          return;
        }
        var contMove={fr:combat.encR,fc:combat.encC,
          tr:adapted.move.tr,tc:adapted.move.tc};
        doMove(color,contMove,item.prefix,function(){
          if(item.side==="atk")b.results[item.i]="done";
          else b.counterResults[item.i]="done";
          burstBanner=item.prefix+"完成："+S.log[S.log.length-1].text;
          render();
          if(S.phase!=="over")later(nextSeqStep,260);
        },adapted.note);
        if(combat.blocker.t==="k"&&S.phase!=="over"){
          S.winner=color;
          S.winReason=colorName(color)+"在擋路戰鬥中吃掉了"+
            colorName(opp(color))+"的國王";
          S.phase="over";render();
        }
      });
    })(0);
    return;
  }
  doMove(color,adapted.move,item.prefix,function(){
    if(item.side==="atk")b.results[item.i]="done";else b.counterResults[item.i]="done";
    burstBanner=item.prefix+"完成："+S.log[S.log.length-1].text;
    render();
    if(S.phase!=="over")later(nextSeqStep,260);
  },adapted.note);
}
function computerLiveDefenderMove(kind){
  if(S.phase==="over"||!S.burst)return;
  var choice=kind==="反應"
    ?chooseReaction(S.board,"b",difficulty,S.points)
    :chooseMove(S.board,"b",difficulty,null,S.points);
  if(!choice){
    logLine(kind+" 黑 無棋可走，跳過",true);
    burstBanner="電腦無棋可走，跳過"+kind;
    render();
    later(nextSeqStep,700);
    return;
  }
  doMove("b",choice.move,kind,function(){
    burstBanner="電腦"+kind+"："+S.log[S.log.length-1].text;
    render();
    if(S.phase!=="over")later(nextSeqStep,260);
  });
}
function finishBurst(){
  var attacker=S.burst?S.burst.attacker:"w";
  if(S.burst&&S.burst.pointsAfter){
    /* online: authoritative post-exchange points from the execute
       phase, adopted verbatim (no local recomputation) */
    S.points={w:S.burst.pointsAfter.w,b:S.burst.pointsAfter.b};
  }else if(S.burst){
    S.points[attacker]=Math.max(0,S.points[attacker]-S.burst.cost);
    S.points[opp(attacker)]=Math.max(0,S.points[opp(attacker)]-S.burst.counterCost);
  }
  S.burst=null;
  burstBanner=null;
  selected=null;selectedMoves=[];
  /* Turn rule: the defender's reaction/counter IS the defender's
     turn. A burst exchange consumes both players' turns, so play
     returns to the ATTACKER for a normal turn — the defender does
     not also get a free normal move after defending. Round number
     advances when white starts a turn. No point gain for either
     side from the exchange itself. */
  if(is2p()){
    if(attacker==="w")S.turnNo++;
    S.turnColor=attacker;
    S.phase="player";
    lastEventMsg=null;
    transientMsg="攻勢交換結束（防禦已算守方回合），輪到攻方"+colorName(attacker)+"正常回合";
    undoStack.push(snapshot());
    if(handoffCover)showCover(turnCoverInfo());
    else render();
    return;
  }
  if(attacker==="w"){
    S.turnNo++;
    S.phase="player";
    transientMsg="攻勢交換結束（電腦防禦已算它的回合），輪到你正常回合";
    undoStack.push(snapshot());
    render();
  }else{
    S.phase="ending";
    transientMsg="攻勢交換結束（你的防禦已算你的回合），輪到電腦正常回合";
    render();
    later(computerTurn,450);
  }
}

/* ---------- computer normal turn ---------- */
function computerTurn(){
  if(S.phase==="over")return;
  S.phase="computer";
  render();
  later(computerDecide,520);
}
function computerDecide(){
  if(S.phase==="over")return;
  /* maybe launch a secret burst */
  if(S.points.b>=2){
    var plan=planBurstQueue(S.board,"b",difficulty,
        {maxLen:maxQueueLen(S.points.b),points:S.points});
    if(plan){
      if(Math.random()<burstLaunchProb(plan,S.points.b,difficulty)){
        startBurst("b",plan.queue);
        return;
      }
    }
  }
  var choice=chooseMove(S.board,"b",difficulty,null,S.points,
    difficulty==="hard"&&S.points.b>=2?{timeMs:650}:null);
  function afterComputerMove(){
    if(S.phase==="over"){render();return;}
    S.points.b=Math.min(RULES.pointCap,S.points.b+1);
    S.turnNo++;
    S.phase="player";
    undoStack.push(snapshot());
    render();
  }
  if(!choice){
    logLine("黑 無棋可走，跳過",false);
    afterComputerMove();
  }else{
    doMove("b",choice.move,null,afterComputerMove);
  }
}

