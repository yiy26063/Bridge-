export const SEATS = ['N', 'E', 'S', 'W'] as const
export type Seat = (typeof SEATS)[number]
/** 由低到高 */
export const STRAINS = ['C', 'D', 'H', 'S', 'N'] as const
export type Strain = (typeof STRAINS)[number]
export type Vul = 'none' | 'ns' | 'ew' | 'both'
/** 'P'或'1C'到'7N' */
export type Call = string
export interface Contract {
  level: number
  strain: Strain
  declarer: Seat
}

export const seatAt = (dealer: Seat, index: number): Seat => SEATS[(SEATS.indexOf(dealer) + index) % 4]
export const sameSide = (a: Seat, b: Seat) => SEATS.indexOf(a) % 2 === SEATS.indexOf(b) % 2

export const dealerOf = (board: number): Seat => SEATS[(board - 1) % 4]

const VUL_CYCLE: Vul[] = [
  'none', 'ns', 'ew', 'both',
  'ns', 'ew', 'both', 'none',
  'ew', 'both', 'none', 'ns',
  'both', 'none', 'ns', 'ew',
]
export const vulOf = (board: number): Vul => VUL_CYCLE[(board - 1) % 16]
export const isVul = (vul: Vul, seat: Seat) =>
  vul === 'both' || vul === (seat === 'N' || seat === 'S' ? 'ns' : 'ew')

/** 1C是0，7N是34，不是叫品則是-1 */
export function bidRank(call: Call): number {
  if (!/^[1-7][CDHSN]$/.test(call)) return -1
  return (Number(call[0]) - 1) * 5 + STRAINS.indexOf(call[1] as Strain)
}

export const highestBid = (calls: Call[]) => Math.max(-1, ...calls.map(bidRank))

export function isAuctionOver(calls: Call[]): boolean {
  return calls.length >= 4 && calls.slice(-3).every((c) => c === 'P')
}

/** 東西一律pass，所以南北沒有合法的賭倍，這裡只接受pass與更高的叫品 */
export function isLegalCall(calls: Call[], call: Call): boolean {
  if (isAuctionOver(calls)) return false
  if (call === 'P') return true
  const rank = bidRank(call)
  return rank >= 0 && rank > highestBid(calls)
}

/** 莊家是得標方中最先叫出該王牌花色的人，全部pass則回傳null */
export function contractOf(dealer: Seat, calls: Call[]): Contract | null {
  const last = calls.findLastIndex((c) => bidRank(c) >= 0)
  if (last < 0) return null
  const strain = calls[last][1] as Strain
  const side = seatAt(dealer, last)
  const first = calls.findIndex(
    (c, i) => bidRank(c) >= 0 && c[1] === strain && sameSide(seatAt(dealer, i), side),
  )
  return { level: Number(calls[last][0]), strain, declarer: seatAt(dealer, first) }
}
