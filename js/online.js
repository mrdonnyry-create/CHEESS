/* ============================================================
   online.js — 線上對戰（Firebase）
   匿名登入、4 位房號、建房選色、秘密佇列只存 private/{uid}、主選單畫面注入。
   全域 script（非 ES module）：載入順序見 index.html，勿任意調換。
   ============================================================ */
/* ===== 線上對戰 (Firebase RTDB + anonymous auth) ===== */
(function(){
"use strict";
var FB_CONFIG={apiKey:"AIzaSyB__jzAKwWzBiJsKXsQ75Xtcc1R4ZF4h6E",
 authDomain:"newcheess.firebaseapp.com",
 databaseURL:"https://newcheess-default-rtdb.asia-southeast1.firebasedatabase.app",
 projectId:"newcheess",storageBucket:"newcheess.firebasestorage.app",
 messagingSenderId:"595464074968",
 appId:"1:595464074968:web:7c962fcedcc993310189ad"};
var O={uid:null,code:null,my:null,roomRef:null,players:{},presence:{},
 gameId:0,handledPhase:"",execId:"",started:false,drawFrom:null,rematchFrom:null,
 snapshotTimer:null,colorChoice:"random"};
function isOnline(){return mode==="online";}
function $(id){return document.getElementById(id);}
function omsg(t,err){var e=$("online-msg");if(e){e.textContent=t;e.style.color=err?"#c0392b":"";}}
function roomPath(p){return O.roomRef.child(p);}
/* Firebase JS SDK rejects any write containing undefined (planning
   entries carry cond/ownT/ownId:undefined for non-conditional steps).
   That made private.set() throw before public/phase was written, so
   the defender never saw burstDeclared and both sides waited.
   Strip undefined recursively before EVERY RTDB write. */
function cleanRTDB(v){
 if(v===undefined)return null;
 if(Array.isArray(v))return v.map(cleanRTDB);
 if(v&&typeof v==="object"){var o={};Object.keys(v).forEach(function(k){
   if(v[k]!==undefined)o[k]=cleanRTDB(v[k]);});return o;}
 return v;
}
function restorePlanning(queue,color,phase){
 S.phase=phase;S.planColor=color;planQueue=queue.slice();
 planBoard=cloneBoard(S.board);
 queue.forEach(function(m){try{applyOnBoard(planBoard,m,null);}catch(e){}});
 selected=null;selectedMoves=[];burstBanner=null;render();
}

/* --- mode plumbing: online reuses the 2P flow --- */
var _is2p=is2p;
is2p=function(){return mode==="2p"||mode==="online";};
var _startGame=startGame;
startGame=function(){_startGame();if(isOnline()){assistHint=false;autoFlip=false;
 flipped=(O.my==="b");handoffCover=false;syncToggles();render();}};
function setScreen(s){document.body.setAttribute("data-screen",s);}
var _switchMode=switchMode;
switchMode=function(m){
 if(m==="online"){
  setScreen("online");
  if(mode==="online")return;
  if(spec&&spec.timer)clearTimeout(spec.timer);
  spec=null;_rng=Math.random;document.body.classList.remove("spec");
  mode="online";startGame();
  $("online-panel").style.display="block";
  transientMsg="線上對戰：建立房間把連結傳給朋友，或輸入房號加入";
  render();initFirebase();return;
 }
 if(isOnline()){leaveRoom();$("online-panel").style.display="none";}
 _switchMode(m);
 if(mode===m)setScreen(m);
};
function leaveRoom(){
 if(O.roomRef&&O.uid){try{roomPath("public/presence/"+O.uid).remove();}catch(e){}}
 if(O.roomRef)O.roomRef.off();
 O.code=null;O.my=null;O.roomRef=null;O.handledPhase="";O.execId="";
 updateOnlinePanel();
}

/* --- input gating: only my color, only when opponent present --- */
function myInput(){
 if(!isOnline()||!O.my||!O.players.w||!O.players.b)return false;
 if(isPlanning())return S.planColor===O.my;
 if(S.phase==="counterChoice"||S.phase==="playerReaction")
   return defenderColor()===O.my;
 return S.phase==="player"&&S.turnColor===O.my;
}
document.getElementById("boardwrap").addEventListener("click",function(ev){
 if(isOnline()&&!myInput()&&!anim){ev.stopPropagation();ev.preventDefault();
  transientMsg=!O.code?"先建立或加入房間":(!(O.players.w&&O.players.b)?"等朋友加入房間…":"等對方下棋…");
  render();}
},true);

/* --- snapshot sync (public, no secrets) --- */
function makeSnapshot(){
 /* points are authoritative in the snapshot; logLen versions it so
    a stale snapshot can never overwrite newer local state */
 return {board:S.board,points:{w:S.points.w,b:S.points.b},
  capturedBy:S.capturedBy,turnNo:S.turnNo,
  turnColor:S.turnColor,log:S.log,logLen:S.log.length,lastMove:S.lastMove,
  winner:S.winner,winReason:S.winReason,draw:!!S.draw};
}
function clampPoints(p){
 return {w:Math.max(0,Math.min(RULES.pointCap,(p&&p.w)||0)),
         b:Math.max(0,Math.min(RULES.pointCap,(p&&p.b)||0))};
}
/* RTDB strips nulls and empty arrays/objects: a fresh snapshot comes
   back with capturedBy/log/lastMove missing and board as a sparse
   object. Normalize everything or render()/pushHistory() throw and
   the board looks unclickable (selection dots never draw). */
function normBoard(b){
 var out=new Array(N*N).fill(null);
 if(b)for(var i=0;i<N*N;i++){var p=b[i];if(p)out[i]={t:p.t,c:p.c,id:p.id};}
 return out;
}
function normArr(a){
 if(!a)return[];
 if(Array.isArray(a))return a.slice();
 return Object.keys(a).sort(function(x,y){return x-y;}).map(function(k){return a[k];});
}
function loadSnapshot(snap){
 if(!snap||!snap.board)return;
 gameToken++;cancelAnim();
 S.board=normBoard(snap.board);
 S.points=clampPoints(snap.points); /* snapshot points override local */
 var cap=snap.capturedBy||{};
 S.capturedBy={w:normArr(cap.w),b:normArr(cap.b)};
 S.turnNo=snap.turnNo||1;S.turnColor=snap.turnColor==="b"?"b":"w";
 S.log=normArr(snap.log);
 S.lastMove=snap.lastMove||null;S.winner=snap.winner||null;
 S.winReason=snap.winReason||"";S.draw=!!snap.draw;
 S.burst=null;S.planColor=null;coverInfo=null;planBoard=null;planQueue=[];
 S.phase=(S.winner||S.draw)?"over":"player";
 gameHistory=[];reviewIdx=null;pushHistory("線上同步",S.lastMove,false);
 undoStack=[snapshot()];selected=null;selectedMoves=[];hintMove=null;
 flipped=(O.my==="b");render();
}
function writeSnapshot(phaseKind){
 clearTimeout(O.snapshotTimer);
 if(!O.roomRef)return;
 var upd={};upd["public/snapshot"]=cleanRTDB(makeSnapshot());
 if(phaseKind)upd["public/phase"]={kind:phaseKind,by:O.uid,ts:Date.now()};
 roomPath("").update(upd).catch(function(e){omsg("同步失敗："+e.message,true);});
}
function writeSnapshotSoon(phaseKind){
 clearTimeout(O.snapshotTimer);
 O.snapshotTimer=setTimeout(function(){writeSnapshot(phaseKind);},950);
}
function sendAction(a){
 a.uid=O.uid;a.ts=Date.now();
 roomPath("public/actions").push(cleanRTDB(a)).catch(function(e){omsg("送出失敗："+e.message,true);});
}
/* Self-heal from the public snapshot: if it is at least as new as
   local state (log length) and we are not mid-planning/execution,
   adopt its points verbatim. A snapshot ahead of local log means
   missed actions — reload it wholesale. Stale snapshots ignored. */
function adoptSnapshotPoints(snap){
 if(!snap||!snap.points||!S)return;
 if(S.phase!=="player"&&S.phase!=="over")return;
 var snapLog=(typeof snap.logLen==="number")?snap.logLen:normArr(snap.log).length;
 if(snapLog<S.log.length)return;
 if(snapLog>S.log.length){loadSnapshot(snap);return;}
 var p=clampPoints(snap.points);
 if(p.w!==S.points.w||p.b!==S.points.b){S.points=p;render();}
}

/* --- intercept local commits --- */
var _commit=commitPlayerMove;
commitPlayerMove=function(m,context,color){
 if(!isOnline())return _commit(m,context,color);
 color=color||activeColor();
 if(context==="planning")return _commit(m,context,color);
 if(context==="defender"){
  /* lock reaction secretly, do not execute yet */
  var piece=S.board[idx(m.fr,m.fc)],cap=S.board[idx(m.tr,m.tc)];
  var entry={fr:m.fr,fc:m.fc,tr:m.tr,tc:m.tc,pieceId:piece.id,promo:null,
    capT:cap?cap.t:null,capId:cap?cap.id:null,
    label:moveLabel(color,piece.t,m,cap,null,null)};
  lockDefender("react",[entry]);return;
 }
 if(color!==O.my)return;
 /* authoritative points: mover gains +1 at end of this normal move;
    both clients adopt pointsAfter verbatim (idempotent replay) */
 var pa=Math.min(RULES.pointCap,S.points[color]+1);
 var pts={w:S.points.w,b:S.points.b};pts[color]=pa;
 sendAction({type:"move",color:color,m:{fr:m.fr,fc:m.fc,tr:m.tr,tc:m.tc},
   pointsAfter:pa,points:pts});
 authoritativePoints={color:color,value:pa};
 _commit(m,context,color);
 writeSnapshotSoon("turn");
};
var _confirm=confirmPlanning;
confirmPlanning=function(){
 if(!isOnline())return _confirm();
 if(S.phase==="counterPlanning"){
  if(planQueue.length<1){transientMsg="大反擊至少排 1 步";render();return;}
  var cq=planQueue.slice();planBoard=null;planQueue=[];S.planColor=null;
  lockDefender("counter",cq);return;
 }
 if(planQueue.length<2){transientMsg="至少排 2 步才能發動大攻勢";render();return;}
 var queue=cleanRTDB(planQueue.slice()),attacker=O.my;
 planBoard=null;planQueue=[];S.planColor=null;
 var burstId=O.uid+"-"+Date.now();
 S.burst={attacker:attacker,queue:queue,results:[],counter:null,
   counterResults:[],seq:null,seqIdx:0,currentPrefix:null,
   cost:burstCost(queue.length),counterCost:0,id:burstId};
 logLine((attacker==="w"?"白":"黑")+" 發動大攻勢（秘密佈局，步數與目標保密）",true);
 S.phase="onlineWait";
 burstBanner="大攻勢已秘密鎖定，等對方盲選反應或大反擊…（對方不知道幾步、打哪）";
 selected=null;selectedMoves=[];render();
 Promise.resolve().then(function(){
   return roomPath("private/"+O.uid).set(cleanRTDB({burstId:burstId,queue:queue}));
  }).then(function(){return roomPath("public/phase").set(
    {kind:"burstDeclared",attacker:attacker,id:burstId,by:O.uid,ts:Date.now()});
  }).then(function(){
   /* redundant public signal: defender can enter defence from the
      action log even if a phase listener event is missed */
   sendAction({type:"burstDeclared",attacker:attacker,id:burstId});
  }).catch(function(e){
   omsg("發動失敗，已回到佈局可重新確認："+e.message,true);
   transientMsg="⚠ 大攻勢送出失敗，佈局已保留，檢查網路後再按確認發動";
   S.burst=null;restorePlanning(queue,attacker,"planning");
  });
};
function lockDefender(type,queue){
 var b=S.burst;if(!b)return;
 b.counter=queue;b.counterCost=(type==="counter")?counterCost(queue.length):0;
 b.defType=type;
 S.phase="onlineWait";
 burstBanner=(type==="counter"?"大反擊":"反應一步")+"已秘密鎖定，等攻方揭曉佈局…";
 selected=null;selectedMoves=[];render();
 queue=cleanRTDB(queue);b.counter=queue;
 Promise.resolve().then(function(){
   return roomPath("private/"+O.uid).set(
     cleanRTDB({burstId:b.id,defType:type,queue:queue}));
  }).then(function(){return roomPath("public/phase").set(
    {kind:"defenderLocked",attacker:b.attacker,id:b.id,by:O.uid,ts:Date.now()});
  }).catch(function(e){
   omsg("鎖定失敗，佈局已保留可重試："+e.message,true);
   transientMsg="⚠ 防禦送出失敗，檢查網路後重新確認";
   if(type==="counter")restorePlanning(queue,O.my,"counterPlanning");
   else{S.phase="playerReaction";burstBanner="反應送出失敗，請重新走反應一步";render();}
  });
}
var _finishBurst=finishBurst;
finishBurst=function(){
 var attacker=S.burst?S.burst.attacker:null;
 _finishBurst(); /* costs deducted here, no gain for the exchange */
 /* attacker immediately publishes authoritative post-exchange
    snapshot so the defender self-heals any residual drift */
 if(isOnline()&&attacker===O.my)writeSnapshot("turn");
};
/* winner during execution: attacker publishes final snapshot */
setInterval(function(){
 if(isOnline()&&O.roomRef&&S&&S.phase==="over"&&S.burst&&
    S.burst.attacker===O.my&&O.execId){
  var id=O.execId;O.execId="";
  if(S.burst.pointsAfter)S.points=clampPoints(S.burst.pointsAfter);
  S.burst=null;writeSnapshot("over");
 }
},1200);

/* watchdog: if a phase event was missed (listener hiccup, snapshot
   race), re-read public/phase while either side is waiting and
   re-drive onPhase. handledPhase/execId make this idempotent. */
setInterval(function(){
 if(!isOnline()||!O.roomRef||!O.my||!O.players.w||!O.players.b)return;
 var waiting=S.phase==="onlineWait"||
   (S.phase==="player"&&S.turnColor!==O.my&&S.phase!=="over");
 if(!waiting)return;
 roomPath("public/phase").once("value").then(function(snap){
   var phase=snap.val();if(!phase)return;
   if(phase.kind==="burstDeclared"&&phase.attacker!==O.my&&
      S.phase==="player")onPhase(phase);
   else if(S.phase==="onlineWait"&&
      (phase.kind==="defenderLocked"||phase.kind==="reveal"||
       phase.kind==="execute"))onPhase(phase);
 }).catch(function(){});
},2000);
function startExecution(phase){
 if(O.execId===phase.id)return;
 O.execId=phase.id;
 var attacker=phase.attacker,defender=opp(attacker);
 if(!S.burst||S.burst.id!==phase.id){
   S.burst={attacker:attacker,queue:normArr(phase.queue),results:[],counter:null,
     counterResults:[],seq:null,seqIdx:0,currentPrefix:null,
     cost:0,counterCost:0,id:phase.id};
 }
 var b=S.burst;
 b.queue=normArr(phase.queue);
 /* ROOT CAUSE of the points desync: the defender's placeholder
    burst (created at burstDeclared, cost 0 for secrecy) kept
    cost 0 here, so finishBurst deducted nothing on the defender's
    device while the attacker deducted the real burst cost.
    Always recompute both costs from the revealed queues. */
 b.cost=burstCost(b.queue.length);
 b.counter=normArr(phase.defQueue);b.defType=phase.defType;
 b.counterCost=(phase.defType==="counter")?counterCost(b.counter.length):0;
 /* authoritative post-exchange points (each side computed its own
    from its pre-exchange points; carried in the execute phase) */
 if(phase.pointsAfter)b.pointsAfter=clampPoints(phase.pointsAfter);
 else{
   var pa={w:S.points.w,b:S.points.b};
   pa[attacker]=Math.max(0,pa[attacker]-b.cost);
   pa[defender]=Math.max(0,pa[defender]-b.counterCost);
   b.pointsAfter=pa;
 }
 if(phase.defType==="counter"&&!S.log.some(function(e){
   return e.text.indexOf("大反擊")>=0&&e.turn===S.turnNo;}))
   logLine((defender==="w"?"白":"黑")+" 大反擊！（秘密佈局，步數保密）",true);
 if(phase.defType==="react"){
   b.seq=[{side:"def",kind:"queued",i:0,prefix:"反應"}];
   b.queue.forEach(function(_,i){
     b.seq.push({side:"atk",kind:"queued",i:i,prefix:"攻"+(i+1)});});
 }else b.seq=buildBurstSeq(b.queue.length,b.counter.length);
 b.seqIdx=0;S.phase="executing";
 burstBanner=phase.defType==="counter"
   ?"雙方佈局揭曉，交替執行：攻1、反1、攻2、反2…"
   :"守方反應先走，之後攻勢整套連續執行";
 render();later(nextSeqStep,650);
}

function onPhase(phase){
 if(!phase||!O.my)return;
 var key=phase.kind+":"+phase.id+":"+(phase.by||"");
 if(phase.kind==="burstDeclared"&&phase.attacker!==O.my&&
    O.handledPhase!==key){
  O.handledPhase=key;
  S.burst={attacker:phase.attacker,queue:[],results:[],counter:null,
    counterResults:[],seq:null,seqIdx:0,currentPrefix:null,cost:0,
    counterCost:0,id:phase.id};
  if(!S.log.some(function(e){return e.turn===S.turnNo&&
     e.text.indexOf("發動大攻勢")>=0;}))
    logLine((phase.attacker==="w"?"白":"黑")+" 發動大攻勢（秘密佈局，步數與目標保密）",true);
  S.phase="counterChoice";
  burstBanner="對方發動大攻勢！你不知道它排幾步、打哪，先盲選應對方式：";
  render();return;
 }
 if(phase.kind==="defenderLocked"&&phase.attacker===O.my&&
    O.handledPhase!==key){
  O.handledPhase=key;
  roomPath("private/"+O.uid).once("value").then(function(snap){
    var priv=snap.val();
    if(!priv||priv.burstId!==phase.id){omsg("找不到自己的佈局，請重新整理",true);return;}
    var q=normArr(priv.queue);
    /* attacker is authoritative for its own post-cost points */
    return roomPath("public/phase").set({kind:"reveal",attacker:O.my,
      id:phase.id,queue:cleanRTDB(q),
      pointsAfterAttacker:Math.max(0,S.points[O.my]-burstCost(q.length)),
      by:O.uid,ts:Date.now()});
  }).catch(function(e){omsg("揭曉失敗："+e.message,true);});
  return;
 }
 if(phase.kind==="reveal"&&phase.attacker!==O.my&&O.handledPhase!==key){
  O.handledPhase=key;
  roomPath("private/"+O.uid).once("value").then(function(snap){
    var priv=snap.val();
    if(!priv||priv.burstId!==phase.id){omsg("找不到自己的應對佈局",true);return;}
    var dq=normArr(priv.queue);
    var defCost=(priv.defType==="counter")?counterCost(dq.length):0;
    var ptsAfter={w:S.points.w,b:S.points.b};
    ptsAfter[phase.attacker]=(typeof phase.pointsAfterAttacker==="number")
      ?phase.pointsAfterAttacker
      :Math.max(0,S.points[phase.attacker]-burstCost(normArr(phase.queue).length));
    /* defender is authoritative for its own post-cost points */
    ptsAfter[O.my]=Math.max(0,S.points[O.my]-defCost);
    var exec={kind:"execute",attacker:phase.attacker,id:phase.id,
      queue:cleanRTDB(normArr(phase.queue)),defType:priv.defType,
      defQueue:cleanRTDB(dq),pointsAfter:ptsAfter,
      by:O.uid,ts:Date.now()};
    return roomPath("public/phase").set(exec).then(function(){startExecution(exec);});
  }).catch(function(e){omsg("執行同步失敗："+e.message,true);});
  return;
 }
 if(phase.kind==="execute"&&phase.attacker===O.my)startExecution(phase);
}

function applyRemoteAction(a){
 if(!a||a.uid===O.uid)return;
 if(a.type==="burstDeclared"){
   onPhase({kind:"burstDeclared",attacker:a.attacker,id:a.id,by:a.uid});return;}
 if(a.type==="move"){
   if(a.points)S.points[opp(a.color)]=clampPoints(a.points)[opp(a.color)];
   if(typeof a.pointsAfter==="number")
     authoritativePoints={color:a.color,value:a.pointsAfter};
   _commit(a.m,"normal",a.color);return;}
 if(a.type==="skip"){
   logLine((a.color==="w"?"白":"黑")+" 無棋可走，跳過",false);
   if(a.points)S.points=clampPoints(a.points);
   else S.points[a.color]=Math.min(RULES.pointCap,S.points[a.color]+1);
   if(a.color==="b")S.turnNo++;
   S.turnColor=opp(a.color);S.phase="player";render();return;}
 if(a.type==="resign"){
   S.winner=opp(a.color);S.winReason=colorName(a.color)+"認輸";
   S.phase="over";S.burst=null;logLine((a.color==="w"?"白":"黑")+" 認輸",true);
   render();return;}
 if(a.type==="drawOffer"){O.drawFrom=a.color;updateOnlinePanel();
   transientMsg="對方提和，在線上對戰區接受或拒絕";render();return;}
 if(a.type==="drawAccept"){S.draw=true;S.winner=null;S.winReason="雙方同意和棋";
   S.phase="over";logLine("雙方同意和棋",true);render();return;}
 if(a.type==="drawDecline"){transientMsg="對方拒絕和棋，繼續對局";render();return;}
 if(a.type==="rematchOffer"){O.rematchFrom=a.color;updateOnlinePanel();
   transientMsg="對方邀請再來一局（交換先後手），在線上對戰區接受";render();return;}
}

/* --- buttons that must go through the network --- */
function captureBtn(id,fn){
 $(id).addEventListener("click",function(ev){
  if(!isOnline())return;
  ev.stopPropagation();ev.preventDefault();fn();
 },true);
}
captureBtn("btn-undo",function(){transientMsg="線上對戰不能悔棋";render();});
captureBtn("btn-restart",function(){
 if(!O.code){transientMsg="先建立或加入房間";render();return;}
 sendAction({type:"rematchOffer",color:O.my});
 transientMsg="已邀請再來一局（交換先後手），等對方接受";render();});
captureBtn("btn-resign",function(){
 if(!O.code||S.phase==="over")return;
 if(!resignArmed){resignArmed=true;render();return;}
 resignArmed=false;gameToken++;cancelAnim();
 S.winner=opp(O.my);S.winReason=colorName(O.my)+"認輸";S.phase="over";S.burst=null;
 logLine((O.my==="w"?"白":"黑")+" 認輸",true);
 sendAction({type:"resign",color:O.my});writeSnapshot("over");render();});
captureBtn("btn-aux",function(){
 if(isPlanning()){ /* panic-hide still local */
   var who=activeColor(),resume=S.phase;
   showCover({kind:"resumePlanning",resumePhase:resume,perspective:who,
     title:"已遮蔽",sub:"秘密佈局已遮住。準備好再點下方按鈕繼續佈局。",
     primary:"繼續佈局"});return;}
 if(!O.code||S.phase!=="player")return;
 sendAction({type:"drawOffer",color:O.my});
 transientMsg="已提和，等對方決定";render();});
captureBtn("btn-end",function(){
 if(isPlanning()){undoPlanStep();return;}
 if(myInput()&&S.phase==="player"&&!genMoves(S.board,O.my,null).length){
   var pa=Math.min(RULES.pointCap,S.points[O.my]+1);
   var pts={w:S.points.w,b:S.points.b};pts[O.my]=pa;
   sendAction({type:"skip",color:O.my,pointsAfter:pa,points:pts});
   logLine((O.my==="w"?"白":"黑")+" 無棋可走，跳過",false);
   S.points[O.my]=pa;
   if(O.my==="b")S.turnNo++;
   S.turnColor=opp(O.my);S.phase="player";writeSnapshotSoon("turn");render();}});
captureBtn("btn-burst",function(){
 if(anim||reviewIdx!==null)return;
 if(isPlanning()){confirmPlanning();return;}
 if(!myInput()){transientMsg="還沒輪到你";render();return;}
 startPlanning();});
/* startPlanning uses turnColor in 2p; online it is my turn already */

/* --- Firebase init / rooms --- */
var fbReady=null;
function initFirebase(){
 if(fbReady)return fbReady;
 fbReady=new Promise(function(resolve,reject){
  if(typeof firebase==="undefined"){reject(new Error("Firebase SDK 載入失敗"));return;}
  if(!firebase.apps.length)firebase.initializeApp(FB_CONFIG);
  firebase.auth().signInAnonymously().then(function(cred){
    O.uid=cred.user.uid;resolve(O.uid);
  }).catch(reject);
 }).catch(function(e){
  omsg("登入失敗："+e.message+"（請確認 Firebase Authentication 已啟用匿名登入）",true);
  fbReady=null;throw e;});
 return fbReady;
}
function genCode(){
 return String(Math.floor(Math.random()*10000)).padStart(4,"0");
}
function initialSnapshot(){
 var keep=S;S=newState();var snap=makeSnapshot();S=keep;return snap;
}
function createRoom(){
 initFirebase().then(function(){
  var attempt=function(tries){
   if(tries<=0)throw new Error("房號都被佔用了，再試一次");
   var code=genCode(),ref=firebase.database().ref("rooms/"+code);
   var chosen=O.colorChoice==="random"?(Math.random()<0.5?"w":"b"):O.colorChoice;
   var slot=chosen==="w"?"white":"black";
   return ref.child("players").once("value").then(function(snap){
    var p=snap.val()||{};
    if(p.white||p.black)return attempt(tries-1); /* collision: retry */
    return ref.child("players/"+slot).transaction(function(cur){
      if(cur)return;return O.uid;
    }).then(function(res){
      if(!res.committed)return attempt(tries-1);
      return ref.child("public").set({gameId:1,
        phase:{kind:"waiting",by:O.uid,ts:Date.now()},
        snapshot:cleanRTDB(initialSnapshot()),presence:{}});
    }).then(function(){joinRoom(code,chosen,true);});
   });
  };
  return attempt(50);
 }).catch(function(e){omsg("建立房間失敗："+e.message+
   "（請確認 Realtime Database 規則已發布）",true);});
}
function joinByCode(code){
 code=(code||"").replace(/\s+/g,"").toUpperCase();
 if(!code){omsg("輸入房號",true);return;}
 initFirebase().then(function(){
  var ref=firebase.database().ref("rooms/"+code);
  return ref.child("players").once("value").then(function(snap){
    var p=snap.val()||{};
    if(!p.white&&!p.black){omsg("找不到房間 "+code+"，確認房號",true);return;}
    if(p.white===O.uid)return joinRoom(code,"w");
    if(p.black===O.uid)return joinRoom(code,"b");
    if(p.white&&p.black){omsg("房間已滿（已有兩位玩家）",true);return;}
    var color=p.white?"b":"w",slot=color==="w"?"white":"black";
    return ref.child("players/"+slot).transaction(function(cur){
      if(cur)return;return O.uid;
    }).then(function(res){
      if(res.committed)joinRoom(code,color);
      else omsg("房間剛被別人加入了",true);
    });
  });
 }).catch(function(e){omsg("加入失敗："+e.message+
   "（請確認匿名登入已啟用、資料庫規則已發布）",true);});
}
function joinRoom(code,color,created){
 O.code=code;O.my=color;O.handledPhase="";O.execId="";
 O.roomRef=firebase.database().ref("rooms/"+code);
 history.replaceState(null,"","?room="+code);
 startGame();
 var pres=roomPath("public/presence/"+O.uid);
 pres.onDisconnect().remove();pres.set(true);
 O.players={w:null,b:null};O.players[color]=O.uid;
 roomPath("players").on("value",function(snap){
   var p=snap.val()||{};O.players={w:p.white,b:p.black};
   var mine=p.white===O.uid?"w":(p.black===O.uid?"b":O.my);
   if(mine!==O.my){O.my=mine;flipped=(O.my==="b");}
   updateOnlinePanel();render();
 },function(e){omsg("讀取玩家失敗："+e.message+"（規則未發布？）",true);});
 roomPath("public/presence").on("value",function(snap){
   O.presence=snap.val()||{};updateOnlinePanel();});
 roomPath("public/gameId").on("value",function(snap){
   var gid=snap.val()||1;
   if(O.gameId&&gid!==O.gameId){
     O.gameId=gid;O.handledPhase="";O.execId="";O.drawFrom=null;O.rematchFrom=null;
     roomPath("public/snapshot").once("value").then(function(s){
       loadSnapshot(s.val());omsg("新局開始，你是"+colorName(O.my));});
   }else O.gameId=gid;
 });
 roomPath("public/snapshot").once("value").then(function(snap){
   if(snap.val())loadSnapshot(snap.val());
   roomPath("public/phase").once("value").then(function(ps){
     var phase=ps.val();
     if(phase&&(phase.kind==="burstDeclared"||phase.kind==="defenderLocked"||
        phase.kind==="reveal"||phase.kind==="execute"))onPhase(phase);
   });
 });
 /* child_added replays history on (re)join; snapshot already contains
    those moves, so skip everything that existed at join time */
 roomPath("public/actions").once("value").then(function(snap){
   var seen={};var cur=snap.val()||{};
   Object.keys(cur).forEach(function(k){seen[k]=1;});
   roomPath("public/actions").on("child_added",function(s2){
     if(seen[s2.key])return;seen[s2.key]=1;
     applyRemoteAction(s2.val());});
 });
 roomPath("public/phase").on("value",function(snap){onPhase(snap.val());});
 /* authoritative snapshot self-heal (points / missed actions) */
 roomPath("public/snapshot").on("value",function(snap){
   adoptSnapshotPoints(snap.val());});
 updateOnlinePanel();
 omsg(created?("房間已建立，你執"+(color==="w"?"白":"黑")+"，等待對手加入。把連結或房號傳給朋友")
   :("已加入房間，你執"+(color==="w"?"白":"黑")));
 render();
}
function acceptRematch(){
 /* swap colors + reset; both clients reload via gameId change */
 roomPath("players").once("value").then(function(snap){
  var p=snap.val()||{};
  var upd={};upd["players"]={white:p.black,black:p.white};
  upd["public/snapshot"]=cleanRTDB(initialSnapshot());
  upd["public/phase"]={kind:"turn",by:O.uid,ts:Date.now()};
  upd["public/actions"]=null;
  upd["public/gameId"]=(O.gameId||1)+1;
  return roomPath("").update(upd);
 }).then(function(){O.rematchFrom=null;updateOnlinePanel();})
 .catch(function(e){omsg("重開失敗："+e.message,true);});
}
function updateOnlinePanel(){
 var info=$("online-info");if(!info)return;
 /* in a room: hide create/join controls, keep one compact line */
 var inRoom=!!O.code;
 var panel=$("online-panel");
 if(panel)panel.classList.toggle("inroom",inRoom);
 var title=panel?panel.querySelector("div"):null;
 if(title)title.style.display=inRoom?"none":"";
 ["btn-create-room","join-code","btn-join-room"].forEach(function(id){
   var e=$(id);if(e)e.style.display=inRoom?"none":"";});
 Array.prototype.forEach.call(document.querySelectorAll(".color-choice"),
   function(b){if(b.parentElement)b.parentElement.style.display=inRoom?"none":"";});
 var note=document.querySelector("#online-panel > div:last-child");
 if(note)note.style.display=inRoom?"none":"";
 if(!O.code){info.textContent="尚未進房間";
   $("btn-copy-link").style.display="none";
   $("online-draw").style.display="none";
   $("online-draw-no").style.display="none";
   $("online-rematch").style.display="none";return;}
 var oppUid=O.my==="w"?O.players.b:O.players.w;
 var oppState=!oppUid?"等朋友加入…":
   (O.presence[oppUid]?"對方在線":"對方離線（等他回來）");
 info.innerHTML="🌐 房號 <b>"+O.code+"</b>・你執<b>"+(O.my==="w"?"白":"黑")+"</b>・"+oppState+
  (oppUid?"":'<br><span style="word-break:break-all">'+location.origin+location.pathname+
  "?room="+O.code+"</span>");
 /* copy invite only while waiting; once playing, one compact line */
 $("btn-copy-link").style.display=oppUid?"none":"";
 var msgEl=$("online-msg");
 if(msgEl&&oppUid&&/等待對手加入|已加入房間|房間已建立/.test(msgEl.textContent))
   msgEl.textContent="";
 $("online-draw").style.display=O.drawFrom?"inline-block":"none";
 $("online-draw-no").style.display=O.drawFrom?"inline-block":"none";
 $("online-rematch").style.display=O.rematchFrom?"inline-block":"none";
}
Array.prototype.forEach.call(document.querySelectorAll(".color-choice"),function(btn){
 btn.addEventListener("click",function(){
  O.colorChoice=btn.getAttribute("data-choice");
  Array.prototype.forEach.call(document.querySelectorAll(".color-choice"),function(b2){
   var on=b2===btn;b2.classList.toggle("primary",on);
   b2.setAttribute("aria-pressed",on?"true":"false");});
 });
});
$("btn-create-room").addEventListener("click",createRoom);
$("btn-join-room").addEventListener("click",function(){
 joinByCode($("join-code").value);});
$("btn-copy-link").addEventListener("click",function(){
 if(!O.code){omsg("先建立房間",true);return;}
 copyText(location.origin+location.pathname+"?room="+O.code,this,"已複製連結 ✓");});
$("online-draw").addEventListener("click",function(){
 sendAction({type:"drawAccept",color:O.my});
 S.draw=true;S.winner=null;S.winReason="雙方同意和棋";S.phase="over";
 logLine("雙方同意和棋",true);O.drawFrom=null;updateOnlinePanel();
 writeSnapshot("over");render();});
$("online-draw-no").addEventListener("click",function(){
 sendAction({type:"drawDecline",color:O.my});
 O.drawFrom=null;updateOnlinePanel();render();});
$("online-rematch").addEventListener("click",acceptRematch);
/* render hook: online labels + button gating */
var _render=render;
render=function(){
 _render();
 if(!isOnline())return;
 var turnEl=$("turninfo");
 if(turnEl)turnEl.textContent="第 "+S.turnNo+" 回合・線上對戰";
 var burstBtn=$("btn-burst");
 if(burstBtn&&!isPlanning())burstBtn.disabled=!myInput()||S.points[O.my||"w"]<2||!!anim;
 var undoBtn=$("btn-undo");if(undoBtn&&!isPlanning())undoBtn.disabled=true;
 var aux=$("btn-aux");
 if(aux&&!isPlanning()){aux.textContent="🤝 提和";aux.disabled=!O.code||S.phase!=="player";}
 var rs=$("btn-restart");if(rs)rs.textContent="再來一局";
 var rg=$("btn-resign");
 if(rg)rg.textContent=resignArmed?"確定認輸？":"認輸";
};
/* --- main menu screens --- */
/* menu markup/CSS injected here: index.html upload has a size cap */
(function(){
 var st=document.createElement("style");st.textContent="  /* ===== main menu + per-mode screens ===== */\n  #mainmenu{display:none;max-width:460px;margin:8vh auto 0;padding:0 6px;text-align:center}\n  body[data-screen=\"menu\"] #mainmenu{display:block}\n  body[data-screen=\"menu\"] #statusbar,body[data-screen=\"menu\"] #layout{display:none}\n  #mainmenu h1{font-size:26px;margin:0 0 4px;letter-spacing:1px}\n  #mainmenu .sub{color:var(--muted);font-size:12.5px;margin-bottom:18px;line-height:1.5}\n  .menubtn{display:block;width:100%;text-align:left;background:var(--panel);border:1px solid var(--line);\n    border-radius:13px;padding:13px 16px;margin:9px 0;box-shadow:var(--shadow);cursor:pointer}\n  .menubtn:active{transform:scale(.985)}\n  .menubtn .t{font-size:17px;font-weight:800}\n  .menubtn .d{font-size:12px;color:var(--muted);margin-top:2px;line-height:1.45}\n  .menubtn.primary{border-color:var(--accent)}\n  .menubtn.small{padding:9px 16px}\n  .menubtn.small .t{font-size:14px}\n  #btn-back-menu{flex:0 0 auto;padding:4px 9px;min-height:28px;font-size:12px;font-weight:700;\n    border:1px solid var(--line);border-radius:8px;background:var(--panel2)}\n  /* online screen: only board + essential controls */\n  body[data-screen=\"online\"] #seg-mode,\n  body[data-screen=\"online\"] #seg-diff,\n  body[data-screen=\"online\"] .grouplabel,\n  body[data-screen=\"online\"] #tgl-dots,body[data-screen=\"online\"] #tgl-threat,\n  body[data-screen=\"online\"] #tgl-hint,body[data-screen=\"online\"] #tgl-autoflip,\n  body[data-screen=\"online\"] #tgl-handoff,body[data-screen=\"online\"] #btn-flip,\n  body[data-screen=\"online\"] #btn-hint,body[data-screen=\"online\"] #btn-undo,\n  body[data-screen=\"online\"] #reviewbar,body[data-screen=\"online\"] #rulesline,\n  body[data-screen=\"online\"] #loadpanel,\n  body[data-screen=\"online\"] #btn-save,body[data-screen=\"online\"] #btn-copy-code,\n  body[data-screen=\"online\"] #btn-load,body[data-screen=\"online\"] #go-undo\n  {display:none!important}\n  body[data-screen=\"online\"] #online-panel{display:block!important}\n  /* vs-computer / local screens: no online panel */\n  body[data-screen=\"play\"] #online-panel,body[data-screen=\"2p\"] #online-panel,\n  body[data-screen=\"spec\"] #online-panel{display:none!important}\n  body[data-screen=\"play\"] #tgl-autoflip,body[data-screen=\"play\"] #tgl-handoff{display:none!important}\n  .sq .condring{position:absolute;inset:3%;border-radius:50%;border:3px dashed rgba(128,60,180,.9);pointer-events:none;z-index:2}\n\n";document.head.appendChild(st);
 var main=document.querySelector("main");
 var tmp=document.createElement("div");tmp.innerHTML="  <div id=\"mainmenu\">\n    <h1>\u265e \u65b0\u7248\u897f\u6d0b\u68cb 10\u00d710</h1>\n    <div class=\"sub\">\u79d8\u5bc6\u4f48\u5c40\u5927\u653b\u52e2\u30fb\u76f2\u53cd\u64ca\u731c\u5fc3<br>\u5b58\u6307\u63ee\u9ede\uff0c\u4e00\u6b21\u6253\u7a7f\u4e00\u7ffc</div>\n    <button class=\"menubtn primary\" id=\"menu-online\" type=\"button\">\n      <div class=\"t\">\ud83c\udf10 \u7dda\u4e0a\u5c0d\u6230</div>\n      <div class=\"d\">\u5efa\u623f\u9593\u62ff 4 \u4f4d\u623f\u865f\uff0c\u628a\u9023\u7d50\u50b3\u7d66\u670b\u53cb\uff0c\u7570\u5730\u958b\u6253</div>\n    </button>\n    <button class=\"menubtn\" id=\"menu-play\" type=\"button\">\n      <div class=\"t\">\ud83e\udd16 \u96fb\u8166\u5c0d\u6230</div>\n      <div class=\"d\">\u7c21\u55ae\uff0f\u666e\u901a\uff0f\u56f0\u96e3\u4e09\u7a2e\u5f37\u5ea6\uff0c\u56f0\u96e3\u6703\u7b97\u4f60\u7684\u76f2\u53cd\u61c9</div>\n    </button>\n    <button class=\"menubtn\" id=\"menu-2p\" type=\"button\">\n      <div class=\"t\">\ud83d\udc65 \u540c\u6a5f\u96d9\u4eba</div>\n      <div class=\"d\">\u540c\u4e00\u53f0\u88dd\u7f6e\u8f2a\u6d41\u4e0b\uff0c\u79d8\u5bc6\u4f48\u5c40\u906e\u7f69\u4ea4\u63a5</div>\n    </button>\n    <button class=\"menubtn small\" id=\"menu-spec\" type=\"button\">\n      <div class=\"t\">\u25b6 \u96fb\u8166\u5c0d\u6253\u89c0\u6230</div>\n      <div class=\"d\">\u770b bot \u4e92\u6253\u7cbe\u9078\u5c0d\u5c40\uff0c\u5148\u611f\u53d7\u7bc0\u594f</div>\n    </button>\n  </div>\n\n";
 main.insertBefore(tmp.firstElementChild,main.firstChild);
})();

var _startSpectator=startSpectator;
startSpectator=function(kind,seed){_startSpectator(kind,seed);setScreen("spec");};
var _exitSpectator=exitSpectator;
exitSpectator=function(){_exitSpectator();setScreen("menu");};
$("menu-online").addEventListener("click",function(){switchMode("online");});
$("menu-play").addEventListener("click",function(){
 if(mode==="play"){setScreen("play");render();}else switchMode("play");});
$("menu-2p").addEventListener("click",function(){
 if(mode==="2p"){setScreen("2p");render();}else switchMode("2p");});
$("menu-spec").addEventListener("click",function(){startSpectator("curated");});
var backArmed=false;
$("btn-back-menu").addEventListener("click",function(){
 var inGame=S&&S.log.length&&S.phase!=="over";
 if(isOnline()&&O.code&&inGame&&!backArmed){
  backArmed=true;this.textContent="離開房間？再點一次";
  setTimeout(function(){backArmed=false;
   $("btn-back-menu").textContent="← 主選單";},3000);
  return;
 }
 backArmed=false;this.textContent="← 主選單";
 if(mode==="spec"){exitSpectator();}
 if(isOnline()){leaveRoom();$("online-panel").style.display="none";
  history.replaceState(null,"",location.pathname);
  mode="play";startGame();}
 setScreen("menu");
});
/* auto-join from ?room= */
var q=new URLSearchParams(location.search).get("room");
if(q){switchMode("online");$("join-code").value=q.toUpperCase();
 initFirebase().then(function(){joinByCode(q);}).catch(function(){});}
})();
