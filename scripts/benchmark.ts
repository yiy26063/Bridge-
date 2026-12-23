import { Analyzer } from '../server/analyzer'
import { openDb } from '../server/db'
import { dealBoard } from '../server/deal'
import { config } from '../config'

// 用正式的計算池跑隨機牌，預設最多50秒，量測每副200組要多久
const limitMs = Number(process.argv[2] ?? 50) * 1000
const db = openDb(':memory:')
db.exec("INSERT INTO practices VALUES ('p', 1, 0)")
let id = 0
let start = 0
const times: number[] = []

function next() {
  const d = dealBoard()
  db.prepare("INSERT INTO boards VALUES (?, 'p', ?, 'N', 'none', ?, ?, ?, ?, 1)").run(++id, id, d.N, d.E, d.S, d.W)
  db.prepare('INSERT INTO analyses (board_id) VALUES (?)').run(id)
  start = performance.now()
}
const begin = performance.now()
next()
const analyzer = new Analyzer(db, {
  ...config,
  workerUrl: new URL('./worker.mjs', import.meta.url),
  onDone: () => {
    times.push((performance.now() - start) / 1000)
    console.log(`第${id}副：${times.at(-1)!.toFixed(1)}秒`)
    if (performance.now() - begin < limitMs) next()
    else {
      const avg = times.reduce((a, b) => a + b) / times.length
      console.log(`${config.workers}個worker，每副${config.samples}組，共${times.length}副，平均${avg.toFixed(1)}秒，最快${Math.min(...times).toFixed(1)}秒，最慢${Math.max(...times).toFixed(1)}秒`)
      void analyzer.close()
    }
  },
})
analyzer.start()
