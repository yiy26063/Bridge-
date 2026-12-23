import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Analyzer } from '../server/analyzer'
import { buildApp } from '../server/app'
import { BenClient, type Bot, type Position } from '../server/ben'
import { openDb, type DB } from '../server/db'
import type { BoardView, Home, PracticeView } from '../shared/api'
import { SEATS, type Call } from '../shared/bridge'

let db: DB
let app: ReturnType<typeof buildApp>['app']
let bot: { bid: (p: Position, hand: string) => Promise<Call>; explain: (p: Position) => Promise<string> }
const wake = vi.fn()

const start = () => ({ app } = buildApp(db, wake, { bid: (p, h) => bot.bid(p, h), explain: (p) => bot.explain(p) } satisfies Bot, [1, 1, 1]))
beforeEach(() => {
  db = openDb(':memory:')
  wake.mockClear()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  bot = { bid: async () => 'P', explain: async () => ' -- ; 16- HCP' }
  start()
})
afterEach(async () => {
  await app.close()
  db.close()
  vi.restoreAllMocks()
})

async function login(username: string) {
  const res = await app.inject({ method: 'POST', url: '/api/register', payload: { username, password: 'correct horse' } })
  const cookies = { sid: res.cookies[0].value }
  const send = async (method: 'GET' | 'POST', url: string, payload?: object) => {
    const r = await app.inject({ method, url, cookies, payload })
    return { status: r.statusCode, text: r.body, json: r.json() }
  }
  return { id: res.json().id as number, send }
}
type Player = Awaited<ReturnType<typeof login>>
async function setup(boards = 1, opponents = 'compete') {
  const south = await login('南家')
  const north = await login('北家')
  await south.send('POST', `/api/friends/${north.id}`)
  await north.send('POST', `/api/friends/${south.id}/accept`)
  const res = await south.send('POST', '/api/practices', { friendId: north.id, boards, opponents })
  expect(res.status).toBe(200)
  return { south, north, id: res.json.id as string }
}
const board = async (p: Player, id: string, n = 1) => (await p.send('GET', `/api/practices/${id}/boards/${n}`)).json as BoardView
const bid = (p: Player, id: string, call: string, index: number, n = 1) => p.send('POST', `/api/practices/${id}/boards/${n}/calls`, { call, index })
const until = (check: () => Promise<void> | void) => vi.waitFor(check, { timeout: 3000, interval: 5 })
const hasCalls = (p: Player, id: string, calls: Call[], n = 1) => until(async () => expect((await board(p, id, n)).calls).toEqual(calls))

it('機器人只收到自己的牌、目前叫牌、發牌者與身價', async () => {
  const seen: [Position, string][] = []
  bot.bid = async (p, hand) => { seen.push([structuredClone(p), hand]); return p.calls.length === 1 ? '1S' : 'P' }
  const { south, north, id } = await setup()
  await bid(north, id, '1D', 0)
  await hasCalls(south, id, ['1D', '1S'])
  await bid(south, id, 'X', 2)
  await hasCalls(south, id, ['1D', '1S', 'X', 'P'])
  const hands = db.prepare('SELECT east, west FROM boards').get() as { east: string; west: string }
  expect(seen).toEqual([
    [{ seat: 'E', dealer: 'N', vul: 'none', calls: ['1D'] }, hands.east],
    [{ seat: 'W', dealer: 'N', vul: 'none', calls: ['1D', '1S', 'X'] }, hands.west],
  ])
})

it('不合法的叫品重試後仍不合法：進度保留並提示，恢復後可接續', async () => {
  const answers = ['1C', '9S', 'XX', '']
  let asked = 0
  bot.bid = async () => answers[asked++ % answers.length]
  const { south, north, id } = await setup()
  await bid(north, id, '1D', 0)
  await until(async () => expect((await board(south, id)).bot).toBe('failed'))
  expect(asked).toBe(4)
  expect((await board(south, id)).calls).toEqual(['1D'])
  bot.bid = async () => '1H'
  expect((await south.send('POST', `/api/practices/${id}/retry`)).status).toBe(200)
  await hasCalls(south, id, ['1D', '1H'])
  expect((await board(south, id)).bot).toBeUndefined()
})

it('偶爾失敗會自動重試，玩家不會察覺', async () => {
  let asked = 0
  bot.bid = async () => { if (++asked < 3) throw new Error('壞了'); return '1H' }
  const { south, north, id } = await setup()
  await bid(north, id, '1D', 0)
  await hasCalls(south, id, ['1D', '1H'])
})

it('BEN停止時叫牌進度保留，重新啟動伺服器後接續', async () => {
  bot.bid = async () => { throw new Error('停止') }
  // 第4副由西家發牌，一開始就輪到機器人
  const { south, id } = await setup(4)
  await until(async () => expect((await board(south, id, 4)).bot).toBe('failed'))
  expect((await board(south, id, 3)).turn).toBe('mine')
  bot.bid = async () => 'P'
  // 模擬重新啟動：同一個資料庫，新的程式
  const again = buildApp(db, wake, { bid: (p, h) => bot.bid(p, h), explain: (p) => bot.explain(p) }, [1])
  again.bots.resume()
  await until(() => expect(db.prepare('SELECT COUNT(*) FROM calls c JOIN boards b ON b.id = c.board_id WHERE b.number = 4').pluck().get()).toBe(1))
  await again.app.close()
})

it('叫完並取得東西每個叫品的說明後才排入計算，說明失敗可重試', async () => {
  const { south, north, id } = await setup()
  bot.explain = async () => { throw new Error('停止') }
  await bid(north, id, '1S', 0)
  await until(async () => expect((await board(south, id)).turn).toBe('mine'))
  await until(async () => expect((await board(south, id)).bot).toBe('failed'))
  await bid(south, id, 'P', 2)
  await until(async () => {
    const b = await board(south, id)
    expect([b.turn, b.bot]).toEqual(['done', 'failed'])
  })
  const b = await board(south, id)
  expect(b.calls).toEqual(['1S', 'P', 'P', 'P'])
  expect(b.result!.analysis).toEqual({ status: 'pending' })
  expect(db.prepare('SELECT COUNT(*) FROM analyses').pluck().get()).toBe(0)

  const asked: Call[][] = []
  bot.explain = async (p) => { asked.push(p.calls); return ' -- ; 16- HCP' }
  await south.send('POST', `/api/practices/${id}/retry`)
  await until(() => expect(db.prepare('SELECT COUNT(*) FROM analyses').pluck().get()).toBe(1))
  // 兩家的pass都要問
  expect(asked).toEqual([['1S', 'P'], ['1S', 'P', 'P', 'P']])
})

it('點機器人的叫品看中文說明，只有兩位玩家能看，自己人的叫品沒有說明', async () => {
  bot.bid = async (p) => (p.calls.length === 1 ? '1S' : 'P')
  bot.explain = async () => 'Bidable suit -- 5+!S; 8-17 HCP'
  const { south, north, id } = await setup()
  await bid(north, id, '1D', 0)
  await hasCalls(south, id, ['1D', '1S'])
  const url = `/api/practices/${id}/boards/1/calls`
  expect((await south.send('GET', `${url}/1`)).json).toEqual({ title: '可叫花色', lines: ['大牌點8到17點', '黑桃5張以上'] })
  for (const i of [-1, 0, 2, 99]) expect((await south.send('GET', `${url}/${i}`)).status).toBe(404)
  const eve = await login('eve')
  const missing = await eve.send('GET', '/api/practices/nope')
  for (const r of [await eve.send('GET', `${url}/1`), await eve.send('POST', `/api/practices/${id}/retry`)])
    expect([r.status, r.text]).toEqual([404, missing.text])
  expect((await app.inject(`${url}/1`)).statusCode).toBe(401)
  expect((await app.inject({ method: 'POST', url: `/api/practices/${id}/retry` })).statusCode).toBe(401)
})

it('叫完前，競叫的任何回應與日誌都沒有其他三家的牌或計算狀態', async () => {
  bot.bid = async (p) => (p.calls.length === 1 ? '1S' : 'P')
  const { south, north, id } = await setup(2)
  await bid(north, id, '1D', 0)
  await hasCalls(south, id, ['1D', '1S'])
  bot.bid = async () => { throw new Error('壞了') }
  await bid(south, id, '2C', 2)
  await until(async () => expect((await board(south, id)).bot).toBe('failed'))
  const hands = db.prepare('SELECT north AS N, east AS E, south AS S, west AS W FROM boards').all() as Record<string, string>[]
  for (const [p, own] of [[south, 'S'], [north, 'N']] as const) {
    const urls = ['/api/home', `/api/practices/${id}`, `/api/practices/${id}/boards/1`, `/api/practices/${id}/boards/2`, `/api/practices/${id}/boards/1/calls/1`]
    for (const url of urls) {
      const { text } = await p.send('GET', url)
      for (const h of hands) for (const seat of SEATS) if (seat !== own) expect(text).not.toContain(h[seat])
    }
    expect(Object.keys(await board(p, id)).sort()).toEqual(['bot', 'calls', 'dealer', 'hand', 'number', 'turn', 'vul'])
  }
  const logged = JSON.stringify(vi.mocked(console.error).mock.calls)
  expect(logged).toContain('機器人暫停')
  for (const h of hands) for (const seat of SEATS) expect(logged).not.toContain(h[seat])
})

it('競叫練習在首頁與練習資料標明，沒有設定機器人時不能建立', async () => {
  const { south, north, id } = await setup()
  expect(((await south.send('GET', '/api/home')).json as Home).practices[0].opponents).toBe('compete')
  expect(((await south.send('GET', `/api/practices/${id}`)).json as PracticeView).opponents).toBe('compete')
  const plain = buildApp(db, wake)
  const { cookies } = await plain.app.inject({ method: 'POST', url: '/api/login', payload: { username: '南家', password: 'correct horse' } })
  const create = (opponents?: string) => plain.app.inject({
    method: 'POST', url: '/api/practices', cookies: { sid: cookies[0].value }, payload: { friendId: north.id, boards: 1, opponents },
  })
  expect((await create('compete')).statusCode).toBe(503)
  expect((await create('robot')).statusCode).toBe(400)
  expect((await create()).statusCode).toBe(200)
  await plain.app.close()
})

it('對手pass模式完全不使用機器人', async () => {
  bot.bid = vi.fn(async () => '1S')
  bot.explain = vi.fn(async () => ' -- ')
  const { south, north, id } = await setup(1, 'pass')
  expect(db.prepare('SELECT COUNT(*) FROM analyses').pluck().get()).toBe(1)
  await bid(north, id, 'P', 0)
  expect((await bid(south, id, 'P', 2)).json.calls).toEqual(['P', 'P', 'P', 'P'])
  expect((await south.send('GET', `/api/practices/${id}/boards/1/calls/1`)).status).toBe(404)
  expect(bot.bid).not.toHaveBeenCalled()
  expect(bot.explain).not.toHaveBeenCalled()
})

it('從叫牌到結果：依條件抽樣、四家合約都算、放寬有標示', async () => {
  bot.bid = async (p) => (p.calls.length === 1 ? '1S' : 'P')
  // 東西合計至少42點，不可能成立，一定要放寬
  bot.explain = async () => ' -- 21+ HCP'
  const { south, north, id } = await setup()
  await bid(north, id, '1D', 0)
  await hasCalls(south, id, ['1D', '1S'])
  await bid(south, id, 'X', 2)
  await hasCalls(south, id, ['1D', '1S', 'X', 'P'])
  await bid(north, id, 'P', 4)
  await until(() => expect(wake).toHaveBeenCalled())
  await new Promise<void>((resolve) => {
    const analyzer = new Analyzer(db, {
      workers: 1, samples: 4, maxSampleTries: 200_000, chunkSize: 2, workerUrl: new URL('../dist/worker.mjs', import.meta.url),
      onDone: () => void analyzer.close().then(resolve),
    })
    analyzer.start()
  })
  const { contract, analysis } = (await board(south, id)).result!
  expect(contract).toEqual({ level: 1, strain: 'S', declarer: 'E', doubled: 1 })
  if (analysis.status !== 'done') throw new Error('沒有算完')
  expect(analysis.relaxed).toBe(true)
  expect(analysis.yours).toMatchObject({ contract: { level: 1, strain: 'S' }, doubled: 1 })
  expect(new Set(analysis.all.flatMap((e) => e.declarers))).toEqual(new Set(SEATS))
  // 仍然不送東西的牌
  const { east, west } = db.prepare('SELECT east, west FROM boards').get() as { east: string; west: string }
  const { text } = await south.send('GET', `/api/practices/${id}/boards/1`)
  expect(text.includes(east) || text.includes(west)).toBe(false)
})

it('BEN連線：參數與回應格式，各種錯誤都不透露牌', async () => {
  let reply: [number, string] = [200, '{"bid":"PASS"}']
  let url = ''
  const server: Server = createServer((req, res) => {
    url = req.url!
    if (reply[0]) res.writeHead(reply[0]).end(reply[1])
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const client = new BenClient(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, { timeoutMs: 100, concurrency: 2 })
  const position: Position = { seat: 'W', dealer: 'S', vul: 'both', calls: ['1D', 'X', 'XX', 'P', '1S', '2N'] }
  const hand = 'KQT95.K42.Q83.72'
  expect(await client.bid(position, hand)).toBe('P')
  expect(url).toBe(`/bid?seat=W&dealer=S&vul=All&ctx=1DDbRd--1S2N&hand=${hand}`)
  reply = [200, '{"explanation":" -- 5+!S"}']
  expect(await client.explain(position)).toBe(' -- 5+!S')
  expect(url).not.toContain('hand')
  for (const bad of [[500, 'x'], [200, 'not json'], [200, '{}'], [200, 'null'], [0, '']] as [number, string][]) {
    reply = bad
    const error = await client.bid(position, hand).then(() => '', (e: Error) => String(e.stack) + String(e.cause))
    expect(error).not.toBe('')
    expect(error).not.toContain(hand)
  }
  server.closeAllConnections()
  await new Promise((r) => server.close(r))
  await expect(client.bid(position, hand)).rejects.toThrow('連不上機器人服務或逾時')
})
