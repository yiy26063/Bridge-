import { describe, expect, it } from 'vitest'
import { config } from '../config'
import { contractOf, dealerOf, isAuctionOver, isLegalCall, vulOf } from '../shared/bridge'
import { averageScore, countKey, findAverage, rankContracts, scoreContract, starsFor, toImp, type TrickCounts } from '../shared/scoring'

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
