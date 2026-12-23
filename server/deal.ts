import { randomInt } from 'node:crypto'
import { SEATS, type Seat } from '../shared/bridge'
import { cardsOf, RANKS, SUITS, toHand, type Hand } from '../shared/cards'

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
