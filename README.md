# 新版西洋棋（10×10 戰爭變體）

Ludu 自創的西洋棋變體：秘密大攻勢、盲目防禦、指揮點經濟。線上版：https://cheess.mrdonnyry.workers.dev/

模式：🌐 線上對戰（房號邀請）／🤖 電腦對戰（三難度）／👥 同機雙人／▶ 電腦對打觀戰，另有仿 chess.com 的復盤面板。

## 規則摘要

- **棋盤**：10×10，每方 20 子。底線：馬 車 象 馬 后 王 馬 象 車 馬，前排 10 兵。
- **走法**：后滑行 ≤5 格，車/象 ≤4 格；馬 = L 跳 + 上下左右 1 步；兵前進 1（首步可 2）、斜吃、也可斜向前走進空格；無入堡、無吃過路兵；吃掉對方王獲勝。
- **升變**：兵過中線變**精兵★**（八方向 1 步），只有到達底線才變后。
- **指揮點**：上限 8，正常回合 +1。花點發動**大攻勢**：秘密排最多 5 步（同子最多 2 次），費用 = 步數 − 1（第一步免費）。
- **防禦**：守方看不到步數與目標，盲選：**反應一步**（免費，先走，再由攻方連續執行）或**大反擊**（秘密排最多 4 步，費用 = 步數−1（首步免費，4 步耗 3 點），執行順序攻1→反1→攻2→反2…）。
- **防禦算回合**：反應/反擊消耗守方回合，攻勢交換結束後輪到攻方正常回合。
- **適應執行**：排好的步在執行時若目標逃走，仍走到原定格；滑行被擋停在最遠可達格；不可能的步跳過並顯示原因。
- **預定吃回**：佈局時可排向自己棋子所在的格（紫色虛線圈）；執行時若對方先吃掉那隻、敵子站在該格，就吃回來；自己人還在則該步失效（不吃自己人）；空格照走。

## 架構

純靜態網站，無 build step。所有 JS 是全域 script（非 ES module），**載入順序即相依順序，勿任意調換**：

| 檔案 | 內容 |
|---|---|
| `index.html` | 頁面骨架與控制列 |
| `css/style.css` | 全站樣式（緊湊、手機優先、深淺色） |
| `js/engine.js` | 規則核心：走法產生、指揮點經濟、佇列適應執行、預定吃回（純邏輯，不碰 DOM） |
| `js/bot.js` | 電腦對手：SEE/懸子/王安全評估、三難度搜尋、攻勢/反擊規劃 |
| `js/game.js` | 對局狀態機：回合與攻勢交換、秘密佈局、動畫、電腦回合 |
| `js/spectator.js` | 電腦對打觀戰（精選對局 seed 1189 + 隨機局） |
| `js/ui.js` | 棋盤渲染、狀態列、按鈕綁定、存檔/複製棋譜 |
| `js/online.js` | 線上對戰：Firebase 匿名登入、4 位房號、建房選色、主選單注入 |
| `js/review.js` | 復盤面板與形勢估計條（bot 評估函數，非引擎） |

Firebase compat SDK（10.14.1）由 gstatic CDN 載入，夾在 `ui.js` 與 `online.js` 之間。

## 線上對戰與保密設計

- 後端：Firebase Realtime Database（asia-southeast1）+ 匿名登入，朋友免註冊。
- 房間結構：`rooms/{房號}/players`（白/黑 uid 鏡像）、`public`（棋盤公開狀態與階段旗標）、`private/{uid}`（秘密佇列）。
- 每局有 epoch（`public/state.epoch` + 權威座位 `public/state.seats`）：snapshot/phase/action 都帶 epoch，舊局事件一律忽略。再來一局邀請存在 `public/rematch`（不是 action log，刷新/離線回來都看得到）；雙方都同意後以 transaction 單一 starter 完成換色+重置，雙擊/同時接受只會開一局。
- 秘密大攻勢/大反擊/反應佇列**只寫入自己的 `private/{uid}`**，公開區只有「攻勢已宣告/守方已鎖定」旗標，不含步數、目標，連守方選反應還是反擊都不公開。守方鎖定後雙方才依序揭曉佇列並同步執行。
- 安全規則見 [`firebase-rules.json`](firebase-rules.json)：房間只有兩位玩家可讀寫公開區，`private` 只有本人能讀寫。注意 RTDB 規則父層 `.read` 會向下繼承，**不要**在房間層給讀取權，否則 private 限制失效。
- `js/online.js` 裡的 Firebase web config（apiKey 等）是公開前端設定，**不是密碼**，本來就會出現在瀏覽器裡；真正的安全靠上面的規則 + 匿名登入。
- 已知限制：無伺服器端驗證，房間內的玩家若改前端程式可竄改公開狀態（朋友之間玩的原型可接受）。

### Firebase 設定（自架時）

1. 建 Firebase 專案（免費 Spark 方案），新增 Realtime Database（選 asia-southeast1，鎖定模式）。
2. Authentication → 登入方式 → 啟用**匿名**。
3. Realtime Database → 規則 → 貼上 `firebase-rules.json` 內容 → 發布。
4. 專案設定 → 新增網頁應用程式，把 config 換進 `js/online.js` 的 `FB_CONFIG`。

## 本機執行

```bash
python3 -m http.server 8000
# 開 http://localhost:8000
```

（直接用 file:// 開也可以玩電腦/同機模式；線上對戰建議走 http server。）

## 部署

Cloudflare Pages 連 GitHub repo 自動部署：Framework preset = None，Build command 留空，Build output directory = `/`（repo 根目錄）。push 到 main 即上線。
