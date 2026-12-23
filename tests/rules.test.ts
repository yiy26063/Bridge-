import { describe, expect, it } from 'vitest'
import { config } from '../config'
import {
  bidRank, contractOf, dealerOf, isAuctionOver, isLegalCall, SEATS, STRAINS, vulOf, type Contract, type Seat, type Vul,
} from '../shared/bridge'
import {
  averageScore, bestCompetitive, compareCompetitive, countKey, findAverage, rankCompetitive, rankContracts, scoreContract, starsFor, toImp,
  type TrickCounts,
} from '../shared/scoring'
import passMode from './fixtures/pass-mode.json'

const calls = (s: string) => s.split(' ').filter(Boolean)

describe('計分', () => {
  it.each([
    [1, 'N', 7, false, 90], [2, 'S', 8, false, 110], [3, 'N', 9, false, 400], [3, 'N', 9, true, 600],
    [4, 'S', 10, false, 420], [4, 'H', 11, true, 650], [5, 'C', 11, false, 400], [4, 'D', 10, false, 130],
    [6, 'S', 12, false, 980], [6, 'N', 12, true, 1440], [7, 'N', 13, true, 2220], [7, 'C', 13, false, 1440],
    [1, 'C', 13, false, 190], [4, 'S', 9, false, -50], [4, 'S', 7, true, -300],
  ] as const)('%i%s拿%i墩，有身價=%s，得%i分', (level, strain, tricks, vul, score) => {
    expect(scoreContract(level, strain, tricks, vul)).toBe(score)
  })

  it('無身價4黑桃，50%剛好、10%超一、40%倒一，平均235分', () => {
    const counts = Array(14).fill(0)
    counts[10] = 100
    counts[11] = 20
    counts[9] = 80
    expect(averageScore(4, 'S', counts, false)).toBe(235)
  })

  it('IMP換算邊界', () => {
    expect([0, 10, 20, 40, 50, 220, 500, 590, 600, 4000].map(toImp)).toEqual([0, 0, 1, 1, 2, 6, 11, 11, 12, 24])
  })

  it('星數依IMP差決定，分差先四捨五入到10分', () => {
    const stars = (diff: number) => starsFor(0, diff, config.starThresholds)
    // 每個IMP的最小分差，由0到12
    const least = [0, 20, 50, 90, 130, 170, 220, 270, 320, 370, 430, 500, 600]
    expect(least.map(stars)).toEqual([3, 2.5, 2.5, 2, 2, 1.5, 1.5, 1, 1, 0.5, 0.5, 0, 0])
    expect([14.9, 15, 84.9, 85].map(stars)).toEqual([3, 2.5, 2.5, 2])
  })

  it('合約由高到低排序，平均相同時合併南北，pass是0分', () => {
    const counts: TrickCounts = {}
    for (const s of ['C', 'D', 'H', 'S', 'N'] as const)
      for (const d of ['N', 'S'] as const) counts[countKey(s, d)] = Array(14).fill(0).with(5, 200)
    counts.SN = Array(14).fill(0).with(10, 200)
    const list = rankContracts(counts, false)
    expect(list[0]).toEqual({ contract: { level: 4, strain: 'S' }, declarers: ['N'], average: 420 })
    expect(list.map((e) => e.average)).toEqual(list.map((e) => e.average).toSorted((a, b) => b - a))
    expect(findAverage(list, null).average).toBe(0)
    expect(findAverage(list, { level: 4, strain: 'S', declarer: 'S' }).average).toBe(-250)
    expect(findAverage(list, { level: 1, strain: 'N', declarer: 'S' }).declarers).toEqual(['N', 'S'])
  })
})

describe('賭倍', () => {
  it.each([
    [4, 'S', 10, false, 1, 590], [4, 'S', 10, true, 1, 790], [4, 'S', 11, false, 1, 690], [2, 'C', 8, false, 1, 180],
    [2, 'H', 8, false, 1, 470], [1, 'N', 7, false, 1, 180], [3, 'N', 9, false, 2, 800], [1, 'C', 8, true, 2, 630],
    [4, 'S', 9, false, 1, -100], [4, 'S', 8, false, 1, -300], [4, 'S', 7, false, 1, -500], [4, 'S', 6, false, 1, -800],
    [4, 'S', 9, true, 1, -200], [4, 'S', 8, true, 1, -500], [4, 'S', 7, true, 1, -800], [4, 'S', 8, true, 2, -1000],
  ] as const)('%i%s拿%i墩，有身價=%s，賭倍%i，得%i分', (level, strain, tricks, vul, doubled, score) => {
    expect(scoreContract(level, strain, tricks, vul, doubled)).toBe(score)
  })

  it('只能賭倍敵方的叫品，再賭倍敵方的賭倍', () => {
    const legal = (s: string) => ['X', 'XX'].map((c) => isLegalCall(calls(s), c))
    expect(legal('')).toEqual([false, false])
    expect(legal('P')).toEqual([false, false])
    expect(legal('1S')).toEqual([true, false])
    expect(legal('1S P')).toEqual([false, false])
    expect(legal('1S P P')).toEqual([true, false])
    expect(legal('1S X')).toEqual([false, true])
    expect(legal('1S X P')).toEqual([false, false])
    expect(legal('1S X P P')).toEqual([false, true])
    expect(legal('1S X XX')).toEqual([false, false])
    expect(legal('1S X 2S')).toEqual([true, false])
    expect(isLegalCall(calls('1S X'), '1N')).toBe(true)
  })

  it('合約記錄賭倍，之後有新叫品就取消', () => {
    expect(contractOf('N', calls('1S X P P P'))).toEqual({ level: 1, strain: 'S', declarer: 'N', doubled: 1 })
    expect(contractOf('N', calls('1S X XX P P P'))).toEqual({ level: 1, strain: 'S', declarer: 'N', doubled: 2 })
    expect(contractOf('N', calls('1S X 2S P P P'))).toEqual({ level: 2, strain: 'S', declarer: 'N' })
    expect(contractOf('N', calls('1S 2H P P P'))).toEqual({ level: 2, strain: 'H', declarer: 'E' })
  })
})

describe('競叫的最佳合約', () => {
  /** 每家每個王牌固定拿幾墩，沒寫的是3墩 */
  const fixed = (tricks: Record<string, number>): TrickCounts => {
    const counts: TrickCounts = {}
    for (const s of STRAINS) for (const d of SEATS) {
      const n = tricks[s + d] ?? tricks[s + (d === 'N' || d === 'S' ? 'NS' : 'EW')] ?? 3
      counts[countKey(s, d)] = Array(14).fill(0).with(n, 200)
    }
    return counts
  }
  const best = (c: TrickCounts, vul: Vul, dealer: Seat = 'N') => bestCompetitive(rankCompetitive(c, vul), dealer)

  it('東西犧牲：南北4黑桃420分，東西5紅心賭倍倒2只輸300分', () => {
    expect(best(fixed({ SNS: 10, HEW: 9 }), 'none'))
      .toEqual({ contract: { level: 5, strain: 'H' }, declarers: ['E', 'W'], average: 300, doubled: 1 })
  })
  it('東西有身價時犧牲要輸500分，不划算，停在4黑桃', () => {
    expect(best(fixed({ SNS: 10, HEW: 9 }), 'ew')).toEqual({ contract: { level: 4, strain: 'S' }, declarers: ['N', 'S'], average: 420 })
  })
  it('東西的合約：2紅心做成，南北以負110分表示', () => {
    // 南北有身價，2黑桃賭倍倒1要輸200分
    expect(best(fixed({ SNS: 7, HEW: 8 }), 'ns')).toEqual({ contract: { level: 2, strain: 'H' }, declarers: ['E', 'W'], average: -110 })
    // 無身價時2黑桃賭倍倒1只輸100分，比輸110分好
    expect(best(fixed({ SNS: 7, HEW: 8 }), 'none')).toEqual({ contract: { level: 2, strain: 'S' }, declarers: ['N', 'S'], average: -100, doubled: 1 })
  })
  it('雙方都能做成1無王時，發牌方先叫到', () => {
    expect(best(fixed({ NNS: 7, NEW: 7 }), 'none', 'S')).toMatchObject({ contract: { level: 1, strain: 'N' }, declarers: ['N', 'S'], average: 90 })
    expect(best(fixed({ NNS: 7, NEW: 7 }), 'none', 'W')).toMatchObject({ contract: { level: 1, strain: 'N' }, declarers: ['E', 'W'], average: -90 })
  })
  it('誰都做不成任何合約時是pass', () => {
    expect(best(fixed({}), 'none')).toEqual({ contract: null, declarers: [], average: 0 })
  })
  it('同一方兩家墩數不同時，由較好的一家作莊', () => {
    expect(best(fixed({ SN: 9, SS: 10 }), 'none')).toMatchObject({ contract: { level: 4, strain: 'S' }, declarers: ['S'], average: 420 })
    expect(best(fixed({ SE: 10, SW: 9 }), 'none')).toMatchObject({ contract: { level: 4, strain: 'S' }, declarers: ['E'], average: -420 })
  })

  it('取不賭倍與被賭倍中對莊家較差的平均', () => {
    const c = fixed({})
    // 4黑桃一半剛好、一半倒2：不賭倍(420-100)/2=160，被賭倍(590-300)/2=145
    for (const d of SEATS) c['S' + d] = Array(14).fill(0).with(10, 100).with(8, 100)
    const four = rankCompetitive(c, 'none').filter((e) => e.contract?.level === 4 && e.contract.strain === 'S')
    expect(four).toEqual([
      { contract: { level: 4, strain: 'S' }, declarers: ['N', 'S'], average: 145, doubled: 1 },
      { contract: { level: 4, strain: 'S' }, declarers: ['E', 'W'], average: -145, doubled: 1 },
    ])
  })

  it('任何一方從最佳合約再往上叫都不會更好', () => {
    let seed = 1
    const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    for (let k = 0; k < 200; k++) {
      const c: TrickCounts = {}
      for (const s of STRAINS) for (const d of SEATS) {
        c[s + d] = Array(14).fill(0)
        const center = Math.floor(rand() * 11)
        for (let i = 0; i < 20; i++) c[s + d][center + Math.floor(rand() * 4)]++
      }
      const list = rankCompetitive(c, 'none')
      const found = bestCompetitive(list, SEATS[k % 4])
      const rank = found.contract ? bidRank(found.contract.level + found.contract.strain) : -1
      for (const e of list) {
        if (!e.contract || bidRank(e.contract.level + e.contract.strain) <= rank) continue
        if (e.declarers[0] === 'N' || e.declarers[0] === 'S') expect(e.average).toBeLessThanOrEqual(found.average)
        else expect(e.average).toBeGreaterThanOrEqual(found.average)
      }
    }
  })

  it('實際合約照實際賭倍計算，並出現在清單中', () => {
    const c = fixed({ SNS: 10 })
    const play = (doubled?: 1 | 2) => compareCompetitive(c, 'none', 'N', { level: 5, strain: 'S', declarer: 'N', ...(doubled && { doubled }) })
    expect([play().yours.average, play(1).yours.average, play(2).yours.average]).toEqual([-50, -100, -200])
    const { all, yours } = play(2)
    expect(all).toContain(yours)
    expect(compareCompetitive(c, 'none', 'N', null).yours.average).toBe(0)
  })
})

describe('對手pass模式與之前相同', () => {
  // 固定資料由加入競叫之前的程式產生
  it.each(passMode)('有身價=$vulnerable的平均、排序與星數', ({ vulnerable, counts, best, all, yours }) => {
    const list = rankContracts(counts as unknown as TrickCounts, vulnerable)
    expect(list.map((e) => [e.contract ? e.contract.level + e.contract.strain : 'P', e.declarers.join(''), e.average])).toEqual(all)
    expect(list[0]).toEqual(best)
    for (const y of yours) {
      const { average } = findAverage(list, y.contract as Contract | null)
      expect([average, starsFor(average, list[0].average, config.starThresholds)]).toEqual([y.average, y.stars])
    }
  })
})

describe('叫牌', () => {
  it.each([
    ['', false], ['P P P', false], ['P P P P', true], ['1C P P', false], ['1C P P P', true],
    ['P P P 1C P P', false], ['P P P 1C P P P', true], ['P 1N P 3N P P P', true], ['P 1N P 3N P P', false],
  ])('「%s」結束=%s', (s, over) => expect(isAuctionOver(calls(s))).toBe(over))

  it('叫品合法性', () => {
    const c = calls('P 1S P')
    expect(['P', '1N', '2C', '7N'].map((x) => isLegalCall(c, x))).toEqual([true, true, true, true])
    expect(['1S', '1C', '8C', '0N', 'X', 'XX', '', '1', '2c', '2C '].some((x) => isLegalCall(c, x))).toBe(false)
    expect(isLegalCall(calls('1C P P P'), '2C')).toBe(false)
  })

  it('莊家是最先叫出該王牌花色的人', () => {
    expect(contractOf('N', calls('1S P 2S P 4S P P P'))).toEqual({ level: 4, strain: 'S', declarer: 'N' })
    expect(contractOf('E', calls('P 1N P 2D P 2H P 4H P P P'))).toEqual({ level: 4, strain: 'H', declarer: 'S' })
    // 南先叫紅心，北最後叫紅心，莊家仍是南
    expect(contractOf('S', calls('1H P 1S P 2C P 4H P P P'))).toEqual({ level: 4, strain: 'H', declarer: 'S' })
    // 對方先叫過同花色不算
    expect(contractOf('E', calls('1H P P 2H P P P'))).toMatchObject({ declarer: 'N', strain: 'H' })
    expect(contractOf('N', calls('P P P P'))).toBeNull()
  })

  it('莊家與身價是標準16副循環', () => {
    const n = Array.from({ length: 17 }, (_, i) => i + 1)
    expect(n.map(dealerOf).join('')).toBe('NESWNESWNESWNESWN')
    expect(n.map((b) => ({ none: 'O', ns: 'N', ew: 'E', both: 'B' })[vulOf(b)]).join('')).toBe('ONEBNEBOEBONBONEO')
  })
})
