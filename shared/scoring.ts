import { bidRank, isVul, STRAINS, type Contract, type Seat, type Strain, type Vul } from './bridge'

/** 合約的得分，以莊家方的角度表示。doubled是1為賭倍，2為再賭倍 */
export function scoreContract(level: number, strain: Strain, tricks: number, vulnerable: boolean, doubled: 0 | 1 | 2 = 0): number {
  const over = tricks - (level + 6)
  if (over < 0) {
    if (!doubled) return over * (vulnerable ? 100 : 50)
    const down = -over
    // 有身價200、500、800，無身價100、300、500、800，之後每墩加300
    const penalty = vulnerable ? 300 * down - 100 : down <= 3 ? 200 * down - 100 : 300 * down - 400
    return -penalty * doubled
  }
  const perTrick = strain === 'C' || strain === 'D' ? 20 : 30
  const base = (level * perTrick + (strain === 'N' ? 10 : 0)) * 2 ** doubled
  let bonus = base >= 100 ? (vulnerable ? 500 : 300) : 50
  if (level === 6) bonus += vulnerable ? 750 : 500
  if (level === 7) bonus += vulnerable ? 1500 : 1000
  const perOver = doubled ? (vulnerable ? 200 : 100) * doubled : perTrick
  return base + bonus + 50 * doubled + over * perOver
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
  /** 以南北的角度表示 */
  average: number
  doubled?: 1 | 2
}

export function averageScore(level: number, strain: Strain, counts: number[], vulnerable: boolean, doubled: 0 | 1 | 2 = 0): number {
  const total = counts.reduce((a, b) => a + b, 0)
  return counts.reduce((sum, n, tricks) => sum + n * scoreContract(level, strain, tricks, vulnerable, doubled), 0) / total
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

const isNS = (seat: Seat) => seat === 'N' || seat === 'S'

/** 某合約照指定的賭倍狀態計算，以南北的角度表示 */
export function contractAverage(counts: TrickCounts, vul: Vul, c: Contract | null): ContractAverage {
  if (!c) return { contract: null, declarers: [], average: 0 }
  const own = averageScore(c.level, c.strain, counts[countKey(c.strain, c.declarer)], isVul(vul, c.declarer), c.doubled ?? 0)
  return {
    contract: { level: c.level, strain: c.strain }, declarers: [c.declarer], average: isNS(c.declarer) ? own : 0 - own,
    ...(c.doubled && { doubled: c.doubled }),
  }
}

/** 對莊家方取不賭倍與被賭倍中較差的平均，相同時算不賭倍 */
function worseForDeclarer(counts: TrickCounts, vul: Vul, level: number, strain: Strain, declarer: Seat): ContractAverage {
  const plain = contractAverage(counts, vul, { level, strain, declarer })
  const doubled = contractAverage(counts, vul, { level, strain, declarer, doubled: 1 })
  return (isNS(declarer) ? doubled.average < plain.average : doubled.average > plain.average) ? doubled : plain
}

/** 競叫時四家所有合約，由對南北最好到最差，同一方兩家作莊結果相同時合併 */
export function rankCompetitive(counts: TrickCounts, vul: Vul): ContractAverage[] {
  const list: ContractAverage[] = [{ contract: null, declarers: [], average: 0 }]
  for (let level = 1; level <= 7; level++) {
    for (const strain of STRAINS) {
      for (const side of [['N', 'S'], ['E', 'W']] as const) {
        const [a, b] = side.map((d) => worseForDeclarer(counts, vul, level, strain, d))
        if (a.average === b.average && a.doubled === b.doubled) list.push({ ...a, declarers: [...side] })
        else list.push(a, b)
      }
    }
  }
  return list.sort((a, b) => b.average - a.average)
}

/**
 * 雙方都採最佳選擇時的合約。由7無王往下推：停在每個合約，或任一方再往上叫，各方選對自己較好的。
 * 發牌方先選。得分相同的合約有好幾個時（例如1紅心超1與2紅心），取最低而且任一方改打更高的合約都不會更好的那個。
 */
export function bestCompetitive(list: ContractAverage[], dealer: Seat): ContractAverage {
  type Side = 0 | 1
  const other = (side: Side): Side => (side === 0 ? 1 : 0)
  /** side是0代表南北，分數越高越好，東西則相反 */
  const prefers = (side: Side, a: ContractAverage, b: ContractAverage) =>
    side === 0 ? a.average > b.average : a.average < b.average
  /** 該方在每個合約中較好的莊家 */
  const own = (side: Side, level: number, strain: Strain) =>
    list.filter((e) => e.contract?.level === level && e.contract.strain === strain && isNS(e.declarers[0]) === (side === 0))
      .reduce((a, b) => (prefers(side, b, a) ? b : a))

  // highest[side]：該方從目前考慮的合約以上，挑一個來叫所能得到的最好結果
  const highest: [ContractAverage?, ContractAverage?] = []
  const choose = (side: Side, stay: ContractAverage) => {
    const bid = highest[side]
    return bid && prefers(side, bid, stay) ? bid : stay
  }
  for (let level = 7; level >= 1; level--) {
    for (const strain of STRAINS.toReversed()) {
      // 叫出這個合約後，敵方先選要不要再叫，敵方pass則己方也能再往上叫
      const results = ([0, 1] as const).map((side) => choose(other(side), choose(side, own(side, level, strain))))
      for (const side of [0, 1] as const) {
        const now = highest[side]
        // 相同時取較低的合約
        if (!now || !prefers(side, now, results[side])) highest[side] = results[side]
      }
    }
  }
  const first: Side = isNS(dealer) ? 0 : 1
  const result = choose(first, choose(other(first), list.find((e) => !e.contract)!))

  const rank = (e: ContractAverage) => (e.contract ? bidRank(e.contract.level + e.contract.strain) : -1)
  const stable = (e: ContractAverage) =>
    !list.some((o) => rank(o) > rank(e) && prefers(isNS(o.declarers[0]) ? 0 : 1, o, e))
  return list.filter((e) => e.average === result.average && rank(e) >= rank(result) && stable(e))
    .reduce((a, b) => (rank(b) < rank(a) ? b : a))
}

/** 競叫的比較結果。實際合約照實際賭倍計算，和清單中較差的那個不同時另外加進清單 */
export function compareCompetitive(counts: TrickCounts, vul: Vul, dealer: Seat, contract: Contract | null) {
  const all = rankCompetitive(counts, vul)
  const best = bestCompetitive(all, dealer)
  let yours = all.find((e) => contract === null
    ? e.contract === null
    : e.contract?.level === contract.level && e.contract.strain === contract.strain
      && e.declarers.includes(contract.declarer) && e.doubled === contract.doubled)
  if (!yours) {
    yours = contractAverage(counts, vul, contract)
    all.push(yours)
    all.sort((a, b) => b.average - a.average)
  }
  return { all, best, yours }
}
