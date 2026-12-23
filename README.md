# 搭橋：橋牌叫牌練習

和搭檔練叫牌的網站，繁體中文，手機優先，兩人不必同時在線。你們坐南北，東西可選擇一律pass，或由機器人競叫。叫完後和模擬算出的最佳合約比較。

## 執行

### 含競叫機器人

需要Docker。BEN的映像約9GB，執行時約用1GB記憶體。

```sh
docker compose up -d --build
```

開啟http://localhost:3000 。資料存在名為`data`的Docker volume。BEN只接在內部網路，主機與外部都連不到。它的請求網址含有牌，所以預設不留日誌。

### 只有對手pass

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
| `BEN_URL` | 未設定 | BEN的網址，compose會自動設定。沒有設定就不能選「對手競叫」 |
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

競叫機器人使用[BEN](https://github.com/lorserker/ben)（GitHub帳號lorserker），授權為GNU General Public License v3.0。BEN是另外執行的獨立服務，本專案只透過HTTP呼叫它，不包含也不散布它的程式碼或模型，映像由使用者從`ghcr.io/lorserker/ben`下載。版本固定在0.9.0.5。授權全文見https://www.gnu.org/licenses/gpl-3.0.html 。
