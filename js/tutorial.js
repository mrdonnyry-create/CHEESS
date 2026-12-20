/* ============================================================
   tutorial.js — Muse 教練互動教學
   主選單「教學」進入；先問玩過西洋棋沒，分兩條路線。
   教學搬出對局後，對局畫面只留必要資訊。
   ============================================================ */
(function(){
"use strict";
var LS_KEY="cheess-tutorial-done";
var css=document.createElement("style");
css.textContent=
"#tutorial{position:fixed;inset:0;z-index:80;background:var(--bg,#171512);overflow-y:auto;display:none}"+
"#tutorial.show{display:block}"+
".tut-wrap{max-width:520px;margin:0 auto;padding:14px 12px 28px}"+
".tut-top{display:flex;align-items:center;gap:8px;margin-bottom:10px}"+
".tut-top .ttl{font-weight:800;font-size:16px;flex:1}"+
".tut-dots{display:flex;gap:4px;justify-content:center;margin:10px 0}"+
".tut-dots i{width:7px;height:7px;border-radius:50%;background:var(--line,#444)}"+
".tut-dots i.on{background:#e8a812}"+
".tut-coach{display:flex;gap:10px;align-items:flex-end;margin:6px 0 12px}"+
".tut-coach img{width:92px;height:83px;object-fit:contain;flex:0 0 auto;filter:drop-shadow(0 4px 8px rgba(0,0,0,.35))}"+
".tut-bubble{position:relative;background:var(--panel,#26221c);border:1px solid var(--line,#444);border-radius:14px;padding:11px 13px;font-size:15px;line-height:1.55;flex:1}"+
".tut-bubble:before{content:'';position:absolute;left:-8px;bottom:22px;border:8px solid transparent;border-right-color:var(--line,#444);border-left:0}"+
".tut-bubble b{color:#f0b429}"+
".tut-name{font-size:11px;color:var(--muted,#aaa);margin-bottom:3px;font-weight:700}"+
".tut-board{width:min(88vw,340px);margin:8px auto;display:grid;grid-template-columns:repeat(10,1fr);border:3px solid #4a3b28;border-radius:8px;overflow:hidden}"+
".tut-sq{aspect-ratio:1;position:relative;display:flex;align-items:center;justify-content:center;cursor:pointer}"+
".tut-sq.l{background:#ece0c8}.tut-sq.d{background:#7d9b5e}"+
".tut-sq svg{width:88%;height:88%;pointer-events:none}"+
".tut-sq .dot{position:absolute;width:30%;height:30%;border-radius:50%;background:rgba(30,90,40,.55);pointer-events:none}"+
".tut-sq .ring{position:absolute;inset:4%;border-radius:50%;border:3px solid rgba(190,40,40,.75);pointer-events:none}"+
".tut-sq.hl{box-shadow:inset 0 0 0 3px #f0b429}"+
".tut-sq .tag{position:absolute;top:0;left:2px;font-size:9px;font-weight:800;color:#7a4d00;pointer-events:none}"+
".tut-nav{display:flex;gap:8px;margin-top:14px}"+
".tut-nav .btn{flex:1;padding:12px;font-size:15px}"+
".tut-choice{display:block;width:100%;text-align:left;margin:9px 0;padding:15px 16px;border-radius:13px;background:var(--panel,#26221c);border:1px solid var(--line,#444);cursor:pointer;color:inherit}"+
".tut-choice .t{font-size:17px;font-weight:800}.tut-choice .d{font-size:12.5px;color:var(--muted,#aaa);margin-top:3px}"+
".tut-hint{text-align:center;font-size:12px;color:var(--muted,#aaa);margin-top:6px}"+
".tut-points{display:flex;gap:6px;justify-content:center;margin:10px 0;font-size:22px}"+
".tut-points i{width:20px;height:20px;border-radius:50%;background:#3a352c;border:1px solid var(--line,#444)}"+
".tut-points i.on{background:#f0b429}"+
"#rulesline{display:none!important}";
document.head.appendChild(css);

var root=document.createElement("div");
root.id="tutorial";root.setAttribute("role","dialog");root.setAttribute("aria-label","教學");
root.innerHTML='<div class="tut-wrap">'+
 '<div class="tut-top"><div class="ttl">🎓 教學</div>'+
 '<button class="btn small" id="tut-skip" type="button">跳過</button>'+
 '<button class="btn small" id="tut-close" type="button">✕ 關閉</button></div>'+
 '<div id="tut-body"></div>'+
 '<div class="tut-dots" id="tut-dots"></div>'+
 '<div class="tut-nav"><button class="btn" id="tut-back" type="button">◀ 上一步</button>'+
 '<button class="btn primary" id="tut-next" type="button">下一步 ▶</button></div>'+
 '</div>';
document.body.appendChild(root);
var body=root.querySelector("#tut-body"),dotsEl=root.querySelector("#tut-dots");
var backBtn=root.querySelector("#tut-back"),nextBtn=root.querySelector("#tut-next");

/* ---- mini board demo helpers ---- */
function dotsFor(type,r,c){
 var out=[],dirs,i;
 function add(rr,cc){if(rr>=0&&rr<10&&cc>=0&&cc<10)out.push([rr,cc]);}
 if(type==="p"){add(r-1,c);add(r-2,c);add(r-1,c-1);add(r-1,c+1);}
 else if(type==="e"||type==="k"){for(var dr=-1;dr<=1;dr++)for(var dc=-1;dc<=1;dc++)if(dr||dc)add(r+dr,c+dc);}
 else if(type==="n"){
   [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1],
    [-1,0],[1,0],[0,-1],[0,1]].forEach(function(d){add(r+d[0],c+d[1]);});
 }else{
   var cap=type==="q"?5:4;
   dirs=type==="r"?[[-1,0],[1,0],[0,-1],[0,1]]
       :type==="b"?[[-1,-1],[-1,1],[1,-1],[1,1]]
       :[[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[-1,1],[1,-1],[1,1]];
   dirs.forEach(function(d){for(i=1;i<=cap;i++)add(r+d[0]*i,c+d[1]*i);});
 }
 return out;
}
function boardHtml(pieces,marks,tags){
 var html='<div class="tut-board">';
 for(var r=0;r<10;r++)for(var c=0;c<10;c++){
   var key=r+","+c,p=pieces[key],m=marks&&marks[key];
   html+='<div class="tut-sq '+(((r+c)%2===0)?"l":"d")+(m==="hl"?" hl":"")+
     '" data-r="'+r+'" data-c="'+c+'">'+
     (tags&&tags[key]?'<span class="tag">'+tags[key]+"</span>":"")+
     (p?pieceSvg(p[0],p[1]):"")+
     (m==="dot"?'<span class="dot"></span>':m==="ring"?'<span class="ring"></span>':"")+
     "</div>";
 }
 return html+"</div>";
}
function pieceStep(type,text,extra){
 return {text:text,render:function(el){
   var pr=4,pc=4,shown=false;
   function draw(){
     var pieces={},marks={};pieces[pr+","+pc]=[type,"w"];
     if(extra)Object.keys(extra).forEach(function(k){pieces[k]=extra[k];});
     if(shown)dotsFor(type,pr,pc).forEach(function(d){
       marks[d[0]+","+d[1]]=pieces[d[0]+","+d[1]]?"ring":"dot";});
     marks[pr+","+pc]="hl";
     el.innerHTML=boardHtml(pieces,marks)+
       '<div class="tut-hint">'+(shown?"點綠點試走一步":"👆 點棋子看它能去哪")+"</div>";
     el.querySelectorAll(".tut-sq").forEach(function(sq){
       sq.addEventListener("click",function(){
         var r=+sq.dataset.r,c=+sq.dataset.c;
         if(r===pr&&c===pc){shown=!shown;draw();return;}
         if(shown&&dotsFor(type,pr,pc).some(function(d){return d[0]===r&&d[1]===c;})){
           pr=r;pc=c;draw();
         }
       });
     });
   }
   draw();
 }};
}
function staticStep(text,pieces,marks,tags,hint){
 return {text:text,render:function(el){
   el.innerHTML=boardHtml(pieces||{},marks||{},tags||{})+
     (hint?'<div class="tut-hint">'+hint+"</div>":"");
 }};
}
function pointsStep(){
 return {text:"<b>指揮點</b>就是你的行動預算。正常走一隻，回合結束 <b>+1 點</b>，最多存 <b>8 點</b>。存點不是浪費——存越久，之後一次能打越多步。看棋盤旁邊的圓點就是它。",
  render:function(el){
   var n=0;
   el.innerHTML='<div class="tut-points">'+
     Array.from({length:8},function(){return "<i></i>";}).join("")+
     '</div><div class="tut-hint">點一下集點看看</div>';
   var dots=el.querySelectorAll(".tut-points i");
   el.querySelector(".tut-points").addEventListener("click",function(){
     n=n>=8?0:n+1;
     dots.forEach(function(d,i){d.className=i<n?"on":"";});
   });
  }};
}
function burstStep(){
 var frames=[
  {label:"攻方秘密排好 3 步（守方看不到）",pieces:{"7,2":["q","w"],"7,5":["r","w"],"2,4":["k","b"],"3,4":["p","b"]},marks:{"7,2":"hl","7,5":"hl"}},
  {label:"守方盲選：反應一步，或大反擊",pieces:{"7,2":["q","w"],"7,5":["r","w"],"2,4":["k","b"],"3,4":["p","b"]},marks:{"2,4":"hl"}},
  {label:"攻1 先落地！",pieces:{"4,2":["q","w"],"7,5":["r","w"],"2,4":["k","b"],"3,4":["p","b"]},marks:{"4,2":"hl"}},
  {label:"反1：守方反擊",pieces:{"4,2":["q","w"],"7,5":["r","w"],"2,4":["k","b"],"4,4":["p","b"]},marks:{"4,4":"hl"}},
  {label:"攻2、攻3 連續打完",pieces:{"4,4":["q","w"],"3,5":["r","w"],"2,4":["k","b"]},marks:{"4,4":"hl","3,5":"hl"}}
 ];
 return {text:"<b>大攻勢</b>是這遊戲的靈魂：花指揮點，<b>秘密排 2–5 步</b>一次打完。守方只知道攻勢要來，<b>不知道幾步、打哪</b>，只能盲猜應對。按播放看一遍。",
  render:function(el){
   var i=0;
   function draw(){
     var f=frames[i];
     el.innerHTML=boardHtml(f.pieces,f.marks)+
       '<div class="tut-hint"><b>'+f.label+"</b>（"+(i+1)+"/"+frames.length+"）</div>"+
       '<div style="text-align:center;margin-top:8px"><button class="btn primary" id="tut-play" type="button">'+
       (i>=frames.length-1?"↺ 再看一次":"▶ 下一幕")+"</button></div>";
     el.querySelector("#tut-play").addEventListener("click",function(){
       i=i>=frames.length-1?0:i+1;draw();
     });
   }
   draw();
  }};
}

var basics=[
 staticStep("先看棋盤：<b>10×10</b>，每人 20 隻。目標很直接——<b>吃掉對方的國王</b>就贏，沒有將死那套。白方先走，輪流一人一步。",
   (function(){var p={};var back=["n","r","b","n","q","k","n","b","r","n"];
     back.forEach(function(t,c){p["0,"+c]=[t,"b"];p["9,"+c]=[t,"w"];p["1,"+c]=["p","b"];p["8,"+c]=["p","w"];});
     return p;})(),{},"","後排：馬 車 象 馬 后 王 馬 象 車 馬"),
 pieceStep("p","<b>兵</b>：往前走 1 格（第一步可走 2 格），<b>斜前方吃子</b>。在這遊戲它還能斜走一格不吃子，靈活很多。"),
 pieceStep("n","<b>馬</b>：走 L 形（2+1），可以跳過棋子。注意——這遊戲馬<b>還能上下左右直走一格</b>，等下會再強調。"),
 pieceStep("b","<b>象</b>：斜線滑行，但這遊戲<b>最多滑 4 格</b>，不能一口氣橫跨全盤。"),
 pieceStep("r","<b>車</b>：直線滑行，<b>最多 4 格</b>，被棋子擋住就停。"),
 pieceStep("q","<b>后</b>：直斜都能滑，<b>最多 5 格</b>。還是最強，但不能飛太遠送頭。"),
 pieceStep("k","<b>王</b>：八方向走一格。被吃就輸，所以王被攻擊時要立刻救。"),
 staticStep("吃子就是走到對方棋子的格子把它拿掉。輪流走、吃掉國王獲勝——基本就這樣，接下來是這遊戲<b>不一樣的地方</b>。",
   {"5,4":["q","w"],"3,6":["p","b"]},{ "3,6":"ring"},{},"后斜吃兵")
];
var diffs=[
 pieceStep("n","第一個大不同：<b>馬多了直走一格</b>。上下左右都能走／吃，貼著對方馬的后會被它橫移吃掉，超陰險。"),
 staticStep("第二：<b>滑行有距離上限</b>——車、象最多 <b>4 格</b>，后最多 <b>5 格</b>。長程狙擊沒了，陣型更重要。",
   {"5,1":["r","w"],"5,5":["b","b"]},
   {"5,2":"dot","5,3":"dot","5,4":"dot","5,5":"ring"},{},"車最多滑 4 格"),
 staticStep("第三：<b>兵過半場變精兵★</b>，八方向走一格（能後退！）；走到對方底線才變后。兵也能斜走一格不吃子。",
   {"4,4":["e","w"]},
   {"3,3":"dot","3,4":"dot","3,5":"dot","4,3":"dot","4,5":"dot","5,3":"dot","5,4":"dot","5,5":"dot"},
   {},"精兵★ 像小國王"),
 pointsStep(),
 burstStep(),
 {text:"價格記好：<b>大攻勢首步免費</b>——排 2 步耗 1 點、3 步耗 2 點、<b>5 步耗 4 點</b>。同一隻棋最多動兩次。確認後<b>不可反悔</b>，排之前想清楚！",
  render:function(el){el.innerHTML='<div class="tut-points">'+
    Array.from({length:8},function(_,i){return '<i class="'+(i<4?"on":"")+'"></i>';}).join("")+
    '</div><div class="tut-hint">存 4 點 = 排滿 5 步大攻勢</div>';}},
 {text:"守方盲選應對：<b>反應一步</b>免費先走一步，然後攻方整套連續執行；或<b>大反擊</b>也秘密排 1–4 步——反擊和攻勢一樣<b>首步免費、之後每步 1 點</b>（4 步耗 3 點），鎖定後<b>攻1 先落地</b>，再交替反1、攻2、反2…",
  render:function(el){el.innerHTML=boardHtml(
    {"4,2":["q","w"],"2,4":["k","b"],"3,4":["p","b"]},
    {"4,2":"hl","3,4":"hl"})+
    '<div class="tut-hint">攻1 必中，反擊只能打亂後續</div>';}},
 staticStep("<b>防禦算守方回合</b>：一次攻勢交換吃掉雙方各一回合，執行完輪到<b>攻方</b>正常走。守方不會多賺一步。",
   {"5,4":["q","w"],"2,4":["k","b"]},{},{}),
 staticStep("進階一招：<b>預定吃回</b>。佈局時可排到自己棋子的格子（紫圈）——對方先吃掉它，你的棋就吃回來；對方沒吃，該步失效。",
   {"6,3":["r","w"],"4,3":["p","w"],"2,3":["q","b"]},
   {"4,3":"ring"},{},"車預定吃回兵那格"),
 staticStep("最後是<b>擋路戰鬥</b>：大攻勢／大反擊執行時，車、象、后滑行路上被<b>敵子擋住</b>（擋在目的地之前），不會直接停下——翻硬幣決鬥，勝率看雙方棋種：后衝兵 <b>65%</b>、車衝兵 60%、象衝兵 55%；衝馬／象／精兵 55/50/45%；衝車 45/40/35%；衝后 40/30/25%；<b>衝國王 85%</b>（王很弱，只有 15% 奇蹟反殺，別拿王擋路！）。金面國王朝上＝成功，吃掉擋路者繼續前進（路上有幾顆就逐顆打幾場）；黑面皇后朝上＝失敗，進攻棋子被吃掉。投完硬幣兩隻會紅底黑剪影對沖，輸的那隻被刀痕切成兩半倒地，動畫結束才消失。自己人擋路不翻，正常吃子也不翻。",
   {"6,1":["q","w"],"6,3":["p","b"],"6,5":["r","b"]},
   {"6,3":"ring","6,5":"hl"},{},"后被兵擋路：翻硬幣決鬥"),
 {text:"就這些！記住三句：<b>存點、秘密佈局、吃王獲勝</b>。先打簡單電腦練手，或開房間邀朋友。加油，我在旁邊看著你 😏",
  render:function(el){el.innerHTML='<div style="text-align:center;font-size:40px;padding:18px">♞ ⚔ ♟</div>';}}
];

var steps=[],cur=0,branch=null;
function coachHtml(text){
 return '<div class="tut-coach"><img src="data:image/webp;base64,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" alt="Muse 教練">'+
  '<div class="tut-bubble"><div class="tut-name">Muse 教練</div>'+text+"</div></div>";
}
function renderStep(){
 var s=steps[cur];
 body.innerHTML=coachHtml(s.text)+'<div id="tut-demo"></div>';
 if(s.render)s.render(body.querySelector("#tut-demo"));
 dotsEl.innerHTML=steps.map(function(_,i){
   return '<i class="'+(i===cur?"on":"")+'"></i>';}).join("");
 backBtn.disabled=cur===0;
 nextBtn.textContent=cur>=steps.length-1?"完成 ✓":"下一步 ▶";
 root.scrollTop=0;
}
function askBranch(){
 branch=null;steps=[];cur=0;
 body.innerHTML=coachHtml("嗨，我是 Muse，你的第一個教練 😏 先問一句：<b>你玩過西洋棋嗎？</b>")+
  '<button class="tut-choice" id="tut-yes" type="button"><div class="t">玩過</div>'+
  '<div class="d">只講不一樣的地方：馬、距離限制、指揮點、大攻勢</div></button>'+
  '<button class="tut-choice" id="tut-no" type="button"><div class="t">沒玩過</div>'+
  '<div class="d">從每隻棋怎麼走開始，慢慢來</div></button>';
 dotsEl.innerHTML="";backBtn.disabled=true;nextBtn.disabled=true;
 body.querySelector("#tut-yes").addEventListener("click",function(){
   branch="diff";steps=diffs;cur=0;nextBtn.disabled=false;renderStep();});
 body.querySelector("#tut-no").addEventListener("click",function(){
   branch="full";steps=basics.concat(diffs);cur=0;nextBtn.disabled=false;renderStep();});
}
function finish(){
 try{localStorage.setItem(LS_KEY,"1");}catch(e){}
 root.classList.remove("show");
}
window.openTutorial=function(){root.classList.add("show");askBranch();};
backBtn.addEventListener("click",function(){
 if(cur>0){cur--;renderStep();}else askBranch();
});
nextBtn.addEventListener("click",function(){
 if(cur>=steps.length-1)finish();else{cur++;renderStep();}
});
root.querySelector("#tut-close").addEventListener("click",finish);
root.querySelector("#tut-skip").addEventListener("click",finish);

/* main menu button + first-visit prompt */
var menu=document.getElementById("mainmenu");
if(menu){
 var b=document.createElement("button");
 b.className="menubtn small";b.id="menu-tutorial";b.type="button";
 b.innerHTML='<div class="t">🎓 教學（Muse 教練）</div>'+
   '<div class="d">沒玩過先看這個，幾分鐘搞懂大攻勢</div>';
 b.addEventListener("click",window.openTutorial);
 menu.appendChild(b);
 var seen=false;
 try{seen=!!localStorage.getItem(LS_KEY);}catch(e){}
 if(!seen&&!new URLSearchParams(location.search).get("room")){
   var tip=document.createElement("button");
   tip.className="menubtn primary";tip.id="menu-first-tip";tip.type="button";
   tip.innerHTML='<div class="t">👋 第一次玩？先看教學</div>'+
     '<div class="d">Muse 教練帶你搞懂規則，玩過西洋棋的也有速成版</div>';
   tip.addEventListener("click",window.openTutorial);
   menu.insertBefore(tip,document.getElementById("menu-online")||null);
 }
}
/* rules button opens tutorial instead of long text */
var rb=document.getElementById("btn-rules");
if(rb){
 rb.textContent="教學";
 rb.addEventListener("click",function(ev){
   ev.stopImmediatePropagation();window.openTutorial();
 },true);
}
})();
