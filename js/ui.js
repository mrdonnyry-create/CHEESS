/* ============================================================
   ui.js — 畫面渲染與控制
   棋盤渲染、狀態列、按鈕綁定、模式切換、存檔/複製棋譜/載入。
   全域 script（非 ES module）：載入順序見 index.html，勿任意調換。
   ============================================================ */
/* ---------- rendering ---------- */
var boardEl=document.getElementById("board");
var statusEl=document.getElementById("status");
var turnEl=document.getElementById("turninfo");
var queueEl=document.getElementById("queuebar");

function escHtml(t){
  return String(t).replace(/&/g,"&amp;").replace(/</g,"&lt;")
    .replace(/>/g,"&gt;").replace(/"/g,"&quot;");
}
function pips(n){
  var s="";
  for(var i=0;i<RULES.pointCap;i++)s+='<span class="'+(i<n?"":"off")+'">●</span>';
  return s;
}
function capturedHtml(list,colorClass){
  var order={q:0,r:1,b:2,n:3,e:4,p:5};
  return list.slice().sort(function(a,b){return order[a]-order[b];})
    .map(function(t){return '<span class="cappiece">'+
      pieceSvg(t,colorClass==="cw"?"w":"b")+"</span>";}).join("");
}
function viewSrc(){
  return (reviewIdx!==null&&gameHistory[reviewIdx])?gameHistory[reviewIdx]:S;
}
function materialDiff(src){
  var s=0;
  src.capturedBy.w.forEach(function(t){s+=VALUES[t];});
  src.capturedBy.b.forEach(function(t){s-=VALUES[t];});
  return Math.round(s/100);
}
function playerRow(color){
  var src=viewSrc();
  var isWhite=color==="w";
  var name=mode==="spec"?(isWhite?"白方 Bot":"黑方 Bot"):is2p()?(isWhite?"白方":"黑方"):(isWhite?"你（白）":"電腦（黑）");
  var caps=isWhite?capturedHtml(src.capturedBy.w,"cb"):capturedHtml(src.capturedBy.b,"cw");
  var diff=materialDiff(src);
  var diffTxt=isWhite?(diff>0?"+"+diff:""):(diff<0?"+"+(-diff):"");
  return '<span class="pname"><span class="dot '+color+'"></span>'+name+'</span>'+
    '<span class="captured">'+caps+'</span>'+
    (diffTxt?'<span class="matdiff">'+diffTxt+"</span>":"")+
    '<span class="points">指揮點 <b'+(RULES.pointCap>5?' style="letter-spacing:0"':"")+">"+
    pips(src.points[color])+"</b> "+src.points[color]+"/"+RULES.pointCap+"</span>";
}

function statusInfo(){
  if(reviewIdx!==null&&gameHistory[reviewIdx]){
    return {text:"回顧中 "+(reviewIdx+1)+"/"+gameHistory.length+"："+
      gameHistory[reviewIdx].notation+"（按「回到最新」繼續）",danger:false};
  }
  if(anim&&anim.label)return {text:anim.label,danger:false};
  if(mode==="spec"&&spec){
    if(spec.finished)return {text:"🏆 "+colorName(S.winner)+"獲勝・"+S.winReason,danger:false};
    var kdW=kingAttacked(S.board,"w"), kdB=kingAttacked(S.board,"b");
    if(kdW||kdB)return {text:"⚠ "+(kdW?"白方":"黑方")+"國王被攻擊！・"+specNextText(),danger:true};
    return {text:"觀戰中・"+specNextText(),danger:false};
  }
  if(S.phase==="cover"&&coverInfo)return {text:coverInfo.title,danger:false};
  if(S.phase==="over"){
    if(S.draw)return {text:"🤝 和棋・"+S.winReason,danger:false};
    if(is2p())return {text:"🏆 "+colorName(S.winner)+"獲勝・"+S.winReason,danger:false};
    return {text:(S.winner==="w"?"🏆 你贏了！":"你輸了")+" "+S.winReason,danger:S.winner!=="w"};
  }
  if(transientMsg)return {text:transientMsg,danger:false};
  var board=displayBoard();
  var whiteKD=kingAttacked(board,"w"), blackKD=kingAttacked(board,"b");
  switch(S.phase){
    case "planning":
      if(kingAttacked(board,activeColor()))return {text:"⚠ 佈局後國王被攻擊！對方可能直接吃王",danger:true};
      return {text:planQueue.length>=planLimit()
        ?"秘密佈局已排滿 "+planLimit()+" 步，按「確認發動」"
        :"秘密佈局中：已排 "+planQueue.length+"/"+RULES.maxQueue+
          " 步（點數可排 "+planLimit()+" 步），點棋子排下一步",danger:false};
    case "counterPlanning":
      if(kingAttacked(board,activeColor()))return {text:"⚠ 反擊佈局後國王被攻擊！小心被直接吃王",danger:true};
      return {text:planQueue.length>=planLimit()
        ?"大反擊已排滿 "+planLimit()+" 步（耗 "+planCost(planQueue.length)+" 點），按「確認大反擊」"
        :"大反擊佈局中：已排 "+planQueue.length+"/"+planLimit()+
          " 步・耗 "+planCost(planQueue.length)+" 點（"+counterCostDesc()+"；攻1先落地）",danger:false};
    case "counterChoice":
      return {text:is2p()?"⚠ "+colorName(S.burst.attacker)+"大攻勢！"+colorName(defenderColor())+"選反應一步或大反擊"
        :"⚠ 電腦大攻勢！選反應一步或大反擊",danger:true};
    case "playerReaction":
      return {text:is2p()?"⚠ "+colorName(defenderColor())+"先做一個反應移動":"⚠ 先做一個反應移動",danger:true};
    case "playerResponse":
      return {text:"做一個回應移動",danger:whiteKD};
    case "aiDecide":
      return {text:"電腦思考要反應還是大反擊"+(difficulty==="hard"?"（困難）":"")+"…",danger:false};
    case "aiReaction":
      return {text:"電腦盲猜反應中"+(difficulty==="hard"?"（困難）":"")+"…",danger:false};
    case "aiResponse":
      return {text:"電腦回應中…",danger:false};
    case "executing":
      return {text:S.burst&&S.burst.counter?"交替對打中…":"大攻勢執行中…",danger:false};
    case "onlineWait":
      return {text:burstBanner||"已秘密鎖定，等對方應對…",danger:false};
    case "computer": case "ending":
      if(blackKD&&S.phase==="ending")return {text:"黑王被攻擊！電腦要救王了",danger:false};
      return {text:"電腦思考中"+(difficulty==="hard"?"（困難，約 1 秒）":"")+"…",danger:false};
    default:
      if(is2p()){
        var cur=S.turnColor;
        if(kingAttacked(board,cur))
          return {text:"⚠ "+colorName(cur)+"國王被攻擊！快救王，不然下一手就被吃掉",danger:true};
        if(lastEventMsg)return {text:lastEventMsg+" — 輪到"+colorName(cur),danger:true};
        if(kingAttacked(board,opp(cur)))
          return {text:colorName(opp(cur))+"國王被攻擊！輪到"+colorName(cur),danger:false};
        if(!genMoves(S.board,cur,null).length)
          return {text:colorName(cur)+"無棋可走，按「跳過回合」",danger:false};
        return {text:"輪到"+colorName(cur)+" — 點棋子"+(S.points[cur]>=2?"或發動大攻勢":""),danger:false};
      }
      if(whiteKD)return {text:"⚠ 國王被攻擊！快救王，不然下一手就被吃掉",danger:true};
      if(lastEventMsg)return {text:lastEventMsg+" — 你的回合",danger:true};
      if(blackKD)return {text:"黑王被攻擊！",danger:false};
      if(!genMoves(S.board,"w",null).length)return {text:"你無棋可走，按「跳過回合」",danger:false};
      return {text:"你的回合 — 點棋子"+(S.points.w>=2?"或發動大攻勢":""),danger:false};
  }
}

function queueChips(queue,results,currentPrefix,sideLabel){
  return queue.map(function(m,i){
    var cls=results[i]==="done"?" done":(results[i]==="fail"?" fail":
      (currentPrefix===sideLabel+(i+1)?" now":""));
    var mark=results[i]==="done"?"✓ ":(results[i]==="fail"?"✕ ":"");
    return '<span class="qstep'+cls+'">'+mark+sideLabel+(i+1)+
      (m.label?". "+escHtml(m.label):"")+"</span>";
  }).join("");
}
function queueBarHtml(){
  if(reviewIdx!==null)return null;
  if(mode==="spec"&&spec&&spec.burst){
    var b=spec.burst, chips=b.revealed.map(function(x){
      return '<span class="qstep '+(x.indexOf("✕")===0?"fail":"done")+'">'+escHtml(x)+"</span>";
    }).join("");
    /* no "more steps" chip: total step counts stay secret */
    return "<b>"+colorName(b.attacker)+"大攻勢</b>"+
      (b.counterTotal?"・"+colorName(opp(b.attacker))+"大反擊":"")+
      "（雙方佈局保密，執行才揭曉）<br>"+chips;
  }
  if(isPlanning()){
    var counter=S.phase==="counterPlanning";
    var cost=planCost(planQueue.length);
    var steps=planQueue.length
      ?planQueue.map(function(m,i){
          return '<span class="qstep">'+(counter?"反":"攻")+(i+1)+". "+escHtml(m.label)+"</span>";
        }).join("")
      :"點一隻棋子，再點目標格，排第 1 步";
    return "<b>"+(is2p()?colorName(activeColor()):"")+(counter?"大反擊佈局":"秘密佈局")+"</b>（對方不知道排什麼；同隻最多動 "+RULES.pieceMax+" 次；紫圈＝預定吃回：可排到自己棋子的格子，對方先吃掉它就吃回來，沒吃則該步失效）<br>"+
      steps+"<br>已排 "+planQueue.length+"/"+(counter?planLimit():RULES.maxQueue)+" 步，確認後耗 "+cost+
      " 點（"+(is2p()?colorName(activeColor()):"你")+"有 "+S.points[activeColor()]+" 點）。"+
      (counter
        ?"大反擊"+counterCostDesc()+"（大攻勢最多 5 步，反擊最多 "+RULES.counterMax+" 步）。排好按「確認大反擊」：攻方先走攻1，再交替反1、攻2、反2…你排的步數不公開。"
        :"大攻勢"+costDesc()+"。排好 2–"+RULES.maxQueue+" 步後按「確認發動」；守方若大反擊，也是你的攻1先落地。");
  }
  if(S.phase==="cover")return null; /* secrecy: nothing behind the cover */
  if(S.burst){
    var bb=S.burst, html=burstBanner||"";
    if(is2p()){
      /* both queues stay secret: only executed-step counts, never labels */
      var adone=bb.results.filter(function(x){return x;}).length;
      var cdone2=bb.counterResults.filter(function(x){return x;}).length;
      html+=(html?"<br>":"")+colorName(bb.attacker)+"大攻勢（步數與目標保密）已執行 "+adone+" 步";
      if(bb.counter)html+="<br>"+colorName(opp(bb.attacker))+"大反擊（步數保密）已執行 "+cdone2+" 步";
      return html;
    }
    if(bb.attacker==="w"){
      html+="<br>"+queueChips(bb.queue,bb.results,bb.currentPrefix,"攻");
      if(bb.counter){
        var cdone=bb.counterResults.filter(function(x){return x;}).length;
        html+="<br>電腦大反擊（總步數保密）：已執行 "+cdone+" 步";
      }
    }else{
      var done=bb.results.filter(function(x){return x;}).length;
      html+="<br>電腦的攻勢佈局保密中（總步數不公開），已執行 "+done+" 步";
      if(bb.counter)html+="<br>你的大反擊："+
        queueChips(bb.counter,bb.counterResults,bb.currentPrefix,"反");
    }
    return html;
  }
  return null;
}

function arrowSvg(m,color,width,markerId,dash){
  var fl=effFlip();
  var fx=(fl?N-1-m.fc:m.fc)+0.5, fy=(fl?N-1-m.fr:m.fr)+0.5;
  var tx=(fl?N-1-m.tc:m.tc)+0.5, ty=(fl?N-1-m.tr:m.tr)+0.5;
  var dx=tx-fx,dy=ty-fy,len=Math.sqrt(dx*dx+dy*dy)||1;
  var sx=fx+dx/len*0.3, sy=fy+dy/len*0.3;
  var ex=tx-dx/len*0.34, ey=ty-dy/len*0.34;
  return '<defs><marker id="'+markerId+'" markerWidth="4" markerHeight="4" refX="2" refY="2" orient="auto">'+
    '<path d="M0,0 L4,2 L0,4 z" fill="'+color+'"/></marker></defs>'+
    '<line x1="'+sx+'" y1="'+sy+'" x2="'+ex+'" y2="'+ey+'" stroke="'+color+
    '" stroke-width="'+width+'" stroke-linecap="round"'+
    (dash?' stroke-dasharray="0.22 0.16"':"")+' marker-end="url(#'+markerId+')"/>';
}
function render(){
  var info=statusInfo();
  statusEl.textContent=info.text;
  statusEl.className=info.danger?"danger":"";
  turnEl.textContent="第 "+viewSrc().turnNo+" 回合・"+(mode==="spec"?"觀戰":mode==="online"?"線上對戰":is2p()?"同機雙人":difficultyName(difficulty));

  var flip=effFlip(), act=activeColor();
  document.getElementById("row-top").innerHTML=playerRow(flip?"w":"b");
  document.getElementById("row-bottom").innerHTML=playerRow(flip?"b":"w");

  var board=displayBoard();
  var reviewing=reviewIdx!==null;
  var canMove=!reviewing&&!anim&&(playerToMove()||isPlanning());
  var threatSet=(assistThreat&&mode!=="spec"&&!reviewing)?attackedSet(board,opp(act)):null;
  var whiteKD=kingAttacked(board,"w"), blackKD=kingAttacked(board,"b");
  var moveTargets={};
  if(selected&&!reviewing)selectedMoves.forEach(function(m){moveTargets[idx(m.tr,m.tc)]=m;});
  var qDest={};
  if(isPlanning()&&!reviewing){
    planQueue.forEach(function(m,i){
      var k=idx(m.tr,m.tc);
      qDest[k]=(qDest[k]?qDest[k]+",":"")+(i+1);
    });
  }
  var lastM=displayLastMove();

  var html="";
  for(var dr=0;dr<N;dr++)for(var dc=0;dc<N;dc++){
    var r=flip?N-1-dr:dr, c=flip?N-1-dc:dc;
    var p=board[idx(r,c)];
    var cls="sq "+(((r+c)%2===0)?"l":"d");
    if(lastM&&((lastM.fr===r&&lastM.fc===c)||(lastM.tr===r&&lastM.tc===c)))cls+=" last";
    if(selected&&!reviewing&&selected.r===r&&selected.c===c)cls+=" sel";
    if(hintMove&&!reviewing&&hintMove.fr===r&&hintMove.fc===c)cls+=" hintfrom";
    if(hintMove&&!reviewing&&hintMove.tr===r&&hintMove.tc===c)cls+=" hintto";
    if(p&&p.t==="k"&&((p.c==="w"&&whiteKD)||(p.c==="b"&&blackKD)))cls+=" kingdanger";
    var inner="";
    if(dc===0)inner+='<span class="coord">'+(N-r)+"</span>";
    else if(dr===N-1)inner+='<span class="coord">'+"abcdefghij"[c]+"</span>";
    if(p){
      var hideDest=anim&&anim.tr===r&&anim.tc===c&&reviewIdx===null;
      inner+=pieceHtml(p.t,p.c,hideDest);
    }
    if(assistDots&&moveTargets[idx(r,c)]){
      inner+=p?(moveTargets[idx(r,c)].cond?'<span class="condring"></span>':'<span class="capring"></span>'):'<span class="movedot"></span>';
    }
    if(threatSet&&p&&p.c===act&&p.t!=="k"&&threatSet[idx(r,c)]&&canMove){
      inner+='<span class="threat">!</span>';
    }
    if(qDest[idx(r,c)])inner+='<span class="qnum">'+qDest[idx(r,c)]+"</span>";
    var label=coord(r,c)+(p?" "+(p.c==="w"?"白":"黑")+NAMES[p.t]:"");
    var interactive=canMove&&((p&&p.c===act)||!!moveTargets[idx(r,c)]);
    if(interactive){
      html+='<button type="button" class="'+cls+'" data-r="'+r+'" data-c="'+c+'" aria-label="'+label+'">'+inner+"</button>";
    }else{
      html+='<div class="'+cls+'" data-r="'+r+'" data-c="'+c+'" aria-label="'+label+'">'+inner+"</div>";
    }
  }
  boardEl.innerHTML=html;

  /* persistent last-move arrow (+ hint arrow on top) */
  var arrow=document.getElementById("arrow");
  var svg="";
  if(lastM&&!(lastM.fr===lastM.tr&&lastM.fc===lastM.tc)){
    var failArrow=reviewing&&gameHistory[reviewIdx]&&gameHistory[reviewIdx].arrowFail;
    svg+=arrowSvg(lastM,failArrow?"rgba(192,57,43,.85)":"rgba(217,154,43,.8)",
      0.15,"ah-last",failArrow);
  }
  if(hintMove&&!reviewing)svg+=arrowSvg(hintMove,"rgba(23,126,112,.9)",0.17,"ah-hint",false);
  arrow.innerHTML=svg;

  var go=document.getElementById("gameover");
  if(anim||reviewing){
    go.className="overlay";
  }else if(mode==="spec"&&spec&&spec.finished){
    go.className="overlay show";
    document.getElementById("go-title").textContent="🏆 "+colorName(S.winner)+"獲勝";
    document.getElementById("go-sub").textContent=S.winReason+"・共 "+spec.plies+" 步";
    document.getElementById("again").textContent="↺ 重播這一局";
  }else if(S.phase==="over"){
    go.className="overlay show";
    document.getElementById("go-title").textContent=S.draw?"🤝 和棋"
      :is2p()?"🏆 "+colorName(S.winner)+"獲勝":(S.winner==="w"?"🏆 你贏了！":"你輸了");
    document.getElementById("go-sub").textContent=S.winReason+"・共 "+S.turnNo+" 回合";
    document.getElementById("again").textContent=is2p()?"再來一局（雙人）":"再來一局";
  }else go.className="overlay";

  var qhtml=queueBarHtml();
  if(qhtml){queueEl.innerHTML=qhtml;queueEl.className="show";}
  else{queueEl.innerHTML="";queueEl.className="";}

  /* counter-burst choice prompt */
  var cbar=document.getElementById("counterbar");
  if(S.phase==="counterChoice"&&!reviewing){
    cbar.className="show";
    var defC=defenderColor();
    document.getElementById("counter-title").textContent=is2p()
      ?"⚔ "+colorName(S.burst.attacker)+"發動大攻勢！"+colorName(defC)+"要怎麼應對？"
      :"⚔ 電腦發動大攻勢！你要怎麼應對？";
    document.getElementById("counter-desc").textContent=
      "反應一步：免費盲猜移動，守方先走，之後攻方整套連續執行、不能再插手。"+
      "大反擊：需 ≥1 點（"+(is2p()?colorName(defC):"你")+"有 "+S.points[defC]+" 點），秘密排 1–"+maxCounterLen(S.points[defC])+" 步（上限 "+RULES.counterMax+" 步；"+counterCostDesc()+"），"+
      "雙方鎖定後攻方先走攻1、再交替反1、攻2、反2…（步數較少時空缺跳過）。兩邊都不知道對方排幾步、打哪。";
    var cb=document.getElementById("btn-counter-burst");
    cb.disabled=S.points[defC]<1||!!anim;
    cb.textContent=S.points[defC]<1
      ?"大反擊（每步 1 點，只有 "+S.points[defC]+" 點）"
      :"大反擊（秘密排 1–"+maxCounterLen(S.points[defC])+" 步，每步 1 點）";
    document.getElementById("btn-counter-react").disabled=!!anim;
  }else cbar.className="";

  /* review bar */
  var curIdx=reviewing?reviewIdx:gameHistory.length-1;
  var rinfo=document.getElementById("review-info");
  if(reviewing){
    rinfo.textContent="回顧中 "+(curIdx+1)+"/"+gameHistory.length+"・"+gameHistory[curIdx].notation;
    rinfo.className="reviewing";
  }else{
    rinfo.textContent=gameHistory.length>1
      ?"最新・"+gameHistory[gameHistory.length-1].notation:"最新局面";
    rinfo.className="";
  }
  document.getElementById("btn-review-prev").disabled=curIdx<=0||!!anim;
  document.getElementById("btn-review-next").disabled=!reviewing||!!anim;
  document.getElementById("btn-review-latest").disabled=!reviewing||!!anim;

  if(mode==="spec"&&spec){
    document.getElementById("spec-title").textContent=
      spec.kind==="curated"?"⭐ 精選對局":"🎲 隨機對局";
    document.getElementById("spec-progress").textContent=spec.kind==="curated"
      ?("seed "+spec.seed+"・第 "+spec.plies+"/"+(CURATED.stats.plies||"?")+
        " 步・大攻勢 "+spec.bursts+" 次・大反擊 "+spec.counters+" 次")
      :("seed "+spec.seed+"・第 "+spec.plies+" 步・大攻勢 "+spec.bursts+
        " 次・大反擊 "+spec.counters+" 次");
    var sc=document.getElementById("spec-comment");
    sc.textContent=spec.comment;
    sc.className=spec.commentClass||"";
    document.getElementById("btn-spec-play").textContent=
      spec.finished?"↺ 重播":(spec.playing?"⏸ 暫停":"▶ 播放");
    document.getElementById("btn-spec-step").disabled=spec.finished||!!anim;
    Array.prototype.forEach.call(document.getElementById("seg-speed").children,function(x){
      x.className=x.dataset.speed===spec.speed?"on":"";
    });
    document.getElementById("spec-progressfill").style.width=spec.kind==="curated"
      ?Math.round(spec.index/Math.max(1,spec.events.length)*100)+"%"
      :Math.min(100,Math.round(spec.plies/80*100))+"%";
  }

  /* controls */
  var burstBtn=document.getElementById("btn-burst");
  var endBtn=document.getElementById("btn-end");
  var undoBtn=document.getElementById("btn-undo");
  var clearBtn=document.getElementById("btn-clear-plan");
  if(clearBtn){
    clearBtn.style.display=isPlanning()?"":"none";
    clearBtn.disabled=reviewing||!planQueue.length;
  }
  var turnC=is2p()?S.turnColor:"w";
  var noMoves=S.phase==="player"&&!genMoves(S.board,turnC,null).length;
  if(isPlanning()){
    var counter=S.phase==="counterPlanning";
    burstBtn.disabled=!!anim||reviewing||planQueue.length<(counter?1:2);
    burstBtn.className="btn active";
    burstBtn.textContent=(counter?"確認反擊":"確認攻勢")+"・不可反悔"+
      "（耗 "+planCost(planQueue.length)+" 點）";
    endBtn.disabled=reviewing||!planQueue.length;
    endBtn.textContent="刪除上一步";
    undoBtn.disabled=reviewing;
    undoBtn.textContent=counter?"取消反擊佈局":"取消佈局";
  }else{
    burstBtn.disabled=!!anim||reviewing||!(S.phase==="player"&&S.points[turnC]>=2);
    burstBtn.className="btn primary";
    burstBtn.textContent="大攻勢（"+S.points[turnC]+" 點）";
    endBtn.disabled=!!anim||reviewing||!noMoves;
    endBtn.textContent=noMoves?"跳過回合":"結束回合";
    if(S.phase==="playerReaction"){
      undoBtn.disabled=!!anim||reviewing;
      undoBtn.textContent="回到應對選擇";
    }else{
      undoBtn.disabled=!!anim||reviewing||
        !((S.phase==="player"&&undoStack.length>=2)||
          (S.phase==="over"&&undoStack.length>=1));
      undoBtn.textContent=is2p()&&undoArmed?"同意悔棋？":"悔棋";
    }
  }
  document.getElementById("btn-hint").disabled=
    !!anim||reviewing||!assistHint||!(playerToMove()||isPlanning());
  document.getElementById("btn-hint").textContent=
    assistHint?"提示":"提示關";
  var auxBtn=document.getElementById("btn-aux");
  if(is2p()&&isPlanning()){
    auxBtn.textContent="🙈 遮蔽畫面";auxBtn.disabled=!!anim||reviewing;
  }else if(is2p()){
    auxBtn.textContent="🤝 提和";
    auxBtn.disabled=!!anim||reviewing||S.phase!=="player";
  }else{
    auxBtn.textContent="▶ 電腦對打";auxBtn.disabled=!!anim;
  }
  Array.prototype.forEach.call(document.getElementById("seg-mode").children,function(x){
    x.className=x.dataset.mode===mode?"on":"";});
  document.getElementById("btn-resign").textContent=resignArmed?"確定認輸？":
    (is2p()&&S.phase!=="over"?colorName(act)+"認輸":"認輸");
  document.getElementById("btn-restart").textContent=
    restartArmed?"確定重開？":"重開";
  var goUndo=document.getElementById("go-undo");
  goUndo.style.display=
    (mode!=="spec"&&S.phase==="over"&&undoStack.length>=1)?"block":"none";
  goUndo.textContent=is2p()
    ?(undoArmed?"對方同意？再點一次悔棋":"雙方同意悔棋，回到上一回合")
    :"悔棋，回到上一回合";
  /* secrecy / handoff cover */
  var coverEl=document.getElementById("cover");
  if(S.phase==="cover"&&coverInfo){
    coverEl.className="show";
    document.getElementById("cover-dot").className="cdot "+(coverInfo.perspective||"w");
    document.getElementById("cover-title").textContent=coverInfo.title;
    document.getElementById("cover-sub").textContent=coverInfo.sub;
    document.getElementById("cover-primary").textContent=coverInfo.primary;
    var covSec=document.getElementById("cover-secondary");
    covSec.textContent=coverInfo.secondary||"";
    covSec.className="btn"+(coverInfo.secondary?" show":"");
  }else coverEl.className="";
  var saveOk=canSave();
  document.getElementById("btn-save").disabled=!saveOk;
  document.getElementById("btn-copy-code").disabled=!saveOk;
  document.getElementById("btn-load").disabled=!!anim;

  /* move list is post-game review only; during live battle don't
     rebuild/scroll it (review.js owns the list when it's visible) */
  if(mode==="spec"||S.phase==="over"){
    document.getElementById("log-last").textContent=
      S.log.length?("最近："+S.log[S.log.length-1].text):"尚未開始";
  }
}

/* ---------- interaction ---------- */
/* tap board during animation = fast-forward */
document.getElementById("boardwrap").addEventListener("click",function(ev){
  if(anim){ev.stopPropagation();ev.preventDefault();skipAnim();}
},true);
boardEl.addEventListener("click",function(ev){
  var btn=ev.target.closest(".sq");
  if(!btn||anim||reviewIdx!==null)return;
  var planning=isPlanning();
  if(!planning&&!playerToMove())return;
  var r=+btn.dataset.r, c=+btn.dataset.c;
  var board=displayBoard();
  var p=board[idx(r,c)];
  transientMsg=null;resignArmed=false;undoArmed=false;

  if(selected){
    var m=null;
    selectedMoves.forEach(function(x){if(x.tr===r&&x.tc===c)m=x;});
    if(m){
      var context=planning?"planning":(S.phase==="player"?"normal":"defender");
      commitPlayerMove(m,context,activeColor());
      return;
    }
  }
  if(p&&p.c===activeColor()){
    if(planning&&planQueue.length>=planLimit()){
      transientMsg="已排滿 "+planLimit()+" 步（"+
        (S.phase==="counterPlanning"&&S.points[activeColor()]>RULES.counterMax
          ?"大反擊上限 "+RULES.counterMax+" 步":"點數上限")+
        "），按確認或撤一步重排";
      render();return;
    }
    var counts=planning?planCounts():{};
    if(planning&&(counts[p.id]||0)>=RULES.pieceMax){
      transientMsg="這隻在佈局裡已經動 "+RULES.pieceMax+" 次了，換一隻";
      render();return;
    }
    if(selected&&selected.r===r&&selected.c===c){
      selected=null;selectedMoves=[];
    }else{
      selected={r:r,c:c};
      var exclude=planning?planExclude():null;
      selectedMoves=(planning?genPlanMoves(board,activeColor(),exclude)
        :genMoves(board,activeColor(),exclude)).filter(function(x){return x.fr===r&&x.fc===c;});
      if(!selectedMoves.length)transientMsg=NAMES[p.t]+"現在無處可走";
      else if(planning&&selectedMoves.some(function(x){return x.cond;}))
        transientMsg="紫圈格是自己棋子：點它排「預定吃回」（對方先吃掉它，你就吃回來；沒吃該步失效）";
    }
    render();return;
  }
  selected=null;selectedMoves=[];
  render();
});

/* review previous moves */
function setReview(i){
  if(anim)return;
  if(i===null||i>=gameHistory.length-1){
    reviewIdx=null;
  }else{
    reviewIdx=Math.max(0,i);
    if(mode==="spec"&&spec&&spec.playing){
      spec.playing=false;
      if(spec.timer)clearTimeout(spec.timer);
    }
  }
  selected=null;selectedMoves=[];hintMove=null;
  render();
}
document.getElementById("btn-review-prev").addEventListener("click",function(){
  var cur=reviewIdx!==null?reviewIdx:gameHistory.length-1;
  if(cur>0)setReview(cur-1);
});
document.getElementById("btn-review-next").addEventListener("click",function(){
  if(reviewIdx!==null)setReview(reviewIdx+1);
});
document.getElementById("btn-review-latest").addEventListener("click",function(){
  setReview(null);
});

/* counter-burst choice */
document.getElementById("btn-counter-react").addEventListener("click",function(){
  if(!anim)playerChooseReact();
});
document.getElementById("btn-counter-burst").addEventListener("click",function(){
  if(!anim)playerChooseCounter();
});

document.getElementById("btn-burst").addEventListener("click",function(){
  if(anim||reviewIdx!==null)return;
  if(isPlanning())confirmPlanning();
  else startPlanning();
});
document.getElementById("btn-clear-plan").addEventListener("click",function(){
  if(reviewIdx!==null)return;
  if(isPlanning()){cancelAnim();clearPlanQueue();}
});
document.getElementById("btn-end").addEventListener("click",function(){
  if(reviewIdx!==null)return;
  if(isPlanning()){cancelAnim();undoPlanStep();return;}
  if(anim)return;
  var turnC=is2p()?S.turnColor:"w";
  if(S.phase==="player"&&!genMoves(S.board,turnC,null).length){
    logLine((turnC==="w"?"白":"黑")+" 無棋可走，跳過",false);
    S.points[turnC]=Math.min(RULES.pointCap,S.points[turnC]+1);
    selected=null;selectedMoves=[];undoArmed=false;
    if(is2p()){
      if(turnC==="b")S.turnNo++;
      S.turnColor=opp(turnC);S.phase="player";
      undoStack.push(snapshot());
      if(handoffCover)showCover(turnCoverInfo());else render();
      return;
    }
    S.phase="ending";
    render();
    later(computerTurn,320);
  }
});
document.getElementById("btn-hint").addEventListener("click",function(){
  if(anim||reviewIdx!==null)return;
  var planning=isPlanning();
  if(!planning&&!playerToMove())return;
  if(planning&&planQueue.length>=planLimit()){
    transientMsg="已排滿 "+planLimit()+" 步，按確認";
    render();return;
  }
  if(!assistHint){transientMsg="提示輔助已關閉（下方「提示輔助」可開啟）";render();return;}
  var board=displayBoard(), act=activeColor();
  var exclude=planning?planExclude():null;
  var choice=(S.phase==="playerReaction")
    ?chooseReaction(board,act,"normal",S.points)
    :chooseMove(board,act,"normal",exclude,S.points);
  if(!choice){transientMsg="沒有合法走法了";render();return;}
  hintMove=choice.move;
  selected={r:choice.move.fr,c:choice.move.fc};
  selectedMoves=(planning?genPlanMoves(board,act,exclude)
    :genMoves(board,act,exclude)).filter(function(x){
    return x.fr===choice.move.fr&&x.fc===choice.move.fc;
  });
  var p=board[idx(choice.move.fr,choice.move.fc)];
  var q=board[idx(choice.move.tr,choice.move.tc)];
  transientMsg="提示："+NAMES[p.t]+" "+coord(choice.move.fr,choice.move.fc)+"→"+
    coord(choice.move.tr,choice.move.tc)+(q?" 吃"+NAMES[q.t]:"")+"（點綠框格確認）";
  render();
});
function doUndo(){
if(S.phase==="cover")return;
if(isPlanning()){cancelAnim();cancelPlanning();return;}
if(anim)return;
if(S.phase==="playerReaction"&&S.burst){
  /* regret choosing reaction before actually moving: back to choice */
  S.burst.seq=null;S.phase="counterChoice";
  selected=null;selectedMoves=[];hintMove=null;
  burstBanner="對方發動大攻勢！你不知道它排幾步、打哪，先盲選應對方式：";
  transientMsg="已回到應對選擇";
  render();return;
}
if(is2p()&&!undoArmed){
if(!((S.phase==="player"&&undoStack.length>=2)||
(S.phase==="over"&&undoStack.length>=1)))return;
undoArmed=true;
transientMsg="悔棋需要雙方同意：請對方再按一次「同意悔棋」";
render();return;
}
undoArmed=false;
  if(S.phase==="over"&&undoStack.length>=1){
    /* top snapshot = start of the final turn; restore without popping
       so a further undo steps back another round */
    gameToken++;
    cancelAnim();
 restore(undoStack[undoStack.length-1]);
transientMsg=is2p()?"已悔棋，回到上一回合，輪到"+colorName(S.turnColor)
:"已悔棋，回到上一回合，換你下";
render();
return;
  }
  if(reviewIdx!==null||S.phase!=="player"||undoStack.length<2)return;
  gameToken++;
  undoStack.pop();
 restore(undoStack[undoStack.length-1]);
transientMsg=is2p()?"已悔棋，回到上一回合，輪到"+colorName(S.turnColor)
:"已悔棋，回到你的回合";
  render();
}
document.getElementById("btn-undo").addEventListener("click",doUndo);
document.getElementById("go-undo").addEventListener("click",doUndo);
document.getElementById("btn-restart").addEventListener("click",function(){
  if(anim)return;
  if(S.log.length&&S.phase!=="over"&&!restartArmed){
    restartArmed=true;
    transientMsg="確定要重開嗎？目前這局會消失（可先複製棋譜或存檔）";
    render();return;
  }
  startGame();
});
document.getElementById("again").addEventListener("click",function(){
  if(mode==="spec"&&spec)startSpectator(spec.kind,spec.seed);
  else startGame();
});
function switchMode(m){
if(m===mode)return;
if(S.log.length&&S.phase!=="over"&&modeArmed!==m){
modeArmed=m;
transientMsg="切換模式會開始新局，目前這局會消失（可先存檔）。確定就再點一次「"+
(m==="2p"?"同機雙人":"對電腦")+"」";
render();return;
}
modeArmed=null;
if(spec&&spec.timer)clearTimeout(spec.timer);
spec=null;_rng=Math.random;
document.body.classList.remove("spec");
mode=m;
startGame();
transientMsg=m==="2p"
?"同機雙人：白方先行，兩人輪流操作；秘密佈局確認後會遮罩交給對方"
:"對電腦模式：你執白，選難度開打";
render();
}
document.getElementById("seg-mode").addEventListener("click",function(ev){
var b=ev.target.closest("button[data-mode]");
if(b&&!anim)switchMode(b.dataset.mode);
});
document.getElementById("cover-primary").addEventListener("click",coverPrimary);
document.getElementById("cover-secondary").addEventListener("click",coverSecondary);
document.getElementById("btn-aux").addEventListener("click",function(){
if(anim)return;
if(is2p()&&isPlanning()){
/* panic-hide a secret plan; only the planner resumes it */
var who=activeColor(), resume=S.phase;
showCover({kind:"resumePlanning",resumePhase:resume,perspective:who,
title:"已遮蔽，請交給"+colorName(who),
sub:"秘密佈局已遮住，步數與目標不公開。"+colorName(who)+"準備好再點下方按鈕繼續佈局。",
primary:"我是"+colorName(who)+"，繼續佈局"});
return;
}
if(is2p()){
if(S.phase!=="player"||reviewIdx!==null)return;
var offerer=S.turnColor;
showCover({kind:"drawShow",perspective:opp(offerer),offerer:offerer,
title:colorName(offerer)+"提和，請交給"+colorName(opp(offerer)),
sub:colorName(opp(offerer))+"準備好再點下方按鈕，決定接受和棋或拒絕繼續。",
primary:"我是"+colorName(opp(offerer))+"，查看提和"});
return;
}
if(S.log.length&&S.phase!=="over"&&modeArmed!=="spec"){
modeArmed="spec";
transientMsg="進觀戰會離開目前這局（可先存檔）。確定就再按一次「電腦對打」";
render();return;
}
modeArmed=null;
startSpectator("curated");
});
document.getElementById("btn-spec-play").addEventListener("click",function(){
  if(!spec)return;
  if(spec.finished){startSpectator(spec.kind,spec.seed);return;}
  if(reviewIdx!==null)setReview(null);
  spec.playing=!spec.playing;
  render();specSchedule();
});
document.getElementById("btn-spec-step").addEventListener("click",function(){
  if(!spec||spec.finished||anim)return;
  if(reviewIdx!==null)setReview(null);
  spec.playing=false;
  if(spec.timer)clearTimeout(spec.timer);
  specAdvance();
});
document.getElementById("seg-speed").addEventListener("click",function(ev){
  var b=ev.target.closest("button[data-speed]");
  if(!b||!spec)return;
  spec.speed=b.dataset.speed;
  Array.prototype.forEach.call(this.children,function(x){
    x.className=x.dataset.speed===spec.speed?"on":"";
  });
  specSchedule();
});
document.getElementById("btn-spec-restart").addEventListener("click",function(){
  if(spec)startSpectator(spec.kind,spec.seed);
});
document.getElementById("btn-spec-new").addEventListener("click",function(){
  startSpectator("live",(Date.now()+Math.floor(Math.random()*100000))%100000000);
});
document.getElementById("btn-spec-curated").addEventListener("click",function(){
  startSpectator("curated");
});
document.getElementById("btn-spec-exit").addEventListener("click",exitSpectator);
document.getElementById("btn-resign").addEventListener("click",function(){
if(S.phase==="over"||S.phase==="cover"||anim)return;
if(!resignArmed){resignArmed=true;render();return;}
gameToken++;
cancelAnim();
var loser=is2p()?activeColor():"w";
S.winner=opp(loser);
S.winReason=is2p()?colorName(loser)+"認輸":"你認輸了";
S.phase="over";S.burst=null;resignArmed=false;coverInfo=null;S.planColor=null;
planBoard=null;planQueue=[];
logLine((loser==="w"?"白":"黑")+" 認輸",true);
render();
});
document.getElementById("btn-flip").addEventListener("click",function(){
if(is2p()&&autoFlip){
flipped=!effFlip();autoFlip=false;syncToggles();
transientMsg="已手動翻轉，自動翻轉關閉（下方可再開啟）";
}else flipped=!flipped;
render();
});
document.getElementById("btn-rules").addEventListener("click",function(){
  document.getElementById("rules").classList.toggle("show");
});
document.getElementById("seg-diff").addEventListener("click",function(ev){
  var b=ev.target.closest("button[data-diff]");
  if(!b)return;
  difficulty=b.dataset.diff;
  Array.prototype.forEach.call(this.children,function(x){
    x.className=x.dataset.diff===difficulty?"on":"";
  });
  transientMsg="電腦難度："+difficultyName(difficulty);
  render();
});
function bindToggle(id,get,set){
  document.getElementById(id).addEventListener("click",function(){
    set(!get());
    syncToggle(this.id,get());
    this.setAttribute("aria-pressed",get()?"true":"false");
    render();
  });
}
bindToggle("tgl-dots",function(){return assistDots;},function(v){assistDots=v;});
bindToggle("tgl-threat",function(){return assistThreat;},function(v){assistThreat=v;});
bindToggle("tgl-hint",function(){return assistHint;},function(v){assistHint=v;
transientMsg=v?"提示輔助開啟":"提示輔助關閉";});
bindToggle("tgl-autoflip",function(){return autoFlip;},function(v){autoFlip=v;
if(!v)flipped=false;
transientMsg=v?"自動翻轉開啟：棋盤跟著當前玩家轉":"自動翻轉關閉：固定白方在下";});
bindToggle("tgl-handoff",function(){return handoffCover;},function(v){handoffCover=v;
transientMsg=v?"交接遮罩開啟：每回合交接先遮畫面":"交接遮罩關閉：只有秘密佈局會遮罩";});
document.getElementById("loghead").addEventListener("click",function(){
  var log=document.getElementById("log");
  var show=log.classList.toggle("show");
  document.getElementById("log-chev").textContent=show?"收起 ▴":"展開 ▾";
  if(show)log.scrollTop=log.scrollHeight;
});

/* ---------- save / copy / load ----------
   Copy the notation to paste into chat for review, download a JSON
   save file, or copy a save code and paste it back later to resume.
   Saving is offered on your turn and after the game ends (not mid-
   burst, when secret queues and timers would not restore cleanly). */
function canSave(){
if(anim||mode==="spec")return false;
if(is2p())return ["player","over","planning","counterChoice",
"counterPlanning","cover"].indexOf(S.phase)>=0;
return S.phase==="player"||S.phase==="over";
}
function saveStage(){
if(S.phase==="cover"&&coverInfo){
if(coverInfo.kind==="defenderChoice")return "counterChoice";
if(coverInfo.kind==="execution")return "executionReady";
if(coverInfo.kind==="resumePlanning")return coverInfo.resumePhase;
return "player"; /* turn handoff / draw offer: resume at the turn */
}
return S.phase;
}
function logText(){
 var head="【新版西洋棋 10×10】"+
(mode==="spec"?"電腦對打觀戰":mode==="online"?"線上對戰":is2p()?"白方 vs 黑方（同機雙人）"
:"白方（你）vs 電腦（"+difficultyName(difficulty)+"）")+
"・第 "+S.turnNo+" 回合"+
(is2p()&&S.phase!=="over"?"・輪到"+colorName(activeColor()):"")+
"・指揮點 白 "+S.points.w+" 黑 "+S.points.b;
  var lines=S.log.map(function(e){return e.turn+". "+e.text;});
  var tail="";
 if(S.draw)tail="\n結果：和棋（"+S.winReason+"）";
else if(S.winner)tail="\n結果："+colorName(S.winner)+"獲勝"+
(S.winReason?"（"+S.winReason+"）":"");
else if(mode!=="spec")tail="\n（對局進行中）";
  return head+"\n"+(lines.length?lines.join("\n"):"（尚未走棋）")+tail;
}
function buildSave(){
  return {
 app:"xin-ban-xi-yang-qi",version:9,
savedAt:new Date().toISOString(),
mode:is2p()?"2p":"play",
difficulty:difficulty,assistDots:assistDots,
assistThreat:assistThreat,assistHint:assistHint,
autoFlip:autoFlip,handoffCover:handoffCover,flipped:flipped,
    rules:{blackStart:RULES.blackStart,costMode:RULES.costMode,
      counterCostPerStep:1,counterFirstFree:false,attackerFirst:true,
      pointCap:RULES.pointCap,maxQueue:RULES.maxQueue,counterMax:RULES.counterMax},
 state:{
board:S.board,turnNo:S.turnNo,turnColor:S.turnColor,
stage:saveStage(),planColor:S.planColor,
planQueue:(S.phase==="planning"||S.phase==="counterPlanning"||
(S.phase==="cover"&&coverInfo&&coverInfo.kind==="resumePlanning"))
?planQueue:[],
/* locked secret queues travel in the save; loading lands on a
cover screen so they are never shown to the wrong player */
burst:(S.burst&&S.phase!=="over")?{
attacker:S.burst.attacker,queue:S.burst.queue,
counter:S.burst.counter}:null,
points:S.points,
capturedBy:S.capturedBy,log:S.log,lastMove:S.lastMove,
winner:S.winner,draw:!!S.draw,winReason:S.winReason
},
    history:gameHistory,undoStack:undoStack
  };
}
function saveCode(){
  return "CHESS10:"+btoa(unescape(encodeURIComponent(
    JSON.stringify(buildSave()))));
}
function parseSaveText(text){
  text=(text||"").trim();
  if(!text)throw new Error("empty");
  if(text.indexOf("CHESS10:")===0)
    text=decodeURIComponent(escape(atob(text.slice(8).replace(/\s+/g,""))));
  var d=JSON.parse(text);
  if(!d||d.app!=="xin-ban-xi-yang-qi"||!d.state)throw new Error("bad");
  return d;
}
function cleanBoard(board){
  if(!Array.isArray(board)||board.length!==N*N)return null;
  var out=[],kings={w:0,b:0};
  for(var i=0;i<N*N;i++){
    var p=board[i];
    if(!p){out.push(null);continue;}
    if(!NAMES[p.t]||(p.c!=="w"&&p.c!=="b")||typeof p.id!=="number")
      return null;
    if(p.t==="k")kings[p.c]++;
    out.push({t:p.t,c:p.c,id:p.id});
  }
  return out;
}
function applySave(d){
  var st=d.state,board=cleanBoard(st.board);
  if(!board||!Array.isArray(st.log))return false;
  gameToken++;
  cancelAnim();
  if(spec&&spec.timer)clearTimeout(spec.timer);
 spec=null;mode=d.mode==="2p"?"2p":"play";_rng=Math.random;
document.body.classList.remove("spec");
document.body.classList.toggle("two",is2p());
difficulty=(d.difficulty==="normal"||d.difficulty==="hard")?d.difficulty:"easy";
assistDots=d.assistDots!==false;
assistThreat=d.assistThreat!==false;
assistHint=d.assistHint!==undefined?!!d.assistHint:!is2p();
autoFlip=d.autoFlip!==false;
handoffCover=!!d.handoffCover;
flipped=!!d.flipped;
  S=newState();
  S.board=board;
  S.turnNo=Math.max(1,parseInt(st.turnNo,10)||1);
  S.points={
    w:Math.max(0,Math.min(RULES.pointCap,parseInt(st.points&&st.points.w,10)||0)),
    b:Math.max(0,Math.min(RULES.pointCap,parseInt(st.points&&st.points.b,10)||0))
  };
  function cleanCaps(list){
    return Array.isArray(list)?list.filter(function(t){
      return NAMES[t]&&t!=="k";}):[];
  }
  S.capturedBy={w:cleanCaps(st.capturedBy&&st.capturedBy.w),
                b:cleanCaps(st.capturedBy&&st.capturedBy.b)};
  S.log=st.log.filter(function(e){return e&&typeof e.text==="string";})
    .map(function(e){return {turn:parseInt(e.turn,10)||1,
      text:e.text,burst:!!e.burst};});
  S.lastMove=(st.lastMove&&
    [st.lastMove.fr,st.lastMove.fc,st.lastMove.tr,st.lastMove.tc]
      .every(function(v){return v>=0&&v<N;}))
    ?{fr:st.lastMove.fr,fc:st.lastMove.fc,tr:st.lastMove.tr,tc:st.lastMove.tc}
    :null;
 S.winner=(st.winner==="w"||st.winner==="b")?st.winner:null;
S.draw=!!st.draw&&!S.winner;
S.winReason=typeof st.winReason==="string"?st.winReason:"";
S.turnColor=st.turnColor==="b"?"b":"w";
S.phase=(S.winner||S.draw)?"over":"player";
S.burst=null;S.planColor=null;coverInfo=null;
  /* history for review */
  gameHistory=[];
  if(Array.isArray(d.history)){
    d.history.forEach(function(h){
      var hb=h&&cleanBoard(h.board);
      if(!hb)return;
      gameHistory.push({
        board:hb,
        points:{w:parseInt(h.points&&h.points.w,10)||0,
                b:parseInt(h.points&&h.points.b,10)||0},
        capturedBy:{w:cleanCaps(h.capturedBy&&h.capturedBy.w),
                    b:cleanCaps(h.capturedBy&&h.capturedBy.b)},
        turnNo:Math.max(1,parseInt(h.turnNo,10)||1),
        notation:typeof h.notation==="string"?h.notation:"",
        lastMove:h.lastMove||null,arrowFail:!!h.arrowFail
      });
    });
  }
  reviewIdx=null;lastEventMsg=null;
  if(!gameHistory.length)pushHistory("載入存檔",S.lastMove,false);
  undoStack=Array.isArray(d.undoStack)
    ?d.undoStack.filter(function(x){return typeof x==="string";}):[];
  if(!undoStack.length)undoStack=[snapshot()];
 selected=null;selectedMoves=[];hintMove=null;
planBoard=null;planQueue=[];burstBanner=null;
resignArmed=false;restartArmed=false;undoArmed=false;modeArmed=null;
/* resume a secret stage behind a cover screen (2P saves) */
function cleanQueue(q){
if(!Array.isArray(q))return null;
var out=[];
for(var qi=0;qi<q.length;qi++){
var m=q[qi];
if(!m||![m.fr,m.fc,m.tr,m.tc].every(function(v){return v>=0&&v<N;})||
typeof m.pieceId!=="number")return null;
out.push({fr:m.fr,fc:m.fc,tr:m.tr,tc:m.tc,pieceId:m.pieceId,promo:null,
capT:NAMES[m.capT]?m.capT:null,
capId:typeof m.capId==="number"?m.capId:null,
cond:m.cond?true:undefined,
ownT:NAMES[m.ownT]?m.ownT:undefined,
ownId:typeof m.ownId==="number"?m.ownId:undefined,
label:typeof m.label==="string"?m.label:""});
}
return out;
}
var stage=typeof st.stage==="string"?st.stage:"player";
var savedPlan=cleanQueue(st.planQueue)||[];
if(is2p()&&S.phase!=="over"&&stage!=="player"){
var burstQ=st.burst?cleanQueue(st.burst.queue):null;
var counterQ=st.burst&&st.burst.counter?cleanQueue(st.burst.counter):null;
if((stage==="counterChoice"||stage==="counterPlanning"||
stage==="executionReady")&&burstQ&&burstQ.length&&
(st.burst.attacker==="w"||st.burst.attacker==="b")){
S.burst={attacker:st.burst.attacker,queue:burstQ,results:[],
counter:counterQ,counterResults:[],seq:null,seqIdx:0,
currentPrefix:null,cost:burstCost(burstQ.length),
counterCost:counterQ?counterCost(counterQ.length):0};
var defC=opp(S.burst.attacker);
if(stage==="counterPlanning"){
S.planColor=defC;planQueue=savedPlan;
planBoard=cloneBoard(S.board);
planQueue.forEach(function(m){applyOnBoard(planBoard,m,null);});
showCover({kind:"resumePlanning",resumePhase:"counterPlanning",
perspective:defC,
title:"已載入存檔，請交給"+colorName(defC),
sub:colorName(defC)+"的大反擊佈局已遮住，步數與目標不公開。準備好再點下方按鈕繼續佈局。",
primary:"我是"+colorName(defC)+"，繼續佈局"});
}else if(stage==="executionReady"&&counterQ){
buildSeq();
showCover({kind:"execution",perspective:defC,
title:"已載入存檔，請雙方一起看",
sub:"雙方佈局都已秘密鎖定。點下方按鈕開始交替執行：攻1、反1、攻2、反2…",
primary:"開始執行"});
}else{
showCover({kind:"defenderChoice",perspective:defC,
title:"已載入存檔，請交給"+colorName(defC),
sub:colorName(S.burst.attacker)+"的大攻勢已秘密鎖定：步數與目標保密。"+
colorName(defC)+"準備好再點下方按鈕，盲選反應一步或大反擊。",
primary:"我是"+colorName(defC)+"，開始應對"});
}
}else if(stage==="planning"){
S.planColor=(st.planColor==="b"||st.planColor==="w")
?st.planColor:S.turnColor;
S.turnColor=S.planColor;
planQueue=savedPlan;
planBoard=cloneBoard(S.board);
planQueue.forEach(function(m){applyOnBoard(planBoard,m,null);});
showCover({kind:"resumePlanning",resumePhase:"planning",
perspective:S.planColor,
title:"已載入存檔，請交給"+colorName(S.planColor),
sub:colorName(S.planColor)+"的秘密佈局已遮住，步數與目標不公開。準備好再點下方按鈕繼續佈局。",
primary:"我是"+colorName(S.planColor)+"，繼續佈局"});
}
}
  /* sync toggle / difficulty UI */
  Array.prototype.forEach.call(
    document.getElementById("seg-diff").children,function(x){
      x.className=x.dataset.diff===difficulty?"on":"";});
 syncToggles();
document.getElementById("loadpanel").className="";
if(S.phase!=="cover")
transientMsg="已載入存檔（第 "+S.turnNo+" 回合）"+
((S.winner||S.draw)?"，對局已結束，可回顧或悔棋"
:is2p()?"，輪到"+colorName(S.turnColor):"，換你下");
render();
  return true;
}
function flashBtn(btn,text){
  if(!btn)return;
  var old=btn.dataset.label||btn.textContent;
  btn.dataset.label=old;
  btn.textContent=text;
  setTimeout(function(){btn.textContent=old;},1800);
}
function copyText(text,btn,okText){
  function done(){flashBtn(btn,okText||"已複製 ✓");}
  function fallback(){
    var ta=document.createElement("textarea");
    ta.value=text;
    ta.style.position="fixed";ta.style.opacity="0";
    document.body.appendChild(ta);
    ta.focus({preventScroll:true});ta.select();
    var ok=false;
    try{ok=document.execCommand("copy");}catch(e){ok=false;}
    document.body.removeChild(ta);
    if(ok)done();
    else{
      /* last resort: show the text for manual copying */
      var panel=document.getElementById("loadpanel");
      panel.className="show";
      var lt=document.getElementById("load-text");
      lt.value=text;lt.focus({preventScroll:true});lt.select();
      flashBtn(btn,"請手動複製↓");
    }
  }
  if(navigator.clipboard&&navigator.clipboard.writeText){
    navigator.clipboard.writeText(text).then(done,fallback);
  }else fallback();
}
document.getElementById("btn-copy-log").addEventListener("click",function(){
  copyText(logText(),this,"棋譜已複製 ✓");
});
document.getElementById("btn-copy-code").addEventListener("click",function(){
  if(canSave())copyText(saveCode(),this,"存檔碼已複製 ✓");
});
document.getElementById("btn-save").addEventListener("click",function(){
  if(!canSave())return;
  var blob=new Blob([JSON.stringify(buildSave(),null,1)],
    {type:"application/json"});
  var a=document.createElement("a");
  a.href=URL.createObjectURL(blob);
  a.download="新版西洋棋-第"+S.turnNo+"回合存檔.json";
  document.body.appendChild(a);
  a.click();
  setTimeout(function(){
    URL.revokeObjectURL(a.href);
    document.body.removeChild(a);
  },400);
  flashBtn(this,"已下載 ✓");
});
document.getElementById("btn-load").addEventListener("click",function(){
  var panel=document.getElementById("loadpanel");
  panel.className=panel.className==="show"?"":"show";
});
document.getElementById("btn-load-close").addEventListener("click",function(){
  document.getElementById("loadpanel").className="";
});
document.getElementById("btn-load-paste").addEventListener("click",function(){
  try{
    if(!applySave(parseSaveText(
        document.getElementById("load-text").value)))
      flashBtn(this,"存檔格式不對 ✕");
  }catch(e){flashBtn(this,"存檔格式不對 ✕");}
});
document.getElementById("btn-load-file").addEventListener("click",function(){
  document.getElementById("load-file").click();
});
document.getElementById("load-file").addEventListener("change",function(){
  var f=this.files&&this.files[0];
  this.value="";
  if(!f)return;
  var reader=new FileReader();
  reader.onload=function(){
    try{
      if(!applySave(parseSaveText(String(reader.result||""))))
        flashBtn(document.getElementById("btn-load-file"),"存檔格式不對 ✕");
    }catch(e){
      flashBtn(document.getElementById("btn-load-file"),"存檔格式不對 ✕");
    }
  };
  reader.readAsText(f);
});

startGame();

/* small hook for automated verification */
window.__chess12={
  get state(){return S;},
  genMoves:genMoves,attackedSet:attackedSet,kingAttacked:kingAttacked,
  chooseMove:chooseMove,chooseReaction:chooseReaction,seeCapture:seeCapture,attackersTo:attackersTo,
  planBurstQueue:planBurstQueue,planCounterQueue:planCounterQueue,
  evalHard:evalHard,simulateQueue:simulateQueue,
  defenderReactionCandidates:defenderReactionCandidates,
  burstLaunchProb:burstLaunchProb,
  get lastHardSearch(){return lastHardSearch;},
  get difficulty(){return difficulty;},
  validateQueued:validateQueued,adaptQueued:adaptQueued,
  initialBoard:initialBoard,applyOnBoard:applyOnBoard,
  isPromotion:isPromotion,transformType:transformType,
  render:render,startGame:startGame,startBurst:startBurst,
  playerChooseReact:playerChooseReact,playerChooseCounter:playerChooseCounter,
  commitPlayerMove:commitPlayerMove,skipAnim:skipAnim,
  confirmPlanning:confirmPlanning,setReview:setReview,
  startSpectator:startSpectator,exitSpectator:exitSpectator,specAdvance:specAdvance,
  CURATED:CURATED,decodeCurated:decodeCurated,
  get spec(){return spec;},get mode(){return mode;},
  get planQueue(){return planQueue;},
switchMode:switchMode,coverPrimary:coverPrimary,coverSecondary:coverSecondary,
activeColor:activeColor,effFlip:effFlip,
get coverInfo(){return coverInfo;},
get autoFlip(){return autoFlip;},get assistHint(){return assistHint;},
  get gameHistory(){return gameHistory;},
  get reviewIdx(){return reviewIdx;},
  get anim(){return anim;},
  logText:logText,buildSave:buildSave,saveCode:saveCode,
  parseSaveText:parseSaveText,applySave:applySave,canSave:canSave,
  RULES:RULES,burstCost:burstCost,counterCost:counterCost,
  maxQueueLen:maxQueueLen,maxCounterLen:maxCounterLen,
  buildBurstSeq:buildBurstSeq
};

