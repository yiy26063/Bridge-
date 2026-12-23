import { parentPort } from 'node:worker_threads'
import { Dds, Direction, loadDds, Trump } from 'bridge-dds'
import type { Seat, Strain } from '../shared/bridge'
import { countKey, type TrickCounts } from '../shared/scoring'
import type { Task, TaskResult } from './analyzer'
import { sampleConstrained } from './deal'

const TRUMPS: [Strain, number][] = [
  ['S', Trump.Spades], ['H', Trump.Hearts], ['D', Trump.Diamonds], ['C', Trump.Clubs], ['N', Trump.NoTrump],
]
const DIRECTIONS: Record<Seat, number> = { N: Direction.North, E: Direction.East, S: Direction.South, W: Direction.West }
const dds = loadDds().then((module) => new Dds(module))

async function run(task: Task): Promise<TaskResult> {
  if (task.type === 'sample')
    return { type: 'sample', ...sampleConstrained(task.north, task.south, task.limits, task.count, task.maxTries) }
  const solver = await dds
  const counts: TrickCounts = {}
  for (const cards of task.deals) {
    const { resTable } = solver.CalcDDTablePBN({ cards })
    for (const [strain, trump] of TRUMPS) {
      for (const seat of task.declarers) {
        const row = (counts[countKey(strain, seat)] ??= Array(14).fill(0))
        row[resTable[trump][DIRECTIONS[seat]]]++
      }
    }
  }
  return { type: 'solve', counts }
}

parentPort!.on('message', async (task: Task) => parentPort!.postMessage(await run(task)))
