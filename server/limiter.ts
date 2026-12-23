/** 固定時間窗的記憶體限流，單一程序使用 */
export class Limiter {
  private hits = new Map<string, { count: number; reset: number }>()
  constructor(private opt: { max: number; windowMs: number }) {}

  private entry(key: string) {
    const now = Date.now()
    if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (v.reset <= now) this.hits.delete(k)
    const found = this.hits.get(key)
    return found && found.reset > now ? found : { count: 0, reset: now + this.opt.windowMs }
  }
  blocked(key: string) {
    return this.entry(key).count >= this.opt.max
  }
  add(key: string) {
    const e = this.entry(key)
    e.count++
    this.hits.set(key, e)
  }
  clear(key: string) {
    this.hits.delete(key)
  }
}
