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
 gameId:0,seats:{},loadedEpoch:0,transitioning:false,adoptingEpoch:0,
 handledPhase:"",execId:"",started:false,drawFrom:null,rematchFrom:null,
 rematchSent:false,rematchState:null,rematchTimer:null,rematchNext:null,
 pendingNext:null,joiningNextCode:null,creatingNext:false,
 snapshotTimer:null,colorChoice:"random"};
/* Remember last room+color locally: if anonymous-auth uid changes
   (iOS Safari storage eviction / private mode), rejoining the same
   code can reclaim our old slot while it is offline instead of
   hitting "房間已滿" and landing on a fresh board. */
function rememberRoom(){
 try{localStorage.setItem("cheess-room",
   JSON.stringify({code:O.code,color:O.my}));}catch(e){}
}
function recalledRoom(){
 try{return JSON.parse(localStorage.getItem("cheess-room")||"null");}
 catch(e){return null;}
}
function forgetRoom(){try{localStorage.removeItem("cheess-room");}catch(e){}}
function clearJoinInput(){var e=$("join-code");if(e)e.value="";}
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
  mode="online";startGame();clearJoinInput();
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
 O.drawFrom=null;O.rematchFrom=null;O.rematchSent=false;O.gameId=0;
 O.seats={};O.loadedEpoch=0;O.transitioning=false;O.adoptingEpoch=0;
 O.rematchState=null;O.rematchNext=null;O.pendingNext=null;O.joiningNextCode=null;O.creatingNext=false;clearTimeout(O.rematchTimer);
 forgetRoom();clearJoinInput();
 updateOnlinePanel();
}

/* --- input gating: only my color, only when opponent present --- */
function myInput(){
 if(!isOnline()||!O.my||!O.players.w||!O.players.b||O.transitioning)return false;
 if(isPlanning())return S.planColor===O.my;
 if(S.phase==="counterChoice"||S.phase==="playerReaction")
   return defenderColor()===O.my;
 return S.phase==="player"&&S.turnColor===O.my;
}
document.getElementById("boardwrap").addEventListener("click",function(ev){
 /* Only gate square clicks. The game-over overlay lives inside
    #boardwrap: gating every click in capture phase swallowed the
    result-modal buttons （再來一局/復盤） because post-game myInput()
    is false — that was the dead-buttons bug. */
 if(ev.target&&ev.target.closest&&
    ev.target.closest(".overlay,button:not(.sq)"))return;
 if(isOnline()&&!myInput()&&!anim){ev.stopPropagation();ev.preventDefault();
  transientMsg=!O.code?"先建立或加入房間":(!(O.players.w&&O.players.b)?"等朋友加入房間…":"等對方下棋…");
  render();}
},true);

/* --- snapshot sync (public, no secrets) --- */
/* Review history travels in the snapshot (board as a 100-char
   string: '.' empty, else type letter, uppercase = white) so a
   refresh/reconnect restores the full game incl. post-game review,
   not just the final position. */
function encodeBoard(b){
 return b.map(function(p){
   return p?(p.c==="w"?p.t.toUpperCase():p.t):".";}).join("");
}
function decodeBoard(s){
 var out=new Array(N*N).fill(null);
 if(typeof s!=="string")return out;
 for(var i=0;i<Math.min(N*N,s.length);i++){
   var ch=s[i];if(ch===".")continue;
   out[i]={t:ch.toLowerCase(),c:ch===ch.toUpperCase()?"w":"b",id:"h"+i};
 }
 return out;
}
function makeSnapshot(overrides){
 /* points are authoritative in the snapshot; logLen versions it so
    a stale snapshot can never overwrite newer local state */
 /* board as sparse {index:piece} object, NOT an array: cleanRTDB
    strips nulls from arrays, which shifted every piece index and
    corrupted the position on refresh/reconnect (live play via
    actions looked fine, snapshot restore was wrong) */
 var boardObj={};
 S.board.forEach(function(p,i){if(p)boardObj[i]={t:p.t,c:p.c,id:p.id};});
 var o=overrides||{};
 return {epoch:o.epoch||O.gameId||1,board:boardObj,
  points:o.points||{w:S.points.w,b:S.points.b},
  capturedBy:S.capturedBy,turnNo:o.turnNo||S.turnNo,
  turnColor:o.turnColor||S.turnColor,log:S.log,logLen:S.log.length,
  lastMove:S.lastMove,
  winner:S.winner,winReason:S.winReason,draw:!!S.draw,
  history:o.history||gameHistory.map(function(h,i){var last=i===gameHistory.length-1;
    return{
    b:encodeBoard(h.board),
    points:(last&&o.points)?o.points:h.points,capturedBy:h.capturedBy,
    turnNo:(last&&o.turnNo)?o.turnNo:h.turnNo,
    notation:h.notation,lastMove:h.lastMove,
    arrowFail:!!h.arrowFail};})};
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
 if(!snap||!snap.board)return false;
 var snapEpoch=snap.epoch||O.gameId||1;
 if(O.gameId&&snapEpoch<O.gameId)return false; /* stale epoch */
 if(O.gameId&&snapEpoch>O.gameId){adoptEpochState({epoch:snapEpoch,seats:O.seats});return false;}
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
 if(S.phase==="over")O.drawFrom=null;
 var hist=normArr(snap.history);
 if(hist.length){
   gameHistory=hist.map(function(h){var c=h.capturedBy||{};
     return {board:decodeBoard(h.b),points:clampPoints(h.points),
      capturedBy:{w:normArr(c.w),b:normArr(c.b)},turnNo:h.turnNo||1,
      notation:h.notation||"",lastMove:h.lastMove||null,
      arrowFail:!!h.arrowFail};});
   reviewIdx=null;
 }else{
   gameHistory=[];reviewIdx=null;pushHistory("線上同步",S.lastMove,false);
 }
 undoStack=[snapshot()];selected=null;selectedMoves=[];hintMove=null;
 O.loadedEpoch=snapEpoch;O.seenLogLen=S.log.length;
 flipped=(O.my==="b");render();return true;
}
function writeSnapshot(phaseKind,overrides){
 clearTimeout(O.snapshotTimer);O.pendingSnap=null;
 if(!O.roomRef||O.transitioning||O.loadedEpoch!==O.gameId)return;
 /* never overwrite a newer snapshot with stale local state
    (e.g. visibility flush from a client that missed moves) */
 if(typeof O.seenLogLen==="number"&&S.log.length<O.seenLogLen)return;
 O.seenLogLen=S.log.length;
 var upd={};upd["public/snapshot"]=cleanRTDB(makeSnapshot(overrides));
 if(phaseKind)upd["public/phase"]={kind:phaseKind,epoch:O.gameId,by:O.uid,ts:Date.now()};
 roomPath("").update(upd).catch(function(e){omsg("同步失敗："+e.message,true);});
}
function writeSnapshotSoon(phaseKind,overrides){
 clearTimeout(O.snapshotTimer);
 O.pendingSnap={kind:phaseKind,overrides:overrides};
 O.snapshotTimer=setTimeout(function(){
   writeSnapshot(phaseKind,overrides);},250);
}
function offlineBlock(){
 if(navigator.onLine!==false)return false;
 transientMsg="⚠ 目前離線，恢復連線後再下（避免兩邊局面分岔）";
 omsg("離線中：走棋已擋下，連線恢復會自動重新同步",true);
 render();return true;
}
function sendAction(a){
 a.uid=O.uid;a.ts=Date.now();a.epoch=O.gameId;
 roomPath("public/actions").push(cleanRTDB(a)).catch(function(e){omsg("送出失敗："+e.message,true);});
}
/* Self-heal from the public snapshot: if it is at least as new as
   local state (log length) and we are not mid-planning/execution,
   adopt its points verbatim. A snapshot ahead of local log means
   missed actions — reload it wholesale. Stale snapshots ignored. */
function adoptSnapshotPoints(snap){
 if(!snap||!snap.points||!S)return;
 if(snap.epoch&&snap.epoch!==O.gameId)return;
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
 if(offlineBlock())return;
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
 /* snapshot overrides: turn/points only update in the animation
    callback, but a refresh must already see post-move state */
 writeSnapshotSoon("turn",{points:pts,turnColor:opp(color),
   turnNo:S.turnNo+(color==="b"?1:0)});
};
var _confirm=confirmPlanning;
confirmPlanning=function(){
 if(!isOnline())return _confirm();
 if(offlineBlock())return; /* planning kept, confirm again online */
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
 burstBanner="大攻勢已秘密鎖定（不可反悔），等對方盲選反應或大反擊…（對方不知道幾步、打哪）";
 selected=null;selectedMoves=[];render();
 Promise.resolve().then(function(){
   return roomPath("private/"+O.uid).set(cleanRTDB({burstId:burstId,epoch:O.gameId,queue:queue}));
  }).then(function(){return roomPath("public/phase").set(
    {kind:"burstDeclared",epoch:O.gameId,attacker:attacker,id:burstId,by:O.uid,ts:Date.now()});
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
     cleanRTDB({burstId:b.id,epoch:O.gameId,defType:type,queue:queue}));
  }).then(function(){return roomPath("public/phase").set(
    {kind:"defenderLocked",epoch:O.gameId,attacker:b.attacker,id:b.id,by:O.uid,ts:Date.now()});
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
 if(S.phase==="executing"||S.phase==="over"||isPlanning())return;
 var waiting=S.phase==="onlineWait"||S.phase==="counterChoice"||
   S.phase==="playerReaction"||
   (S.phase==="player"&&S.turnColor!==O.my);
 if(!waiting)return;
 roomPath("public/phase").once("value").then(function(snap){
   restorePhase(snap.val());
 }).catch(function(){});
},2000);
/* Rebuild local phase from the public phase node. Used on join/
   refresh/reconnect and by the watchdog: previously only the
   defender's burstDeclared was restored, so an attacker refreshing
   while waiting landed in "player" phase and could move again, and
   a defender refreshing after locking waited forever. */
function restorePhase(phase){
 if(!phase||!O.my||S.phase==="executing"||S.phase==="over")return;
 if(phase.epoch&&phase.epoch!==O.gameId)return;
 /* snapshot reload may have reset us to "player" after this phase
    was already handled once — allow re-driving it */
 var key=phase.kind+":"+phase.id+":"+(phase.by||"");
 if(S.phase==="player"&&O.handledPhase===key)O.handledPhase="";
 var mine=phase.attacker===O.my;
 if(phase.kind==="burstDeclared"){
   if(!mine){onPhase(phase);return;}
   if(S.phase!=="onlineWait"){
     S.burst={attacker:O.my,queue:[],results:[],counter:null,
       counterResults:[],seq:null,seqIdx:0,currentPrefix:null,
       cost:0,counterCost:0,id:phase.id};
     S.phase="onlineWait";
     burstBanner="大攻勢已秘密鎖定，等對方盲選反應或大反擊…";
     selected=null;selectedMoves=[];render();
   }
   return;
 }
 if(phase.kind==="defenderLocked"){
   if(mine){onPhase(phase);return;} /* attacker reveals */
   if(S.phase!=="onlineWait"){
     S.phase="onlineWait";
     burstBanner="防禦已秘密鎖定，等攻方揭曉佈局…";
     selected=null;selectedMoves=[];render();
   }
   return;
 }
 if(phase.kind==="reveal"){
   if(!mine){onPhase(phase);return;} /* defender executes */
   if(S.phase!=="onlineWait"){S.phase="onlineWait";
     burstBanner="佈局已揭曉，等對方揭曉應對並執行…";render();}
   return;
 }
 if(phase.kind==="execute")startExecution(phase);
}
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
 if(phase.combatFlips){
   /* per step: array of per-battle rolls (nested arrays may come
      back from RTDB as numeric-keyed objects); legacy phases carry
      booleans and pass through untouched (engine treats them as
      final results) */
   var normFlips=function(a){return normArr(a).map(function(v){
     return (v&&typeof v==="object")?normArr(v):v;});};
   b.combatFlips={atk:normFlips(phase.combatFlips.atk),
     def:normFlips(phase.combatFlips.def)};
 }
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
 if(phase.epoch&&phase.epoch!==O.gameId)return;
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
    return roomPath("public/phase").set({kind:"reveal",epoch:O.gameId,attacker:O.my,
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
    /* combat rolls generated once at reveal and carried in the
       execute phase, so both clients resolve identically: per
       queued step, one uniform roll in (0,1) per possible blocker
       battle (max 4). Success = roll < combatOdds(attacker,
       blocker)/100 at execution, when blocker types are known —
       syncing the roll (not a boolean) is what makes the odds
       matrix work online. */
    var stepRolls=function(){var a=[],i;
      for(i=0;i<4;i++)a.push(0.001+Math.random()*0.998);return a;};
    var flips={atk:normArr(phase.queue).map(stepRolls),
               def:dq.map(stepRolls)};
    var exec={kind:"execute",epoch:O.gameId,attacker:phase.attacker,id:phase.id,
      queue:cleanRTDB(normArr(phase.queue)),defType:priv.defType,
      defQueue:cleanRTDB(dq),pointsAfter:ptsAfter,combatFlips:flips,
      by:O.uid,ts:Date.now()};
    return roomPath("public/phase").set(exec).then(function(){startExecution(exec);});
  }).catch(function(e){omsg("執行同步失敗："+e.message,true);});
  return;
 }
 if(phase.kind==="execute"&&phase.attacker===O.my)startExecution(phase);
}

function applyRemoteAction(a){
 if(!a||a.uid===O.uid)return;
 if(a.epoch&&a.epoch!==O.gameId)return; /* stale game */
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
   clearDrawOffer();
   S.winner=opp(a.color);S.winReason=colorName(a.color)+"認輸";
   S.phase="over";S.burst=null;logLine((a.color==="w"?"白":"黑")+" 認輸",true);
   render();return;}
 if(a.type==="drawOffer"){if(S.phase==="over")return;O.drawFrom=a.color;updateOnlinePanel();
   transientMsg="對方提和，在線上對戰區接受或拒絕";render();return;}
 if(a.type==="drawAccept"){if(S.phase==="over")return;O.drawFrom=null;S.draw=true;S.winner=null;S.winReason="雙方同意和棋";
   S.phase="over";logLine("雙方同意和棋",true);render();return;}
 if(a.type==="drawDecline"){O.drawFrom=null;transientMsg="對方拒絕和棋，繼續對局";render();return;}
 if(a.type==="rematchOffer"){ /* legacy client: persist its offer */
   writeRematchOffer(a.color,a.uid);return;}
 if(a.type==="rematchCancel"){cancelRematchOffer(a.color);return;}
}

/* --- buttons that must go through the network --- */
function captureBtn(id,fn,passFn){
 $(id).addEventListener("click",function(ev){
  if(!isOnline())return;
  if(passFn&&passFn())return; /* let the normal handler run */
  ev.stopPropagation();ev.preventDefault();fn();
 },true);
}
/* btn-undo doubles as 取消佈局 while planning: let that through */
captureBtn("btn-undo",function(){transientMsg="線上對戰不能悔棋";render();},
 function(){return isPlanning()||S.phase==="playerReaction";});
function oppOnline(){
 var u=O.my==="w"?O.players.b:O.players.w;
 var seen=u?O.presence[u]:null;
 return seen===true||!!(seen&&Date.now()-seen<45000);
}
/* --- rematch state machine (persistent, epoch-scoped) ---
   Offers live in public/rematch, NOT the action log: actions are
   skipped on (re)join, so an offer made while the opponent was
   offline / before a refresh used to vanish. Both colors offering
   = consent; a transaction claims the single starter, and the
   epoch transition itself is a transaction on public/ so double
   clicks / simultaneous accepts can only reset+swap once. */
function currentSeats(){
 var seats={w:(O.seats&&O.seats.w)||O.players.w||null,
            b:(O.seats&&O.seats.b)||O.players.b||null};
 return seats;
}
function clearDrawOffer(){if(O.drawFrom){O.drawFrom=null;updateOnlinePanel();}}
function deriveRematchFlags(){
 var r=O.rematchState,offers=(r&&r.epoch===O.gameId&&r.offers)||{};
 O.rematchSent=!!(O.my&&offers[O.my]);
 O.rematchFrom=(O.my&&offers[opp(O.my)])?opp(O.my):null;
}
function writeRematchOffer(color,uid){
 if(!O.roomRef||!color)return Promise.resolve();
 var epoch=O.gameId,seats=currentSeats();
 return roomPath("public/rematch").transaction(function(cur){
   if(cur&&cur.epoch>epoch)return;
   if(!cur||cur.epoch<epoch)cur={epoch:epoch,status:"offered",offers:{}};
   if(cur.status==="ready"||cur.nextCode)return;
   cur.offers=cur.offers||{};
   if(!cur.offers[color])cur.offers[color]={uid:uid||O.uid,ts:Date.now()};
   if(seats.w&&seats.b)cur.seatsBefore=seats;
   cur.updatedBy=O.uid;cur.ts=Date.now();
   return cur;
 }).then(function(){attemptStartRematch(false);})
 .catch(function(e){omsg("再來一局邀請失敗："+e.message,true);});
}
function cancelRematchOffer(color){
 if(!O.roomRef||!color)return Promise.resolve();
 var epoch=O.gameId;
 return roomPath("public/rematch").transaction(function(cur){
   if(!cur||cur.epoch!==epoch||cur.status!=="offered")return;
   if(cur.offers)delete cur.offers[color];
   if(!cur.offers||(!cur.offers.w&&!cur.offers.b))return null;
   cur.updatedBy=O.uid;cur.ts=Date.now();return cur;
 }).catch(function(e){omsg("取消邀請失敗："+e.message,true);});
}
function rematchAge(v){return Date.now()-((v&&(v.startedAt||v.ts))||0);}
function onRematchState(v){
 if(v&&v.epoch&&v.epoch<O.gameId)v=null;
 O.rematchState=v||null;deriveRematchFlags();
 if(S&&S.phase==="over")clearDrawOffer();
 updateOnlinePanel();render();
 if(!v||v.epoch!==O.gameId)return;
 if(v.nextCode){onRematchNext({code:v.nextCode,epoch:v.epoch,fromCode:O.code,
   seatsBefore:v.seatsBefore,createdBy:v.creator});return;}
 var offers=v.offers||{};
 if(offers.w&&offers.b){
   if(v.status==="creating"||v.status==="starting")scheduleRematchRecovery(v);
   attemptStartRematch(false);
 }
}
function scheduleRematchRecovery(v){
 clearTimeout(O.rematchTimer);
 O.rematchTimer=setTimeout(function(){
   var r=O.rematchState;
   if(!r||r.epoch!==O.gameId||r.nextCode)return;
   render(); /* refresh retry label */
   if(rematchAge(r)>4000)attemptStartRematch(true);
   else scheduleRematchRecovery(r);
 },850);
}
function attemptStartRematch(force){
 if(!O.roomRef||O.creatingNext||O.joiningNextCode||O.rematchNext)return;
 if(O.transitioning&&!force)return;
 var epoch=O.gameId,oldCode=O.code,myOldColor=O.my;
 roomPath("public/rematch").transaction(function(cur){
   if(!cur||cur.epoch!==epoch||cur.nextCode||cur.status==="ready")return;
   var offers=cur.offers||{};
   if(!offers.w||!offers.b)return;
   if(cur.failedAt&&!force&&Date.now()-cur.failedAt<=4000)return;
   var creating=(cur.status==="creating"||cur.status==="starting");
   if(creating&&!force&&rematchAge(cur)<=4000)return;
   if(creating&&cur.creator===O.uid&&!force)return;
   cur.status="creating";cur.creator=O.uid;cur.starter=O.uid;
   cur.startedAt=Date.now();cur.ts=Date.now();
   var seatsNow=currentSeats();
   if(seatsNow.w&&seatsNow.b)cur.seatsBefore=seatsNow;
   else if(offers.w.uid&&offers.b.uid)
     cur.seatsBefore={w:offers.w.uid,b:offers.b.uid};
   return cur;
 }).then(function(res){
   var claim=res.snapshot&&res.snapshot.val();
   if(res.committed&&claim&&claim.creator===O.uid)
     createNextRoom(claim,oldCode,myOldColor);
   else if(O.rematchState)scheduleRematchRecovery(O.rematchState);
 }).catch(function(e){omsg("再來一局同步失敗："+e.message,true);
   if(O.rematchState)scheduleRematchRecovery(O.rematchState);});
}
function createNextRoom(claim,oldCode,myOldColor){
 if(O.creatingNext)return;
 O.creatingNext=true;clearDrawOffer();
 var newColor=opp(myOldColor);
 transientMsg="雙方已同意，正在建立新房間…";render();
 createRoomWithColor(newColor).then(function(code){
   O.pendingNext={code:code,color:newColor,oldCode:oldCode,epoch:claim.epoch};
   return publishNextRoom(claim,oldCode);
 }).then(function(){
   O.creatingNext=false;
   var pn=O.pendingNext;
   if(pn)joinNextRoom(pn.code,pn.color,true);
 }).catch(function(e){
   O.creatingNext=false;
   omsg("建立新房間失敗，可點按鈕重試："+e.message,true);
   transientMsg="建立新房間失敗，點「再來一局」重試";render();
   /* fall back to offered so either side can retry the claim */
   if(O.code===oldCode&&O.roomRef){
     roomPath("public/rematch").transaction(function(cur){
       if(!cur||cur.epoch!==claim.epoch||cur.nextCode)return;
       if(cur.creator!==O.uid)return;
       cur.status="offered";cur.creator=null;cur.starter=null;
       cur.startedAt=null;cur.failedAt=Date.now();cur.ts=Date.now();return cur;
     }).catch(function(){});
   }
 });
}
function publishNextRoom(claim,oldCode){
 var pn=O.pendingNext;
 if(!pn||O.code!==oldCode)return Promise.resolve();
 var next={code:pn.code,epoch:claim.epoch,fromCode:oldCode,
   createdBy:O.uid,seatsBefore:claim.seatsBefore||currentSeats(),ts:Date.now()};
 return roomPath("public/rematch").transaction(function(cur){
   if(!cur||cur.epoch!==claim.epoch)return;
   if(cur.nextCode&&cur.nextCode!==pn.code)return;
   cur.status="ready";cur.nextCode=pn.code;cur.ts=Date.now();return cur;
 }).then(function(res){
   if(!res.committed&&!(res.snapshot.val()&&
      res.snapshot.val().nextCode===pn.code))
     throw new Error("新房號發布失敗");
   return roomPath("public/rematchNext").set(cleanRTDB(next));
 });
}
function onRematchNext(v){
 if(!v||!v.code||v.code===O.code)return;
 if(v.fromCode&&v.fromCode!==O.code)return;
 if(v.epoch&&O.gameId&&v.epoch!==O.gameId)return;
 O.rematchNext=v;clearDrawOffer();updateOnlinePanel();render();
 joinNextRoom(v.code,opp(O.my),v.createdBy===O.uid);
}
function joinNextRoom(code,color,isCreator){
 if(!code||code===O.code||O.joiningNextCode===code)return;
 O.joiningNextCode=code;clearDrawOffer();clearTimeout(O.rematchTimer);
 setTimeout(function(){if(O.code!==code&&O.joiningNextCode===code){
   O.joiningNextCode=null;transientMsg="加入新房間逾時，點按鈕重試";render();}},6000);
 transientMsg="新房間 "+code+" 已建立，正在加入（交換先後手）…";
 omsg("正在加入新房間 "+code);render();
 if(isCreator){
   /* creator already occupies the swapped-color slot */
   joinRoom(code,color);
 }else{
   /* claim the open (swapped-color) slot through the normal path;
      remembered color is updated first for uid-reclaim logic */
   try{localStorage.setItem("cheess-room",
     JSON.stringify({code:code,color:color}));}catch(e){}
   joinByCode(code);
 }
}
function requestRematch(){
 if(O.pendingNext&&O.code===O.pendingNext.oldCode){
   var pn=O.pendingNext,claim=O.rematchState||{epoch:O.gameId};
   publishNextRoom(claim,pn.oldCode).then(function(){
     joinNextRoom(pn.code,pn.color,true);
   }).catch(function(e){omsg("新房號發布失敗："+e.message,true);});
   return;}
 if(O.rematchNext){joinNextRoom(O.rematchNext.code,opp(O.my),
   O.rematchNext.createdBy===O.uid);return;}
 if(!O.code){transientMsg="先建立或加入房間";render();return;}
 if(S.phase!=="over"){transientMsg="對局結束後才能再來一局";render();return;}
 clearDrawOffer();
 var r=O.rematchState,offers=(r&&r.offers)||{};
 if(offers.w&&offers.b){
   if((r.status==="creating"||r.status==="starting")&&rematchAge(r)<=4000&&!O.creatingNext){
     transientMsg="雙方已同意，正在建立新房間…";render();return;}
   transientMsg="重新建立新房間…";render();
   attemptStartRematch(true);return;}
 if(O.transitioning){transientMsg="同步中…";render();return;}
 if(O.rematchSent&&!O.rematchFrom){
   transientMsg="已取消再來一局邀請";
   cancelRematchOffer(O.my).then(function(){render();});render();return;}
 transientMsg=O.rematchFrom?"已接受，交換先後手開新房間…":
   (oppOnline()?"已邀請再來一局（交換先後手），等對方接受（再點一次取消）"
   :"對方目前離線：邀請已保存，他回來會看到（再點一次取消）");
 writeRematchOffer(O.my,O.uid).then(function(){render();});
 render();
}
function adoptEpochState(state){
 if(!state||!state.epoch||!O.roomRef)return;
 if(state.epoch<O.gameId)return;
 if(state.epoch===O.gameId){
   if(state.seats){O.seats=state.seats;
     var mine=state.seats.w===O.uid?"w":(state.seats.b===O.uid?"b":O.my);
     if(mine!==O.my){O.my=mine;flipped=(O.my==="b");rememberRoom();}
   }
   return;
 }
 if(O.adoptingEpoch===state.epoch)return;
 O.adoptingEpoch=state.epoch;O.transitioning=true;
 O.gameId=state.epoch;O.seats=state.seats||{};
 var mine2=O.seats.w===O.uid?"w":(O.seats.b===O.uid?"b":O.my);
 O.my=mine2;flipped=(O.my==="b");rememberRoom();
 O.handledPhase="";O.execId="";O.drawFrom=null;
 O.rematchState=null;O.rematchFrom=null;O.rematchSent=false;
 O.seenLogLen=0;O.loadedEpoch=0;clearTimeout(O.snapshotTimer);O.pendingSnap=null;
 roomPath("public/snapshot").once("value").then(function(snap){
   var v=snap.val();
   if(v&&(!v.epoch||v.epoch===O.gameId))loadSnapshot(v);
   else if(v&&v.epoch>O.gameId){O.adoptingEpoch=0;
     adoptEpochState({epoch:v.epoch,seats:O.seats});return;}
   O.transitioning=false;O.adoptingEpoch=0;
   transientMsg="新局開始，你執"+colorName(O.my)+"（交換先後手）";
   omsg("新局開始，你是"+colorName(O.my));
   updateOnlinePanel();render();
   return roomPath("public/phase").once("value");
 }).then(function(ps){if(ps)restorePhase(ps.val());})
 .catch(function(e){O.transitioning=false;O.adoptingEpoch=0;
   omsg("新局同步失敗，請重新整理："+e.message,true);});
}
function requestRematch(){
 if(!O.code){transientMsg="先建立或加入房間";render();return;}
 if(S.phase!=="over"){transientMsg="對局結束後才能再來一局";render();return;}
 if(O.transitioning){transientMsg="新局同步中…";render();return;}
 var r=O.rematchState;
 if(r&&r.epoch===O.gameId&&r.status==="starting"){
   transientMsg="雙方已同意，新局準備中…";render();return;}
 if(O.rematchSent&&!O.rematchFrom){ /* second tap cancels my offer */
   transientMsg="已取消再來一局邀請";
   cancelRematchOffer(O.my).then(function(){render();});render();return;}
 transientMsg=O.rematchFrom?"已接受，交換先後手開新局…":
   (oppOnline()?"已邀請再來一局（交換先後手），等對方接受（再點一次取消）"
   :"對方目前離線：邀請已保存，他回來會看到（再點一次取消）");
 writeRematchOffer(O.my,O.uid).then(function(){render();});
 render();
}
captureBtn("btn-restart",requestRematch);
captureBtn("again",requestRematch);
captureBtn("btn-resign",function(){
 if(S.phase==="over"){transientMsg="對局已結束";render();return;}
 if(!O.code)return;
 if(!resignArmed){resignArmed=true;render();return;}
 resignArmed=false;gameToken++;cancelAnim();clearDrawOffer();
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
  /* explicit LOCAL persistence: same anonymous uid across refresh,
     so the room slot is still ours when we come back */
  firebase.auth().setPersistence(firebase.auth.Auth.Persistence.LOCAL)
  .catch(function(){}).then(function(){
   return firebase.auth().signInAnonymously();}).then(function(cred){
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
function initialSnapshot(epoch){
 var keep=S;S=newState();
 /* history must reset too: makeSnapshot otherwise maps the OLD
    game's gameHistory into the new game's snapshot */
 var snap=makeSnapshot({epoch:epoch||1,history:[{
   b:encodeBoard(S.board),points:{w:S.points.w,b:S.points.b},
   capturedBy:{w:[],b:[]},turnNo:1,notation:"開局",lastMove:null,
   arrowFail:false}]});
 S=keep;return snap;
}
function createRoomWithColor(chosen){
 return initFirebase().then(function(){
  var attempt=function(tries){
   if(tries<=0)throw new Error("房號都被佔用了，再試一次");
   var code=genCode(),ref=firebase.database().ref("rooms/"+code);
   if(code===O.code)return attempt(tries-1);
   var slot=chosen==="w"?"white":"black";
   return ref.child("players").once("value").then(function(snap){
    var p=snap.val()||{};
    if(p.white||p.black)return attempt(tries-1);
    return ref.child("players/"+slot).transaction(function(cur){
      if(cur)return;return O.uid;
    }).then(function(res){
      if(!res.committed)return attempt(tries-1);
      var seats={};seats[chosen]=O.uid;
      return ref.child("public").set({gameId:1,
        state:{epoch:1,seats:seats},
        phase:{kind:"waiting",epoch:1,by:O.uid,ts:Date.now()},
        snapshot:cleanRTDB(initialSnapshot(1)),presence:{}})
        .then(function(){return code;});
    });
   });
  };
  return attempt(50);
 });
}
function createRoom(){
 var chosen=O.colorChoice==="random"?(Math.random()<0.5?"w":"b"):O.colorChoice;
 createRoomWithColor(chosen).then(function(code){
   joinRoom(code,chosen,true);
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
    if(p.white&&p.black){
      /* uid changed (storage evicted): if this is the room/color we
         remember and that slot is offline, reclaim it */
      var rec=recalledRoom();
      if(rec&&rec.code===code&&(rec.color==="w"||rec.color==="b")){
        var slotUid=rec.color==="w"?p.white:p.black;
        return ref.child("public/presence/"+slotUid).once("value")
        .then(function(ps){
          var seen=ps.val();
          if(seen&&Date.now()-seen<45000){
            omsg("房間已滿（已有兩位玩家）",true);return;}
          var slot=rec.color==="w"?"white":"black";
          return ref.child("players/"+slot).transaction(function(cur){
            return cur===slotUid?O.uid:undefined;
          }).then(function(res){
            if(res.committed){omsg("已回到原本的房間與顏色");
              ref.child("public/state").transaction(function(cur){
                if(!cur)return;cur.seats=cur.seats||{};
                cur.seats[rec.color]=O.uid;return cur;})
                .catch(function(){}).then(function(){joinRoom(code,rec.color);});}
            else omsg("房間已滿（已有兩位玩家）",true);
          });
        });
      }
      omsg("房間已滿（已有兩位玩家）",true);return;
    }
    var color=p.white?"b":"w",slot=color==="w"?"white":"black";
    return ref.child("players/"+slot).transaction(function(cur){
      if(cur)return;return O.uid;
    }).then(function(res){
      if(!res.committed){omsg("房間剛被別人加入了",true);return;}
      return ref.child("public/state").transaction(function(cur){
        if(!cur)return;cur.seats=cur.seats||{};
        cur.seats[color]=O.uid;return cur;})
        .catch(function(){}).then(function(){joinRoom(code,color);});
    });
  });
 }).catch(function(e){omsg("加入失敗："+e.message+
   "（請確認匿名登入已啟用、資料庫規則已發布）",true);});
}
function joinRoom(code,color,created){
 if(O.roomRef&&O.code&&O.code!==code){
   try{roomPath("public/presence/"+O.uid).remove();}catch(e){}
   O.roomRef.off();clearTimeout(O.rematchTimer);clearTimeout(O.snapshotTimer);
 }
 O.code=code;O.my=color;O.handledPhase="";O.execId="";O.seenLogLen=0;
 O.drawFrom=null;O.rematchFrom=null;O.rematchSent=false;O.rematchState=null;
 O.rematchNext=null;O.pendingNext=null;O.creatingNext=false;
 if(O.joiningNextCode===code)O.joiningNextCode=null;
 O.gameId=0;O.seats={};O.loadedEpoch=0;O.transitioning=true;O.adoptingEpoch=0;
 O.roomRef=firebase.database().ref("rooms/"+code);
 history.replaceState(null,"","?room="+code);
 rememberRoom();clearJoinInput();
 startGame();
 var pres=roomPath("public/presence/"+O.uid);
 pres.onDisconnect().remove();pres.set(Date.now());
 O.players={w:null,b:null};O.players[color]=O.uid;
 /* Read players+public together first and pin epoch/seats before
    any listener fires: separate listeners used to race, so a
    rematch epoch/snapshot could land before gameId (or vice versa)
    and the new game was ignored or loaded with old colors. */
 Promise.all([roomPath("players").once("value"),
              roomPath("public").once("value")]).then(function(res){
  var p=res[0].val()||{},pub=res[1].val()||{};
  O.players={w:p.white||null,b:p.black||null};
  var state=pub.state||null;
  O.gameId=(state&&state.epoch)||pub.gameId||
    (pub.snapshot&&pub.snapshot.epoch)||1;
  O.seats=(state&&state.seats)||{w:p.white||null,b:p.black||null};
  var mine=O.seats.w===O.uid?"w":(O.seats.b===O.uid?"b":
    (p.white===O.uid?"w":(p.black===O.uid?"b":color)));
  O.my=mine;flipped=(O.my==="b");rememberRoom();
  if(!state&&O.players.w&&O.players.b){
    /* migrate pre-epoch rooms so rematch has authoritative seats */
    roomPath("public/state").transaction(function(cur){
      if(cur)return;return {epoch:O.gameId,seats:currentSeats()};
    }).catch(function(){});
  }
  if(pub.snapshot)loadSnapshot(pub.snapshot);
  else O.loadedEpoch=O.gameId;
  O.transitioning=false;
  restorePhase(pub.phase);
  onRematchState(pub.rematch||null);
  if(pub.rematchNext)onRematchNext(pub.rematchNext);
  updateOnlinePanel();render();
 }).catch(function(e){O.transitioning=false;
   omsg("同步房間失敗："+e.message,true);});
 roomPath("players").on("value",function(snap){
   var p=snap.val()||{};O.players={w:p.white||null,b:p.black||null};
   /* public/state seats are authoritative; players/ is a mirror.
      Only derive color from players in pre-epoch rooms. */
   if(!O.seats.w&&!O.seats.b){
     var mine=p.white===O.uid?"w":(p.black===O.uid?"b":O.my);
     if(mine!==O.my){O.my=mine;flipped=(O.my==="b");}
   }else if(O.seats.w&&O.seats.b&&
     (p.white!==O.seats.w||p.black!==O.seats.b)&&
     (O.seats.w===O.uid||O.seats.b===O.uid)){
     roomPath("players").update({white:O.seats.w,black:O.seats.b})
       .catch(function(){});
   }
   updateOnlinePanel();render();
 },function(e){omsg("讀取玩家失敗："+e.message+"（規則未發布？）",true);});
 roomPath("public/presence").on("value",function(snap){
   O.presence=snap.val()||{};updateOnlinePanel();});
 roomPath("public/state").on("value",function(snap){
   adoptEpochState(snap.val());});
 roomPath("public/gameId").on("value",function(snap){
   var gid=snap.val()||1;
   if(gid>O.gameId){ /* legacy transition without state */
     roomPath("public").once("value").then(function(ps){
       var pub=ps.val()||{};
       adoptEpochState(pub.state||{epoch:gid,seats:currentSeats()});
     }).catch(function(){});
   }
 });
 roomPath("public/rematch").on("value",function(snap){
   onRematchState(snap.val());});
 roomPath("public/rematchNext").on("value",function(snap){
   onRematchNext(snap.val());});
 /* child_added replays history on (re)join; snapshot already contains
    those moves, so skip everything that existed at join time.
    Rematch offers no longer ride this log (see public/rematch). */
 roomPath("public/actions").once("value").then(function(snap){
   var seen={};var cur=snap.val()||{};
   Object.keys(cur).forEach(function(k){seen[k]=1;});
   roomPath("public/actions").on("child_added",function(s2){
     if(seen[s2.key])return;seen[s2.key]=1;
     applyRemoteAction(s2.val());});
 });
 roomPath("public/phase").on("value",function(snap){restorePhase(snap.val());});
 /* authoritative snapshot self-heal (points / missed actions) */
 roomPath("public/snapshot").on("value",function(snap){
   var v=snap.val();if(!v)return;
   if(v.epoch&&v.epoch<O.gameId)return;
   if(v.epoch&&v.epoch>O.gameId){
     adoptEpochState({epoch:v.epoch,seats:O.seats});return;}
   if(typeof v.logLen==="number")
     O.seenLogLen=Math.max(O.seenLogLen||0,v.logLen);
   adoptSnapshotPoints(v);});
 updateOnlinePanel();
 omsg(created?("房間已建立，你執"+(color==="w"?"白":"黑")+"，等待對手加入。把連結或房號傳給朋友")
   :("已加入房間，你執"+(color==="w"?"白":"黑")));
 render();
}
/* acceptRematch replaced by requestRematch state machine above */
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
 var oppSeen=oppUid?O.presence[oppUid]:null;
 var oppState=!oppUid?"等朋友加入…":
   ((oppSeen===true||(oppSeen&&Date.now()-oppSeen<45000))
     ?"對方在線":"對方離線（等他回來）");
 info.innerHTML="🌐 房號 <b>"+O.code+"</b>・你執<b>"+(O.my==="w"?"白":"黑")+"</b>・"+oppState+
  (oppUid?"":'<br><span style="word-break:break-all">'+location.origin+location.pathname+
  "?room="+O.code+"</span>");
 /* copy invite only while waiting; once playing, one compact line */
 $("btn-copy-link").style.display=oppUid?"none":"";
 var msgEl=$("online-msg");
 if(msgEl&&oppUid&&/等待對手加入|已加入房間|房間已建立/.test(msgEl.textContent))
   msgEl.textContent="";
 var showDraw=!!O.drawFrom&&S&&S.phase!=="over"&&!O.rematchNext;
 $("online-draw").style.display=showDraw?"inline-block":"none";
 $("online-draw-no").style.display=showDraw?"inline-block":"none";
 $("online-rematch").style.display="none"; /* one rematch button only: result modal */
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
 if(S.phase==="over"){O.drawFrom=null;updateOnlinePanel();render();return;}
 sendAction({type:"drawAccept",color:O.my});
 S.draw=true;S.winner=null;S.winReason="雙方同意和棋";S.phase="over";
 logLine("雙方同意和棋",true);O.drawFrom=null;updateOnlinePanel();
 writeSnapshot("over");render();});
$("online-draw-no").addEventListener("click",function(){
 sendAction({type:"drawDecline",color:O.my});
 O.drawFrom=null;updateOnlinePanel();render();});
$("online-rematch").addEventListener("click",requestRematch);
$("join-code").addEventListener("focus",function(){this.select();});
/* presence heartbeat (timestamp): iOS suspends timers in background,
   so a stale timestamp = offline even if onDisconnect hasn't fired */
setInterval(function(){
 if(!isOnline()||!O.roomRef||!O.uid)return;
 if(document.visibilityState==="visible")
   roomPath("public/presence/"+O.uid).set(Date.now()).catch(function(){});
 updateOnlinePanel();
},12000);
/* reconnect / back-to-foreground: re-announce presence, pull the
   authoritative snapshot + phase, and re-drive any waiting state.
   Snapshot adoption is versioned (logLen) so this cannot roll back
   newer local state or duplicate moves. */
function resyncOnline(){
 if(!isOnline()||!O.roomRef||!O.uid)return;
 var pres=roomPath("public/presence/"+O.uid);
 pres.onDisconnect().remove();pres.set(Date.now()).catch(function(){});
 roomPath("public").once("value").then(function(snap){
   var pub=snap.val()||{};
   if(pub.state&&pub.state.epoch>O.gameId)adoptEpochState(pub.state);
   else{adoptSnapshotPoints(pub.snapshot);restorePhase(pub.phase);
     onRematchState(pub.rematch||null);}
 })
 .catch(function(){});
}
window.addEventListener("online",function(){
 omsg("連線恢復，重新同步中…");resyncOnline();});
window.addEventListener("offline",function(){
 omsg("離線中：走棋已擋下，恢復後自動同步",true);});
document.addEventListener("visibilitychange",function(){
 if(document.visibilityState==="visible")resyncOnline();
 else if(isOnline()&&O.roomRef&&O.code){
   /* flush pending snapshot before iOS freezes the page */
   if(O.pendingSnap)writeSnapshot(O.pendingSnap.kind,O.pendingSnap.overrides);
 }
});
/* render hook: online labels + button gating */
var _render=render;
render=function(){
 _render();
 if(!isOnline())return;
 var turnEl=$("turninfo");
 if(turnEl)turnEl.textContent="第 "+S.turnNo+" 回合・線上對戰";
 var burstBtn=$("btn-burst");
 if(burstBtn&&!isPlanning())burstBtn.disabled=!myInput()||S.points[O.my||"w"]<2||!!anim;
 var undoBtn=$("btn-undo");
 if(undoBtn){undoBtn.style.display=(isPlanning()||S.phase==="playerReaction")?"":"none";
   if(!isPlanning()&&S.phase!=="playerReaction")undoBtn.disabled=true;}
 var aux=$("btn-aux");
 if(aux&&!isPlanning()){aux.textContent="🤝 提和";aux.disabled=!O.code||S.phase!=="player";}
 if(S.phase==="over"&&(O.drawFrom||
   $("online-draw").style.display!=="none")){O.drawFrom=null;updateOnlinePanel();}
 var rstate=O.rematchState;
 var creating=rstate&&(rstate.status==="creating"||rstate.status==="starting");
 var rematchLabel=O.rematchNext?("加入新房間 "+O.rematchNext.code):
   (creating?(rematchAge(rstate)>4000?"新房間卡住了，點此重試":"正在建立新房間…"):(O.rematchFrom?
   "接受再來一局（交換先後手）":(O.rematchSent?
   "已邀請，等對方接受（點取消）":"再來一局（交換先後手）")));
 var rs=$("btn-restart");
 /* exactly one visible rematch control: result modal normally,
    this button only while reviewing (modal hidden) */
 if(rs){rs.textContent=rematchLabel;
   rs.style.display=(S.phase==="over"&&reviewIdx!==null)?"":"none";}
 var ag=$("again");
 if(ag&&S.phase==="over")ag.textContent=rematchLabel;
 var rg=$("btn-resign");
 if(rg)rg.textContent=resignArmed?"確定認輸？":"認輸";
};
/* --- main menu screens --- */
/* menu markup/CSS injected here: index.html upload has a size cap */
(function(){
 var st=document.createElement("style");st.textContent="  /* ===== main menu + per-mode screens ===== */\n  #mainmenu{display:none;max-width:460px;margin:8vh auto 0;padding:0 6px;text-align:center}\n  body[data-screen=\"menu\"] #mainmenu{display:block}\n  body[data-screen=\"menu\"] #statusbar,body[data-screen=\"menu\"] #layout{display:none}\n  #mainmenu h1{font-size:26px;margin:0 0 4px;letter-spacing:1px}\n  #mainmenu .sub{color:var(--muted);font-size:12.5px;margin-bottom:18px;line-height:1.5}\n  .menubtn{display:block;width:100%;text-align:left;background:var(--panel);border:1px solid var(--line);\n    border-radius:13px;padding:13px 16px;margin:9px 0;box-shadow:var(--shadow);cursor:pointer}\n  .menubtn:active{transform:scale(.985)}\n  .menubtn .t{font-size:17px;font-weight:800}\n  .menubtn .d{font-size:12px;color:var(--muted);margin-top:2px;line-height:1.45}\n  .menubtn.primary{border-color:var(--accent)}\n  .menubtn.small{padding:9px 16px}\n  .menubtn.small .t{font-size:14px}\n  #btn-back-menu{flex:0 0 auto;padding:4px 9px;min-height:28px;font-size:12px;font-weight:700;\n    border:1px solid var(--line);border-radius:8px;background:var(--panel2)}\n  /* online screen: only board + essential controls */\n  body[data-screen=\"online\"] #seg-mode,\n  body[data-screen=\"online\"] #seg-diff,\n  body[data-screen=\"online\"] .grouplabel,\n  body[data-screen=\"online\"] #tgl-dots,body[data-screen=\"online\"] #tgl-threat,\n  body[data-screen=\"online\"] #tgl-hint,body[data-screen=\"online\"] #tgl-autoflip,\n  body[data-screen=\"online\"] #tgl-handoff,body[data-screen=\"online\"] #btn-flip,\n  body[data-screen=\"online\"] #btn-hint,\n  body[data-screen=\"online\"] #reviewbar,body[data-screen=\"online\"] #rulesline,\n  body[data-screen=\"online\"] #loadpanel,\n  body[data-screen=\"online\"] #btn-save,body[data-screen=\"online\"] #btn-copy-code,\n  body[data-screen=\"online\"] #btn-load,body[data-screen=\"online\"] #go-undo\n  {display:none!important}\n  body[data-screen=\"online\"] #online-panel{display:block!important}\n  /* vs-computer / local screens: no online panel */\n  body[data-screen=\"play\"] #online-panel,body[data-screen=\"2p\"] #online-panel,\n  body[data-screen=\"spec\"] #online-panel{display:none!important}\n  body[data-screen=\"play\"] #tgl-autoflip,body[data-screen=\"play\"] #tgl-handoff{display:none!important}\n  .sq .condring{position:absolute;inset:3%;border-radius:50%;border:3px dashed rgba(128,60,180,.9);pointer-events:none;z-index:2}\n\n";document.head.appendChild(st);
 var main=document.querySelector("main");
 var tmp=document.createElement("div");tmp.innerHTML="<div id=\"mainmenu\"><svg class=\"arch-art\" viewBox=\"0 0 760 560\" aria-hidden=\"true\" fill=\"none\" stroke=\"#c9a24d\"><g opacity=\".55\" stroke-width=\"2\"><path d=\"M70 560 L70 210 Q70 110 170 40 Q270 110 270 210 L270 560\"/><path d=\"M490 560 L490 210 Q490 110 590 40 Q690 110 690 210 L690 560\"/><path d=\"M255 560 L255 170 Q255 60 380 8 Q505 60 505 170 L505 560\" opacity=\".7\"/><circle cx=\"380\" cy=\"128\" r=\"44\"/><circle cx=\"380\" cy=\"128\" r=\"30\" opacity=\".7\"/><path d=\"M380 84 L380 172 M336 128 L424 128 M349 97 L411 159 M411 97 L349 159\" opacity=\".6\"/><circle cx=\"170\" cy=\"150\" r=\"26\"/><circle cx=\"590\" cy=\"150\" r=\"26\"/></g></svg><span class=\"corner tl\" aria-hidden=\"true\"></span><span class=\"corner tr\" aria-hidden=\"true\"></span><span class=\"corner bl\" aria-hidden=\"true\"></span><span class=\"corner br\" aria-hidden=\"true\"></span><div class=\"crest\" aria-hidden=\"true\">♞</div><div class=\"titlewrap\"><h1>密令棋局</h1></div><div class=\"sub tagline\">一步多動的秘密攻勢西洋棋</div><div class=\"filigree\" aria-hidden=\"true\"><span>◆</span></div><div class=\"sub\">秘密佈局大攻勢・盲反擊猜心<br>存指揮點，一次打穿一線</div>\n    <button class=\"menubtn primary\" id=\"menu-online\" type=\"button\">\n      <div class=\"t\">\ud83c\udf10 \u7dda\u4e0a\u5c0d\u6230</div>\n      <div class=\"d\">\u5efa\u623f\u9593\u62ff 4 \u4f4d\u623f\u865f\uff0c\u628a\u9023\u7d50\u50b3\u7d66\u670b\u53cb\uff0c\u7570\u5730\u958b\u6253</div>\n    </button>\n    <button class=\"menubtn\" id=\"menu-play\" type=\"button\">\n      <div class=\"t\">\ud83e\udd16 \u96fb\u8166\u5c0d\u6230</div>\n      <div class=\"d\">\u7c21\u55ae\uff0f\u666e\u901a\uff0f\u56f0\u96e3\u4e09\u7a2e\u5f37\u5ea6\uff0c\u56f0\u96e3\u6703\u7b97\u4f60\u7684\u76f2\u53cd\u61c9</div>\n    </button>\n    <button class=\"menubtn\" id=\"menu-2p\" type=\"button\">\n      <div class=\"t\">\ud83d\udc65 \u540c\u6a5f\u96d9\u4eba</div>\n      <div class=\"d\">\u540c\u4e00\u53f0\u88dd\u7f6e\u8f2a\u6d41\u4e0b\uff0c\u79d8\u5bc6\u4f48\u5c40\u906e\u7f69\u4ea4\u63a5</div>\n    </button>\n    <button class=\"menubtn small\" id=\"menu-spec\" type=\"button\">\n      <div class=\"t\">\u25b6 \u96fb\u8166\u5c0d\u6253\u89c0\u6230</div>\n      <div class=\"d\">\u770b bot \u4e92\u6253\u7cbe\u9078\u5c0d\u5c40\uff0c\u5148\u611f\u53d7\u7bc0\u594f</div>\n    </button>\n  </div>\n\n";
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
if(q){switchMode("online");clearJoinInput();
 initFirebase().then(function(){joinByCode(q);}).catch(function(){});}
})();
