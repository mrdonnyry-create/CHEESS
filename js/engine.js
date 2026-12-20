/* ============================================================
   engine.js — 規則核心
   10×10 棋盤、走法產生、指揮點經濟、秘密佇列適應執行、預定吃回。純邏輯，不碰 DOM。
   全域 script（非 ES module）：載入順序見 index.html，勿任意調換。
   ============================================================ */

"use strict";
/*CORE START*/

var _rng=Math.random;
function rand(){return _rng();}
function mulberry32(a){return function(){a|=0;a=a+0x6D2B79F5|0;var t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
var N = 10;
var BACK_RANK = ["n","r","b","n","q","k","n","b","r","n"];
var VALUES = {p:120,e:280,n:360,b:330,r:480,q:900,k:20000};
var NAMES = {p:"兵",e:"精兵",n:"馬",b:"象",r:"車",q:"后",k:"王"};
/* Pieces are inline SVG silhouettes, NOT Unicode chess glyphs:
   iOS Safari renders some filled glyphs (♟♞…) in a font/emoji
   presentation that ignores CSS color, so half the white pieces
   came out black on iPhone. SVG fill/stroke is deterministic
   everywhere. Paths are simple original silhouettes, 45x45 box. */
var PIECE_PATHS = {
 p:'<circle cx="22.5" cy="12" r="6"/><path d="M15.5 37 L18 21.5 Q22.5 19 27 21.5 L29.5 37 Z"/>',
 e:'<circle cx="22.5" cy="12" r="6"/><path d="M15.5 37 L18 21.5 Q22.5 19 27 21.5 L29.5 37 Z"/>',
 n:'<path d="M13.5 37 L13.5 29.5 Q13.5 23.5 18.5 19.5 L15.5 11 L20 13.5 Q23.5 7.5 29.5 9.5 L33 15.5 L27.5 18.5 Q30.5 23.5 29.8 29.5 L30.5 37 Z"/>',
 b:'<path d="M22.5 5.5 Q32 13.5 32 22.5 Q32 30 27 33.5 L18 33.5 Q13 30 13 22.5 Q13 13.5 22.5 5.5 Z"/>',
 r:'<path d="M11 18 L11 8 L16 8 L16 12 L20 12 L20 8 L25 8 L25 12 L29 12 L29 8 L34 8 L34 18 Z"/><path d="M13 37 L14.5 20 L30.5 20 L32 37 Z"/>',
 q:'<circle cx="8.5" cy="12" r="2.6"/><circle cx="15.5" cy="8" r="2.6"/><circle cx="22.5" cy="6.5" r="2.6"/><circle cx="29.5" cy="8" r="2.6"/><circle cx="36.5" cy="12" r="2.6"/><path d="M10.5 35 L8.5 15 L15.5 23 L19 11 L22.5 21 L26 11 L29.5 23 L36.5 15 L34.5 35 Z"/>',
 k:'<path d="M21 3.5 L24 3.5 L24 6.5 L27 6.5 L27 9.5 L24 9.5 L24 12.5 L21 12.5 L21 9.5 L18 9.5 L18 6.5 L21 6.5 Z"/><path d="M12.5 37 L14.5 21 Q15 13.5 22.5 13.5 Q30 13.5 30.5 21 L32.5 37 Z"/>'
};
var PIECE_DETAILS = {
 p:'<path d="M16.5 30.5 L28.5 30.5"/>',
 e:'<path d="M16.5 30.5 L28.5 30.5"/>',
 n:'<circle cx="24.5" cy="14.5" r="1.3" class="eye"/><path d="M17 27 Q21 24 26 26"/>',
 b:'<path d="M18 25 L27 16"/><path d="M16 30.5 L29 30.5"/>',
 r:'<path d="M14.8 27 L30.2 27"/>',
 q:'<path d="M12 30.5 L33 30.5"/>',
 k:'<path d="M15.5 29 L29.5 29"/>'
};
function pieceSvg(type,color){
  var fill=color==="w"?"#fdfbf4":"#211f1c";
  var line=color==="w"?"#2a2620":"#e9e1cb";
  var star=type==="e"
    ?'<path d="M35 3 L36.8 8.2 L42.3 8.4 L38 11.8 L39.4 17.2 L35 14.2 L30.6 17.2 L32 11.8 L27.7 8.4 L33.2 8.2 Z" fill="#e8a812" stroke="#8a5f00" stroke-width="1.1"/>'
    :"";
  return '<svg viewBox="0 0 45 45" aria-hidden="true" focusable="false">'+
    '<g fill="'+fill+'" stroke="'+line+'" stroke-width="1.7" stroke-linejoin="round">'+
    PIECE_PATHS[type]+
    '<rect x="11" y="37" width="23" height="3.6" rx="1.6"/></g>'+
    '<g fill="none" stroke="'+line+'" stroke-width="1.5" stroke-linecap="round">'+
    (PIECE_DETAILS[type]||"")+'</g>'+star+'</svg>';
}
var RANGE = {r:4,b:4,q:5}; /* sliding range caps */
/* Economy rules (v5 A/B tested in bot-vs-bot simulation):
   blackStart = command points black starts with;
   pointCap = command point cap; maxQueue = longest burst/counter
   queue; pieceMax = times one piece may move inside a queue;
   costMode (burst only): "steps-1" first step free, "steps" 1 point
   per step, "escalating" extra moves cost 1,2,3,4 (5 steps = 10).
   v7 counter-burst rebalance: execution starts with the attacker
   (see buildBurstSeq). Counter pricing later aligned with burst:
   counterCost(len) = len-1, first step free.
   v8: counterMax caps the counter queue below the burst cap
   (burst 5 steps, counter 4) so a saved-up offensive always
   out-scales the improvised counter by at least one step. */
var RULES = {blackStart:0, costMode:"steps-1", pointCap:8,
  maxQueue:5, counterMax:4, pieceMax:2};
function burstCost(len){
  if(len<=0)return 0;
  if(RULES.costMode==="steps")return len;
  if(RULES.costMode==="escalating")return (len-1)*len/2;
  return len-1;
}
function counterCost(len){
  /* 大反擊：首步免費，之後每步 1 點 (1 step = 0, ..., 4 steps = 3) */
  return len<=0?0:len-1;
}
function maxQueueLen(points){
  /* longest burst queue affordable with `points` command points */
  var n=0;
  while(n<RULES.maxQueue&&burstCost(n+1)<=points)n++;
  return n;
}
function maxCounterLen(points){
  /* longest counter queue affordable: first step free, then
     1 point per extra step, at most RULES.counterMax steps */
  return Math.min(RULES.counterMax,(points||0)+1);
}
/* Execution sequence for a burst. counterLen === null means the
   defender chose the single free reaction: reaction first, then all
   attacker steps consecutively. Otherwise both queues are locked
   blind and alternate starting with the ATTACKER — 攻1, 反1, 攻2,
   反2, ... — the first strike always lands; when one queue runs
   out its slots are simply empty and the other side's remaining
   steps continue in order (counter of 1: 攻1 反1 攻2 攻3 ...). */
function buildBurstSeq(queueLen,counterLen){
  var seq=[],i;
  if(counterLen===null||counterLen===undefined){
    seq.push({side:"def",kind:"live",prefix:"反應"});
    for(i=0;i<queueLen;i++)
      seq.push({side:"atk",kind:"queued",i:i,prefix:"攻"+(i+1)});
    return seq;
  }
  var len=Math.max(queueLen,counterLen);
  for(i=0;i<len;i++){
    if(i<queueLen)
      seq.push({side:"atk",kind:"queued",i:i,prefix:"攻"+(i+1)});
    if(i<counterLen)
      seq.push({side:"def",kind:"queued",i:i,prefix:"反"+(i+1)});
  }
  return seq;
}

function idx(r,c){return r*N+c;}
function inB(r,c){return r>=0&&r<N&&c>=0&&c<N;}
function opp(color){return color==="w"?"b":"w";}
function coord(r,c){return "abcdefghij"[c]+(N-r);}

function initialBoard(){
  var board=new Array(N*N).fill(null), id=1, c;
  for(c=0;c<N;c++){
    board[idx(0,c)]={t:BACK_RANK[c],c:"b",id:id++};
    board[idx(1,c)]={t:"p",c:"b",id:id++};
    board[idx(8,c)]={t:"p",c:"w",id:id++};
    board[idx(9,c)]={t:BACK_RANK[c],c:"w",id:id++};
  }
  return board;
}
function cloneBoard(board){
  var out=new Array(N*N);
  for(var i=0;i<N*N;i++){var p=board[i];
    out[i]=p?{t:p.t,c:p.c,id:p.id}:null;}
  return out;
}

var KNIGHT_D=[[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
var ORTHO_D=[[-1,0],[1,0],[0,-1],[0,1]];
var KING_D=[[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]];
var ROOK_D=ORTHO_D;
var BISHOP_D=[[-1,-1],[-1,1],[1,-1],[1,1]];
var KNIGHT_ALL_D=KNIGHT_D.concat(ORTHO_D);
var QUEEN_D=ROOK_D.concat(BISHOP_D);
var ATTACK_RAYS=[{dirs:ROOK_D,types:{r:4,q:5}},{dirs:BISHOP_D,types:{b:4,q:5}}];
var SHIELD_W=[[-1,-1],[-1,0],[-1,1],[0,-1],[0,1]];
var SHIELD_B=[[1,-1],[1,0],[1,1],[0,-1],[0,1]];
var KING_RAYS=[{dirs:ROOK_D,types:{r:1,q:1}},{dirs:BISHOP_D,types:{b:1,q:1}}];

function genMoves(board,color,excludeIds,planMode){
  /* planMode: secret burst/counter planning only. A destination held
     by your OWN piece is queueable as a conditional recapture
     (預定吃回): if the opponent captures that piece first, an enemy
     will be standing there at execution and your queued piece eats
     it. Pawn straight-forward is excluded (an enemy there blocks,
     it is not a capture). Such moves carry cond:true. */
  var moves=[],r,c,i;
  for(r=0;r<N;r++)for(c=0;c<N;c++){
    var p=board[idx(r,c)];
    if(!p||p.c!==color)continue;
    if(excludeIds&&excludeIds[p.id])continue;
    if(p.t==="p"){
      var dir=color==="w"?-1:1, startRow=color==="w"?8:1;
      if(inB(r+dir,c)&&!board[idx(r+dir,c)]){
        moves.push({fr:r,fc:c,tr:r+dir,tc:c});
        if(r===startRow&&!board[idx(r+2*dir,c)])moves.push({fr:r,fc:c,tr:r+2*dir,tc:c});
      }
      for(var dci=0;dci<2;dci++){
        var tr=r+dir,tc=c+(dci?1:-1);
        if(inB(tr,tc)){var q=board[idx(tr,tc)];if(!q||q.c!==color)moves.push({fr:r,fc:c,tr:tr,tc:tc});
          else if(planMode)moves.push({fr:r,fc:c,tr:tr,tc:tc,cond:true});}
      }
    }else if(p.t==="n"||p.t==="k"||p.t==="e"){
      var ds=p.t==="n"?KNIGHT_ALL_D:KING_D; /* 精兵: king-like 1 step, 8 dirs */
      for(i=0;i<ds.length;i++){
        var tr2=r+ds[i][0],tc2=c+ds[i][1];
        if(!inB(tr2,tc2))continue;
        var q2=board[idx(tr2,tc2)];
        if(!q2||q2.c!==color)moves.push({fr:r,fc:c,tr:tr2,tc:tc2});
        else if(planMode)moves.push({fr:r,fc:c,tr:tr2,tc:tc2,cond:true});
      }
    }else{
      var dirs=p.t==="r"?ROOK_D:(p.t==="b"?BISHOP_D:QUEEN_D);
      var cap=RANGE[p.t];
      for(i=0;i<dirs.length;i++){
        var tr3=r,tc3=c,step=0;
        while(step<cap){
          tr3+=dirs[i][0];tc3+=dirs[i][1];step++;
          if(!inB(tr3,tc3))break;
          var q3=board[idx(tr3,tc3)];
          if(!q3)moves.push({fr:r,fc:c,tr:tr3,tc:tc3});
          else{if(q3.c!==color)moves.push({fr:r,fc:c,tr:tr3,tc:tc3});
            else if(planMode)moves.push({fr:r,fc:c,tr:tr3,tc:tc3,cond:true});
            break;}
        }
      }
    }
  }
  return moves;
}

function genPlanMoves(board,color,excludeIds){
  return genMoves(board,color,excludeIds,true);
}
function attackedSet(board,by){
  var set=new Uint8Array(N*N),r,c,i;
  for(r=0;r<N;r++)for(c=0;c<N;c++){
    var p=board[idx(r,c)];
    if(!p||p.c!==by)continue;
    if(p.t==="p"){
      var dir=by==="w"?-1:1,rr=r+dir;
      if(rr>=0&&rr<N){
        if(c>0)set[idx(rr,c-1)]=1;
        if(c<N-1)set[idx(rr,c+1)]=1;
      }
    }else if(p.t==="n"||p.t==="k"||p.t==="e"){
      var ds=p.t==="n"?KNIGHT_ALL_D:KING_D; /* incl. knight orthogonal step + 精兵 */
      for(i=0;i<ds.length;i++){
        var tr=r+ds[i][0],tc=c+ds[i][1];
        if(inB(tr,tc))set[idx(tr,tc)]=1;
      }
    }else{
      var dirs=p.t==="r"?ROOK_D:(p.t==="b"?BISHOP_D:QUEEN_D);
      var cap=RANGE[p.t];
      for(i=0;i<dirs.length;i++){
        var tr2=r,tc2=c,step=0;
        while(step<cap){
          tr2+=dirs[i][0];tc2+=dirs[i][1];step++;
          if(!inB(tr2,tc2))break;
          set[idx(tr2,tc2)]=1;
          if(board[idx(tr2,tc2)])break;
        }
      }
    }
  }
  return set;
}
function attackedSets(board){
  var sets=[new Uint8Array(N*N),new Uint8Array(N*N)],r,c,i;
  for(r=0;r<N;r++)for(c=0;c<N;c++){
    var p=board[idx(r,c)];
    if(!p)continue;
    var set=sets[p.c==="w"?0:1];
    if(p.t==="p"){
      var dir=p.c==="w"?-1:1,rr=r+dir;
      if(rr>=0&&rr<N){
        if(c>0)set[idx(rr,c-1)]=1;
        if(c<N-1)set[idx(rr,c+1)]=1;
      }
    }else if(p.t==="n"||p.t==="k"||p.t==="e"){
      var ds=p.t==="n"?KNIGHT_ALL_D:KING_D;
      for(i=0;i<ds.length;i++){
        var tr=r+ds[i][0],tc=c+ds[i][1];
        if(inB(tr,tc))set[idx(tr,tc)]=1;
      }
    }else{
      var dirs=p.t==="r"?ROOK_D:(p.t==="b"?BISHOP_D:QUEEN_D);
      var cap=RANGE[p.t];
      for(i=0;i<dirs.length;i++){
        var tr2=r,tc2=c,step=0;
        while(step<cap){
          tr2+=dirs[i][0];tc2+=dirs[i][1];step++;
          if(!inB(tr2,tc2))break;
          set[idx(tr2,tc2)]=1;
          if(board[idx(tr2,tc2)])break;
        }
      }
    }
  }
  return sets;
}
function findKing(board,color){
  for(var i=0;i<N*N;i++){var p=board[i];if(p&&p.t==="k"&&p.c===color)return {r:Math.floor(i/N),c:i%N};}
  return null;
}
function kingAttacked(board,color){
  var k=findKing(board,color);
  if(!k)return false;
  return attackersTo(board,k.r,k.c,opp(color)).length>0;
}

/* Transformation: pawn crossing midline -> 精兵 (e, king-like);
   pawn/精兵 reaching the final rank -> queen. No choice picker. */
function transformType(p,tr){
  if(p.t!=="p"&&p.t!=="e")return null;
  var finalRank=p.c==="w"?0:N-1;
  if(tr===finalRank)return "q";
  if(p.t==="p"&&(p.c==="w"?tr<=4:tr>=5))return "e";
  return null;
}
function isPromotion(board,m){
  var p=board[idx(m.fr,m.fc)];
  return !!(p&&transformType(p,m.tr));
}
function applyOnBoard(board,m,promo){
  var p=board[idx(m.fr,m.fc)], q=board[idx(m.tr,m.tc)];
  board[idx(m.fr,m.fc)]=null;
  var promoted=transformType(p,m.tr);
  if(promoted)p={t:promoted,c:p.c,id:p.id};
  board[idx(m.tr,m.tc)]=p;
  return {captured:q||null,promoted:promoted,winner:(q&&q.t==="k")?p.c:null};
}

/* Adaptive execution of a secretly-queued move. Instead of fizzling
   whenever the board changed, the piece does its best:
   - capture target moved away -> still move to the planned square
   - sliding path blocked by an ENEMY before the destination ->
     combat coin flip when opts carries a result/seed: success
     captures the blocker and continues, failure loses the attacker.
     Own-piece blockers never trigger combat.
   - only truly impossible steps fail, always with a plain reason. */
/* Blocked-path combat odds (attacker win %, Ludu-approved matrix):
   stronger attacker / weaker blocker = higher chance. The king is
   a weak fighter — a slider reaching him wins 85% (15% miracle).
   Elite pawn （精兵） blocks at the knight/bishop tier. Single
   source of truth: execution, cut-in UI, bot EV and docs all read
   this table through combatOdds(). */
var COMBAT_ODDS={
  p:{b:55,r:60,q:65},
  e:{b:45,r:50,q:55},
  n:{b:45,r:50,q:55},
  b:{b:45,r:50,q:55},
  r:{b:35,r:40,q:45},
  q:{b:25,r:30,q:40},
  k:{b:85,r:85,q:85}
};
function combatOdds(attackerType,blockerType){
  var row=COMBAT_ODDS[blockerType];
  if(!row)return 50;
  var v=row[attackerType];
  return typeof v==="number"?v:50;
}
/* Deterministic uniform roll in [0,1) from a seed string, so both
   online clients resolve the same battle identically. The synced
   value is the ROLL, not a boolean: success = roll < odds/100 is
   decided at execution time, when attacker/blocker types are known. */
function combatRoll(seed){
 var h=2166136261,str=String(seed),i;
 for(i=0;i<str.length;i++){h^=str.charCodeAt(i);h=Math.imul(h,16777619);}
 h^=h>>>13;h=Math.imul(h,0x5bd1e995);h^=h>>>15;
 return (h>>>0)/4294967296;
}
function combatFlip(seed,odds){
 return combatRoll(seed)<(typeof odds==="number"?odds:50)/100;
}
function adaptQueued(board,color,m,opts){
  /* Locate the queued piece by id, not by its planned square: if an
     earlier queued step of the same piece adapted to a different
     square (blocked short, target moved), this step still executes
     from wherever the piece actually is. */
  var cur=null,i;
  for(i=0;i<N*N;i++){
    var q0=board[i];
    if(q0&&q0.id===m.pieceId){cur={r:Math.floor(i/N),c:i%N,p:q0};break;}
  }
  if(!cur||cur.p.c!==color)
    return {ok:false,reason:"棋子已被吃掉"};
  var p=cur.p;
  var legal=genMoves(board,color,null).filter(function(x){
    return x.fr===cur.r&&x.fc===cur.c;
  });
  function isLegal(tr,tc){
    for(var j=0;j<legal.length;j++)
      if(legal[j].tr===tr&&legal[j].tc===tc)return true;
    return false;
  }
  /* Was the planned capture target really there, and where is it now?
     Only claim "目標已移動" when that exact piece still exists on a
     different square; if it was captured meanwhile, say so; a plain
     move landing on its planned square needs no note at all. */
  function captureNote(dest){
    if(m.cond){
      if(dest&&dest.c!==color)return "預定吃回成功，吃掉"+NAMES[dest.t];
      if(!dest)return "預定吃回格已空，走到原定格子";
      return null;
    }
    if(!m.capT)return dest?"意外吃到"+NAMES[dest.t]:null;
    if(dest&&m.capId&&dest.id===m.capId)return null; /* ate the target */
    if(dest&&!m.capId&&dest.t===m.capT)return null;  /* legacy queue */
    var targetAlive=false;
    if(m.capId){
      for(var j=0;j<N*N;j++)
        if(board[j]&&board[j].id===m.capId)targetAlive=true;
    }
    if(dest)
      return targetAlive?"目標已移動，改吃"+NAMES[dest.t]
                        :"原定目標已不在，改吃"+NAMES[dest.t];
    if(m.capId)
      return targetAlive?"目標已移動，只走到原定格子"
                        :"原定目標已被吃掉，只走到原定格子";
    return "目標已移動，只走到原定格子";
  }
  var dest=board[idx(m.tr,m.tc)];
  /* Conditional recapture (預定吃回): own piece still standing there
     means the opponent never took it — fail plainly, never capture
     your own piece, and do not slide partway as a consolation. */
  if(m.cond&&dest&&dest.c===color&&cur.r===m.fr&&cur.c===m.fc)
    return {ok:false,reason:"自己的"+NAMES[dest.t]+"還在原地，預定吃回失效"};
  if(isLegal(m.tr,m.tc)){
    return {ok:true,move:{fr:cur.r,fc:cur.c,tr:m.tr,tc:m.tc},
      note:captureNote(dest)};
  }
  /* Piece is not on its planned square (earlier step adapted): try the
     same relative move from where it actually stands. */
  var dr0=cur.r-m.fr, dc0=cur.c-m.fc;
  if(dr0||dc0){
    var ttr=m.tr+dr0, ttc=m.tc+dc0;
    if(inB(ttr,ttc)&&isLegal(ttr,ttc)){
      var td=board[idx(ttr,ttc)];
      return {ok:true,move:{fr:cur.r,fc:cur.c,tr:ttr,tc:ttc},
        note:"前一步位置改變，改走"+coord(ttr,ttc)+
          (td?"，吃掉"+NAMES[td.t]:"")};
    }
  }
  /* Partial move along the planned line (sliding blocked, destination
     occupied by own piece...): stop at the farthest reachable square
     toward the planned destination. */
  function partialToward(tr,tc){
    var dr=tr-cur.r, dc=tc-cur.c;
    var steps=Math.max(Math.abs(dr),Math.abs(dc));
    if(steps<=1||!(dr===0||dc===0||Math.abs(dr)===Math.abs(dc)))return null;
    var sr=dr===0?0:dr/Math.abs(dr), sc=dc===0?0:dc/Math.abs(dc);
    var best=null,s;
    for(s=1;s<steps;s++){
      var rr=cur.r+sr*s, cc=cur.c+sc*s;
      if(isLegal(rr,cc))best={tr:rr,tc:cc};
      else break;
    }
    return best;
  }
  /* Blocked-path combat: a sliding piece whose planned line is
     blocked by enemies BEFORE the destination fights through them
     ONE AT A TIME in path order. Each blocker gets its own coin
     flip at the matrix odds for attacker vs blocker type (see
     COMBAT_ODDS): success captures that blocker and the slide
     continues to the next blocker (new flip); failure loses the
     attacking piece and the step ends. An own piece anywhere on
     the path stops the slide at the farthest reachable square
     before it (no flip), even after earlier battles are won. A
     destination capture with a clear path after the battles is an
     ordinary capture (no flip). Capturing a king blocker ends the
     game immediately — no further blockers are fought. Only
     execution passes opts; planning/bot validation keeps the
     partial-move approximation.
     Rolls come from opts.combatResults[battleIndex] as numbers in
     [0,1) (success = roll < odds/100), generated once at lock /
     reveal time and synced, so both online clients resolve
     identically once the actual blocker type is known. Legacy
     boolean entries (pre-matrix phases) are taken as final
     results; missing entries fall back to a deterministic
     per-battle seed. */
  if(opts&&(opts.combatResults!==undefined||opts.combatResult!==undefined||
      opts.combatSeed!==undefined)&&(p.t==="r"||p.t==="b"||p.t==="q")){
    var targets=[[m.tr,m.tc]];
    if(dr0||dc0)targets.push([m.tr+dr0,m.tc+dc0]);
    for(var ti=0;ti<targets.length;ti++){
      var tr2=targets[ti][0],tc2=targets[ti][1];
      if(!inB(tr2,tc2))continue;
      var dr2=tr2-cur.r,dc2=tc2-cur.c;
      var steps2=Math.max(Math.abs(dr2),Math.abs(dc2));
      if(steps2<=1||steps2>RANGE[p.t]||
         !(dr2===0||dc2===0||Math.abs(dr2)===Math.abs(dc2)))continue;
      if(p.t==="r"&&dr2&&dc2)continue;
      if(p.t==="b"&&!(dr2&&dc2))continue;
      var sr2=dr2===0?0:dr2/Math.abs(dr2),sc2=dc2===0?0:dc2/Math.abs(dc2);
      function firstOnPath(bd){
        for(var s2=1;s2<steps2;s2++){
          var q2=bd[idx(cur.r+sr2*s2,cur.c+sc2*s2)];
          if(q2)return {p:q2,r:cur.r+sr2*s2,c:cur.c+sc2*s2};
        }
        return null;
      }
      var first=firstOnPath(board);
      if(!first||first.p.c===color)continue; /* clear or own-blocked */
      var sim=cloneBoard(board),combats=[],notes=[];
      var atkR=cur.r,atkC=cur.c,finalR=null,finalC=null,kingDown=false;
      while(true){
        var blk=firstOnPath(sim);
        if(!blk){
          var dq=sim[idx(tr2,tc2)];
          if(dq&&dq.c===color){finalR=tr2-sr2;finalC=tc2-sc2;}
          else{finalR=tr2;finalC=tc2;}
          break;
        }
        if(blk.p.c===color){finalR=blk.r-sr2;finalC=blk.c-sc2;break;}
        var bi=combats.length;
        var odds=combatOdds(p.t,blk.p.t);
        var entry=opts.combatResults?opts.combatResults[bi]:undefined;
        if(entry===undefined&&bi===0)entry=opts.combatResult;
        var success,roll=null;
        if(typeof entry==="boolean")success=entry; /* legacy phase */
        else{
          roll=typeof entry==="number"?entry:
            combatRoll((opts.combatSeed!==undefined?
              opts.combatSeed:"combat")+"|battle|"+bi+"|"+blk.p.id);
          success=roll<odds/100;
        }
        var combat={success:success,index:bi,odds:odds,roll:roll,
          attacker:{t:p.t,c:p.c,id:p.id,r:atkR,col:atkC},
          blocker:{t:blk.p.t,c:blk.p.c,id:blk.p.id,r:blk.r,col:blk.c}};
        combats.push(combat);
        if(!success){
          notes.push("擋路戰鬥失敗（勝率"+odds+"%），"+NAMES[p.t]+
            "被"+NAMES[blk.p.t]+"吃掉");
          return {ok:true,combat:combats[0],combats:combats,move:null,
            note:notes.join("；")};
        }
        notes.push("擋路戰鬥成功（勝率"+odds+"%），吃掉擋路的"+NAMES[blk.p.t]);
        sim[idx(blk.r,blk.c)]=null;
        atkR=blk.r-sr2;atkC=blk.c-sc2;
        if(blk.p.t==="k"){kingDown=true;finalR=blk.r;finalC=blk.c;break;}
      }
      var finalMove={fr:cur.r,fc:cur.c,tr:finalR,tc:finalC};
      if(!kingDown)
        notes.push(finalR===tr2&&finalC===tc2?"繼續走到原定格子":
          "停在"+coord(finalR,finalC));
      return {ok:true,combat:combats[0],combats:combats,move:finalMove,
        kingCapture:kingDown,note:notes.join("，")};
    }
  }
  var best=partialToward(m.tr,m.tc);
  if(!best&&(dr0||dc0))best=partialToward(m.tr+dr0,m.tc+dc0);
  if(best){
    var bq=board[idx(best.tr,best.tc)];
    return {ok:true,
      move:{fr:cur.r,fc:cur.c,tr:best.tr,tc:best.tc},
      note:bq?"路徑受阻，改吃"+NAMES[bq.t]+"停在"+coord(best.tr,best.tc)
             :"路徑受阻，停在"+coord(best.tr,best.tc)};
  }
  if(dest&&dest.c===color)
    return {ok:false,reason:"目標格被自己棋子佔住"};
  if(p.t==="p"&&m.tc===cur.c)
    return {ok:false,reason:"兵的前方被擋住"};
  if(p.t==="r"||p.t==="b"||p.t==="q")
    return {ok:false,reason:"路徑被擋住，無處可停"};
  return {ok:false,reason:"走法已失效（局勢改變）"};
}
function validateQueued(board,color,m){
  var a=adaptQueued(board,color,m);
  return a.ok?{ok:true}:{ok:false,reason:a.reason};
}

