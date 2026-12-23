import { afterAll, beforeAll, expect, it } from 'vitest'
import { Analyzer } from '../server/analyzer'
import { openDb } from '../server/db'
import type { TrickCounts } from '../shared/scoring'

const db = openDb(':memory:')
let analyzer: Analyzer
const done: number[] = []

beforeAll(async () => {
  db.exec("INSERT INTO practices VALUES ('p', 3, 0)")
  const add = db.prepare("INSERT INTO boards VALUES (?, 'p', ?, 'N', 'none', ?, '', ?, '', ?)")
  // 1：北有全部黑桃，南有全部紅心。2：南北合計有全部大牌。3：已叫完，應優先計算
  add.run(1, 1, 'AKQJT98765432...', '.AKQJT98765432..', null)
  add.run(2, 2, 'AKQJ.AKQ.AKQ.AK2', 'T98.JT9.JT98.QJT', null)
  add.run(3, 3, 'AKQJT98765432...', '..AKQJT98765432.', 1)
  for (const id of [1, 2, 3]) db.prepare('INSERT INTO analyses (board_id) VALUES (?)').run(id)
  await new Promise<void>((resolve) => {
    analyzer = new Analyzer(db, {
      // 單一worker，完成順序才固定
      workers: 1, samples: 6, maxSampleTries: 100_000, chunkSize: 2, workerUrl: new URL('../dist/worker.mjs', import.meta.url),
      onDone: (id) => { done.push(id); if (done.length === 3) resolve() },
    })
    analyzer.start()
  })
})
afterAll(() => analyzer.close())

const counts = (id: number): TrickCounts =>
  JSON.parse(db.prepare('SELECT trick_counts FROM analyses WHERE board_id = ?').pluck().get(id) as string)

it('已叫完的牌優先計算', () => expect(done[0]).toBe(3))

it('DDS的花色與方位對應正確', () => {
  const c = counts(1)
  expect(c.SN[13]).toBe(6)
  expect(c.SS[13]).toBe(6)
  expect(c.HN[13]).toBe(6)
  expect(c.DN[0]).toBe(6)
  expect(c.CS[0]).toBe(6)
  // 南北大牌夠13墩，但王牌合約可能被將吃，所以只看無王
  expect([counts(2).NN[13], counts(2).NS[13]]).toEqual([6, 6])
})
