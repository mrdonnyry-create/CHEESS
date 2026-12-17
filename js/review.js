/* ============================================================
   review.js — 復盤
   仿 chess.com 棋譜面板、攻勢交換分組、形勢估計條（bot 評估函數）。
   全域 script（非 ES module）：載入順序見 index.html，勿任意調換。
   ============================================================ */
/* 復盤 review module (loaded after online-app.js) */
function $(id){return document.getElementById(id);}

/* ===== 復盤 (chess.com-style review) + UI polish =====
   Eval bar: NO engine. Reuses the bot's own heuristic evaluate()
   (material VALUES + piece-square/advancement + mobility/hanging/
   king-safety terms the bot already uses) from White's perspective,
   plus command-point diff, squashed by sigmoid to a win% estimate.
   Labelled 形勢估計（子力+位置）, not engine truth. Anti-cheat:
   during a live online / same-device game the bar is hidden until
   the game ends (reviewing past positions is local-only and never
   touches game state or the opponent). */
(function(){
 var st=document.createElement("style");st.textContent=[
 "/* --- UI polish --- */",
 "#statusbar{border-radius:12px;padding:6px 10px}",
 ".prow{background:var(--panel);border:1px solid var(--line);border-radius:9px;padding:4px 8px;margin:4px 0}",
 ".pname .dot{width:12px;height:12px;vertical-align:-2px}",
 ".matdiff{font-weight:800;color:var(--teal)}",
 "#board{border-radius:10px;border-color:#3d3627}",
 ".btn{border-radius:10px;box-shadow:0 1px 3px rgba(0,0,0,.12)}",
 ".btn.primary{box-shadow:0 2px 8px rgba(183,121,31,.35)}",
 "#logwrap{border-radius:12px;overflow:hidden}",
 "body[data-screen=\"online\"] #reviewbar{display:flex!important}",
 "body[data-screen=\"online\"] #btn-flip{display:inline-block!important}",
 "/* --- review controls (chess.com style) --- */",
 "#reviewbar{gap:4px}",
 "#reviewbar .rbtn{flex:0 0 auto;min-width:38px;min-height:36px;padding:4px 6px;font-size:14px;font-weight:800}",
 "#reviewbar #btn-review-latest{flex:0 0 auto;font-size:12px;padding:4px 10px}",
 "#review-banner{display:none;align-items:center;gap:8px;background:var(--accent);color:var(--accent-ink);",
 " border-radius:9px;padding:5px 10px;margin:4px 0;font-size:12px;font-weight:800}",
 "#review-banner.show{display:flex}",
 "#review-banner button{margin-left:auto;background:rgba(0,0,0,.18);color:inherit;border-radius:7px;",
 " padding:4px 12px;font-weight:800;min-height:28px}",
 "/* --- eval bar --- */",
 "#evalwrap{display:none;align-items:center;gap:7px;margin:5px 0 1px;font-size:11px;color:var(--muted)}",
 "#evalwrap.show{display:flex}",
 "#evalbar{flex:1;height:14px;border-radius:7px;overflow:hidden;background:#2b2b26;border:1px solid var(--line);position:relative}",
 "#evalfill{height:100%;background:linear-gradient(180deg,#fdfbf4,#d9d2bd);transition:width .35s}",
 "#evalpct{font-weight:800;color:var(--text);min-width:64px;text-align:right;white-space:nowrap}",
 "/* --- move list --- */",
 "#log{display:block!important;max-height:190px;padding:0;font-size:12px;color:var(--text)}",
 "@media(min-width:900px){#log{max-height:300px}}",
 "#log .mrow{display:grid;grid-template-columns:34px 1fr 1fr;align-items:stretch}",
 "#log .mrow:nth-child(odd){background:var(--panel2)}",
 "#log .mno{color:var(--muted);font-weight:700;text-align:center;padding:4px 0;font-size:11px}",
 "#log .mv{text-align:left;padding:4px 7px;border-radius:6px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-height:26px}",
 "#log .mv:hover{background:rgba(183,121,31,.16)}",
 "#log .mv.cur{background:var(--accent);color:var(--accent-ink)}",
 "#log .mv.empty{cursor:default}",
 "#log .xgroup{border-left:3px solid var(--accent);margin:2px 6px 4px 40px;background:var(--panel2);border-radius:0 8px 8px 0;padding:3px 6px}",
 "#log .xhead{font-size:11px;font-weight:800;color:var(--accent);padding:2px 4px}",
 "#log .xstep{display:block;width:100%;text-align:left;padding:3px 7px;border-radius:6px;font-weight:600;min-height:24px}",
 "#log .xstep:hover{background:rgba(183,121,31,.16)}",
 "#log .xstep.cur{background:var(--accent);color:var(--accent-ink)}",
 "#log .xstep.fail{color:var(--danger)}",
 "#log .xstep.cur.fail{color:var(--accent-ink)}",
 "#log .note{padding:4px 10px;color:var(--muted);font-weight:700;font-size:11.5px}",
 "#go-review{display:block;width:100%;margin-top:8px;background:var(--teal);color:#fff;border-radius:9px;",
 " padding:9px 18px;font-weight:800;min-height:40px;font-size:14px}"
 ].join("\n");document.head.appendChild(st);

 /* controls: |◀ ◀ ▶ ▶| ▶| flip 回到對局 (keep old ids render() touches) */
 var rb=$("reviewbar");
 rb.innerHTML=
  '<button class="btn rbtn" id="btn-review-first" type="button" title="第一步">|◀</button>'+
  '<button class="btn rbtn" id="btn-review-prev" type="button" title="上一步 (←)">◀</button>'+
  '<button class="btn rbtn" id="btn-review-play" type="button" title="自動播放">▶</button>'+
  '<button class="btn rbtn" id="btn-review-next" type="button" title="下一步 (→)">▶</button>'+
  '<button class="btn rbtn" id="btn-review-last" type="button" title="最後一步">▶|</button>'+
  '<div id="review-info">最新局面</div>'+
  '<button class="btn rbtn" id="btn-review-flip" type="button" title="翻轉棋盤">⇅</button>'+
  '<button class="btn primary" id="btn-review-latest" type="button">回到對局</button>';

 /* reviewing banner above board */
 var banner=document.createElement("div");banner.id="review-banner";
 banner.innerHTML='<span>📖 復盤中（只看本機，不影響對局）</span>'+
  '<button type="button" id="btn-banner-live">回到對局</button>';
 var bw=$("boardwrap");bw.parentNode.insertBefore(banner,bw);

 /* eval bar above move list */
 var ew=document.createElement("div");ew.id="evalwrap";
 ew.innerHTML='<span>形勢估計<br>（子力+位置）</span>'+
  '<div id="evalbar"><div id="evalfill" style="width:50%"></div></div>'+
  '<span id="evalpct">白 50%</span>';
 var lw=$("logwrap");lw.parentNode.insertBefore(ew,lw);
 var lh=$("loghead");if(lh){lh.querySelector(".t").textContent="📖 復盤・棋譜";
  var ch=$("log-chev");if(ch)ch.textContent="點棋步跳局面";}

 /* big review button on result card */
 var goReview=document.createElement("button");goReview.id="go-review";goReview.type="button";
 goReview.textContent="📖 復盤這一局";
 var card=document.querySelector("#gameover .card");
 if(card)card.appendChild(goReview);
 goReview.addEventListener("click",function(){stopPlay();setReview(0);
  var el=$("logwrap");if(el&&el.scrollIntoView)el.scrollIntoView({block:"nearest"});});

 /* ---- eval: bot heuristic + points, sigmoid to win% ---- */
 function evalPct(src){
  var kw=false,kb=false;
  src.board.forEach(function(p){if(p&&p.t==="k"){if(p.c==="w")kw=true;else kb=true;}});
  if(!kw)return 0;if(!kb)return 100;
  var score=evaluate(src.board,"w","w")+(src.points.w-src.points.b)*35;
  return Math.round(100/(1+Math.exp(-score/350)));
 }
 function evalAllowed(){
  if(S.phase==="over"||mode==="spec")return true;
  if(mode==="online"||mode==="2p")return false; /* live human game: no assist */
  return true; /* vs computer */
 }

 /* ---- move list grouping ---- */
 function classify(t){
  if(/發動大攻勢/.test(t))return{kind:"burstHead",color:/^白/.test(t)?"w":"b"};
  if(/大反擊！/.test(t))return{kind:"counterHead",color:/^白/.test(t)?"w":"b"};
  var m=t.match(/^(攻\d|反\d|反應|回應)(失效)?/);
  if(m)return{kind:m[2]?"fail":"step",prefix:m[1]};
  m=t.match(/^(白|黑) /);
  if(m)return{kind:"move",color:m[1]==="白"?"w":"b"};
  return{kind:"note"};
 }
 function shortMove(t){return t.replace(/^(白|黑) /,"");}
 function buildList(){
  var cur=reviewIdx!==null?reviewIdx:gameHistory.length-1;
  var html="",i=1,row=null;
  function flushRow(){
   if(!row)return;
   html+='<div class="mrow"><span class="mno">'+row.turn+'.</span>'+
    (row.w?mvBtn(row.w):'<span class="mv empty"></span>')+
    (row.b?mvBtn(row.b):'<span class="mv empty"></span>')+"</div>";
   row=null;
  }
  function mvBtn(e){
   return '<button type="button" class="mv'+(e.i===cur?" cur":"")+'" data-i="'+e.i+
    '" title="'+escHtml(gameHistory[e.i].notation)+'">'+escHtml(shortMove(gameHistory[e.i].notation))+"</button>";
  }
  while(i<gameHistory.length){
   var h=gameHistory[i],c=classify(h.notation);
   if(c.kind==="burstHead"){
    flushRow();
    var heads=[{i:i,t:h.notation}],steps=[];i++;
    while(i<gameHistory.length){
     var h2=gameHistory[i],c2=classify(h2.notation);
     if(c2.kind==="counterHead"){heads.push({i:i,t:h2.notation});i++;continue;}
     if(c2.kind==="step"||c2.kind==="fail"){steps.push({i:i,t:h2.notation,fail:c2.kind==="fail"});i++;continue;}
     break;
    }
    html+='<div class="xgroup"><div class="xhead">⚔ '+
     heads.map(function(x){return escHtml(x.t.replace(/（.*）/,""));}).join(" → ")+"</div>"+
     steps.map(function(s){
      return '<button type="button" class="xstep'+(s.fail?" fail":"")+(s.i===cur?" cur":"")+
       '" data-i="'+s.i+'">'+escHtml(s.t)+"</button>";}).join("")+"</div>";
    continue;
   }
   if(c.kind==="move"){
    if(c.color==="w"){flushRow();row={turn:h.turnNo,w:{i:i}};}
    else{if(!row||row.b){flushRow();row={turn:h.turnNo};}row.b={i:i};flushRow();}
    i++;continue;
   }
   flushRow();
   html+='<div class="note">'+escHtml(h.notation)+"</div>";i++;
  }
  flushRow();
  if(gameHistory.length<=1)html='<div class="note">尚未走棋・開局局面</div>';
  return html;
 }

 var lastCur=-1,lastLen=-1;
 function renderReview(){
  var cur=reviewIdx!==null?reviewIdx:gameHistory.length-1;
  var logEl=$("log");
  if(cur!==lastCur||gameHistory.length!==lastLen){
   logEl.innerHTML=buildList();
   var curEl=logEl.querySelector(".cur");
   if(curEl&&curEl.scrollIntoView)curEl.scrollIntoView({block:"nearest"});
   lastCur=cur;lastLen=gameHistory.length;
  }
  banner.className=reviewIdx!==null?"show":"";
  $("btn-review-first").disabled=cur<=0||!!anim;
  $("btn-review-last").disabled=reviewIdx===null||!!anim;
  $("btn-review-play").disabled=gameHistory.length<=1||!!anim;
  $("btn-review-play").textContent=playing?"⏸":"▶";
  /* eval bar */
  var src=viewSrc();
  if(evalAllowed()&&gameHistory.length>1){
   ew.className="show";
   var pct=evalPct(src);
   $("evalfill").style.width=pct+"%";
   $("evalpct").textContent=pct>=50?("白 "+pct+"%"):("黑 "+(100-pct)+"%");
  }else if(gameHistory.length>1&&(mode==="online"||mode==="2p")&&S.phase!=="over"){
   ew.className="show";
   $("evalfill").style.width="50%";
   $("evalpct").textContent="終局後顯示";
  }else ew.className="";
 }
 var _render=render;
 render=function(){_render();try{renderReview();}catch(e){}};

 /* autoplay */
 var playing=false,playTimer=null;
 function stopPlay(){playing=false;if(playTimer){clearTimeout(playTimer);playTimer=null;}}
 function playStep(){
  if(!playing)return;
  var cur=reviewIdx!==null?reviewIdx:gameHistory.length-1;
  if(cur>=gameHistory.length-1){stopPlay();render();return;}
  setReview(cur+1);
  playTimer=setTimeout(playStep,900);
 }
 $("btn-review-play").addEventListener("click",function(){
  if(playing){stopPlay();render();return;}
  if(reviewIdx===null)setReview(0);
  playing=true;render();
  playTimer=setTimeout(playStep,500);
 });
 $("btn-review-first").addEventListener("click",function(){stopPlay();setReview(0);});
 $("btn-review-last").addEventListener("click",function(){stopPlay();setReview(null);});
 $("btn-banner-live").addEventListener("click",function(){stopPlay();setReview(null);});
 $("btn-review-flip").addEventListener("click",function(){
  if(is2p()&&autoFlip){autoFlip=false;syncToggles();}
  flipped=!flipped;render();
 });
 $("log").addEventListener("click",function(ev){
  var b=ev.target.closest("[data-i]");if(!b)return;
  stopPlay();setReview(+b.dataset.i);
 });
 document.addEventListener("keydown",function(ev){
  var tag=(ev.target&&ev.target.tagName)||"";
  if(tag==="INPUT"||tag==="TEXTAREA"||tag==="SELECT")return;
  if(document.body.getAttribute("data-screen")==="menu")return;
  var cur=reviewIdx!==null?reviewIdx:gameHistory.length-1;
  if(ev.key==="ArrowLeft"&&cur>0){stopPlay();setReview(cur-1);ev.preventDefault();}
  else if(ev.key==="ArrowRight"&&reviewIdx!==null){stopPlay();setReview(cur+1);ev.preventDefault();}
  else if(ev.key==="Home"){stopPlay();setReview(0);ev.preventDefault();}
  else if(ev.key==="End"){stopPlay();setReview(null);ev.preventDefault();}
 });
 /* prev/next/latest: innerHTML replacement dropped the original
    listeners, so re-wire them here (also stop autoplay) */
 $("btn-review-prev").addEventListener("click",function(){stopPlay();
  var cur=reviewIdx!==null?reviewIdx:gameHistory.length-1;
  if(cur>0)setReview(cur-1);});
 $("btn-review-next").addEventListener("click",function(){stopPlay();
  if(reviewIdx!==null)setReview(reviewIdx+1);});
 $("btn-review-latest").addEventListener("click",function(){stopPlay();setReview(null);});
})();
