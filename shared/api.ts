import type { Call, Contract, Seat, Vul } from './bridge'
import type { Hand } from './cards'
import type { ContractAverage } from './scoring'

export interface User { id: number; username: string }
export type Turn = 'mine' | 'theirs' | 'done'
export interface PracticeSummary { id: string; partner: string; boards: number; finished: number; status: Turn }
export interface Home {
  friends: User[]
  incoming: User[]
  practices: PracticeSummary[]
}
export interface SearchResult extends User { relation: 'none' | 'friend' | 'outgoing' | 'incoming' }
export interface PracticeView { id: string; partner: string; seat: Seat; boards: Turn[] }

export type Analysis =
  | { status: 'pending' | 'failed' }
  | { status: 'done'; stars: number; yours: ContractAverage; best: ContractAverage; all: ContractAverage[] }
export interface BoardResult {
  partnerHand: Hand
  contract: Contract | null
  analysis: Analysis
}
export interface BoardView {
  number: number
  dealer: Seat
  vul: Vul
  hand: Hand
  calls: Call[]
  turn: Turn
  /** 這副牌叫完才會有 */
  result?: BoardResult
}
