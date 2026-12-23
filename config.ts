import { availableParallelism } from 'node:os'

const env = process.env

export const config = {
  port: Number(env.PORT ?? 3000),
  host: env.HOST ?? '0.0.0.0',
  dbPath: env.DB_PATH ?? 'data/bridge.db',
  /** 網站以HTTPS提供時設為1，cookie才會加上Secure */
  secureCookie: env.SECURE_COOKIE === '1',
  /** 放在反向代理後面時設為1，限流才會看到真正的來源IP */
  trustProxy: env.TRUST_PROXY === '1',

  defaultBoards: 8,
  maxBoards: 32,

  /** 每副牌抽樣幾組東西的牌 */
  samples: 200,
  /** 依條件抽樣時，每輪最多試幾次，抽不滿就放寬條件 */
  maxSampleTries: 1_000_000,
  /** 每次交給worker的組數，同一副牌會分給多個worker一起算 */
  chunkSize: 10,
  workers: Number(env.WORKERS ?? Math.max(1, Math.min(4, availableParallelism() - 1))),

  /** BEN競叫機器人的網址，沒有設定就只能選「對手pass」 */
  benUrl: env.BEN_URL ?? '',
  ben: {
    timeoutMs: 20_000,
    /** 失敗後各等多久再試，用完就停下並提示稍後再試 */
    retryDelaysMs: [1000, 3000, 9000],
    /** 同時送出的請求數 */
    concurrency: 3,
  },

  /** 平均得分差換成IMP後，小於等於maxImp就得到該星數，都不符合是0星 */
  starThresholds: [
    { maxImp: 0, stars: 3 },
    { maxImp: 2, stars: 2.5 },
    { maxImp: 4, stars: 2 },
    { maxImp: 6, stars: 1.5 },
    { maxImp: 8, stars: 1 },
    { maxImp: 10, stars: 0.5 },
  ],

  /** 登入限流：時間窗內允許的次數 */
  loginLimits: {
    perIp: { max: 30, windowMs: 60_000 },
    failuresPerIpAndName: { max: 5, windowMs: 15 * 60_000 },
    failuresPerName: { max: 50, windowMs: 15 * 60_000 },
    registerPerIp: { max: 20, windowMs: 60 * 60_000 },
  },
  sessionDays: 30,
}
