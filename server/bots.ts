import { setTimeout as sleep } from 'node:timers/promises'
import { isLegalCall, type Call } from '../shared/bridge'
import { parseMeaning } from '../shared/meaning'
import type { Bot } from './ben'
import type { Practices } from './practices'

interface Options {
  retryDelaysMs: number[]
  /** 進度有變動，通知這副牌的玩家重讀 */
  onChange: (boardId: number) => void
  /** 叫完且說明齊全，可以開始計算 */
  onReady: () => void
}

/** 在背景替機器人叫牌並取得說明。每一步都先存進資料庫，所以中斷後可以接續 */
export class Bots {
  private running = new Set<number>()
  private failed = new Set<number>()
  private stopping = new AbortController()

  constructor(private practices: Practices, private bot: Bot | undefined, private opt: Options) {}

  get available() { return this.bot !== undefined }
  hasFailed(boardId: number) { return this.failed.has(boardId) }

  /** 伺服器啟動時接續沒做完的牌 */
  resume() {
    for (const id of this.practices.unfinishedBotBoards()) this.kick(id)
  }

  kick(boardId: number) {
    if (this.running.has(boardId) || this.stopping.signal.aborted) return
    this.running.add(boardId)
    this.failed.delete(boardId)
    void this.run(boardId)
      .catch((e: Error) => {
        if (this.stopping.signal.aborted) return
        console.error('機器人暫停', e.message)
        this.failed.add(boardId)
      })
      .finally(() => {
        this.running.delete(boardId)
        if (this.stopping.signal.aborted) return
        this.opt.onChange(boardId)
        // 執行期間玩家可能又叫了牌，確認沒有漏掉
        if (!this.failed.has(boardId) && this.practices.botHasWork(boardId)) this.kick(boardId)
      })
  }

  /** 玩家點叫品時取得說明，已存過就不再問。玩家在等，所以只試一次 */
  async meaning(boardId: number, index: number): Promise<string> {
    const saved = this.practices.meaningOf(boardId, index)
    if (saved !== undefined) return saved
    const raw = await this.explain(boardId, index, [])
    this.practices.saveMeaning(boardId, index, raw)
    return raw
  }

  stop() { this.stopping.abort() }

  private async run(boardId: number) {
    for (;;) {
      const next = this.practices.nextBotTurn(boardId)
      if (next) {
        const { hand, ...position } = next
        const call = await this.attempt(async (bot): Promise<Call> => {
          const answer = await bot.bid(position, hand)
          if (!isLegalCall(position.calls, answer)) throw new Error('機器人的叫品不合法')
          return answer
        })
        this.practices.botCall(boardId, position.calls.length, call)
        this.opt.onChange(boardId)
        continue
      }
      const index = this.practices.missingMeaning(boardId)
      if (index === undefined) break
      this.practices.saveMeaning(boardId, index, await this.explain(boardId, index))
    }
    if (this.practices.queueAnalysis(boardId)) this.opt.onReady()
  }

  private explain(boardId: number, index: number, delays = this.opt.retryDelaysMs): Promise<string> {
    const position = this.practices.positionAt(boardId, index)
    return this.attempt(async (bot) => {
      const raw = await bot.explain(position)
      parseMeaning(raw)
      return raw
    }, delays)
  }

  private async attempt<T>(action: (bot: Bot) => Promise<T>, delays = this.opt.retryDelaysMs): Promise<T> {
    if (!this.bot) throw new Error('沒有設定BEN_URL')
    const { signal } = this.stopping
    for (const delay of [...delays, undefined]) {
      signal.throwIfAborted()
      try {
        const result = await action(this.bot)
        signal.throwIfAborted()
        return result
      } catch (e) {
        if (delay === undefined || signal.aborted) throw e
        await sleep(delay, undefined, { signal })
      }
    }
    throw new Error('重試次數用完')
  }
}
