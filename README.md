# 搭橋：橋牌叫牌練習

和搭檔練叫牌的網站，繁體中文，手機優先，兩人不必同時在線。你們坐南北，東西一律pass，叫完後和模擬算出的最佳合約比較。

## 執行

需要Node.js 22以上。

```sh
npm install
npm start
```

開啟http://localhost:3000 。資料存在`data/bridge.db`，備份時請先停止伺服器再複製`data`資料夾。

| 環境變數 | 預設 | 說明 |
| --- | --- | --- |
| `PORT` | 3000 | 連接埠 |
| `HOST` | 0.0.0.0 | 監聽位址 |
| `DB_PATH` | data/bridge.db | SQLite檔案位置 |
| `WORKERS` | CPU核心數減1，最多4 | 背景計算的worker數 |
| `SECURE_COOKIE` | 未設定 | 公開到網路時請用HTTPS並設為1 |
| `TRUST_PROXY` | 未設定 | 放在反向代理後面時設為1，直接對外時不要設，否則可偽造IP避開限流 |

星數門檻、抽樣組數與限流設定都在`config.ts`。

```sh
npm test            # 全部測試
npm run typecheck   # 型別檢查
npm run benchmark   # 量測每副200組要算多久
```

架構說明在[docs/PROGRESS.md](docs/PROGRESS.md)。

## 第三方授權

雙明手計算使用[DDS](https://github.com/dds-bridge/dds)（Double Dummy Solver，作者Bo Haglund與Soren Hein），授權為Apache License 2.0。透過npm套件[bridge-dds](https://github.com/bookchris/bridge-dds-js)（作者Christopher Book，Apache License 2.0）使用其WebAssembly版本。授權全文在`node_modules/bridge-dds/LICENSE`，也可見https://www.apache.org/licenses/LICENSE-2.0 。
