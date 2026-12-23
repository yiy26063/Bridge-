# 搭橋：橋牌叫牌練習網站

兩人坐南北、東西自動pass的非同步叫牌練習。繁體中文、手機優先、深色主題。細節見`docs/PROGRESS.md`。

## 指令

- `npm install`後用`npm start`：打包並啟動，預設http://localhost:3000
- `npm test`：全部測試，會先打包worker
- `npx vitest run tests/api.test.ts`：單一測試檔，跑`analyzer.test.ts`前要先`npm run build:worker`
- `npm run typecheck`：型別檢查
- `npm run benchmark`：量測每副200組的耗時

修改後要通過`npm test`與`npm run typecheck`。

## 架構

TypeScript、React＋Vite、Fastify、SQLite，單一Node程序（Node 22以上）。

- `config.ts`：星數門檻、抽樣組數、worker數、限流
- `shared/`：前後端共用。`bridge.ts`叫牌規則，`scoring.ts`計分，`cards.ts`牌，`api.ts`回應型別
- `server/app.ts`：路由、登入、好友、SSE
- `server/practices.ts`：練習與叫牌，叫品合法性由伺服器判斷
- `server/analyzer.ts`、`worker.ts`：worker_threads計算池，已叫完的牌優先
- `server/db.ts`：資料表，只用`CREATE TABLE IF NOT EXISTS`，改既有欄位需自行處理遷移
- `web/`：React畫面，用hash切換頁面

`bridge-dds`無法由Node直接載入，worker必須經esbuild打包。

## 安全規則：不可洩漏牌

- 該副叫完前，不可把其他三家的牌、計算結果或計算狀態傳給瀏覽器，錯誤訊息與日誌也不行
- 牌只能由`practices.ts`的`boardView`送出。東西的牌叫完後也不送
- SSE只送「有更新」，不帶內容。未叫完的牌算完時不可通知
- 只有該練習的兩位玩家能讀取，其他人一律回404，與不存在時相同
- 發牌與抽樣只用Node的`crypto`，不可用`Math.random`
- 新增API或欄位時，同步擴充`tests/api.test.ts`的洩漏與權限測試

## 計分

- 固定南北，其餘26張隨機分給東西，產生200組不重複的牌，用`CalcDDTablePBN`算墩數
- 各合約取200組得分的平均，一律以南北角度表示，不計賭倍。南、北作莊分開算，pass是0分
- 平均最高的是最佳合約。莊家是該方最先叫出該王牌花色的人
- 星數：與最佳合約的平均差先四捨五入到10分，再換成IMP，對照`config.ts`的門檻
- 資料庫存墩數分布，讀取時才算平均，改計分不必重算
- 畫面只顯示平均得分，不顯示成約率或墩數比例

## 限制與慣例

- 不可使用Cuebids的名稱、標誌、圖示，也不可複製它的外觀
- 介面與文件用繁體中文，中文與英數之間不加空格，不用分號
- 只做要求的功能。競叫機器人尚未做，`practice_seats.kind`與`calls`已預留
- README須保留DDS（Apache 2.0）的授權說明
