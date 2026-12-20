/* ============================================================
   bot.js — 電腦對手
   SEE/懸子/王安全評估、三難度搜尋（困難：alpha-beta+TT）、大攻勢/大反擊規劃與模擬。
   全域 script（非 ES module）：載入順序見 index.html，勿任意調換。
   ============================================================ */
/* ================= Bot v4: SEE + hanging + king safety + search =================
   - attackersTo / seeCapture: static exchange evaluation on a square,
     with this game's movement (slider caps, knight orthogonal step,
     pawn diagonal, 精兵 8-direction). The bot no longer grabs a defended
     pawn with the queen and gets recaptured for free.
   - evaluate: material + piece-square + SEE-based hanging penalty +
     king safety (pawn shield, defenders, open lines with one blocker
     that a burst can capture through, escape squares).
   - 普通: alpha-beta depth 3 with move ordering, candidate pruning and
     capture quiescence, node-budget capped (deterministic, phone-safe).
     簡單: 1-ply + SEE-lite + bigger noise/blunders, still beatable but
     rarely hangs the queen or the king for nothing.
   - Burst / counter / blind reaction use the same evaluation; the
     defender simulates whether the attacker could burst-capture the
     king after each candidate defence and prioritises saving the king. */

/* All pieces of `color` attacking square (r,c), cheapest first.
   Generation order (pawn, knight, king/elite, sliders) breaks ties,
   matching the stable sort. */
function attackersTo(board,r,c,color){
  var out=[],i,tr,tc,p;
  /* pawns: white pawns attack upward, so a white attacker sits below */
  var pr=color==="w"?r+1:r-1;
  for(var dci=0;dci<2;dci++){
    var pc=c+(dci?1:-1);
    if(inB(pr,pc)){p=board[idx(pr,pc)];
      if(p&&p.c===color&&p.t==="p")out.push({r:pr,c:pc,t:"p",v:VALUES.p});}
  }
  for(i=0;i<KNIGHT_D.length;i++){
    tr=r+KNIGHT_D[i][0];tc=c+KNIGHT_D[i][1];
    if(inB(tr,tc)){p=board[idx(tr,tc)];
      if(p&&p.c===color&&p.t==="n")out.push({r:tr,c:tc,t:"n",v:VALUES.n});}
  }
  for(i=0;i<ORTHO_D.length;i++){
    tr=r+ORTHO_D[i][0];tc=c+ORTHO_D[i][1];
    if(!inB(tr,tc))continue;
    p=board[idx(tr,tc)];
    if(p&&p.c===color&&p.t==="n")out.push({r:tr,c:tc,t:"n",v:VALUES.n});
  }
  for(i=0;i<KING_D.length;i++){
    tr=r+KING_D[i][0];tc=c+KING_D[i][1];
    if(!inB(tr,tc))continue;
    p=board[idx(tr,tc)];
    if(p&&p.c===color&&(p.t==="k"||p.t==="e"))
      out.push({r:tr,c:tc,t:p.t,v:VALUES[p.t]});
  }
  /* sliders: ray out from the square, first piece within its range cap */
  for(var ri=0;ri<ATTACK_RAYS.length;ri++){
    var rs=ATTACK_RAYS[ri];
    for(var di=0;di<rs.dirs.length;di++){
      var d=rs.dirs[di],rr=r,cc=c,step=0;
      while(step<5){
        rr+=d[0];cc+=d[1];step++;
        if(!inB(rr,cc))break;
        p=board[idx(rr,cc)];
        if(p){
          if(p.c===color&&rs.types[p.t]&&step<=rs.types[p.t])
            out.push({r:rr,c:cc,t:p.t,v:VALUES[p.t]});
          break;
        }
      }
    }
  }
  if(out.length>1)out.sort(function(a,b){return a.v-b.v;});
  return out;
}
/* Number of attackers, stopping at cap (king defender count). */
function countAttackers(board,r,c,color,cap){
  var n=0,i,tr,tc,p;
  var pr=color==="w"?r+1:r-1;
  for(var dci=0;dci<2;dci++){
    var pc=c+(dci?1:-1);
    if(inB(pr,pc)){p=board[idx(pr,pc)];
      if(p&&p.c===color&&p.t==="p"&&++n>=cap)return n;}
  }
  for(i=0;i<KNIGHT_ALL_D.length;i++){
    tr=r+KNIGHT_ALL_D[i][0];tc=c+KNIGHT_ALL_D[i][1];
    if(inB(tr,tc)){p=board[idx(tr,tc)];
      if(p&&p.c===color&&p.t==="n"&&++n>=cap)return n;}
  }
  for(i=0;i<KING_D.length;i++){
    tr=r+KING_D[i][0];tc=c+KING_D[i][1];
    if(!inB(tr,tc))continue;
    p=board[idx(tr,tc)];
    if(p&&p.c===color&&(p.t==="k"||p.t==="e")&&++n>=cap)return n;
  }
  for(var ri=0;ri<ATTACK_RAYS.length;ri++){
    var rs=ATTACK_RAYS[ri];
    for(var di=0;di<rs.dirs.length;di++){
      var d=rs.dirs[di],rr=r,cc=c,step=0;
      while(step<5){
        rr+=d[0];cc+=d[1];step++;
        if(!inB(rr,cc))break;
        p=board[idx(rr,cc)];
        if(p){
          if(p.c===color&&rs.types[p.t]&&step<=rs.types[p.t]&&++n>=cap)
            return n;
          break;
        }
      }
    }
  }
  return n;
}
/* Cheapest attacker only (same choice as attackersTo(...)[0]). */
function cheapestAttacker(board,r,c,color){
  var best=null,i,tr,tc,p;
  function consider(rr,cc,t){
    var v=VALUES[t];
    if(!best||v<best.v)best={r:rr,c:cc,t:t,v:v};
  }
  var pr=color==="w"?r+1:r-1;
  for(var dci=0;dci<2;dci++){
    var pc=c+(dci?1:-1);
    if(inB(pr,pc)){p=board[idx(pr,pc)];
      if(p&&p.c===color&&p.t==="p")consider(pr,pc,"p");}
  }
  if(best&&best.v===VALUES.p)return best; /* nothing cheaper */
  for(i=0;i<KNIGHT_ALL_D.length;i++){
    tr=r+KNIGHT_ALL_D[i][0];tc=c+KNIGHT_ALL_D[i][1];
    if(inB(tr,tc)){p=board[idx(tr,tc)];
      if(p&&p.c===color&&p.t==="n")consider(tr,tc,"n");}
  }
  for(i=0;i<KING_D.length;i++){
    tr=r+KING_D[i][0];tc=c+KING_D[i][1];
    if(!inB(tr,tc))continue;
    p=board[idx(tr,tc)];
    if(p&&p.c===color&&(p.t==="k"||p.t==="e"))consider(tr,tc,p.t);
  }
  for(var ri=0;ri<ATTACK_RAYS.length;ri++){
    var rs=ATTACK_RAYS[ri];
    for(var di=0;di<rs.dirs.length;di++){
      var d=rs.dirs[di],rr=r,cc=c,step=0;
      while(step<5){
        rr+=d[0];cc+=d[1];step++;
        if(!inB(rr,cc))break;
        p=board[idx(rr,cc)];
        if(p){
          if(p.c===color&&rs.types[p.t]&&step<=rs.types[p.t])
            consider(rr,cc,p.t);
          break;
        }
      }
    }
  }
  return best;
}

/* Static exchange evaluation: net material the mover gains if both sides
   keep recapturing on the destination square with their cheapest piece.
   Negative = the capture loses material (e.g. queen takes defended pawn).
   Runs make/unmake on the board instead of cloning it per capture. */
function seeCapture(board,m){
  var mover=board[idx(m.fr,m.fc)], victim=board[idx(m.tr,m.tc)];
  if(!mover)return 0;
  if(victim&&victim.t==="k")return 100000;
  var undo=[];
  function make(fr,fc){
    var piece=board[idx(fr,fc)],cap=board[idx(m.tr,m.tc)];
    undo.push({fr:fr,fc:fc,piece:piece,cap:cap});
    return applyOnBoard(board,{fr:fr,fc:fc,tr:m.tr,tc:m.tc},null);
  }
  var res=make(m.fr,m.fc);
  var gain=[(victim?VALUES[victim.t]:0)+
    (res.promoted?VALUES[res.promoted]-VALUES[mover.t]:0)];
  var stake=VALUES[board[idx(m.tr,m.tc)].t];
  var side=opp(mover.c),guard=0;
  while(guard++<24){
    var a=cheapestAttacker(board,m.tr,m.tc,side);
    if(!a)break;
    if(a.t==="k"){
      /* king may only recapture if the square is then safe */
      var kingPiece=board[idx(a.r,a.c)],capPiece=board[idx(m.tr,m.tc)];
      applyOnBoard(board,{fr:a.r,fc:a.c,tr:m.tr,tc:m.tc},null);
      var unsafe=!!cheapestAttacker(board,m.tr,m.tc,opp(side));
      board[idx(a.r,a.c)]=kingPiece;
      board[idx(m.tr,m.tc)]=capPiece;
      if(unsafe)break;
    }
    gain.push(stake-gain[gain.length-1]);
    var before=board[idx(a.r,a.c)];
    var r2=make(a.r,a.c);
    stake=VALUES[board[idx(m.tr,m.tc)].t];
    if(r2.promoted)gain[gain.length-1]+=VALUES[r2.promoted]-VALUES[before.t];
    side=opp(side);
  }
  for(var u=undo.length-1;u>=0;u--){
    board[idx(undo[u].fr,undo[u].fc)]=undo[u].piece;
    board[idx(m.tr,m.tc)]=undo[u].cap;
  }
  for(var d=gain.length-1;d>0;d--)
    gain[d-1]=-Math.max(-gain[d-1],gain[d]);
  return gain[0];
}
/* Net gain for `by` capturing whatever sits on (r,c); <=0 if defended well. */
function squareSee(board,r,c,by){
  var a=cheapestAttacker(board,r,c,by);
  if(!a)return -Infinity;
  return seeCapture(board,{fr:a.r,fc:a.c,tr:r,tc:c});
}

function kingSafety(board,color,atkByOp,k,enemyQR){
  if(!k)return -100000;
  var score=0,dir=color==="w"?-1:1,i,r,c,p;
  /* pawn shield in front + beside the king */
  var shieldSq=dir<0?SHIELD_W:SHIELD_B;
  for(i=0;i<shieldSq.length;i++){
    r=k.r+shieldSq[i][0];c=k.c+shieldSq[i][1];
    if(!inB(r,c)){score+=6;continue;} /* board edge shelters */
    p=board[idx(r,c)];
    if(p&&p.c===color)score+=(p.t==="p"||p.t==="e")?20:9;
    else if(p)score-=46;              /* enemy piece beside the king */
    else score-=7;                    /* hole in the shield */
  }
  /* defenders of the king square + attacked zone squares */
  var defs=countAttackers(board,k.r,k.c,color,4);
  score+=Math.min(defs,4)*13;
  var zoneAtk=0,escapes=0;
  for(i=0;i<KING_D.length;i++){
    r=k.r+KING_D[i][0];c=k.c+KING_D[i][1];
    if(!inB(r,c))continue;
    if(atkByOp[idx(r,c)])zoneAtk++;
    p=board[idx(r,c)];
    if((!p||p.c!==color)&&!atkByOp[idx(r,c)])escapes++;
  }
  score-=zoneAtk*11;
  score+=Math.min(escapes,4)*9;
  /* enemy slider aligned with only one blocker: a burst can capture the
     blocker and then the king, so this is dangerous even if not check */
  for(var ri=0;ri<KING_RAYS.length;ri++){
    var rs=KING_RAYS[ri];
    for(var di=0;di<rs.dirs.length;di++){
      var d=rs.dirs[di],rr=k.r,cc=k.c,step=0,blockers=0,blockerT=null;
      while(step<7){
        rr+=d[0];cc+=d[1];step++;
        if(!inB(rr,cc))break;
        p=board[idx(rr,cc)];
        if(!p)continue;
        if(p.c===color){blockers++;if(blockers>1)break;
          if(!blockerT)blockerT=p.t;continue;}
        if(rs.types[p.t]&&step<=RANGE[p.t]+blockers){
          /* one blocker: the slider fights through it at the
             combat-odds matrix rate, then takes the king — a pawn
             shield vs a queen (75%) is far weaker than a queen
             shield vs a bishop (35%) */
          if(blockers===1)score-=Math.round((p.t==="q"?150:85)*
            combatOdds(p.t,blockerT)/50);
          /* blockers===0 is check, handled by the king-attacked penalty */
        }
        break;
      }
    }
  }
  /* enemy queen / rook lurking near the king (burst reach) */
  for(i=0;i<enemyQR.length;i++){
    var q=enemyQR[i];
    var dist=Math.max(Math.abs(q.r-k.r),Math.abs(q.c-k.c));
    if(dist<=3)score-=(q.t==="q"?95:45);
    else if(dist<=5&&q.t==="q")score-=34;
  }
  return score;
}

var EVAL_CACHE=new Map();
var PIECE_CODE={p:1,e:2,n:3,b:4,r:5,q:6,k:7};
function evaluate(board,persp,sideToMove){
  var codes=new Array(N*N+2);
  for(var ci=0;ci<N*N;ci++){
    var cp=board[ci];
    codes[ci]=cp?PIECE_CODE[cp.t]+(cp.c==="b"?8:0):0;
  }
  codes[N*N]=persp==="w"?20:21;
  codes[N*N+1]=sideToMove==="w"?22:23;
  var cacheKey=String.fromCharCode.apply(null,codes);
  var cached=EVAL_CACHE.get(cacheKey);
  if(cached!==undefined)return cached;
  var result=evaluateUncached(board,persp,sideToMove);
  if(EVAL_CACHE.size>30000)EVAL_CACHE.clear();
  EVAL_CACHE.set(cacheKey,result);
  return result;
}
function evaluateUncached(board,persp,sideToMove){
  var atkSets=attackedSets(board),atkW=atkSets[0],atkB=atkSets[1];
  var kingW=null,kingB=null,mat=0;
  var scoreW=0,scoreB=0,lossesW=[],lossesB=[],qrW=[],qrB=[];
  for(var i=0;i<N*N;i++){
    var p=board[i];
    if(!p)continue;
    var r=Math.floor(i/N),c=i%N;
    if(p.t==="k"){
      if(p.c==="w")kingW={r:r,c:c};else kingB={r:r,c:c};
      continue;
    }
    mat+=(p.c===persp?VALUES[p.t]:-VALUES[p.t]);
    if(p.t==="q"||p.t==="r")(p.c==="w"?qrW:qrB).push({r:r,c:c,t:p.t});
    var center=4.5-Math.max(Math.abs(r-4.5),Math.abs(c-4.5));
    var v=VALUES[p.t];
    if(p.t==="p"){
      var adv=p.c==="w"?(8-r):(r-1);
      v+=adv*7+center*2+(adv>=3?16:0);
    }
    else if(p.t==="e"){
      var advE=p.c==="w"?(8-r):(r-1);
      v+=advE*9+center*4+(advE>=7?70:0);
    }
    else if(p.t==="n")v+=center*7;
    else if(p.t==="b")v+=center*6;
    else v+=center*2; /* q / r */
    if(p.c==="w")scoreW+=v;else scoreB+=v;
    /* hanging pieces: SEE says what the opponent wins by capturing.
       Biggest loss counts fully-ish, extra attacked pieces less (only
       one capture per normal move, but a burst can take several). */
    if(p.t!=="p"&&(p.c==="w"?atkB[i]:atkW[i])){
      var loss=squareSee(board,r,c,p.c==="w"?"b":"w");
      if(loss>0)(p.c==="w"?lossesW:lossesB).push(loss);
    }
  }
  var myKing=persp==="w"?kingW:kingB, opKing=persp==="w"?kingB:kingW;
  if(!myKing)return -100000;
  if(!opKing)return 100000;
  if(kingW)scoreW+=(kingW.r>=8?22:0);
  if(kingB)scoreB+=(kingB.r<=1?22:0);
  lossesW.sort(function(a,b){return b-a;});
  lossesB.sort(function(a,b){return b-a;});
  for(var li=0;li<lossesW.length;li++)
    scoreW-=lossesW[li]*(li===0?0.62:(li===1?0.34:0.18));
  for(var lj=0;lj<lossesB.length;lj++)
    scoreB-=lossesB[lj]*(lj===0?0.62:(lj===1?0.34:0.18));
  scoreW+=kingSafety(board,"w",atkB,kingW,qrB);
  scoreB+=kingSafety(board,"b",atkW,kingB,qrW);
  var atkByMe=persp==="w"?atkW:atkB, atkByOp=persp==="w"?atkB:atkW;
  var score=(persp==="w"?scoreW:scoreB)-(persp==="w"?scoreB:scoreW);
  if(atkByOp[idx(myKing.r,myKing.c)])
    score-=(sideToMove===persp?430:9000);
  if(atkByMe[idx(opKing.r,opKing.c)])
    score+=(sideToMove===opp(persp)?430:9000);
  /* mop-up: with a big material lead, drive the enemy king to the edge
     and bring your own king up instead of shuffling forever */
  if(Math.abs(mat)>520){
    var loser=mat>0?opKing:myKing, winner=mat>0?myKing:opKing;
    var edge=Math.min(loser.r,N-1-loser.r,loser.c,N-1-loser.c);
    var kd=Math.max(Math.abs(winner.r-loser.r),Math.abs(winner.c-loser.c));
    var mop=(4-edge)*20+Math.max(0,9-kd)*7;
    score+=(mat>0?mop:-mop);
  }
  return score;
}

/* Cheap move-ordering heuristic (captures by SEE, promotions, rescues). */
function orderMoves(board,color,moves,atkByOp){
  var scored=moves.map(function(m){
    var p=board[idx(m.fr,m.fc)],q=board[idx(m.tr,m.tc)],s=0;
    if(q){
      if(q.t==="k")s+=100000;
      else if(VALUES[p.t]<=VALUES[q.t]){
        s+=600+VALUES[q.t]*1.6;
      }else{
        var see=seeCapture(board,m);
        s+=600+see*1.6+(VALUES[q.t]-VALUES[p.t]/8);
      }
    }
    var promo=transformType(p,m.tr);
    if(promo==="q")s+=760;
    else if(promo==="e")s+=150;
    if(atkByOp&&atkByOp[idx(m.fr,m.fc)]&&p.t!=="k")
      s+=VALUES[p.t]*0.35; /* rescue a threatened piece */
    if(p.t==="p")s+=((color==="w")?(m.fr-m.tr):(m.tr-m.fr))*9;
    var center=4.5-Math.max(Math.abs(m.tr-4.5),Math.abs(m.tc-4.5));
    s+=center*3;
    return {m:m,s:s};
  });
  scored.sort(function(a,b){return b.s-a.s;});
  return scored;
}

var searchNodes=0,searchBudget=26000;
var SEARCH_DEPTH=3; /* 普通 bot search depth (root + negamax) */
function quiesce(board,color,alpha,beta,qdepth){
  searchNodes++;
  var stand=evaluate(board,color,color);
  if(qdepth<=0||searchNodes>searchBudget)return stand;
  var inCheck=kingAttacked(board,color);
  if(!inCheck){
    if(stand>=beta)return stand;
    if(stand>alpha)alpha=stand;
  }
  var moves=genMoves(board,color,null);
  var atkByOp=attackedSet(board,opp(color));
  var ordered=orderMoves(board,color,moves,atkByOp);
  var tried=0,anyLegal=false;
  for(var i=0;i<ordered.length;i++){
    var m=ordered[i].m;
    var q=board[idx(m.tr,m.tc)];
    if(!inCheck){
      if(!q)continue;                       /* captures only */
      if(q.t!=="k"&&seeCapture(board,m)<-30)continue;
      if(++tried>9)break;
    }else if(++tried>16)break;
    var b2=cloneBoard(board),res=applyOnBoard(b2,m,null);
    if(res.winner!==color&&inCheck&&kingAttacked(b2,color))continue;
    anyLegal=true;
    var s=res.winner===color?100000
      :-quiesce(b2,opp(color),-beta,-alpha,qdepth-1);
    if(s>=beta)return s;
    if(s>alpha)alpha=s;
  }
  if(inCheck&&!anyLegal)return -9000; /* king cannot be saved */
  return alpha;
}
function negamax(board,color,depth,alpha,beta){
  searchNodes++;
  if(depth<=0||searchNodes>searchBudget)
    return quiesce(board,color,alpha,beta,3);
  var inCheck=kingAttacked(board,color);
  var moves=genMoves(board,color,null);
  if(!moves.length)return evaluate(board,color,color);
  var atkByOp=attackedSet(board,opp(color));
  var ordered=orderMoves(board,color,moves,atkByOp);
  var limit=inCheck?ordered.length:(depth>=2?14:12);
  var best=-Infinity,tried=0;
  for(var i=0;i<ordered.length&&tried<limit;i++){
    var m=ordered[i].m;
    var b2=cloneBoard(board),res=applyOnBoard(b2,m,null);
    if(inCheck&&res.winner!==color&&kingAttacked(b2,color))continue;
    tried++;
    var s=res.winner===color?100000
      :-negamax(b2,opp(color),depth-1,-beta,-alpha);
    if(s>best)best=s;
    if(s>alpha)alpha=s;
    if(alpha>=beta)break;
  }
  if(best===-Infinity)return -9000; /* in check, no saving move in range */
  return best;
}

/* ================= Bot 困難 (hard) =================
   Normal moves: iterative-deepening alpha-beta (PVS) with a
   transposition table, killer/history ordering, late-move reductions,
   null-move pruning, check extension and capture quiescence, under a
   wall-clock budget (default ~850ms, hard abort) so a phone simply
   searches shallower instead of freezing. No randomness, no blunder
   pool. 簡單/普通 paths above are untouched.
   Burst/counter planning (further below) simulates the defender's
   plausible blind reactions and counter-burst instead of assuming
   the defender does nothing. */
var HARD_TIME_MS=850;
var lastHardSearch={depth:0,nodes:0,timeMs:0};
var hardNodes=0,hardDeadline=0,hardAbort=false;
var HARD_TT=new Map();
var hardKillers=[],hardHistory=null;

/* Hard-only evaluation: base evaluate + opening development terms so
   knights/pawns do not wander pointlessly (minor development, queen
   stays home until minors are out, centre pawns, flank-pawn pushes).
   Weight fades as material comes off; tactics still dominate. */
function evalHard(board,persp,sideToMove){
  var base=evaluate(board,persp,sideToMove);
  if(Math.abs(base)>8000)return base;
  var bonus={w:0,b:0},developed={w:0,b:0},queenOut={w:false,b:false};
  var nonPawnMat=0,i,p,r,c;
  for(i=0;i<N*N;i++){
    p=board[i];if(!p||p.t==="k")continue;
    if(p.t!=="p")nonPawnMat+=VALUES[p.t];
    r=Math.floor(i/N);c=i%N;
    var backRank=p.c==="w"?9:0;
    if(p.t==="n"||p.t==="b"){
      if(r!==backRank){bonus[p.c]+=22;developed[p.c]++;}
      if(p.t==="n"&&(c===0||c===9))bonus[p.c]-=7;
    }else if(p.t==="q"){
      if(r!==backRank)queenOut[p.c]=true;
    }else if(p.t==="p"){
      var adv=p.c==="w"?(8-r):(r-1);
      if(c>=3&&c<=6)bonus[p.c]+=adv*7;
      else if(c===0||c===9)bonus[p.c]-=adv*6;
      else if(c===1||c===8)bonus[p.c]-=adv*2;
    }
  }
  ["w","b"].forEach(function(col){
    if(queenOut[col])bonus[col]+=developed[col]>=3?6:-42;
  });
  var wgt=nonPawnMat>6000?1:(nonPawnMat>4200?0.5:0);
  if(!wgt)return base;
  return base+wgt*(bonus[persp]-bonus[opp(persp)]);
}
function makeMove(board,m){
  var p=board[idx(m.fr,m.fc)],q=board[idx(m.tr,m.tc)];
  board[idx(m.fr,m.fc)]=null;
  var promo=transformType(p,m.tr);
  board[idx(m.tr,m.tc)]=promo?{t:promo,c:p.c,id:p.id}:p;
  return {p:p,q:q,winner:(q&&q.t==="k")?p.c:null,promoted:promo};
}
function unmakeMove(board,m,u){
  board[idx(m.fr,m.fc)]=u.p;
  board[idx(m.tr,m.tc)]=u.q;
}
function ttKey(board,color){
  var codes=new Array(N*N+1);
  for(var i=0;i<N*N;i++){
    var p=board[i];
    codes[i]=p?PIECE_CODE[p.t]+(p.c==="b"?8:0):0;
  }
  codes[N*N]=color==="w"?20:21;
  return String.fromCharCode.apply(null,codes);
}
function orderMovesHard(board,color,moves,atkByOp,ttMove,ply){
  var killers=hardKillers[ply]||[];
  var scored=moves.map(function(m){
    var p=board[idx(m.fr,m.fc)],q=board[idx(m.tr,m.tc)],s=0;
    if(ttMove&&m.fr===ttMove.fr&&m.fc===ttMove.fc&&
       m.tr===ttMove.tr&&m.tc===ttMove.tc)s+=1000000;
    if(q){
      if(q.t==="k")s+=900000;
      else if(VALUES[p.t]<=VALUES[q.t])
        s+=500000+VALUES[q.t]*10-VALUES[p.t]/10;   /* MVV-LVA */
      else{
        var see=seeCapture(board,m);
        s+=(see>=0?500000+see*10:100000+see*10)+VALUES[q.t];
      }
    }else{
      for(var ki=0;ki<killers.length;ki++){
        var k=killers[ki];
        if(k&&m.fr===k.fr&&m.fc===k.fc&&m.tr===k.tr&&m.tc===k.tc)
          s+=90000-ki*10000;
      }
      if(hardHistory)s+=Math.min(70000,
        hardHistory[idx(m.fr,m.fc)][idx(m.tr,m.tc)]);
    }
    var promo=transformType(p,m.tr);
    if(promo==="q")s+=420000;
    else if(promo==="e")s+=30000;
    if(atkByOp&&atkByOp[idx(m.fr,m.fc)]&&p.t!=="k")
      s+=VALUES[p.t]*6;                            /* rescue threatened */
    if((p.t==="n"||p.t==="b")&&m.fr===(color==="w"?9:0))s+=4000;
    var center=4.5-Math.max(Math.abs(m.tr-4.5),Math.abs(m.tc-4.5));
    s+=center*30;
    return {m:m,s:s};
  });
  scored.sort(function(a,b){return b.s-a.s;});
  return scored;
}
function hardTimeCheck(){
  if((hardNodes&1023)===0&&Date.now()>hardDeadline)hardAbort=true;
  return hardAbort;
}
function quiesceHard(board,color,alpha,beta,qdepth,ply){
  hardNodes++;
  if(hardTimeCheck())return 0;
  var stand=evalHard(board,color,color);
  if(qdepth<=0)return stand;
  var inCheck=kingAttacked(board,color);
  if(!inCheck){
    if(stand>=beta)return stand;
    if(stand>alpha)alpha=stand;
  }
  var moves=genMoves(board,color,null);
  var atkByOp=attackedSet(board,opp(color));
  var ordered=orderMovesHard(board,color,moves,atkByOp,null,ply);
  var tried=0,anyLegal=false;
  for(var i=0;i<ordered.length;i++){
    var m=ordered[i].m,q=board[idx(m.tr,m.tc)];
    if(!inCheck){
      if(!q){
        if(!transformType(board[idx(m.fr,m.fc)],m.tr))continue;
      }else if(q.t!=="k"){
        if(stand+VALUES[q.t]+220<alpha)continue;  /* delta pruning */
        if(seeCapture(board,m)<-30)continue;
      }
      if(++tried>12)break;
    }else if(++tried>22)break;
    var u=makeMove(board,m);
    if(u.winner!==color&&inCheck&&kingAttacked(board,color)){
      unmakeMove(board,m,u);continue;
    }
    anyLegal=true;
    var s=u.winner===color?100000
      :-quiesceHard(board,opp(color),-beta,-alpha,qdepth-1,ply+1);
    unmakeMove(board,m,u);
    if(hardAbort)return 0;
    if(s>=beta)return s;
    if(s>alpha)alpha=s;
  }
  if(inCheck&&!anyLegal)return -9000;
  return alpha;
}
function negamaxHard(board,color,depth,alpha,beta,ply){
  hardNodes++;
  if(hardTimeCheck())return 0;
  if(depth<=0)return quiesceHard(board,color,alpha,beta,4,ply);
  var alphaOrig=alpha;
  var key=ttKey(board,color),tt=HARD_TT.get(key),ttMove=null;
  if(tt){
    ttMove=tt.move;
    if(tt.depth>=depth){
      if(tt.flag===0)return tt.score;
      if(tt.flag===1&&tt.score>alpha)alpha=tt.score;
      else if(tt.flag===2&&tt.score<beta)beta=tt.score;
      if(alpha>=beta)return tt.score;
    }
  }
  var inCheck=kingAttacked(board,color);
  if(inCheck&&ply<20)depth++;                      /* check extension */
  /* null-move pruning (never in check: king could be captured) */
  if(depth>=3&&!inCheck&&beta<9000&&ply>0){
    var matSide=0;
    for(var mi=0;mi<N*N;mi++){
      var mp=board[mi];
      if(mp&&mp.c===color&&mp.t!=="k"&&mp.t!=="p")matSide+=VALUES[mp.t];
    }
    if(matSide>900){
      var R=depth>=6?3:2;
      var ns=-negamaxHard(board,opp(color),depth-1-R,-beta,-beta+1,ply+1);
      if(hardAbort)return 0;
      if(ns>=beta)return beta;
    }
  }
  var moves=genMoves(board,color,null);
  if(!moves.length)return evalHard(board,color,color);
  var atkByOp=attackedSet(board,opp(color));
  var ordered=orderMovesHard(board,color,moves,atkByOp,ttMove,ply);
  var limit=inCheck?ordered.length:(depth>=4?11:(depth===3?13:12));
  var best=-Infinity,bestMove=null,tried=0;
  for(var i=0;i<ordered.length&&tried<limit;i++){
    var m=ordered[i].m;
    var p=board[idx(m.fr,m.fc)],q=board[idx(m.tr,m.tc)];
    var u=makeMove(board,m);
    if(inCheck&&u.winner!==color&&kingAttacked(board,color)){
      unmakeMove(board,m,u);continue;
    }
    tried++;
    var s;
    if(u.winner===color)s=100000;
    else if(tried===1){
      s=-negamaxHard(board,opp(color),depth-1,-beta,-alpha,ply+1);
    }else{
      /* late-move reduction for quiet late moves, then PVS null window */
      var red=0;
      if(depth>=3&&tried>4&&!q&&!inCheck&&!u.promoted)
        red=tried>10?2:1;
      s=-negamaxHard(board,opp(color),depth-1-red,
        -alpha-1,-alpha,ply+1);
      if(!hardAbort&&red>0&&s>alpha)
        s=-negamaxHard(board,opp(color),depth-1,-alpha-1,-alpha,ply+1);
      if(!hardAbort&&s>alpha&&s<beta)
        s=-negamaxHard(board,opp(color),depth-1,-beta,-alpha,ply+1);
    }
    unmakeMove(board,m,u);
    if(hardAbort)return 0;
    if(s>best){best=s;bestMove=m;}
    if(s>alpha)alpha=s;
    if(alpha>=beta){
      if(!q){                                      /* killer + history */
        var ks=hardKillers[ply]||(hardKillers[ply]=[]);
        if(!ks[0]||ks[0].fr!==m.fr||ks[0].fc!==m.fc||
           ks[0].tr!==m.tr||ks[0].tc!==m.tc){
          ks[1]=ks[0];ks[0]={fr:m.fr,fc:m.fc,tr:m.tr,tc:m.tc};
        }
        if(hardHistory)
          hardHistory[idx(m.fr,m.fc)][idx(m.tr,m.tc)]+=depth*depth;
      }
      break;
    }
  }
  if(best===-Infinity)return -9000;
  if(HARD_TT.size>120000)HARD_TT.clear();
  HARD_TT.set(key,{depth:depth,score:best,
    flag:best<=alphaOrig?2:(best>=beta?1:0),
    move:bestMove?{fr:bestMove.fr,fc:bestMove.fc,
      tr:bestMove.tr,tc:bestMove.tc}:null});
  return best;
}
function chooseMoveHard(board,color,excludeIds,points,opts){
  opts=opts||{};
  var timeMs=opts.timeMs||HARD_TIME_MS;
  var start=Date.now();
  var moves=genMoves(board,color,excludeIds);
  if(!moves.length)return null;
  var inCheck=kingAttacked(board,color);
  var atkByOp=attackedSet(board,opp(color));
  var ordered=orderMovesHard(board,color,moves,atkByOp,null,0);
  /* root candidates: top 32 by ordering (all evasions when in check) */
  var root=inCheck?ordered:ordered.slice(0,32);
  /* 1-ply fallback so a very slow phone still gets a sane move */
  var fallback=null,fallbackScore=-Infinity;
  root.forEach(function(o){
    var b2=cloneBoard(board),res=applyOnBoard(b2,o.m,null);
    if(inCheck&&res.winner!==color&&kingAttacked(b2,color))return;
    var s=res.winner===color?100000:evalHard(b2,color,opp(color));
    var q=board[idx(o.m.tr,o.m.tc)];
    if(q&&q.t!=="k")s+=Math.min(0,seeCapture(board,o.m))*0.7;
    if(s>fallbackScore){fallbackScore=s;fallback=o.m;}
  });
  if(!fallback)fallback=ordered[0].m;
  if(fallbackScore>=90000)
    return {move:fallback,score:fallbackScore,depth:1,nodes:0,
      timeMs:Date.now()-start};
  hardNodes=0;hardAbort=false;
  hardDeadline=start+timeMs;
  hardKillers=[];hardHistory=[];
  for(var hi=0;hi<N*N;hi++)hardHistory.push(new Array(N*N).fill(0));
  var bestMove=fallback,bestScore=fallbackScore,bestDepth=1;
  var rootResults=null;
  var maxDepth=opts.maxDepth||7;
  for(var depth=2;depth<=maxDepth;depth++){
    /* do not start an iteration we almost certainly cannot finish:
       each extra ply costs roughly 3-4x the previous one */
    if(depth>2&&Date.now()-start>timeMs*0.38)break;
    hardAbort=false;
    var alpha=-Infinity,results=[],pvMove=bestMove;
    var iter=root.slice().sort(function(a,b){
      var ap=(a.m.fr===pvMove.fr&&a.m.fc===pvMove.fc&&
        a.m.tr===pvMove.tr&&a.m.tc===pvMove.tc)?1:0;
      var bp=(b.m.fr===pvMove.fr&&b.m.fc===pvMove.fc&&
        b.m.tr===pvMove.tr&&b.m.tc===pvMove.tc)?1:0;
      return bp-ap;
    });
    for(var i=0;i<iter.length;i++){
      var m=iter[i].m;
      var u=makeMove(board,m);
      if(inCheck&&u.winner!==color&&kingAttacked(board,color)){
        unmakeMove(board,m,u);continue;
      }
      var s;
      if(u.winner===color)s=100000;
      else if(alpha===-Infinity)
        s=-negamaxHard(board,opp(color),depth-1,-Infinity,Infinity,1);
      else{
        s=-negamaxHard(board,opp(color),depth-1,-alpha-1,-alpha,1);
        if(!hardAbort&&s>alpha)
          s=-negamaxHard(board,opp(color),depth-1,-Infinity,-alpha,1);
      }
      unmakeMove(board,m,u);
      if(hardAbort)break;
      results.push({move:m,score:s});
      if(s>alpha)alpha=s;
    }
    if(hardAbort||!results.length)break;  /* keep previous iteration */
    results.sort(function(a,b){return b.score-a.score;});
    rootResults=results;
    bestMove=results[0].move;bestScore=results[0].score;bestDepth=depth;
    if(bestScore>=90000)break;
    if(Date.now()-start>timeMs*0.85)break;
  }
  lastHardSearch={depth:bestDepth,nodes:hardNodes,
    timeMs:Date.now()-start};
  var chosen={move:bestMove,score:bestScore,depth:bestDepth,
    nodes:hardNodes,timeMs:lastHardSearch.timeMs};
  /* Burst awareness at the root: do not leave the king burst-killable,
     and with a loaded opponent avoid handing over a big burst profit. */
  if(points&&points[opp(color)]>=2&&bestScore<90000&&rootResults){
    var needKingCheck=kingInBurstDanger(board,color);
    if(needKingCheck||points[opp(color)]>=4){
      var top=rootResults.slice(0,6).map(function(r){
        var b2=cloneBoard(board);applyOnBoard(b2,r.move,null);
        return {move:r.move,score:r.score,board:b2};
      });
      top.forEach(function(r){
        if(!needKingCheck&&!kingInBurstDanger(r.board,color)&&
           points[opp(color)]<4)return;
        var threat=burstThreat(r.board,opp(color));
        if(threat>9000)r.score-=6000;
        else if(threat>320)r.score-=(threat-320)*0.65;
      });
      top.sort(function(a,b){return b.score-a.score;});
      chosen.move=top[0].move;chosen.score=top[0].score;
    }
  }
  return chosen;
}

/* How much could `attacker` gain by bursting on this board right now?
   Used by the defender (reaction / counter / normal move when the
   opponent has command points) to avoid leaving the king burst-killable. */
/* Cheap gate: could a burst plausibly kill this king next turn?
   Enemy slider/knight attacking the king, its shield, or aligned with
   one blocker. If not, skip the expensive threat simulation. */
function kingInBurstDanger(board,color){
  var k=findKing(board,color);
  if(!k)return true;
  if(kingAttacked(board,color))return true;
  var dir=color==="w"?-1:1;
  var squares=[[k.r,k.c],[k.r+dir,k.c-1],[k.r+dir,k.c],[k.r+dir,k.c+1],
    [k.r,k.c-1],[k.r,k.c+1]];
  for(var i=0;i<squares.length;i++){
    var r=squares[i][0],c=squares[i][1];
    if(!inB(r,c))continue;
    var atks=attackersTo(board,r,c,opp(color));
    for(var j=0;j<atks.length;j++)
      if(atks[j].t==="q"||atks[j].t==="r"||atks[j].t==="n"||atks[j].t==="b")
        return true;
  }
  return false;
}
function burstThreat(board,attacker){
  var plan=planBurstQueue(board,attacker,"normal",
    {beam:6,cand:5,probe:true,maxLen:Math.min(4,RULES.maxQueue)});
  return plan?plan.profit:-Infinity;
}

function chooseMove(board,color,difficulty,excludeIds,points,opts){
  if(difficulty==="hard")
    return chooseMoveHard(board,color,excludeIds,points,opts);
  var moves=genMoves(board,color,excludeIds);
  if(!moves.length)return null;
  var inCheck=kingAttacked(board,color);
  if(difficulty==="easy"){
    var scored=moves.map(function(m){
      var b2=cloneBoard(board),res=applyOnBoard(b2,m,null);
      var s=res.winner===color?100000:evaluate(b2,color,opp(color));
      var q=board[idx(m.tr,m.tc)];
      if(q&&q.t!=="k")s+=Math.min(0,seeCapture(board,m))*0.55;
      if(inCheck&&res.winner!==color&&kingAttacked(b2,color))s-=6000;
      return {m:m,s:s};
    });
    scored.sort(function(a,b){return b.s-a.s;});
    var bestS=scored[0].s;
    if(rand()<0.10){
      /* beatable blunder: pick a mediocre move, but almost never one
         that hangs the king or the queen for nothing */
      var pool=scored.filter(function(x){
        return x.s>bestS-520&&x.s>-4500;
      });
      var pick=pool[Math.floor(rand()*pool.length)];
      return {move:pick.m,score:pick.s};
    }
    var best=null,bestNS=-Infinity;
    scored.forEach(function(x){
      var s=x.s+(rand()*260-130);
      if(s>bestNS){bestNS=s;best=x;}
    });
    return {move:best.m,score:best.s};
  }
  /* 普通: alpha-beta depth 3 + quiescence */
  searchNodes=0;searchBudget=20000;
  var atkByOp=attackedSet(board,opp(color));
  var ordered=orderMoves(board,color,moves,atkByOp);
  var results=[],alpha=-Infinity;
  for(var i=0;i<ordered.length;i++){
    var m=ordered[i].m;
    var b2=cloneBoard(board),res=applyOnBoard(b2,m,null);
    if(inCheck&&res.winner!==color&&kingAttacked(b2,color))continue;
    var s=res.winner===color?100000
      :-negamax(b2,opp(color),SEARCH_DEPTH-1,-Infinity,-alpha===Infinity?Infinity:-alpha);
    s+=rand()*10-5; /* tiny tie-break variety */
    results.push({move:m,score:s,board:b2});
    if(s>alpha)alpha=s;
  }
  if(!results.length){ /* king doomed; still move something */
    return {move:ordered[0].m,score:-9000};
  }
  results.sort(function(a,b){return b.score-a.score;});
  /* If the opponent can burst next turn, check the top candidates do
     not leave the king burst-killable (queen through the shield). */
  if(points&&points[opp(color)]>=2&&results[0].score<90000&&
     kingInBurstDanger(board,color)){
    var top=results.slice(0,7);
    top.forEach(function(r){
      if(!kingInBurstDanger(r.board,color))return;
      var threat=burstThreat(r.board,opp(color));
      if(threat>9000)r.score-=5200;
      else if(threat>160)r.score-=(threat-160)*0.7;
    });
    top.sort(function(a,b){return b.score-a.score;});
    return {move:top[0].move,score:top[0].score};
  }
  return {move:results[0].move,score:results[0].score};
}

/* Blind defensive reaction: chosen WITHOUT seeing the attacker's queue.
   Priorities: save the king from a burst kill, rescue the queen,
   capture the threat, add defenders, counter-capture with SEE. */
function chooseReaction(board,color,difficulty,points){
  var moves=genMoves(board,color,null);
  if(!moves.length)return null;
  var atkByOp=attackedSet(board,opp(color));
  var kingWasAttacked=kingAttacked(board,color);
  var scored=moves.map(function(m){
    var p=board[idx(m.fr,m.fc)],q=board[idx(m.tr,m.tc)];
    var b2=cloneBoard(board),res=applyOnBoard(b2,m,null);
    var s=res.winner===color?100000:evaluate(b2,color,opp(color));
    if(q&&q.t!=="k")s+=Math.min(0,seeCapture(board,m))*0.7;
    if(atkByOp[idx(m.fr,m.fc)]&&p.t!=="k")s+=VALUES[p.t]*0.30; /* rescue */
    if(q&&(q.t==="q"||q.t==="r"))s+=VALUES[q.t]*0.22;          /* kill threat */
    if(kingWasAttacked&&!kingAttacked(b2,color))s+=560;
    if(kingWasAttacked&&kingAttacked(b2,color))s-=5200;
    if(p.t==="k"&&atkByOp[idx(m.fr,m.fc)])s+=320;
    return {m:m,s:s,board:b2};
  });
  scored.sort(function(a,b){return b.s-a.s;});
  if(difficulty==="easy"){
    if(rand()<0.12){
      var pool=scored.filter(function(x){return x.s>scored[0].s-560&&x.s>-4500;});
      var pick=pool[Math.floor(rand()*pool.length)];
      return {move:pick.m,score:pick.s};
    }
    var best=null,bestS=-Infinity;
    scored.forEach(function(x){
      var s=x.s+(rand()*220-110);
      if(s>bestS){bestS=s;best=x;}
    });
    return {move:best.m,score:best.s};
  }
  if(difficulty==="hard"){
    /* Simulate the attacker's likely queues (planned blind on this
       board, king-capture routes included) against each top defence:
       a defence that lets any likely queue eat the king is rejected. */
    var atkPoints=points?points[opp(color)]:5;
    var atkPlan=planBurstQueue(board,opp(color),"normal",
      {maxLen:maxQueueLen(Math.max(2,atkPoints)),
       beam:12,cand:7,returnCandidates:true});
    var queues=atkPlan&&atkPlan.candidates?atkPlan.candidates:[];
    var topH=scored.slice(0,8);
    if(queues.length){
      var qw=queues.map(function(q,i){
        return Math.exp(-(queues[0].profit-q.profit)/220);
      });
      var qwSum=qw.reduce(function(a,b){return a+b;},0)||1;
      topH.forEach(function(r){
        if(r.s>=90000)return;
        var expected=0,worst=Infinity;
        queues.forEach(function(q,i){
          var v=-capScore(simValueFor(board,opp(color),q.queue,r.m,null));
          expected+=qw[i]/qwSum*v;
          if(v<worst)worst=v;
        });
        r.s=0.85*(0.6*expected+0.4*worst)+0.15*capScore(r.s);
      });
      topH.sort(function(a,b){return b.s-a.s;});
    }
    return {move:topH[0].m,score:topH[0].s};
  }
  /* 普通: simulate the attacker's best burst after each top defence */
  var top=scored.slice(0,7);
  top.forEach(function(r){
    if(r.s>=90000)return;
    var threat=burstThreat(r.board,opp(color));
    if(threat>9000)r.s-=5600;
    else if(threat>200)r.s-=(threat-200)*0.55;
  });
  top.sort(function(a,b){return b.s-a.s;});
  return {move:top[0].m,score:top[0].s};
}

/* ---- Hard burst/counter simulation ----
   A queue is no longer scored as if the defender does nothing. We
   simulate (a) the defender's plausible BLIND reactions — the moves a
   defender would actually consider without seeing the queue (rescue a
   threatened piece, capture a hanging queen/rook, save the king) —
   weighted toward the most likely, blended with the worst case; and
   (b) a plausible defender counter-burst executed alternating with
   the queue. A queue whose key piece (e.g. the same queen queued
   twice) sits in enemy range gets captured in these simulations and
   is scored accordingly. */
function capScore(s){return Math.max(-8000,Math.min(8000,s));}
function simulateQueue(board,attacker,queue,reactionMove,counterQueue){
  var b=cloneBoard(board),defender=opp(attacker),fails=0,i,evAdjust=0;
  /* Blocked-path combat is probabilistic (odds matrix), so a step
     is simulated on its all-win board and evAdjust subtracts the
     expected material loss of the failure branches: failing battle
     i (reach prob × (1−odds)) costs the attacker plus every
     blocker/destination capture the all-win board took. A king
     blocker is valued as odds × a won game instead of a certain
     win. evAdjust is signed from the attacker's perspective. */
  function step(color,m){
    var ad=adaptQueued(b,color,m,{combatResults:[0,0,0,0]});
    if(!ad.ok){fails++;return null;}
    if(ad.combats&&ad.combats.length){
      var sign=color===attacker?1:-1;
      var atkT=ad.combats[0].attacker.t;
      var destP=ad.move?b[idx(ad.move.tr,ad.move.tc)]:null;
      var destVal=(destP&&destP.c!==color&&destP.t!=="k")?
        VALUES[destP.t]:0;
      var reach=1,penalty=0,kingProb=0;
      for(var ci=0;ci<ad.combats.length;ci++){
        var cb=ad.combats[ci],pWin=cb.odds/100;
        if(cb.blocker.t==="k"){kingProb=reach*pWin;break;}
        var diff=VALUES[atkT]+destVal;
        for(var cj=ci;cj<ad.combats.length;cj++)
          if(ad.combats[cj].blocker.t!=="k")
            diff+=VALUES[ad.combats[cj].blocker.t];
        penalty+=reach*(1-pWin)*diff;
        reach*=pWin;
      }
      evAdjust-=sign*penalty;
      /* remove captured blockers (all-win board), king excluded */
      ad.combats.forEach(function(cb2){
        if(cb2.blocker.t==="k")return;
        var bp=b[idx(cb2.blocker.r,cb2.blocker.col)];
        if(bp&&bp.id===cb2.blocker.id)b[idx(cb2.blocker.r,cb2.blocker.col)]=null;
      });
      if(kingProb>0){
        evAdjust+=sign*(kingProb*8000-
          (1-kingProb)*VALUES[atkT]*0.5);
        return "kingCombat"; /* game almost surely decided here */
      }
    }
    if(!ad.move)return null;
    var res=applyOnBoard(b,ad.move,null);
    return res.winner;
  }
  function done(winner){
    return {board:b,winner:winner==="kingCombat"?null:winner,
      fails:fails,evAdjust:evAdjust};
  }
  if(counterQueue){
    /* attacker first, then alternating; empty slots are skipped */
    var seq=buildBurstSeq(queue.length,counterQueue.length);
    for(i=0;i<seq.length;i++){
      var it=seq[i];
      var w=it.side==="atk"?step(attacker,queue[it.i])
                           :step(defender,counterQueue[it.i]);
      if(w)return done(w);
    }
  }else{
    if(reactionMove){
      var rr=applyOnBoard(b,reactionMove,null);
      if(rr.winner)return done(rr.winner);
    }
    for(i=0;i<queue.length;i++){
      var w3=step(attacker,queue[i]);
      if(w3)return done(w3);
    }
  }
  return done(null);
}
function simValueFor(board,attacker,queue,reactionMove,counterQueue){
  var sim=simulateQueue(board,attacker,queue,reactionMove,counterQueue);
  if(sim.winner===attacker)return 100000;
  if(sim.winner===opp(attacker))return -100000;
  return evalHard(sim.board,attacker,opp(attacker))-sim.fails*25+
    (sim.evAdjust||0);
}
/* Moves the defender would plausibly pick blind (no queue knowledge),
   best first, with defender-perspective scores. */
function defenderReactionCandidates(board,defender,limit){
  var moves=genMoves(board,defender,null);
  var atkByOp=attackedSet(board,opp(defender));
  var kingWasAttacked=kingAttacked(board,defender);
  var scored=moves.map(function(m){
    var p=board[idx(m.fr,m.fc)],q=board[idx(m.tr,m.tc)];
    var b2=cloneBoard(board),res=applyOnBoard(b2,m,null);
    var s=res.winner===defender?100000:evalHard(b2,defender,opp(defender));
    if(q&&q.t!=="k")s+=Math.min(0,seeCapture(board,m))*0.7;
    if(atkByOp[idx(m.fr,m.fc)]&&p.t!=="k")s+=VALUES[p.t]*0.30;
    if(q&&(q.t==="q"||q.t==="r"))s+=VALUES[q.t]*0.22;
    if(kingWasAttacked&&!kingAttacked(b2,defender))s+=560;
    if(kingWasAttacked&&kingAttacked(b2,defender))s-=5200;
    if(p.t==="k"&&atkByOp[idx(m.fr,m.fc)])s+=320;
    return {m:m,s:s};
  });
  scored.sort(function(a,b){return b.s-a.s;});
  return scored.slice(0,limit||6);
}
/* Re-score hard burst candidates against defender responses.
   opts.points = {w,b} command points (for counter affordability). */
function hardRerankBurst(board,color,uniq,opts){
  var defender=opp(color);
  var reactions=defenderReactionCandidates(board,defender,6);
  var defPoints=opts.points?opts.points[defender]:0;
  var counterQueue=null;
  var cplan=planBurstQueue(board,defender,"normal",
    {minLen:1,allowKingAttacked:true,beam:10,cand:6,counter:true,
     maxLen:maxCounterLen(defPoints)});
  if(cplan&&cplan.queue.length&&
     cplan.profit-counterCost(cplan.queue.length)*70>120)
    counterQueue=cplan.queue;
  /* reaction weights: defender most likely picks their best blind move */
  var weights=reactions.map(function(r,i){
    return Math.exp(-(reactions[0].s-r.s)/160);
  });
  var wSum=weights.reduce(function(a,b){return a+b;},0)||1;
  uniq.forEach(function(st){
    if(st.evalScore>=90000){st.adjScore=100000;return;}
    var expected=0,worst=Infinity;
    reactions.forEach(function(r,i){
      var v=capScore(simValueFor(board,color,st.queue,r.m,null));
      expected+=weights[i]/wSum*v;
      if(v<worst)worst=v;
    });
    if(!reactions.length){expected=st.evalScore;worst=st.evalScore;}
    var adj=0.62*expected+0.38*worst;
    var counterVal=null;
    if(counterQueue){
      counterVal=capScore(simValueFor(board,color,st.queue,null,
        counterQueue));
      adj=0.62*adj+0.38*counterVal;
    }
    st.hardInfo={expected:expected,worst:worst,counter:counterVal};
    st.adjScore=adj-(st.risk||0)*0.15;
  });
}

/* Secret burst planning: beam search over a simulated board, up to 3
   queued moves, same piece at most twice. Final queues are re-ranked by
   the attacker's best continuation afterwards (defence counts as
   the defender's turn, so the attacker moves again after the
   exchange), so a raid is valued by what it can do next. */
function planBurstQueue(board,color,difficulty,opts){
  opts=opts||{};
  var beamW=opts.beam||(difficulty==="hard"?18:14);
  var candW=opts.cand||(difficulty==="hard"?10:8);
  var minLen=opts.minLen||2;
  var maxLen=Math.min(RULES.maxQueue,opts.maxLen||RULES.maxQueue);
  if(opts.counter)maxLen=Math.min(maxLen,RULES.counterMax);
  /* Bursting while your king is attacked is suicide: the defender's
     free reaction moves first and captures the king before 攻1
     (a counter cannot — 攻1 lands before 反1 — but reacting can). */
  if(!opts.allowKingAttacked&&kingAttacked(board,color))return null;
  var base=difficulty==="hard"?evalHard(board,color,color)
    :evaluate(board,color,color);
  var beam=[{board:cloneBoard(board),queue:[],counts:{},captured:0,risk:0,
    score:base,evalScore:base}];
  var candidates=[];
  for(var depth=0;depth<maxLen;depth++){
    var next=[];
    for(var i=0;i<beam.length;i++){
      var st=beam[i];
      if(st.score>=90000){next.push(st);continue;}
      var exclude={};
      Object.keys(st.counts).forEach(function(id){
        if(st.counts[id]>=RULES.pieceMax)exclude[id]=true;
      });
      var moves=genMoves(st.board,color,exclude);
      var atkByOp=attackedSet(st.board,opp(color));
      var ordered=orderMoves(st.board,color,moves,atkByOp);
      var cand=ordered.slice(0,depth<3?candW:5);
      for(var j=0;j<cand.length;j++){
        var m=cand[j].m;
        var piece=st.board[idx(m.fr,m.fc)];
        var b2=cloneBoard(st.board);
        var res=applyOnBoard(b2,m,null);
        var counts={};
        Object.keys(st.counts).forEach(function(id){counts[id]=st.counts[id];});
        counts[piece.id]=(counts[piece.id]||0)+1;
        var captured=st.captured+(res.captured?VALUES[res.captured.t]:0);
        var ev=res.winner===color?100000:evaluate(b2,color,opp(color));
        /* counter-burst interleaves after 攻1: a queen/rook left
           hanging after an intermediate step can be captured by a
           counter step before the queue finishes */
        var risk=st.risk;
        if(res.winner!==color){
          var atkOpp=attackedSet(b2,opp(color));
          for(var qi=0;qi<N*N;qi++){
            var qp=b2[qi];
            if(qp&&qp.c===color&&(qp.t==="q"||qp.t==="r")&&atkOpp[qi]){
              var loss=squareSee(b2,Math.floor(qi/N),qi%N,opp(color));
              if(loss>risk)risk=loss;
            }
          }
        }
        next.push({
          board:b2,
          queue:st.queue.concat([{fr:m.fr,fc:m.fc,tr:m.tr,tc:m.tc,
            pieceId:piece.id,promo:null,
            capT:res.captured?res.captured.t:null,
            capId:res.captured?res.captured.id:null}]),
          counts:counts,captured:captured,risk:risk,
          score:ev+captured*0.06-risk*0.5,evalScore:ev
        });
      }
    }
    if(!next.length)break;
    next.sort(function(a,b){return b.score-a.score;});
    beam=next.slice(0,depth<2?beamW:10);
    if(depth+1>=minLen)candidates=candidates.concat(beam.slice(0,6));
  }
  candidates=candidates.filter(function(st){return st.queue.length>=minLen;});
  if(!candidates.length)return null;
  /* de-duplicate by queue signature, keep best few for reply check */
  var seen={},uniq=[];
  candidates.sort(function(a,b){return b.score-a.score;});
  candidates.forEach(function(st){
    var sig=st.queue.map(function(m){
      return m.fr+","+m.fc+">"+m.tr+","+m.tc;
    }).join(";");
    if(!seen[sig]){seen[sig]=true;uniq.push(st);}
  });
  uniq=uniq.slice(0,opts.probe?4:8);
  uniq.forEach(function(st){
    if(st.evalScore>=90000){st.finalScore=100000;return;}
    /* attacker's best normal continuation after the exchange
       (defender already spent its turn reacting/countering) */
    var replies=genMoves(st.board,color,null);
    var atk=attackedSet(st.board,opp(color));
    var ordered=orderMoves(st.board,color,replies,atk).slice(0,12);
    var best=-Infinity;
    ordered.forEach(function(o){
      var b3=cloneBoard(st.board),rr=applyOnBoard(b3,o.m,null);
      var v=rr.winner===color?100000:evaluate(b3,color,opp(color));
      if(v>best)best=v;
    });
    if(best===-Infinity)best=st.evalScore;
    st.finalScore=Math.max(st.evalScore,Math.min(best,st.evalScore+260));
  });
  uniq.forEach(function(st){
    st.adjScore=st.finalScore-(st.risk||0)*0.45;
  });
  if(difficulty==="hard"&&!opts.probe&&!opts.noHardSim)
    hardRerankBurst(board,color,uniq,opts);
  var costFn=opts.counter?counterCost:burstCost;
  uniq.sort(function(a,b){
    return (b.adjScore-costFn(b.queue.length)*40)-
           (a.adjScore-costFn(a.queue.length)*40);
  });
  var chosen=uniq[0];
  if(difficulty==="easy"&&uniq.length>1&&rand()<0.35){
    var pool=uniq.filter(function(st){return st.finalScore>-4500;});
    if(pool.length)
      chosen=pool[Math.floor(rand()*Math.min(5,pool.length))];
  }
  var out={queue:chosen.queue,profit:chosen.adjScore-base,
    score:chosen.adjScore,captured:chosen.captured,
    hardInfo:chosen.hardInfo||null};
  if(opts.returnCandidates)
    out.candidates=uniq.map(function(st){
      return {queue:st.queue,profit:st.adjScore-base,
        score:st.adjScore,captured:st.captured,
        hardInfo:st.hardInfo||null};
    });
  return out;
}

/* Counter-burst （大反擊） decision for a bot defender who cannot see the
   attacker's queue. Counter first step is free, then 1 point per
   extra step; 攻1 lands
   before 反1, so a counter cannot stop the first strike).
   Counters when profitable, and also when the king is in burst danger
   and the counter's first step defuses it (block / capture threat /
   move king), even at a material cost. */
/* Hard counter decision: simulate candidate counter queues (alternating
   execution) and the best blind reaction against the attacker's likely
   queues; counter only when it beats reacting after point cost, or
   when it saves a king that reacting cannot. */
function planCounterHard(board,color,points){
  var attacker=opp(color);
  var atkPoints=points?points[attacker]:5;
  var atkPlan=planBurstQueue(board,attacker,"normal",
    {maxLen:maxQueueLen(Math.max(2,atkPoints)),
     beam:12,cand:7,returnCandidates:true});
  var queues=atkPlan&&atkPlan.candidates?atkPlan.candidates:[];
  var counterPlan=planBurstQueue(board,color,"hard",
    {minLen:1,allowKingAttacked:true,beam:16,cand:9,noHardSim:true,
     counter:true,
     maxLen:points?maxCounterLen(points[color]):Math.min(3,RULES.counterMax),
     returnCandidates:true});
  if(!counterPlan||!counterPlan.candidates)return null;
  if(counterPlan.profit>9000)return counterPlan.queue;
  function valueVsQueues(fn){
    if(!queues.length)return null;
    var qw=queues.map(function(q){
      return Math.exp(-(queues[0].profit-q.profit)/220);
    });
    var qwSum=qw.reduce(function(a,b){return a+b;},0)||1;
    var expected=0,worst=Infinity;
    queues.forEach(function(q,i){
      var v=-capScore(fn(q.queue));
      expected+=qw[i]/qwSum*v;
      if(v<worst)worst=v;
    });
    return 0.6*expected+0.4*worst;
  }
  /* best blind reaction value (the alternative to countering) */
  var reactions=defenderReactionCandidates(board,color,6);
  var reactValue=-Infinity;
  reactions.forEach(function(r){
    var v=valueVsQueues(function(q){
      return simValueFor(board,attacker,q,r.m,null);
    });
    if(v===null)v=capScore(r.s);
    if(v>reactValue)reactValue=v;
  });
  var best=null,bestValue=-Infinity;
  counterPlan.candidates.forEach(function(cand){
    var v=valueVsQueues(function(q){
      return simValueFor(board,attacker,q,null,cand.queue);
    });
    if(v===null)v=capScore(cand.score);
    v-=counterCost(cand.queue.length)*70;
    if(v>bestValue){bestValue=v;best=cand;}
  });
  if(!best)return null;
  if(bestValue>reactValue+40)return best.queue;
  /* king-save override: reaction loses the king, counter does not */
  if(reactValue<-4000&&bestValue>-4000)return best.queue;
  return null;
}
function planCounterQueue(board,color,difficulty,points){
  if(difficulty==="hard")return planCounterHard(board,color,points);
  var plan=planBurstQueue(board,color,difficulty,
    {minLen:1,allowKingAttacked:true,counter:true,
     maxLen:points?maxCounterLen(points[color]):Math.min(3,RULES.counterMax)});
  if(!plan||!plan.queue.length)return null;
  var cost=counterCost(plan.queue.length);
  var net=plan.profit-cost*70;
  if(plan.profit>9000)return plan.queue; /* can take the king */
  if(difficulty==="easy"){
    if(net>520&&rand()<0.35)return plan.queue;
    return null;
  }
  /* King already attacked: 攻1 lands before 反1, so a counter cannot
     save the king — react instead (reaction moves first). */
  if(kingAttacked(board,color))return null;
  /* king in burst danger? simulate attacker burst now vs after 反1
     (counter can still defuse steps 2+ of the attack) */
  var threatNow=burstThreat(board,opp(color));
  if(threatNow>9000){
    var m0=plan.queue[0];
    var b2=cloneBoard(board);
    applyOnBoard(b2,m0,null);
    var threatAfter=burstThreat(b2,opp(color));
    if(threatAfter<=9000&&!kingAttacked(b2,color))return plan.queue;
    /* planned counter does not save the king: try a pure king-save
       first step as a 1-step counter instead */
    var moves=genMoves(board,color,null);
    var atkByOp=attackedSet(board,opp(color));
    var ordered=orderMoves(board,color,moves,atkByOp).slice(0,12);
    var bestSave=null,bestSaveS=-Infinity;
    ordered.forEach(function(o){
      var bb=cloneBoard(board),res=applyOnBoard(bb,o.m,null);
      if(res.winner!==color&&kingAttacked(bb,color))return;
      var th=burstThreat(bb,opp(color));
      if(th>9000)return;
      var s=evaluate(bb,color,opp(color))-(th>200?(th-200)*0.4:0);
      if(s>bestSaveS){
        bestSaveS=s;
        var piece=board[idx(o.m.fr,o.m.fc)];
        var cap=board[idx(o.m.tr,o.m.tc)];
        bestSave=[{fr:o.m.fr,fc:o.m.fc,tr:o.m.tr,tc:o.m.tc,
          pieceId:piece.id,promo:null,capT:cap?cap.t:null,
          capId:cap?cap.id:null}];
      }
    });
    if(bestSave)return bestSave;
    return null; /* countering won't help; save the points, react */
  }
  if(net>240)return plan.queue;
  if(plan.captured>=360&&net>150&&rand()<0.85)return plan.queue;
  return null;
}

/* Burst launch policy shared by the computer opponent and bot-vs-bot.
   When the queue is limited by current points (waiting a round would
   allow a longer queue) and the profit is not huge, the bot often
   saves its points instead, so offensives come out bigger and rarer
   rather than small and constant. */
function burstLaunchProb(plan,points,difficulty){
  if(!plan)return 0;
  if(plan.profit>9000)return 1;
  if(difficulty==="hard"){
    /* deterministic: profit is already net of simulated defender
       reaction/counter, so launch on value, save points otherwise */
    var net=plan.profit-burstCost(plan.queue.length)*55;
    if(net>330)return 1;
    if(net>210&&points>=6)return 1;
    if(net>150&&points>=RULES.pointCap)return 1;
    if(plan.captured>=480&&net>240)return 1;
    return 0;
  }
  var threshold=difficulty==="easy"?90:170,p=0;
  if(plan.captured>=120&&plan.profit>320)p=0.95;
  else if(plan.captured>=120&&plan.profit>threshold)
    p=difficulty==="easy"?0.65:0.85;
  else if(difficulty==="easy"&&points>=4)p=0.12; /* easy wastes */
  if(p>0&&plan.profit<=650&&points<RULES.pointCap&&
     plan.queue.length>=maxQueueLen(points)&&
     maxQueueLen(points)<RULES.maxQueue)
    p*=0.35; /* save up for a bigger offensive */
  return p;
}

/*CORE END*/

