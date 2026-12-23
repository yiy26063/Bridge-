import { Worker } from 'node:worker_threads'
import type { DB } from './db'
import { sampleDeals, type Relaxed } from './deal'
import type { Seat } from '../shared/bridge'
import { constraintsOf, type Constraints } from '../shared/meaning'
import type { TrickCounts } from '../shared/scoring'

/** 抽樣可能要試很多次，所以也交給worker，不卡住網站 */
export type Task =
  | { type: 'sample'; north: string; south: string; limits: Constraints; count: number; maxTries: number }
  | { type: 'solve'; deals: string[]; declarers: Seat[] }
export type TaskResult = { type: 'sample'; deals: string[]; relaxed: Relaxed } | { type: 'solve'; counts: TrickCounts }

interface Job {
  boardId: number; tasks: Task[]; declarers: Seat[]; relaxed?: Relaxed
  running: number; retries: number; counts: TrickCounts
}
interface Slot { worker: Worker; task?: { job: Job; task: Task } }
interface Options {
  workers: number; samples: number; maxSampleTries: number; chunkSize: number; workerUrl: URL; onDone: (boardId: number) => void
}

/** 背景計算池，已叫完的牌優先。進度只在記憶體，重新啟動時未完成的牌會重算 */
export class Analyzer {
  private jobs = new Map<number, Job>()
  private slots: Slot[] = []
  private closed = false

  constructor(private db: DB, private opt: Options) {}

  start() {
    this.db.prepare("UPDATE analyses SET status = 'pending' WHERE status = 'failed'").run()
    for (let i = 0; i < this.opt.workers; i++) this.spawn()
    this.wake()
  }

  /** 有新牌或有牌叫完時呼叫 */
  wake() {
    for (const slot of this.slots) {
      if (slot.task) continue
      const job = this.nextJob()
      if (!job) return
      const task = job.tasks.pop()!
      job.running++
      slot.task = { job, task }
      slot.worker.postMessage(task)
    }
  }

  async close() {
    this.closed = true
    await Promise.all(this.slots.map((s) => s.worker.terminate()))
  }

  private nextJob(): Job | undefined {
    const rows = this.db.prepare(`
      SELECT b.id, b.north, b.south,
        EXISTS (SELECT 1 FROM practice_seats s WHERE s.practice_id = b.practice_id AND s.kind = 'ben') AS competitive
      FROM analyses a JOIN boards b ON b.id = a.board_id
      WHERE a.status = 'pending' ORDER BY b.finished_at IS NULL, b.finished_at, b.id`)
      .all() as { id: number; north: string; south: string; competitive: number }[]
    for (const { id, north, south, competitive } of rows) {
      let job = this.jobs.get(id)
      if (!job) {
        job = { boardId: id, tasks: [], declarers: ['N', 'S'], running: 0, retries: 0, counts: {} }
        if (competitive) {
          job.declarers = ['N', 'S', 'E', 'W']
          job.tasks = [{
            type: 'sample', north, south, limits: this.limitsOf(id), count: this.opt.samples, maxTries: this.opt.maxSampleTries,
          }]
        } else this.addDeals(job, sampleDeals(north, south, this.opt.samples))
        this.jobs.set(id, job)
      }
      if (job.tasks.length) return job
    }
  }

  private addDeals(job: Job, deals: string[]) {
    for (let i = 0; i < deals.length; i += this.opt.chunkSize)
      job.tasks.push({ type: 'solve', deals: deals.slice(i, i + this.opt.chunkSize), declarers: job.declarers })
  }

  private limitsOf(boardId: number): Constraints {
    return constraintsOf(this.db.prepare(`
      SELECT c.seat, m.raw FROM calls c JOIN call_meanings m ON m.board_id = c.board_id AND m.idx = c.idx
      WHERE c.board_id = ?`).all(boardId) as { seat: Seat; raw: string }[])
  }

  private spawn() {
    const slot: Slot = { worker: new Worker(this.opt.workerUrl) }
    this.slots.push(slot)
    slot.worker.on('message', (result: TaskResult) => {
      const { job } = slot.task!
      slot.task = undefined
      job.running--
      if (result.type === 'sample') {
        job.relaxed = result.relaxed
        this.addDeals(job, result.deals)
      } else {
        for (const [key, row] of Object.entries(result.counts)) {
          const sum = (job.counts[key] ??= Array(14).fill(0))
          row.forEach((n, tricks) => (sum[tricks] += n))
        }
      }
      if (!job.tasks.length && !job.running) this.finish(job, 'done')
      this.wake()
    })
    slot.worker.on('error', (err) => console.error('計算worker錯誤', err))
    slot.worker.on('exit', () => {
      if (this.closed) return
      this.slots.splice(this.slots.indexOf(slot), 1)
      if (slot.task) {
        const { job, task } = slot.task
        job.running--
        job.tasks.push(task)
        if (++job.retries > 3) this.finish(job, 'failed')
      }
      // 稍等再重啟，避免worker無法載入時不斷重試
      setTimeout(() => {
        if (this.closed) return
        this.spawn()
        this.wake()
      }, 1000).unref()
    })
  }

  private finish(job: Job, status: 'done' | 'failed') {
    if (this.jobs.get(job.boardId) !== job) return
    this.jobs.delete(job.boardId)
    if (job.relaxed)
      this.db.prepare('INSERT OR REPLACE INTO samplings VALUES (?, ?, ?)').run(job.boardId, job.relaxed.hcp, job.relaxed.length)
    this.db.prepare('UPDATE analyses SET status = ?, trick_counts = ? WHERE board_id = ?')
      .run(status, status === 'done' ? JSON.stringify(job.counts) : null, job.boardId)
    this.opt.onDone(job.boardId)
  }
}
