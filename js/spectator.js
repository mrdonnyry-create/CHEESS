/* ============================================================
   spectator.js — 電腦對打觀戰
   精選對局（seed 1189）與隨機 bot 對局的事件產生/播放。
   全域 script（非 ES module）：載入順序見 index.html，勿任意調換。
   ============================================================ */
/* ---------- bot-vs-bot spectator ---------- */
/* CURATED is filled from a headless seed search: many seeded bot-vs-bot
   games were simulated with this same engine and scored for captures,
   bursts, king danger, lead changes, promotions and a decisive finish.
   Events are compact arrays; see decodeCurated. */
var CURATED = {"seed":1189,"simulated":200,"winner":"w","intro":"⭐ 精選對局：v8 新規則（大反擊最多 4 步、首步免費、攻方先走攻1再交替）從 200 局 bot 互打中挑出（seed 1189）——45 步、12 次吃子、5 次大攻勢、3 次大反擊（其中一次排滿 4 步）、6 隻兵變精兵★、2 次變后、領先易手 5 次，最後白精兵 f9→f10 吃王同時變后。白方先行，慢慢看。","stats":{"captures":12,"bursts":5,"counters":3,"elite":6,"queen":2,"kingDanger":2,"leadChanges":5,"queued":16,"fails":1,"adapted":3,"plies":45},"events":[[0,0,9,3,7,4,0,1],[0,1,1,7,3,7,0,1],[0,0,8,1,6,1,0,2],[0,1,3,7,4,8,0,2],[0,0,6,1,5,0,0,3],[0,1,4,8,5,7,0,3],[1,0,2,3,4],[0,1,0,3,2,4,1,4],[0,0,8,8,6,8,3,4],[0,0,6,8,5,7,4,4],[0,0,5,0,4,1,5,4],[1,1,2,3,4],[0,0,5,7,4,8,1,4],[0,1,1,0,3,0,3,4],[0,1,3,0,4,1,4,4],[0,1,1,3,3,3,5,4],[0,0,4,8,3,7,0,5],[0,1,4,1,5,2,0,5],[0,0,9,7,7,9,0,6],[0,1,0,4,4,0,0,6],[0,0,9,1,7,1,0,7],[0,1,5,2,6,2,0,7],[1,0,3,4,8],[5,1,4,4,8],[0,0,7,1,4,1,3,8],[0,1,6,2,7,1,6,8,"目標已移動，只走到原定格子"],[0,0,4,1,4,0,4,8],[0,1,7,1,8,0,7,8],[0,0,8,2,7,3,5,8],[0,1,3,3,4,4,8,8],[0,0,7,3,6,2,9,8,"目標已移動，只走到原定格子"],[0,1,4,4,5,4,11,8],[0,1,8,0,9,0,0,8],[0,0,6,2,5,1,0,9],[0,1,2,4,2,5,0,9],[1,0,2,3,10],[5,1,2,2,10],[0,0,4,0,4,2,3,10],[0,1,1,1,3,1,6,10],[0,0,9,2,8,1,4,10],[0,1,3,1,4,0,7,10,"目標已移動，只走到原定格子"],[0,0,8,1,9,0,5,10],[0,1,4,0,5,1,0,10],[0,0,4,2,2,2,0,11],[0,1,5,4,6,5,0,11],[0,0,3,7,3,6,0,12],[1,1,2,3,12],[5,0,2,2,12],[0,1,6,5,7,4,3,12],[0,0,3,6,2,5,6,12],[0,1,7,4,8,5,4,12],[0,0,2,5,1,5,7,12],[2,1,2,2,5,4,4,"棋子已被吃掉",12],[0,0,1,5,0,5,0,13]]};
var PREFIXES=[null,"反應","回應","攻1","攻2","攻3","反1","反2","反3","攻4","攻5","反4","反5"];
function decodeCurated(){
  return CURATED.events.map(function(a){
    if(a[0]===0)return {k:"m",c:a[1]?"b":"w",fr:a[2],fc:a[3],tr:a[4],tc:a[5],
      prefix:PREFIXES[a[6]],turn:a[7],note:a[8]||null};
    if(a[0]===1)return {k:"burst",c:a[1]?"b":"w",cost:a[2],n:a[3],turn:a[4]};
    if(a[0]===2||a[0]===4)return {k:"fail",counter:a[0]===4,c:a[1]?"b":"w",step:a[2],
      fr:a[3],fc:a[4],tr:a[5],tc:a[6],reason:a[7],turn:a[8]};
    if(a[0]===3)return {k:"skip",c:a[1]?"b":"w",prefix:PREFIXES[a[2]],turn:a[3]};
    if(a[0]===5)return {k:"counter",c:a[1]?"b":"w",cost:a[2],n:a[3],turn:a[4]};
    return {k:"end",winner:a[1]?"b":"w",reason:a[2],turn:a[3]};
  });
}
var mode="play", spec=null;
var SPEEDS={slow:1500,normal:800,fast:250};
function materialOf(board){
  var s=0,i,p;
  for(i=0;i<N*N;i++){p=board[i];if(p&&p.t!=="k")s+=(p.c==="w"?VALUES[p.t]:-VALUES[p.t]);}
  return s;
}
function colorName(c){return c==="w"?"白方":"黑方";}
function startSpectator(kind,seed){
  gameToken++;
  cancelAnim();
  if(spec&&spec.timer)clearTimeout(spec.timer);
  if(mode!=="spec")prevMode=mode;
  mode="spec";coverInfo=null;
  document.body.classList.remove("two");
  document.body.classList.add("spec");
  S=newState();S.phase="spectator";
  gameHistory=[];reviewIdx=null;lastEventMsg=null;
  pushHistory("開局",null,false);
  selected=null;selectedMoves=[];hintMove=null;transientMsg=null;
  planBoard=null;planQueue=[];burstBanner=null;resignArmed=false;
  spec={kind:kind,seed:kind==="curated"?CURATED.seed:(seed||(Date.now()%100000000)),
    events:kind==="curated"?decodeCurated():null,index:0,playing:true,
    speed:spec?spec.speed:"normal",timer:null,plies:0,bursts:0,counters:0,finished:false,
    burst:null,live:null,comment:"",commentClass:""};
  if(kind==="live"){
    _rng=mulberry32(spec.seed);
    spec.live={turnColor:"w",stage:"decide",queue:null,counter:null,seq:null,
      seqIdx:0,attacker:null,turnNo:1};
    spec.comment="隨機對局（seed "+spec.seed+"）：兩邊都是普通強度 bot，白方先行。";
  }else{
    _rng=Math.random;
    spec.comment=CURATED.intro||"精選對局：白方先行。";
  }
  var log=document.getElementById("log");
  log.classList.add("show");
  document.getElementById("log-chev").textContent="收起 ▴";
  render();
  specSchedule();
}
function exitSpectator(){
  if(spec&&spec.timer)clearTimeout(spec.timer);
  spec=null;mode=prevMode==="2p"?"2p":"play";_rng=Math.random;
  document.body.classList.remove("spec");
  document.getElementById("log").classList.remove("show");
  document.getElementById("log-chev").textContent="展開 ▾";
  startGame();
}
function specSchedule(){
  if(!spec)return;
  if(spec.timer)clearTimeout(spec.timer);
  if(spec.playing&&!spec.finished){
    spec.timer=setTimeout(specAdvance,SPEEDS[spec.speed]);
  }
}
function specAdvance(){
  if(!spec||spec.finished||anim)return;
  var ev=null;
  if(spec.kind==="curated"){
    if(spec.index>=spec.events.length){spec.finished=true;spec.playing=false;render();return;}
    ev=spec.events[spec.index++];
  }else{
    ev=genLiveEvent();
    if(!ev){spec.finished=true;spec.playing=false;render();return;}
  }
  applySpecEvent(ev,function(){
    if(spec.finished)spec.playing=false;
    render();
    specSchedule();
  });
}
function buildLiveSeq(live){
  live.seq=buildBurstSeq(live.queue.length,
    live.counter?live.counter.length:null);
  live.seqIdx=0;
}
function genLiveEvent(){
  var live=spec.live;
  if(spec.plies>=280){
    var m0=materialOf(S.board);
    return {k:"end",winner:m0>=0?"w":"b",reason:"material",turn:live.turnNo};
  }
  if(live.stage==="decide"){
    var color=live.turnColor, mat=materialOf(S.board);
    if(Math.abs(mat)>=2200&&spec.plies>40){
      return {k:"end",winner:mat>0?"w":"b",reason:"resign",turn:live.turnNo};
    }
    if(S.points[color]>=2){
      var plan=planBurstQueue(S.board,color,"normal",
        {maxLen:maxQueueLen(S.points[color])});
      if(plan){
        if(rand()<burstLaunchProb(plan,S.points[color],"normal")){
          live.stage="defenderDecide";live.attacker=color;live.queue=plan.queue;
          live.counter=null;
          return {k:"burst",c:color,queue:plan.queue,n:plan.queue.length,
            cost:burstCost(plan.queue.length),turn:live.turnNo};
        }
      }
    }
    var ch=chooseMove(S.board,color,"normal",null,S.points);
    live.turnColor=opp(color);
    var ev1=ch?{k:"m",c:color,fr:ch.move.fr,fc:ch.move.fc,tr:ch.move.tr,tc:ch.move.tc,
        prefix:null,turn:live.turnNo}
      :{k:"skip",c:color,prefix:null,turn:live.turnNo};
    if(color==="b")live.turnNo++;
    return ev1;
  }
  if(live.stage==="defenderDecide"){
    var def=opp(live.attacker);
    var cq=planCounterQueue(S.board,def,"normal",S.points);
    live.stage="seq";
    if(cq&&cq.length){
      live.counter=cq;
      buildLiveSeq(live);
      return {k:"counter",c:def,queue:cq,n:cq.length,cost:counterCost(cq.length),turn:live.turnNo};
    }
    live.counter=null;
    buildLiveSeq(live);
    /* fall through to first seq item (blind reaction) */
  }
  /* seq execution */
  if(live.seqIdx>=live.seq.length){
    var atkDone=live.attacker;
    /* defence counts as defender's turn: attacker moves again */
    live.stage="decide";live.turnColor=atkDone;
    live.queue=null;live.counter=null;live.seq=null;
    if(atkDone==="w")live.turnNo++;
    return genLiveEvent();
  }
  var item=live.seq[live.seqIdx++];
  var defender=opp(live.attacker);
  if(item.kind==="live"){
    var ch2=item.prefix==="反應"?chooseReaction(S.board,defender,"normal",S.points)
      :chooseMove(S.board,defender,"normal",null,S.points);
    return ch2?{k:"m",c:defender,fr:ch2.move.fr,fc:ch2.move.fc,tr:ch2.move.tr,tc:ch2.move.tc,
        prefix:item.prefix,turn:live.turnNo}
      :{k:"skip",c:defender,prefix:item.prefix,turn:live.turnNo};
  }
  var color2=item.side==="atk"?live.attacker:defender;
  var m=(item.side==="atk"?live.queue:live.counter)[item.i];
  var battleRolls=[],bfi;
  for(bfi=0;bfi<4;bfi++)battleRolls.push(0.001+rand()*0.998);
  var adapted=adaptQueued(S.board,color2,m,{combatResults:battleRolls});
  if(adapted.combats&&adapted.combats.length){
    return {k:"combat",counter:item.side==="def",c:color2,step:item.i,
      prefix:item.prefix,combat:adapted.combats[0],combats:adapted.combats,
      move:adapted.move,note:adapted.note,turn:live.turnNo};
  }
  if(!adapted.ok){
    return {k:"fail",counter:item.side==="def",c:color2,step:item.i,
      fr:m.fr,fc:m.fc,tr:m.tr,tc:m.tc,reason:adapted.reason,turn:live.turnNo};
  }
  return {k:"m",c:color2,fr:adapted.move.fr,fc:adapted.move.fc,
    tr:adapted.move.tr,tc:adapted.move.tc,prefix:item.prefix,
    note:adapted.note,turn:live.turnNo};
}
function applySpecEvent(ev,done){
  if(ev.turn)S.turnNo=ev.turn;
  var matBefore=materialOf(S.board);
  spec.commentClass="";
  if(ev.k==="burst"){
    if(spec.burst){ /* settle previous burst costs first */
      S.points[spec.burst.attacker]=Math.max(0,S.points[spec.burst.attacker]-spec.burst.cost);
      S.points[opp(spec.burst.attacker)]=
        Math.max(0,S.points[opp(spec.burst.attacker)]-spec.burst.counterCost);
    }
    spec.bursts++;
    var n=ev.n||(ev.queue?ev.queue.length:0);
    spec.burst={attacker:ev.c,total:n,counterTotal:0,revealed:[],atkDone:0,counterDone:0,
      cost:ev.cost,counterCost:0};
    S.lastMove=null;
    logLine(colorName(ev.c)+" 發動大攻勢（秘密佈局，步數與目標保密）",true);
    spec.comment="⚔ "+colorName(ev.c)+"發動大攻勢！"+colorName(opp(ev.c))+
      "不知道幾步、打哪——要盲猜反應一步，還是大反擊？";
    spec.commentClass="burst";
    render();done();return;
  }
  if(ev.k==="counter"){
    spec.counters++;
    var cn=ev.n||(ev.queue?ev.queue.length:0);
    if(spec.burst){spec.burst.counterTotal=cn;spec.burst.counterCost=ev.cost;}
    logLine(colorName(ev.c)+" 大反擊！（秘密佈局，步數保密）",true);
    spec.comment="⚔⚔ "+colorName(ev.c)+"不退反進，宣告大反擊（首步免費、最多 "+RULES.counterMax+" 步）！雙方佈局鎖定、"+
      "互不知情，攻方先走攻1、再交替對打。";
    spec.commentClass="burst";
    render();done();return;
  }
  if(ev.k==="fail"){
    var flabel="✕ "+(ev.counter?"反":"攻")+(ev.step+1)+"失效";
    if(spec.burst){
      spec.burst.revealed.push(flabel+"（"+coord(ev.fr,ev.fc)+"→"+coord(ev.tr,ev.tc)+"）");
      if(ev.counter)spec.burst.counterDone++;else spec.burst.atkDone++;
    }
    logLine((ev.counter?"反":"攻")+(ev.step+1)+"失效："+ev.reason,true,ev,true);
    spec.comment="✕ "+(ev.counter?"反":"攻")+(ev.step+1)+"失效："+ev.reason+
      "，這步跳過。";
    spec.commentClass="hot";
    render();done();return;
  }
  if(ev.k==="combat"){
    var combats=ev.combats||[ev.combat];
    if(spec.burst){
      spec.burst.revealed.push(ev.prefix+" 擋路戰鬥"+
        combats.map(function(c){return c.success?"成功":"失敗";}).join("→"));
      if(ev.counter)spec.burst.counterDone++;else spec.burst.atkDone++;
    }
    spec.commentClass="hot";
    (function runSpecBattle(ci){
      var combat=combats[ci];
      spec.comment="🪙 "+ev.prefix+"擋路戰鬥"+(combats.length>1?"（第"+(ci+1)+"場）":"")+
        "（勝率"+(typeof combat.odds==="number"?combat.odds:
          combatOdds(combat.attacker.t,combat.blocker.t))+"%）："+
        (combat.success?"成功，吃掉擋路的"+NAMES[combat.blocker.t]+"繼續前進":
        "失敗，"+NAMES[combat.attacker.t]+"被吃掉");
      render();
      showCombatFlip(combat,function(){
        if(combat.success){
          var blk=S.board[idx(combat.blocker.r,combat.blocker.col)];
          if(blk&&blk.id===combat.blocker.id){
            S.board[idx(combat.blocker.r,combat.blocker.col)]=null;
            S.capturedBy[ev.c].push(blk.t);
          }
          if(ci+1<combats.length){later(function(){runSpecBattle(ci+1);},300);return;}
          doMove(ev.c,{fr:combat.encR,fc:combat.encC,tr:ev.move.tr,tc:ev.move.tc},ev.prefix,function(){
            if(combat.blocker.t==="k"&&S.phase!=="over"){
              S.winner=ev.c;S.winReason=colorName(ev.c)+"在擋路戰鬥中吃掉了國王";
              S.phase="over";render();
            }
            done();
          },ev.note);
        }else{
          var atk=S.board[idx(combat.encR,combat.encC)];
          if(atk&&atk.id===combat.attacker.id){
            S.board[idx(combat.encR,combat.encC)]=null;
            S.capturedBy[opp(ev.c)].push(atk.t);
          }
          logLine(ev.prefix+" "+(ev.c==="w"?"白":"黑")+NAMES[combat.attacker.t]+
            (ci?" 連贏"+ci+"場後":"")+"擋路戰鬥失敗，被"+NAMES[combat.blocker.t]+"吃掉",true,
            {fr:combat.attacker.r,fc:combat.attacker.col,
             tr:combat.blocker.r,tc:combat.blocker.col},true);
          if(combat.attacker.t==="k"){
            S.winner=opp(ev.c);S.winReason=colorName(opp(ev.c))+"在擋路戰鬥中吃掉了國王";
            S.phase="over";
          }
          render();done();
        }
      });
    })(0);
    return;
  }
  if(ev.k==="skip"){
    if(!ev.prefix)S.points[ev.c]=Math.min(RULES.pointCap,S.points[ev.c]+1);
    logLine((ev.prefix?ev.prefix+" ":"")+(ev.c==="w"?"白":"黑")+" 無棋可走，跳過",!!ev.prefix);
    spec.comment=colorName(ev.c)+"無棋可走，跳過"+(ev.prefix?ev.prefix:"這一回合")+"。";
    render();done();return;
  }
  if(ev.k==="end"){
    S.winner=ev.winner;spec.finished=true;
    S.winReason=ev.reason==="resign"?colorName(opp(ev.winner))+"子力崩盤認輸"
      :"步數上限，以子力判定";
    logLine(colorName(ev.winner)+" 獲勝（"+S.winReason+"）",true);
    spec.comment="🏆 "+colorName(ev.winner)+"獲勝——"+S.winReason+"。";
    spec.commentClass="hot";
    render();done();return;
  }
  /* move: animate through doMove (records log + gameHistory) */
  var piece=S.board[idx(ev.fr,ev.fc)], cap=S.board[idx(ev.tr,ev.tc)];
  var wasThreatened=piece&&piece.t!=="k"&&
    !!attackedSet(S.board,opp(ev.c))[idx(ev.fr,ev.fc)];
  var res=doMove(ev.c,ev,ev.prefix,done,ev.note||null);
  spec.plies++;
  if(!ev.prefix){
    if(spec.burst){
      S.points[spec.burst.attacker]=Math.max(0,S.points[spec.burst.attacker]-spec.burst.cost);
      S.points[opp(spec.burst.attacker)]=
        Math.max(0,S.points[opp(spec.burst.attacker)]-spec.burst.counterCost);
      spec.burst=null;
    }
    if(!res.winner)S.points[ev.c]=Math.min(RULES.pointCap,S.points[ev.c]+1);
  }
  if(ev.prefix&&spec.burst){
    if(ev.prefix.indexOf("攻")===0){spec.burst.revealed.push(S.log[S.log.length-1].text);spec.burst.atkDone++;}
    if(ev.prefix.indexOf("反")===0){spec.burst.revealed.push(S.log[S.log.length-1].text);
      if(/^反[0-9]/.test(ev.prefix))spec.burst.counterDone++;}
  }
  var label=S.log[S.log.length-1].text;
  var tags=[];
  if(ev.prefix==="反應")tags.push("盲猜反應"+(wasThreatened?"，救走被威脅的"+NAMES[piece.t]:""));
  if(ev.prefix==="回應")tags.push("回應移動");
  if(ev.prefix&&ev.prefix.indexOf("攻")===0)tags.push("大攻勢第"+ev.prefix.slice(1)+"步揭曉");
  if(ev.prefix&&/^反[0-9]/.test(ev.prefix))tags.push("大反擊第"+ev.prefix.slice(1)+"步揭曉");
  if(cap&&(cap.t==="q"||cap.t==="r"))tags.push("💥 大吃子！吃掉"+NAMES[cap.t]);
  else if(cap&&ev.prefix==="反應")tags.push("還反吃"+NAMES[cap.t]);
  if(res.promoted==="e")tags.push("兵過半場，變成精兵★（八方向走一格）");
  if(res.promoted==="q")tags.push("走到對方底線，變成后！");
  var matAfter=materialOf(S.board);
  var leadB=matBefore>80?1:matBefore<-80?-1:0, leadA=matAfter>80?1:matAfter<-80?-1:0;
  if(leadB&&leadA&&leadB!==leadA)tags.push("局勢逆轉，領先易手");
  if(res.winner){
    S.winner=res.winner;spec.finished=true;
    S.winReason=colorName(res.winner)+"吃掉了"+colorName(opp(res.winner))+"的國王";
    tags.push("🏆 吃掉國王，"+colorName(res.winner)+"獲勝！");
    spec.commentClass="hot";
  }else if(kingAttacked(S.board,opp(ev.c))){
    tags.push("⚠ "+colorName(opp(ev.c))+"國王被攻擊！");
    spec.commentClass="hot";
  }else if(tags.length&&(cap&&(cap.t==="q"||cap.t==="r")||res.promoted)){
    spec.commentClass="burst";
  }
  spec.comment=label+(tags.length?"——"+tags.join("；"):"");
  render();
}
function specNextText(){
  if(spec.finished)return "對局結束";
  if(spec.kind==="curated"){
    var ev=spec.events[spec.index];
    if(!ev)return "對局結束";
    if(ev.k==="burst")return colorName(ev.c)+"準備發動大攻勢…";
    if(ev.k==="counter")return colorName(ev.c)+"考慮大反擊…";
    if(ev.k==="fail")return "交替對打中…";
    if(ev.prefix==="反應")return colorName(ev.c)+"盲猜反應中…";
    if(ev.prefix==="回應")return colorName(ev.c)+"回應中…";
    if(ev.prefix)return "交替對打中…";
    return "輪到"+colorName(ev.c);
  }
  var live=spec.live;
  if(live.stage==="defenderDecide")return colorName(opp(live.attacker))+"考慮反應或大反擊…";
  if(live.stage==="seq")return "交替對打中…";
  return "輪到"+colorName(live.turnColor);
}

