import { expect, it } from 'vitest'
import { dealBoard, relax, relaxedAt, sampleConstrained, sampleDeals } from '../server/deal'
import { cardsOf, hcpOf, type Hand } from '../shared/cards'
import { anyHand, constraintsOf, type Constraints, type HandRange } from '../shared/meaning'

it('發出完整52張，每家13張，大牌點共40', () => {
  for (let i = 0; i < 200; i++) {
    const hands = Object.values(dealBoard())
    expect(hands.map((h) => cardsOf(h).length)).toEqual([13, 13, 13, 13])
    expect(new Set(hands.flatMap(cardsOf)).size).toBe(52)
    expect(hands.reduce((s, h) => s + hcpOf(h), 0)).toBe(40)
  }
})

it('抽樣固定南北，牌不重複，200組也互不相同', () => {
  const deal = dealBoard()
  const samples = sampleDeals(deal.N, deal.S, 200)
  expect(new Set(samples).size).toBe(200)
  for (const pbn of samples) {
    const [n, e, s, w] = pbn.slice(2).split(' ')
    expect([n, s]).toEqual([deal.N, deal.S])
    expect([e, w].map((h) => cardsOf(h).length)).toEqual([13, 13])
    expect(new Set([n, e, s, w].flatMap(cardsOf)).size).toBe(52)
  }
  // 每張缺的牌都該有時在東、有時在西
  const eastCount = new Map<string, number>()
  for (const pbn of samples) for (const c of cardsOf(pbn.slice(2).split(' ')[1])) eastCount.set(c, (eastCount.get(c) ?? 0) + 1)
  expect(eastCount.size).toBe(26)
  for (const n of eastCount.values()) expect(n).toBeGreaterThan(50), expect(n).toBeLessThan(150)
})

const fits = (hand: Hand, r: HandRange) => {
  const [S, H, D, C] = hand.split('.').map((x) => x.length)
  const inside = (n: number, { min, max }: { min: number; max: number }) => n >= min && n <= max
  return inside(hcpOf(hand), r.hcp) && inside(S, r.S) && inside(H, r.H) && inside(D, r.D) && inside(C, r.C)
}
const eastWest = (pbn: string) => { const [, e, , w] = pbn.slice(2).split(' '); return { e, w } }
// 南北共20點，東西剩20點、黑桃8張、紅心6張、方塊6張、梅花6張
const NORTH = 'A32.K432.A32.432'
const SOUTH = '54.A65.K654.K765'

it('條件抽樣：200組都符合條件、互不相同，南北不變', () => {
  const limits = constraintsOf([
    { seat: 'W', raw: '5+ !S -- 5+!S; 8+ HCP' },
    { seat: 'E', raw: ' -- ; 11- HCP' },
  ])
  const { deals, relaxed } = sampleConstrained(NORTH, SOUTH, limits, 200, 1_000_000)
  expect(relaxed).toEqual({ hcp: 0, length: 0 })
  expect(new Set(deals).size).toBe(200)
  for (const pbn of deals) {
    const [n, e, s, w] = pbn.slice(2).split(' ')
    expect([n, s]).toEqual([NORTH, SOUTH])
    expect(new Set([n, e, s, w].flatMap(cardsOf)).size).toBe(52)
    expect(hcpOf(w)).toBeGreaterThanOrEqual(8)
    expect(w.split('.')[0].length).toBeGreaterThanOrEqual(5)
    expect(hcpOf(e)).toBeLessThanOrEqual(11)
  }
})

it('每種符合的牌機率相同：牌型比例與窮舉的組數比例一致', () => {
  const limits: Constraints = { E: anyHand(), W: anyHand() }
  limits.W.S = { min: 5, max: 7 }
  // 西家黑桃5、6、7張的組數：C(8,k)乘以其餘18張選13-k張
  const choose = (n: number, k: number): number => (k === 0 ? 1 : (choose(n - 1, k - 1) * n) / k)
  const ways = [5, 6, 7].map((k) => choose(8, k) * choose(18, 13 - k))
  const total = ways.reduce((a, b) => a + b)
  const seen = [0, 0, 0]
  const count = 20_000
  for (const pbn of sampleConstrained(NORTH, SOUTH, limits, count, 1_000_000).deals) seen[eastWest(pbn).w.split('.')[0].length - 5]++
  // 卡方值，自由度2，超過27.6的機率約百萬分之一
  const chi = ways.reduce((sum, w, i) => sum + (seen[i] - (count * w) / total) ** 2 / ((count * w) / total), 0)
  expect(chi).toBeLessThan(27.6)
})

it('放寬順序：先點力1點，再張數1張，之後照樣輪流', () => {
  expect([0, 1, 2, 3, 4].map(relaxedAt)).toEqual([
    { hcp: 0, length: 0 }, { hcp: 1, length: 0 }, { hcp: 1, length: 1 }, { hcp: 2, length: 1 }, { hcp: 2, length: 2 },
  ])
  const run = (edit: (l: Constraints) => void) => {
    const limits: Constraints = { E: anyHand(), W: anyHand() }
    edit(limits)
    const { deals, relaxed } = sampleConstrained(NORTH, SOUTH, limits, 200, 200_000)
    expect(deals).toHaveLength(200)
    for (const pbn of deals) {
      const { e, w } = eastWest(pbn)
      expect(fits(e, relax(limits.E, relaxed)) && fits(w, relax(limits.W, relaxed))).toBe(true)
    }
    return relaxed
  }
  // 東西共20點，要求合計21點，放寬1點就夠
  expect(run((l) => { l.E.hcp.min = 11; l.W.hcp.min = 10 })).toEqual({ hcp: 1, length: 0 })
  // 東西共8張黑桃，要求合計9張，點力放寬沒用，要再放寬張數
  expect(run((l) => { l.E.S.min = 5; l.W.S.min = 4 })).toEqual({ hcp: 1, length: 1 })
  // 合計23點，各放寬2點才夠
  expect(run((l) => { l.E.hcp.min = 12; l.W.hcp.min = 11 })).toEqual({ hcp: 2, length: 1 })
})

it('符合的牌太少時也會放寬，不會無限嘗試', () => {
  const limits: Constraints = { E: anyHand(), W: anyHand() }
  // 西家必須拿到全部的黑桃，只有C(18,5)種，機率不到千分之一，嘗試上限又很低
  limits.W.S = { min: 8, max: 8 }
  expect(sampleConstrained(NORTH, SOUTH, limits, 200, 2000).relaxed.length).toBeGreaterThan(0)
})
