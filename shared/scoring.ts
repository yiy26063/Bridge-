import { STRAINS, type Contract, type Seat, type Strain } from './bridge'

/** 未賭倍合約的得分，以莊家方的角度表示 */
export function scoreContract(level: number, strain: Strain, tricks: number, vulnerable: boolean): number {
  const over = tricks - (level + 6)
  if (over < 0) return over * (vulnerable ? 100 : 50)
  const perTrick = strain === 'C' || strain === 'D' ? 20 : 30
  const base = level * perTrick + (strain === 'N' ? 10 : 0)
  let bonus = base >= 100 ? (vulnerable ? 500 : 300) : 50
  if (level === 6) bonus += vulnerable ? 750 : 500
  if (level === 7) bonus += vulnerable ? 1500 : 1000
  return base + bonus + over * perTrick
}

const IMP_STEPS = [
  20, 50, 90, 130, 170, 220, 270, 320, 370, 430, 500, 600,
  750, 900, 1100, 1300, 1500, 1750, 2000, 2250, 2500, 3000, 3500, 4000,
]
export const toImp = (points: number) => IMP_STEPS.filter((s) => Math.abs(points) >= s).length

export function starsFor(yours: number, best: number, thresholds: { maxImp: number; stars: number }[]): number {
  const imp = toImp(Math.round((best - yours) / 10) * 10)
  return thresholds.find((t) => imp <= t.maxImp)?.stars ?? 0
}

/** 每個王牌與莊家，各墩數(0到13)出現的次數 */
export type TrickCounts = Record<string, number[]>
export const countKey = (strain: Strain, declarer: Seat) => strain + declarer

export interface ContractAverage {
  /** null代表pass */
  contract: { level: number; strain: Strain } | null
  /** 南北作莊平均相同時合併，pass則是空陣列 */
  declarers: Seat[]
  average: number
}

export function averageScore(level: number, strain: Strain, counts: number[], vulnerable: boolean): number {
  const total = counts.reduce((a, b) => a + b, 0)
  return counts.reduce((sum, n, tricks) => sum + n * scoreContract(level, strain, tricks, vulnerable), 0) / total
}

/** 南北所有合約的平均得分，由高到低 */
export function rankContracts(counts: TrickCounts, vulnerable: boolean): ContractAverage[] {
  const list: ContractAverage[] = [{ contract: null, declarers: [], average: 0 }]
  for (let level = 1; level <= 7; level++) {
    for (const strain of STRAINS) {
      const [n, s] = (['N', 'S'] as const).map((d) =>
        averageScore(level, strain, counts[countKey(strain, d)], vulnerable))
      const contract = { level, strain }
      if (n === s) list.push({ contract, declarers: ['N', 'S'], average: n })
      else list.push({ contract, declarers: ['N'], average: n }, { contract, declarers: ['S'], average: s })
    }
  }
  return list.sort((a, b) => b.average - a.average)
}

export function findAverage(list: ContractAverage[], c: Contract | null): ContractAverage {
  return list.find((e) =>
    c === null
      ? e.contract === null
      : e.contract?.level === c.level && e.contract.strain === c.strain && e.declarers.includes(c.declarer))!
}
