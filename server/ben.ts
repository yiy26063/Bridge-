import type { Call, Seat, Vul } from '../shared/bridge'
import type { Hand } from '../shared/cards'

export interface Position { seat: Seat; dealer: Seat; vul: Vul; calls: Call[] }
/** 機器人服務，測試時可換成假的 */
export interface Bot {
  /** 只給該座位自己的牌與目前叫牌 */
  bid(position: Position, hand: Hand): Promise<Call>
  /** 說明最後一個叫品，不需要牌。position.seat是叫出它的人 */
  explain(position: Position): Promise<string>
}

const VUL = { none: 'None', ns: 'NS', ew: 'EW', both: 'All' } as const
const CTX: Record<string, string> = { P: '--', X: 'Db', XX: 'Rd' }

/** 透過HTTP使用BEN。錯誤訊息不含網址，因為網址裡有牌 */
export class BenClient implements Bot {
  private active = 0
  private queue: (() => void)[] = []

  constructor(private baseUrl: string, private opt: { timeoutMs: number; concurrency: number }) {}

  async bid(position: Position, hand: Hand): Promise<Call> {
    const { bid } = await this.get('/bid', position, { hand })
    if (typeof bid !== 'string') throw new Error('機器人的回應沒有叫品')
    return bid.toUpperCase() === 'PASS' ? 'P' : bid.toUpperCase()
  }

  async explain(position: Position): Promise<string> {
    const { explanation } = await this.get('/explain', position)
    if (typeof explanation !== 'string') throw new Error('機器人的回應沒有說明')
    return explanation
  }

  private async get(path: string, p: Position, extra: Record<string, string> = {}): Promise<Record<string, unknown>> {
    const query = new URLSearchParams({
      seat: p.seat, dealer: p.dealer, vul: VUL[p.vul], ctx: p.calls.map((c) => CTX[c] ?? c).join(''), ...extra,
    })
    if (this.active >= this.opt.concurrency) await new Promise<void>((go) => this.queue.push(go))
    else this.active++
    try {
      const res = await fetch(`${this.baseUrl}${path}?${query}`, { signal: AbortSignal.timeout(this.opt.timeoutMs) })
        .catch(() => { throw new Error('連不上機器人服務或逾時') })
      if (!res.ok) throw new Error(`機器人服務回應${res.status}`)
      const data: unknown = await res.json().catch(() => null)
      if (typeof data !== 'object' || data === null) throw new Error('機器人的回應格式不正確')
      return data as Record<string, unknown>
    } finally {
      // 有人在等就直接把名額交給他
      const next = this.queue.shift()
      if (next) next()
      else this.active--
    }
  }
}
