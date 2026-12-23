import { randomBytes } from 'node:crypto'
import { config } from '../config'
import type { Analysis, BoardView, Opponents, PracticeSummary, PracticeView, Turn } from '../shared/api'
import {
  contractOf, dealerOf, isAuctionOver, isLegalCall, isVul, SEATS, seatAt, vulOf,
  type Call, type Contract, type Seat, type Vul,
} from '../shared/bridge'
import { compareCompetitive, findAverage, rankContracts, starsFor } from '../shared/scoring'
import type { Position } from './ben'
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
const isCompetitive = (seats: SeatKinds) => seats.E.kind === 'ben'
const PARTNER: Record<Seat, Seat> = { N: 'S', S: 'N', E: 'W', W: 'E' }

export class Practices {
  constructor(private db: DB) {}

  create(userId: number, partnerId: number, count: number, opponents: Opponents): string {
    const robot = opponents === 'compete' ? 'ben' : 'auto_pass'
    const id = randomBytes(9).toString('base64url')
    const seats: SeatKinds = {
      N: { kind: 'human', userId: partnerId },
      E: { kind: robot, userId: null },
      S: { kind: 'human', userId },
      W: { kind: robot, userId: null },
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
        // 競叫的牌要叫完才知道抽樣條件，到時才排入計算
        if (opponents === 'pass') this.db.prepare('INSERT INTO analyses (board_id) VALUES (?)').run(boardId)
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
    this.finishIfOver(boardId, calls)
  }

  private finishIfOver(boardId: number, calls: Call[]) {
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
      const { partner, boards, opponents } = this.view(id, userId)
      const finished = boards.filter((t) => t === 'done').length
      const status: Turn = finished === boards.length ? 'done' : boards.includes('mine') ? 'mine' : 'theirs'
      return { id, partner, boards: boards.length, finished, status, opponents }
    })
  }

  view(id: string, userId: number): PracticeView {
    const { seats, mine, partnerId } = this.seatsFor(id, userId)
    return {
      id, partner: this.username(partnerId), seat: mine, boards: this.turns(id, mine),
      opponents: isCompetitive(seats) ? 'compete' : 'pass',
    }
  }

  /** 唯一會把牌送出去的地方。叫完前只有自己的牌，沒有其他三家的牌，也沒有計算狀態 */
  boardView(id: string, number: number, userId: number, botFailed: (boardId: number) => boolean = () => false): BoardView {
    const { seats, mine } = this.seatsFor(id, userId)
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
    if (botFailed(row.id)) view.bot = 'failed'
    else if (view.turn === 'theirs' && seats[seatAt(row.dealer, calls.length)].kind === 'ben') view.bot = 'thinking'
    if (view.turn !== 'done') return view
    const contract = contractOf(row.dealer, calls)
    return {
      ...view,
      result: { partnerHand: row[HAND_COLUMN[PARTNER[mine]]], contract, analysis: this.analysis(row, contract, isCompetitive(seats)) },
    }
  }

  private analysis(row: BoardRow, contract: Contract | null, competitive: boolean): Analysis {
    const a = this.db.prepare('SELECT status, trick_counts FROM analyses WHERE board_id = ?')
      .get(row.id) as { status: 'pending' | 'failed' | 'done'; trick_counts: string } | undefined
    if (a?.status !== 'done') return { status: a?.status ?? 'pending' }
    const counts = JSON.parse(a.trick_counts)
    if (competitive) {
      const { all, best, yours } = compareCompetitive(counts, row.vul, row.dealer, contract)
      const sampling = this.db.prepare('SELECT relaxed_hcp, relaxed_length FROM samplings WHERE board_id = ?')
        .get(row.id) as { relaxed_hcp: number; relaxed_length: number } | undefined
      return {
        // 對手叫錯時實際合約可能比最佳合約好，算滿分
        status: 'done', stars: starsFor(Math.min(yours.average, best.average), best.average, config.starThresholds),
        yours, best, all, relaxed: !!sampling && sampling.relaxed_hcp + sampling.relaxed_length > 0,
      }
    }
    const all = rankContracts(counts, isVul(row.vul, 'N'))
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
      return { partnerId, finished: isAuctionOver(calls), botBoard: isCompetitive(seats) ? row.id : undefined }
    })()
  }

  /** 該副叫完才回傳玩家，未叫完時計算完成也不通知，避免洩漏 */
  playersIfFinished(boardId: number): number[] {
    return this.db.prepare(`
      SELECT s.user_id FROM boards b JOIN practice_seats s ON s.practice_id = b.practice_id
      WHERE b.id = ? AND b.finished_at IS NOT NULL AND s.user_id IS NOT NULL`).pluck().all(boardId) as number[]
  }

  /** 這副牌的所有玩家，不論叫完與否。只能用來通知叫牌進度，不可用在計算完成 */
  playersOf(boardId: number): number[] {
    return this.db.prepare(`
      SELECT s.user_id FROM boards b JOIN practice_seats s ON s.practice_id = b.practice_id
      WHERE b.id = ? AND s.user_id IS NOT NULL`).pluck().all(boardId) as number[]
  }

  // 以下給機器人使用，不回傳給瀏覽器

  private botBoard(boardId: number) {
    const row = this.db.prepare('SELECT * FROM boards WHERE id = ?').get(boardId) as BoardRow & { practice_id: string }
    const kinds = Object.fromEntries(this.db.prepare('SELECT seat, kind FROM practice_seats WHERE practice_id = ?')
      .raw().all(row.practice_id) as [Seat, string][]) as Record<Seat, string>
    return { row, kinds, calls: this.callsOf(boardId) }
  }

  botBoardsOf(practiceId: string, userId: number): number[] {
    if (!isCompetitive(this.seatsFor(practiceId, userId).seats)) return []
    return this.db.prepare('SELECT id FROM boards WHERE practice_id = ? ORDER BY number').pluck().all(practiceId) as number[]
  }

  /** 競叫練習中，還沒排入計算的牌都算沒做完 */
  unfinishedBotBoards(): number[] {
    return this.db.prepare(`
      SELECT b.id FROM boards b JOIN practice_seats s ON s.practice_id = b.practice_id AND s.seat = 'E' AND s.kind = 'ben'
      WHERE NOT EXISTS (SELECT 1 FROM analyses a WHERE a.board_id = b.id) ORDER BY b.id`).pluck().all() as number[]
  }

  /** 輪到機器人時回傳它該知道的事：自己的牌、叫牌、發牌者與身價 */
  nextBotTurn(boardId: number): (Position & { hand: string }) | undefined {
    const { row, kinds, calls } = this.botBoard(boardId)
    if (isAuctionOver(calls)) return
    const seat = seatAt(row.dealer, calls.length)
    if (kinds[seat] === 'ben') return { seat, dealer: row.dealer, vul: row.vul, calls, hand: row[HAND_COLUMN[seat]] }
  }

  botCall(boardId: number, index: number, call: Call) {
    this.db.transaction(() => {
      const { row, calls } = this.botBoard(boardId)
      if (calls.length !== index || !isLegalCall(calls, call)) throw new Error('叫牌進度已改變')
      this.append(boardId, row.dealer, calls, call)
      this.finishIfOver(boardId, calls)
    })()
  }

  /** 第index個叫品剛叫出時的狀況，用來問它的意思 */
  positionAt(boardId: number, index: number): Position {
    const { row, calls } = this.botBoard(boardId)
    return { seat: seatAt(row.dealer, index), dealer: row.dealer, vul: row.vul, calls: calls.slice(0, index + 1) }
  }

  meaningOf(boardId: number, index: number): string | undefined {
    return this.db.prepare('SELECT raw FROM call_meanings WHERE board_id = ? AND idx = ?').pluck().get(boardId, index) as string | undefined
  }

  saveMeaning(boardId: number, index: number, raw: string) {
    this.db.prepare('INSERT INTO call_meanings VALUES (?, ?, ?) ON CONFLICT DO NOTHING').run(boardId, index, raw)
  }

  /** 還沒有說明的機器人叫品，pass也要有 */
  missingMeaning(boardId: number): number | undefined {
    return this.db.prepare(`
      SELECT c.idx FROM calls c WHERE c.board_id = ? AND c.seat IN ('E', 'W')
      AND NOT EXISTS (SELECT 1 FROM call_meanings m WHERE m.board_id = c.board_id AND m.idx = c.idx)
      ORDER BY c.idx`).pluck().get(boardId) as number | undefined
  }

  botHasWork(boardId: number): boolean {
    return this.nextBotTurn(boardId) !== undefined || this.missingMeaning(boardId) !== undefined
  }

  /** 叫完後排入計算，已排過則回傳false */
  queueAnalysis(boardId: number): boolean {
    return this.db.prepare(`
      INSERT INTO analyses (board_id) SELECT id FROM boards WHERE id = ? AND finished_at IS NOT NULL
      ON CONFLICT DO NOTHING`).run(boardId).changes > 0
  }

  /** 玩家點叫品：確認有權限，而且那是機器人的叫品 */
  botCallBoard(practiceId: string, number: number, userId: number, index: number): number {
    const { seats } = this.seatsFor(practiceId, userId)
    const row = this.board(practiceId, number)
    if (index < 0 || index >= this.callsOf(row.id).length || seats[seatAt(row.dealer, index)].kind !== 'ben')
      throw new AppError(404, '這個叫品沒有說明')
    return row.id
  }
}
