import type { Call, Contract, Seat, Vul } from './bridge'
import type { Hand } from './cards'
import type { ContractAverage } from './scoring'

export interface User { id: number; username: string }
export type Turn = 'mine' | 'theirs' | 'done'
/** 東西方：一律pass，或由機器人競叫 */
export type Opponents = 'pass' | 'compete'
export interface PracticeSummary {
  id: string; partner: string; boards: number; finished: number; status: Turn; opponents: Opponents
}
export interface Home {
  friends: User[]
  incoming: User[]
  practices: PracticeSummary[]
}
export interface SearchResult extends User { relation: 'none' | 'friend' | 'outgoing' | 'incoming' }
export interface PracticeView { id: string; partner: string; seat: Seat; boards: Turn[]; opponents: Opponents }

export type Analysis =
  | { status: 'pending' | 'failed' }
  | { status: 'done'; stars: number; yours: ContractAverage; best: ContractAverage; all: ContractAverage[]; relaxed?: boolean }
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
  /** 只有競叫練習才有：機器人思考中，或暫時沒有回應 */
  bot?: 'thinking' | 'failed'
  /** 這副牌叫完才會有 */
  result?: BoardResult
}
