import { randomFillSync, randomInt } from 'node:crypto'
import { SEATS, type Seat } from '../shared/bridge'
import { cardsOf, hcpOf, RANKS, SUITS, toHand, type Hand } from '../shared/cards'
import { MAX_HCP, type Constraints, type HandRange, type Range } from '../shared/meaning'

export type Deal = Record<Seat, Hand>
const DECK = SUITS.flatMap((s) => [...RANKS].map((r) => s + r))

function shuffle(cards: string[]): string[] {
  const a = [...cards]
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

export function dealBoard(): Deal {
  const deck = shuffle(DECK)
  return Object.fromEntries(SEATS.map((s, i) => [s, toHand(deck.slice(i * 13, i * 13 + 13))])) as Deal
}

/** 固定南北，把其餘26張隨機分給東西，每組都不同，回傳DDS用的PBN */
export function sampleDeals(north: Hand, south: Hand, count: number): string[] {
  const used = new Set([...cardsOf(north), ...cardsOf(south)])
  const rest = DECK.filter((c) => !used.has(c))
  const deals = new Set<string>()
  while (deals.size < count) {
    const cards = shuffle(rest)
    deals.add(`N:${north} ${toHand(cards.slice(0, 13))} ${south} ${toHand(cards.slice(13))}`)
  }
  return [...deals]
}

const pool = new Uint32Array(4096)
let poolAt = pool.length
/** 0到n-1的均勻亂數，成批取得以加快抽樣，捨去尾端避免餘數偏差 */
function fastInt(n: number): number {
  const limit = 2 ** 32 - (2 ** 32 % n)
  for (;;) {
    if (poolAt === pool.length) {
      randomFillSync(pool)
      poolAt = 0
    }
    const x = pool[poolAt++]
    if (x < limit) return x % n
  }
}

/** 已放寬的幅度：大牌點與張數各向上下放寬多少 */
export interface Relaxed { hcp: number; length: number }

export function relax(range: HandRange, by: Relaxed): HandRange {
  const wider = (r: Range, n: number, top: number) => ({ min: Math.max(0, r.min - n), max: Math.min(top, r.max + n) })
  return {
    hcp: wider(range.hcp, by.hcp, MAX_HCP),
    S: wider(range.S, by.length, 13), H: wider(range.H, by.length, 13),
    D: wider(range.D, by.length, 13), C: wider(range.C, by.length, 13),
  }
}

/** 第幾次放寬：先點力1點，再張數1張，仍不足就照同樣順序繼續 */
export const relaxedAt = (step: number): Relaxed => ({ hcp: Math.ceil(step / 2), length: Math.floor(step / 2) })

/**
 * 固定南北，抽出東西都符合條件的牌，每組都不同。
 * 每次都把26張隨機平分，不符合就整組丟掉，所以每種符合的牌機率相同。
 * 試滿maxTries仍不足就放寬並從頭抽，不留用較嚴條件下抽到的牌，避免偏向。
 */
export function sampleConstrained(
  north: Hand, south: Hand, limits: Constraints, count: number, maxTries: number,
): { deals: string[]; relaxed: Relaxed } {
  const used = new Set([...cardsOf(north), ...cardsOf(south)])
  const rest = DECK.filter((c) => !used.has(c))
  const suit = rest.map((c) => SUITS.indexOf(c[0] as (typeof SUITS)[number]))
  const points = rest.map((c) => hcpOf(c[1]))
  const suitTotal = [0, 1, 2, 3].map((s) => suit.filter((x) => x === s).length)
  const totalPoints = points.reduce((a, b) => a + b, 0)
  const order = rest.map((_, i) => i)
  const length = [0, 0, 0, 0]

  for (let step = 0; ; step++) {
    const relaxed = relaxedAt(step)
    const east = relax(limits.E, relaxed)
    const west = relax(limits.W, relaxed)
    // 西家的牌由東家決定，兩家條件合併成東家的範圍
    const both = (e: Range, w: Range, total: number) => ({ min: Math.max(e.min, total - w.max), max: Math.min(e.max, total - w.min) })
    const hcp = both(east.hcp, west.hcp, totalPoints)
    const lengths = SUITS.map((s, i) => both(east[s], west[s], suitTotal[i]))
    const found = new Map<number, number[]>()
    // 範圍已互相矛盾時不可能抽到，直接放寬
    const possible = [hcp, ...lengths].every((r) => r.min <= r.max)
    for (let tries = 0; possible && tries < maxTries && found.size < count; tries++) {
      length.fill(0)
      let sum = 0
      let key = 0
      for (let i = 0; i < 13; i++) {
        const j = i + fastInt(26 - i)
        const card = order[j]
        order[j] = order[i]
        order[i] = card
        length[suit[card]]++
        sum += points[card]
        key |= 1 << card
      }
      if (sum < hcp.min || sum > hcp.max) continue
      if (lengths.some((r, s) => length[s] < r.min || length[s] > r.max)) continue
      if (!found.has(key)) found.set(key, order.slice(0, 13))
    }
    if (found.size >= count) {
      const deals = [...found.values()].map((cards) => {
        const inEast = new Set(cards)
        const e = toHand(rest.filter((_, i) => inEast.has(i)))
        const w = toHand(rest.filter((_, i) => !inEast.has(i)))
        return `N:${north} ${e} ${south} ${w}`
      })
      return { deals, relaxed }
    }
  }
}
