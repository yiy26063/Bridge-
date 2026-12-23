import { expect, it } from 'vitest'
import { dealBoard, sampleDeals } from '../server/deal'
import { cardsOf, hcpOf } from '../shared/cards'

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
