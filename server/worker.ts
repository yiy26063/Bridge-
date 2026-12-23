import { parentPort } from 'node:worker_threads'
import { Dds, Direction, loadDds, Trump } from 'bridge-dds'
import type { Strain } from '../shared/bridge'
import { countKey, type TrickCounts } from '../shared/scoring'

const TRUMPS: [Strain, number][] = [
  ['S', Trump.Spades], ['H', Trump.Hearts], ['D', Trump.Diamonds], ['C', Trump.Clubs], ['N', Trump.NoTrump],
]
const dds = loadDds().then((module) => new Dds(module))

parentPort!.on('message', async (deals: string[]) => {
  const solver = await dds
  const counts: TrickCounts = {}
  for (const cards of deals) {
    const { resTable } = solver.CalcDDTablePBN({ cards })
    for (const [strain, trump] of TRUMPS) {
      for (const [seat, dir] of [['N', Direction.North], ['S', Direction.South]] as const) {
        const row = (counts[countKey(strain, seat)] ??= Array(14).fill(0))
        row[resTable[trump][dir]]++
      }
    }
  }
  parentPort!.postMessage(counts)
})
