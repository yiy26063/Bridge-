/** 一手牌以PBN格式存放，依序是黑桃、紅心、方塊、梅花，例如'AK2.QJ3.T98.7654' */
export type Hand = string
export const SUITS = ['S', 'H', 'D', 'C'] as const
export const RANKS = 'AKQJT98765432'

export const cardsOf = (hand: Hand): string[] =>
  hand.split('.').flatMap((ranks, i) => [...ranks].map((r) => SUITS[i] + r))

export const toHand = (cards: string[]): Hand =>
  SUITS.map((s) => [...RANKS].filter((r) => cards.includes(s + r)).join('')).join('.')

export const hcpOf = (hand: Hand) =>
  [...hand].reduce((sum, c) => sum + ({ A: 4, K: 3, Q: 2, J: 1 }[c] ?? 0), 0)
