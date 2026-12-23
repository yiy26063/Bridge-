import { Worker } from 'node:worker_threads'
import type { DB } from './db'
import { sampleDeals } from './deal'
import type { TrickCounts } from '../shared/scoring'

interface Job { boardId: number; chunks: string[][]; running: number; retries: number; counts: TrickCounts }
interface Slot { worker: Worker; task?: { job: Job; chunk: string[] } }
interface Options { workers: number; samples: number; chunkSize: number; workerUrl: URL; onDone: (boardId: number) => void }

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
      const chunk = job.chunks.pop()!
      job.running++
      slot.task = { job, chunk }
      slot.worker.postMessage(chunk)
    }
  }

  async close() {
    this.closed = true
    await Promise.all(this.slots.map((s) => s.worker.terminate()))
  }

  private nextJob(): Job | undefined {
    const rows = this.db.prepare(`
      SELECT b.id, b.north, b.south FROM analyses a JOIN boards b ON b.id = a.board_id
      WHERE a.status = 'pending' ORDER BY b.finished_at IS NULL, b.finished_at, b.id`)
      .all() as { id: number; north: string; south: string }[]
    for (const row of rows) {
      let job = this.jobs.get(row.id)
      if (!job) {
        const deals = sampleDeals(row.north, row.south, this.opt.samples)
        const chunks: string[][] = []
        while (deals.length) chunks.push(deals.splice(0, this.opt.chunkSize))
        job = { boardId: row.id, chunks, running: 0, retries: 0, counts: {} }
        this.jobs.set(row.id, job)
      }
      if (job.chunks.length) return job
    }
  }

  private spawn() {
    const slot: Slot = { worker: new Worker(this.opt.workerUrl) }
    this.slots.push(slot)
    slot.worker.on('message', (counts: TrickCounts) => {
      const { job } = slot.task!
      slot.task = undefined
      job.running--
      for (const [key, row] of Object.entries(counts)) {
        const sum = (job.counts[key] ??= Array(14).fill(0))
        row.forEach((n, tricks) => (sum[tricks] += n))
      }
      if (!job.chunks.length && !job.running) this.finish(job, 'done')
      this.wake()
    })
    slot.worker.on('error', (err) => console.error('計算worker錯誤', err))
    slot.worker.on('exit', () => {
      if (this.closed) return
      this.slots.splice(this.slots.indexOf(slot), 1)
      if (slot.task) {
        const { job, chunk } = slot.task
        job.running--
        job.chunks.push(chunk)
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
    this.db.prepare('UPDATE analyses SET status = ?, trick_counts = ? WHERE board_id = ?')
      .run(status, status === 'done' ? JSON.stringify(job.counts) : null, job.boardId)
    this.opt.onDone(job.boardId)
  }
}
