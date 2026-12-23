import { createHash, randomBytes } from 'node:crypto'
import type { ServerResponse } from 'node:http'
import cookie from '@fastify/cookie'
import argon2 from 'argon2'
import Fastify, { type FastifyRequest } from 'fastify'
import { config } from '../config'
import type { Home, Opponents, SearchResult, User } from '../shared/api'
import { describeMeaning } from '../shared/meaning'
import type { Bot } from './ben'
import { Bots } from './bots'
import type { DB } from './db'
import { Limiter } from './limiter'
import { AppError, Practices } from './practices'

const COOKIE = 'sid'
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
const nameKey = (s: string) => s.normalize('NFKC').toLowerCase()

const credentials = {
  body: {
    type: 'object', required: ['username', 'password'],
    properties: { username: { type: 'string', maxLength: 60 }, password: { type: 'string', maxLength: 128 } },
  },
} as const
const idParam = { params: { type: 'object', properties: { id: { type: 'integer' } } } } as const

declare module 'fastify' {
  interface FastifyRequest { user: User }
}

export function buildApp(db: DB, wakeAnalyzer: () => void, bot?: Bot, retryDelaysMs = config.ben.retryDelaysMs) {
  const app = Fastify({ trustProxy: config.trustProxy, bodyLimit: 16 * 1024 })
  const practices = new Practices(db)
  const streams = new Map<number, Set<ServerResponse>>()
  const limits = config.loginLimits
  const loginIp = new Limiter(limits.perIp)
  const failIpName = new Limiter(limits.failuresPerIpAndName)
  const failName = new Limiter(limits.failuresPerName)
  const registerIp = new Limiter(limits.registerPerIp)
  // 帳號不存在時也驗證一次，讓回應時間看不出差別
  const dummyHash = argon2.hash(randomBytes(16).toString('hex'))

  /** 只通知有變動，內容由瀏覽器重新讀取，所以事件本身不會洩漏資料 */
  const notify = (...userIds: number[]) => {
    for (const id of userIds) for (const res of streams.get(id) ?? []) res.write('data: update\n\n')
  }

  const bots = new Bots(practices, bot, {
    retryDelaysMs,
    onChange: (boardId) => notify(...practices.playersOf(boardId)),
    onReady: wakeAnalyzer,
  })
  const boardView = (id: string, n: number, userId: number) => practices.boardView(id, n, userId, (b) => bots.hasFailed(b))

  app.register(cookie)
  app.decorateRequest('user', null as unknown as User)
  app.setErrorHandler((err: Error & { statusCode?: number; validation?: unknown }, _req, reply) => {
    const status = err.statusCode ?? 500
    if (status >= 500) console.error(err)
    const message = err instanceof AppError ? err.message : status >= 500 ? '伺服器發生錯誤' : '輸入的資料不正確'
    reply.code(status).send({ error: message })
  })
  app.addHook('onSend', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('Referrer-Policy', 'same-origin')
    reply.header('Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'")
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store')
  })

  const sessionUser = (req: FastifyRequest) => {
    const token = req.cookies[COOKIE]
    return token && (db.prepare(`
      SELECT u.id, u.username FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ?`).get(sha256(token), Date.now()) as User | undefined)
  }
  const startSession = (userId: number) => {
    const token = randomBytes(32).toString('base64url')
    const maxAge = config.sessionDays * 86400
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now())
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(sha256(token), userId, Date.now() + maxAge * 1000)
    return [COOKIE, token, { path: '/', httpOnly: true, sameSite: 'strict', secure: config.secureCookie, maxAge }] as const
  }

  app.post<{ Body: { username: string; password: string } }>('/api/register', { schema: credentials }, async (req, reply) => {
    const username = req.body.username.normalize('NFKC').trim()
    if (!/^[\p{L}\p{N}_-]{2,20}$/u.test(username))
      throw new AppError(400, '帳號名稱需為2到20個文字、數字、底線或連字號')
    if (req.body.password.length < 8) throw new AppError(400, '密碼至少8個字元')
    if (registerIp.blocked(req.ip)) throw new AppError(429, '註冊太頻繁，請稍後再試')
    registerIp.add(req.ip)
    const hash = await argon2.hash(req.body.password)
    const result = db.prepare(`
      INSERT INTO users (username, username_key, password_hash, created_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (username_key) DO NOTHING`).run(username, nameKey(username), hash, Date.now())
    if (!result.changes) throw new AppError(409, '這個帳號名稱已經有人使用')
    const id = Number(result.lastInsertRowid)
    reply.setCookie(...startSession(id))
    return { id, username }
  })

  app.post<{ Body: { username: string; password: string } }>('/api/login', { schema: credentials }, async (req, reply) => {
    const key = nameKey(req.body.username.trim())
    const pair = `${req.ip} ${key}`
    if (loginIp.blocked(req.ip) || failIpName.blocked(pair) || failName.blocked(key))
      throw new AppError(429, '嘗試太多次，請稍後再試')
    // 驗證前先計數，同時送出大量請求也擋得住
    loginIp.add(req.ip)
    failIpName.add(pair)
    failName.add(key)
    const user = db.prepare('SELECT id, username, password_hash FROM users WHERE username_key = ?')
      .get(key) as (User & { password_hash: string }) | undefined
    const ok = await argon2.verify(user?.password_hash ?? (await dummyHash), req.body.password)
    if (!user || !ok) throw new AppError(401, '帳號名稱或密碼不正確')
    failIpName.clear(pair)
    failName.clear(key)
    reply.setCookie(...startSession(user.id))
    return { id: user.id, username: user.username }
  })

  app.register(async (api) => {
    api.addHook('onRequest', async (req) => {
      const user = sessionUser(req)
      if (!user) throw new AppError(401, '請先登入')
      req.user = user
    })

    api.get('/api/me', async (req) => req.user)

    api.post('/api/logout', async (req, reply) => {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(req.cookies[COOKIE]!))
      reply.clearCookie(COOKIE, { path: '/' })
      return {}
    })

    api.get('/api/home', async (req): Promise<Home> => {
      const me = req.user.id
      const friends = db.prepare(`
        SELECT u.id, u.username FROM friendships f
        JOIN users u ON u.id = CASE WHEN f.requester_id = :me THEN f.addressee_id ELSE f.requester_id END
        WHERE f.accepted = 1 AND :me IN (f.requester_id, f.addressee_id) ORDER BY u.username_key`).all({ me }) as User[]
      const incoming = db.prepare(`
        SELECT u.id, u.username FROM friendships f JOIN users u ON u.id = f.requester_id
        WHERE f.accepted = 0 AND f.addressee_id = ? ORDER BY f.rowid`).all(me) as User[]
      return { friends, incoming, practices: practices.list(me) }
    })

    api.get<{ Querystring: { q: string } }>('/api/users', {
      schema: { querystring: { type: 'object', required: ['q'], properties: { q: { type: 'string', minLength: 1, maxLength: 60 } } } },
    }, async (req): Promise<SearchResult[]> => {
      const pattern = `%${nameKey(req.query.q.trim()).replace(/[\\%_]/g, '\\$&')}%`
      return db.prepare(`
        SELECT u.id, u.username, CASE
          WHEN f.accepted IS NULL THEN 'none' WHEN f.accepted = 1 THEN 'friend'
          WHEN f.requester_id = :me THEN 'outgoing' ELSE 'incoming' END AS relation
        FROM users u LEFT JOIN friendships f
          ON (f.requester_id = :me AND f.addressee_id = u.id) OR (f.addressee_id = :me AND f.requester_id = u.id)
        WHERE u.id <> :me AND u.username_key LIKE :pattern ESCAPE '\\'
        ORDER BY length(u.username_key), u.username_key LIMIT 20`).all({ me: req.user.id, pattern }) as SearchResult[]
    })

    api.post<{ Params: { id: number } }>('/api/friends/:id', { schema: idParam }, async (req) => {
      const other = req.params.id
      if (other === req.user.id) throw new AppError(400, '不能加自己為好友')
      if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(other)) throw new AppError(404, '找不到這個帳號')
      const { changes } = db.prepare('INSERT INTO friendships (requester_id, addressee_id) VALUES (?, ?) ON CONFLICT DO NOTHING')
        .run(req.user.id, other)
      if (!changes) throw new AppError(409, '已經是好友或已有邀請')
      notify(other)
      return {}
    })

    api.post<{ Params: { id: number } }>('/api/friends/:id/accept', { schema: idParam }, async (req) => {
      const { changes } = db.prepare('UPDATE friendships SET accepted = 1 WHERE requester_id = ? AND addressee_id = ? AND accepted = 0')
        .run(req.params.id, req.user.id)
      if (!changes) throw new AppError(404, '找不到這個邀請')
      notify(req.params.id, req.user.id)
      return {}
    })

    api.delete<{ Params: { id: number } }>('/api/friends/:id', { schema: idParam }, async (req) => {
      db.prepare(`DELETE FROM friendships WHERE accepted = 1 AND
        ((requester_id = :me AND addressee_id = :other) OR (requester_id = :other AND addressee_id = :me))`)
        .run({ me: req.user.id, other: req.params.id })
      notify(req.params.id, req.user.id)
      return {}
    })

    api.post<{ Body: { friendId: number; boards?: number; opponents?: Opponents } }>('/api/practices', {
      schema: {
        body: {
          type: 'object', required: ['friendId'],
          properties: {
            friendId: { type: 'integer' },
            boards: { type: 'integer', minimum: 1, maximum: config.maxBoards, default: config.defaultBoards },
            opponents: { type: 'string', enum: ['pass', 'compete'], default: 'pass' },
          },
        },
      },
    }, async (req) => {
      const { friendId, boards, opponents } = req.body
      const friend = db.prepare(`SELECT 1 FROM friendships WHERE accepted = 1 AND
        ((requester_id = :me AND addressee_id = :other) OR (requester_id = :other AND addressee_id = :me))`)
        .get({ me: req.user.id, other: friendId })
      if (!friend) throw new AppError(403, '只能和好友開始練習')
      if (opponents === 'compete' && !bots.available) throw new AppError(503, '這個網站沒有設定競叫機器人，請選「對手pass」')
      const id = practices.create(req.user.id, friendId, boards!, opponents!)
      for (const board of practices.botBoardsOf(id, req.user.id)) bots.kick(board)
      wakeAnalyzer()
      notify(friendId, req.user.id)
      return { id }
    })

    api.get<{ Params: { id: string } }>('/api/practices/:id', async (req) => practices.view(req.params.id, req.user.id))

    const boardParams = { type: 'object', properties: { n: { type: 'integer' } } } as const
    api.get<{ Params: { id: string; n: number } }>('/api/practices/:id/boards/:n', { schema: { params: boardParams } },
      async (req) => boardView(req.params.id, req.params.n, req.user.id))

    api.post<{ Params: { id: string; n: number }; Body: { call: string; index: number } }>('/api/practices/:id/boards/:n/calls', {
      schema: {
        params: boardParams,
        body: {
          type: 'object', required: ['call', 'index'],
          properties: { call: { type: 'string', maxLength: 2 }, index: { type: 'integer' } },
        },
      },
    }, async (req) => {
      const { id, n } = req.params
      const { partnerId, finished, botBoard } = practices.call(id, n, req.user.id, req.body.call, req.body.index)
      if (botBoard !== undefined) bots.kick(botBoard)
      else if (finished) wakeAnalyzer()
      notify(partnerId, req.user.id)
      return boardView(id, n, req.user.id)
    })

    api.get<{ Params: { id: string; n: number; index: number } }>('/api/practices/:id/boards/:n/calls/:index', {
      schema: { params: { type: 'object', properties: { n: { type: 'integer' }, index: { type: 'integer' } } } },
    }, async (req) => {
      const { id, n, index } = req.params
      const board = practices.botCallBoard(id, n, req.user.id, index)
      const raw = await bots.meaning(board, index).catch(() => {
        throw new AppError(503, '機器人暫時沒有回應，請稍後再試')
      })
      return describeMeaning(raw)
    })

    /** 機器人停下後由玩家要求再試，同一個練習停下的牌一起重試 */
    api.post<{ Params: { id: string } }>('/api/practices/:id/retry', async (req) => {
      for (const board of practices.botBoardsOf(req.params.id, req.user.id)) if (bots.hasFailed(board)) bots.kick(board)
      return {}
    })

    api.get('/api/events', (req, reply) => {
      reply.hijack()
      const res = reply.raw
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' })
      res.write(': ok\n\n')
      const mine = streams.get(req.user.id) ?? new Set()
      streams.set(req.user.id, mine.add(res))
      const beat = setInterval(() => res.write(': beat\n\n'), 25_000)
      req.raw.on('close', () => {
        clearInterval(beat)
        mine.delete(res)
        if (!mine.size) streams.delete(req.user.id)
      })
    })
  })

  app.addHook('preClose', async () => {
    bots.stop()
    for (const set of streams.values()) for (const res of set) res.end()
  })

  return { app, bots, onAnalysisDone: (boardId: number) => notify(...practices.playersIfFinished(boardId)) }
}
