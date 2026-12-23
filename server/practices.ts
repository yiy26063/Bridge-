import { randomBytes } from 'node:crypto'
import { config } from '../config'
import type { Analysis, BoardView, PracticeSummary, PracticeView, Turn } from '../shared/api'
import {
  contractOf, dealerOf, isAuctionOver, isLegalCall, isVul, SEATS, seatAt, vulOf,
  type Call, type Seat, type Vul,
} from '../shared/bridge'
import { findAverage, rankContracts, starsFor } from '../shared/scoring'
import type { DB } from './db'
import { dealBoard } from './deal'

export class AppError extends Error {
  constructor(public statusCode: number, message: string) {
    super(message)
  }
}

interface BoardRow {
  id: number; number: number; dealer: Seat; vul: Vul
  north: string; east: string; south: string; west: string; finished_at: number | null
}
type SeatKinds = Record<Seat, { kind: string; userId: number | null }>
const HAND_COLUMN = { N: 'north', E: 'east', S: 'south', W: 'west' } as const
const PARTNER: Record<Seat, Seat> = { N: 'S', S: 'N', E: 'W', W: 'E' }

export class Practices {
  constructor(private db: DB) {}

  create(userId: number, partnerId: number, count: number): string {
    const id = randomBytes(9).toString('base64url')
    const seats: SeatKinds = {
      N: { kind: 'human', userId: partnerId },
      E: { kind: 'auto_pass', userId: null },
      S: { kind: 'human', userId },
      W: { kind: 'auto_pass', userId: null },
    }
    this.db.transaction(() => {
      this.db.prepare('INSERT INTO practices VALUES (?, ?, ?)').run(id, count, Date.now())
      for (const s of SEATS)
        this.db.prepare('INSERT INTO practice_seats VALUES (?, ?, ?, ?)').run(id, s, seats[s].kind, seats[s].userId)
      for (let n = 1; n <= count; n++) {
        const d = dealBoard()
        const { lastInsertRowid } = this.db.prepare(`
          INSERT INTO boards (practice_id, number, dealer, vul, north, east, south, west)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, n, dealerOf(n), vulOf(n), d.N, d.E, d.S, d.W)
        const boardId = Number(lastInsertRowid)
        this.db.prepare('INSERT INTO analyses (board_id) VALUES (?)').run(boardId)
        this.playAutomaticSeats(boardId, dealerOf(n), seats, [])
      }
    })()
    return id
  }

  /** 不是這個練習的玩家一律回404，不透露練習是否存在 */
  private seatsFor(practiceId: string, userId: number): { seats: SeatKinds; mine: Seat; partnerId: number } {
    const rows = this.db.prepare('SELECT seat, kind, user_id AS userId FROM practice_seats WHERE practice_id = ?')
      .all(practiceId) as { seat: Seat; kind: string; userId: number | null }[]
    const mine = rows.find((r) => r.userId === userId)?.seat
    if (!mine) throw new AppError(404, '找不到這個練習')
    const seats = Object.fromEntries(rows.map((r) => [r.seat, r])) as unknown as SeatKinds
    return { seats, mine, partnerId: seats[PARTNER[mine]].userId! }
  }

  private username(id: number) {
    return (this.db.prepare('SELECT username FROM users WHERE id = ?').get(id) as { username: string }).username
  }

  private callsOf(boardId: number): Call[] {
    return this.db.prepare('SELECT call FROM calls WHERE board_id = ? ORDER BY idx').pluck().all(boardId) as Call[]
  }

  private board(practiceId: string, number: number): BoardRow {
    const row = this.db.prepare('SELECT * FROM boards WHERE practice_id = ? AND number = ?').get(practiceId, number)
    if (!row) throw new AppError(404, '找不到這副牌')
    return row as BoardRow
  }

  private append(boardId: number, dealer: Seat, calls: Call[], call: Call) {
    this.db.prepare('INSERT INTO calls VALUES (?, ?, ?, ?)').run(boardId, calls.length, seatAt(dealer, calls.length), call)
    calls.push(call)
  }

  private playAutomaticSeats(boardId: number, dealer: Seat, seats: SeatKinds, calls: Call[]) {
    while (!isAuctionOver(calls) && seats[seatAt(dealer, calls.length)].kind === 'auto_pass')
      this.append(boardId, dealer, calls, 'P')
    if (isAuctionOver(calls))
      this.db.prepare('UPDATE boards SET finished_at = ? WHERE id = ?').run(Date.now(), boardId)
  }

  private turns(practiceId: string, mine: Seat): Turn[] {
    const rows = this.db.prepare(`
      SELECT dealer, finished_at, (SELECT COUNT(*) FROM calls WHERE board_id = b.id) AS n
      FROM boards b WHERE practice_id = ? ORDER BY number`)
      .all(practiceId) as { dealer: Seat; finished_at: number | null; n: number }[]
    return rows.map((r) => (r.finished_at ? 'done' : seatAt(r.dealer, r.n) === mine ? 'mine' : 'theirs'))
  }

  list(userId: number): PracticeSummary[] {
    const ids = this.db.prepare(`
      SELECT p.id FROM practices p JOIN practice_seats s ON s.practice_id = p.id
      WHERE s.user_id = ? ORDER BY p.created_at DESC`).pluck().all(userId) as string[]
    return ids.map((id) => {
      const { partner, boards } = this.view(id, userId)
      const finished = boards.filter((t) => t === 'done').length
      const status: Turn = finished === boards.length ? 'done' : boards.includes('mine') ? 'mine' : 'theirs'
      return { id, partner, boards: boards.length, finished, status }
    })
  }

  view(id: string, userId: number): PracticeView {
    const { mine, partnerId } = this.seatsFor(id, userId)
    return { id, partner: this.username(partnerId), seat: mine, boards: this.turns(id, mine) }
  }

  /** 唯一會把牌送出去的地方。叫完前只有自己的牌，沒有其他三家的牌，也沒有計算狀態 */
  boardView(id: string, number: number, userId: number): BoardView {
    const { mine } = this.seatsFor(id, userId)
    const row = this.board(id, number)
    const calls = this.callsOf(row.id)
    const view: BoardView = {
      number: row.number,
      dealer: row.dealer,
      vul: row.vul,
      hand: row[HAND_COLUMN[mine]],
      calls,
      turn: isAuctionOver(calls) ? 'done' : seatAt(row.dealer, calls.length) === mine ? 'mine' : 'theirs',
    }
    if (view.turn !== 'done') return view
    const contract = contractOf(row.dealer, calls)
    return {
      ...view,
      result: { partnerHand: row[HAND_COLUMN[PARTNER[mine]]], contract, analysis: this.analysis(row, contract) },
    }
  }

  private analysis(row: BoardRow, contract: ReturnType<typeof contractOf>): Analysis {
    const a = this.db.prepare('SELECT status, trick_counts FROM analyses WHERE board_id = ?')
      .get(row.id) as { status: 'pending' | 'failed' | 'done'; trick_counts: string }
    if (a.status !== 'done') return { status: a.status }
    const all = rankContracts(JSON.parse(a.trick_counts), isVul(row.vul, 'N'))
    const yours = findAverage(all, contract)
    return { status: 'done', stars: starsFor(yours.average, all[0].average, config.starThresholds), yours, best: all[0], all }
  }

  /** index是玩家看到的叫品數，避免重複送出或畫面過期時叫錯 */
  call(id: string, number: number, userId: number, call: Call, index: number) {
    return this.db.transaction(() => {
      const { seats, mine, partnerId } = this.seatsFor(id, userId)
      const row = this.board(id, number)
      const calls = this.callsOf(row.id)
      if (isAuctionOver(calls)) throw new AppError(409, '這副牌已經叫完')
      if (index !== calls.length || seatAt(row.dealer, calls.length) !== mine)
        throw new AppError(409, '現在不是輪到你叫牌')
      if (!isLegalCall(calls, call)) throw new AppError(400, '這個叫品不合法')
      this.append(row.id, row.dealer, calls, call)
      this.playAutomaticSeats(row.id, row.dealer, seats, calls)
      return { partnerId, finished: isAuctionOver(calls) }
    })()
  }

  /** 該副叫完才回傳玩家，未叫完時計算完成也不通知，避免洩漏 */
  playersIfFinished(boardId: number): number[] {
    return this.db.prepare(`
      SELECT s.user_id FROM boards b JOIN practice_seats s ON s.practice_id = b.practice_id
      WHERE b.id = ? AND b.finished_at IS NOT NULL AND s.user_id IS NOT NULL`).pluck().all(boardId) as number[]
  }
}
