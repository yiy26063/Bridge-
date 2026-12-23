import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../server/app'
import { openDb, type DB } from '../server/db'
import type { BoardView, Home, PracticeView } from '../shared/api'
import { SEATS } from '../shared/bridge'
import { countKey, type TrickCounts } from '../shared/scoring'

let db: DB
let app: ReturnType<typeof buildApp>['app']
let onAnalysisDone: (id: number) => void

beforeEach(() => {
  db = openDb(':memory:')
  ;({ app, onAnalysisDone } = buildApp(db, () => {}))
})
afterEach(async () => {
  await app.close()
  db.close()
})

const PASSWORD = 'correct horse'
async function login(username: string) {
  const res = await app.inject({ method: 'POST', url: '/api/register', payload: { username, password: PASSWORD } })
  expect(res.statusCode).toBe(200)
  const cookies = { sid: res.cookies[0].value }
  const send = async (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) => {
    const r = await app.inject({ method, url, cookies, payload })
    return { status: r.statusCode, text: r.body, json: r.json() }
  }
  return { id: res.json().id as number, cookies, send }
}
type Player = Awaited<ReturnType<typeof login>>

async function befriend(a: Player, b: Player) {
  expect((await a.send('POST', `/api/friends/${b.id}`)).status).toBe(200)
  expect((await b.send('POST', `/api/friends/${a.id}/accept`)).status).toBe(200)
}
async function setup(boards?: number) {
  const south = await login('南家')
  const north = await login('北家')
  await befriend(south, north)
  const { id } = (await south.send('POST', '/api/practices', { friendId: north.id, boards })).json
  return { south, north, id: id as string }
}
const board = async (p: Player, id: string, n: number) => (await p.send('GET', `/api/practices/${id}/boards/${n}`)).json as BoardView
const bid = (p: Player, id: string, n: number, call: string, index: number) =>
  p.send('POST', `/api/practices/${id}/boards/${n}/calls`, { call, index })
function fakeAnalysis(boardId: number) {
  const counts: TrickCounts = {}
  for (const s of ['C', 'D', 'H', 'S', 'N'] as const)
    for (const d of ['N', 'S'] as const) counts[countKey(s, d)] = Array(14).fill(0).with(s === 'S' ? 10 : 6, 200)
  db.prepare("UPDATE analyses SET status = 'done', trick_counts = ? WHERE board_id = ?").run(JSON.stringify(counts), boardId)
}

describe('帳號', () => {
  it('密碼用argon2雜湊，資料庫不存密碼與session原文', async () => {
    const { cookies } = await login('alice')
    const { password_hash } = db.prepare('SELECT password_hash FROM users').get() as { password_hash: string }
    expect(password_hash).toMatch(/^\$argon2id\$/)
    expect(JSON.stringify(db.prepare('SELECT * FROM sessions').all())).not.toContain(cookies.sid)
  })

  it('帳號名稱不分大小寫，不可重複', async () => {
    await login('Alice')
    const res = await app.inject({ method: 'POST', url: '/api/register', payload: { username: 'aLICE', password: PASSWORD } })
    expect(res.statusCode).toBe(409)
  })

  it('登入限流，同時送出也擋得住，被擋時正確密碼也無效', async () => {
    await login('alice')
    const attempt = (password: string) => app.inject({ method: 'POST', url: '/api/login', payload: { username: 'alice', password } })
    expect((await attempt(PASSWORD)).statusCode).toBe(200)
    const codes = (await Promise.all(Array.from({ length: 12 }, () => attempt('wrong-password')))).map((r) => r.statusCode)
    expect(codes.filter((c) => c === 401)).toHaveLength(5)
    expect(codes.filter((c) => c === 429)).toHaveLength(7)
    expect((await attempt(PASSWORD)).statusCode).toBe(429)
  })

  it('登出後session失效', async () => {
    const a = await login('alice')
    expect((await a.send('GET', '/api/me')).status).toBe(200)
    await a.send('POST', '/api/logout')
    expect((await a.send('GET', '/api/me')).status).toBe(401)
  })
})

describe('好友', () => {
  it('搜尋、邀請、接受、移除', async () => {
    const [a, b] = [await login('alice'), await login('bobby')]
    expect((await a.send('GET', '/api/users?q=BOB')).json).toEqual([{ id: b.id, username: 'bobby', relation: 'none' }])
    expect((await a.send('GET', '/api/users?q=%25')).json).toEqual([])
    await a.send('POST', `/api/friends/${b.id}`)
    expect((await a.send('POST', `/api/friends/${b.id}`)).status).toBe(409)
    // 邀請的人不能自己接受，接受前也不能開始練習
    expect((await a.send('POST', `/api/friends/${b.id}/accept`)).status).toBe(404)
    expect((await a.send('POST', '/api/practices', { friendId: b.id })).status).toBe(403)
    expect(((await b.send('GET', '/api/home')).json as Home).incoming).toHaveLength(1)
    await b.send('POST', `/api/friends/${a.id}/accept`)
    expect(((await a.send('GET', '/api/home')).json as Home).friends[0].username).toBe('bobby')
    await b.send('DELETE', `/api/friends/${a.id}`)
    expect(((await a.send('GET', '/api/home')).json as Home).friends).toHaveLength(0)
    expect((await a.send('POST', '/api/practices', { friendId: b.id })).status).toBe(403)
  })
})

describe('練習', () => {
  it('預設8副，首頁分成輪到我與等待對方', async () => {
    const { south, north, id } = await setup()
    expect(((await south.send('GET', `/api/practices/${id}`)).json as PracticeView).boards)
      .toEqual(['theirs', 'mine', 'mine', 'theirs', 'theirs', 'mine', 'mine', 'theirs'])
    for (const [n, i] of [[2, 1], [3, 0], [6, 1], [7, 0]]) expect((await bid(south, id, n, '1C', i)).status).toBe(200)
    expect(((await south.send('GET', '/api/home')).json as Home).practices[0].status).toBe('theirs')
    expect(((await north.send('GET', '/api/home')).json as Home).practices[0].status).toBe('mine')
  })

  it('伺服器擋下不合法、搶叫、重複送出的叫品，東西自動pass', async () => {
    const { south, north, id } = await setup(1)
    expect((await bid(south, id, 1, '1C', 0)).status).toBe(409)
    expect((await bid(north, id, 1, 'X', 0)).status).toBe(400)
    const after = await bid(north, id, 1, '1S', 0)
    expect(after.json.calls).toEqual(['1S', 'P'])
    expect((await bid(north, id, 1, '1S', 0)).status).toBe(409)
    expect((await bid(south, id, 1, '1H', 2)).status).toBe(400)
    expect((await bid(south, id, 1, '4S', 2)).json.calls).toEqual(['1S', 'P', '4S', 'P'])
    const end = (await bid(north, id, 1, 'P', 4)).json as BoardView
    expect(end.turn).toBe('done')
    expect(end.result!.contract).toEqual({ level: 4, strain: 'S', declarer: 'N' })
    expect((await bid(south, id, 1, '5S', 6)).status).toBe(409)
    expect(db.prepare("SELECT group_concat(seat || call, ' ') FROM calls").pluck().get()).toBe('N1S EP S4S WP NP EP')
  })

  it('四家都pass，合約平均是0分', async () => {
    const { south, north, id } = await setup(1)
    fakeAnalysis(1)
    await bid(north, id, 1, 'P', 0)
    const end = (await bid(south, id, 1, 'P', 2)).json as BoardView
    expect(end.result!.contract).toBeNull()
    expect(end.result!.analysis).toMatchObject({ status: 'done', yours: { average: 0 }, best: { average: 420 }, stars: 0.5 })
  })

  it('叫完前，任何回應都沒有其他三家的牌或計算結果', async () => {
    const { south, north, id } = await setup(4)
    for (let i = 1; i <= 4; i++) fakeAnalysis(i)
    const hands = db.prepare('SELECT number, north AS N, east AS E, south AS S, west AS W FROM boards').all() as ({ number: number } & Record<string, string>)[]
    const check = (text: string, own: string, revealed = 0) => {
      for (const h of hands) for (const seat of SEATS) {
        if (seat === own || (h.number === revealed && seat !== 'E' && seat !== 'W')) continue
        expect(text).not.toContain(h[seat])
      }
    }
    const sweep = async (revealed = 0) => {
      for (const [p, own] of [[south, 'S'], [north, 'N']] as const) {
        for (const url of ['/api/me', '/api/home', '/api/users?q=家', `/api/practices/${id}`]) check((await p.send('GET', url)).text, own)
        for (let n = 1; n <= 4; n++) {
          const r = await p.send('GET', `/api/practices/${id}/boards/${n}`)
          check(r.text, own, revealed)
          if (n !== revealed) {
            expect(Object.keys(r.json).sort()).toEqual(['calls', 'dealer', 'hand', 'number', 'turn', 'vul'])
            expect(r.json.hand).toBe(hands[n - 1][own])
          }
        }
      }
    }
    await sweep()
    check((await bid(north, id, 1, '1S', 0)).text, 'N')
    check((await bid(south, id, 1, '9S', 2)).text, 'S')
    check((await bid(south, id, 1, '4S', 2)).text, 'S')
    await sweep()
    await bid(north, id, 1, 'P', 4)
    // 第1副叫完只公開搭檔的牌，其他副與東西的牌仍不送出
    await sweep(1)
    expect((await board(south, id, 1)).result!.partnerHand).toBe(hands[0].N)
  })

  it('只有兩位玩家能看到練習，其他人與不存在的練習回應相同', async () => {
    const { south, id } = await setup(1)
    const eve = await login('eve')
    await befriend(eve, south)
    const missing = await eve.send('GET', '/api/practices/nope')
    for (const r of [
      await eve.send('GET', `/api/practices/${id}`),
      await eve.send('GET', `/api/practices/${id}/boards/1`),
      await bid(eve, id, 1, '1C', 0),
    ]) expect([r.status, r.text]).toEqual([404, missing.text])
    expect(((await eve.send('GET', '/api/home')).json as Home).practices).toEqual([])
    for (const url of ['/api/home', `/api/practices/${id}`, `/api/practices/${id}/boards/1`, '/api/events'])
      expect((await app.inject(url)).statusCode).toBe(401)
  })

  it('移除好友後仍可叫完原本的練習', async () => {
    const { south, north, id } = await setup(1)
    await south.send('DELETE', `/api/friends/${north.id}`)
    expect((await bid(north, id, 1, '1C', 0)).status).toBe(200)
  })

  it('即時通知：對方叫牌會通知，未叫完的牌算完不通知', async () => {
    const { south, north, id } = await setup(1)
    await app.listen({ port: 0, host: '127.0.0.1' })
    const res = await fetch(`http://127.0.0.1:${(app.server.address() as AddressInfo).port}/api/events`, {
      headers: { cookie: `sid=${south.cookies.sid}` },
    })
    let text = ''
    const reading = (async () => { for await (const c of res.body!) text += new TextDecoder().decode(c) })().catch(() => {})
    const events = async () => { await new Promise((r) => setTimeout(r, 80)); return text.split('data: update').length - 1 }
    onAnalysisDone(1)
    expect(await events()).toBe(0)
    await bid(north, id, 1, 'P', 0)
    expect(await events()).toBe(1)
    await bid(south, id, 1, 'P', 2)
    expect(await events()).toBe(2)
    onAnalysisDone(1)
    expect(await events()).toBe(3)
    expect(text.replaceAll('data: update', '').replaceAll(': ok', '').trim()).toBe('')
    await app.close()
    await reading
  })
})
