import { useState, type FormEvent } from 'react'
import type { Home, Opponents, PracticeSummary, SearchResult, User } from '../shared/api'
import { api, useLive } from './api'
import { Back } from './ui'

const RELATION = { friend: '已是好友', outgoing: '已送出邀請', incoming: '對方已邀請你' }

export function HomePage({ user }: { user: User }) {
  const { data, error, reload } = useLive<Home>('/home')
  const [failure, setFailure] = useState('')
  const run = async (method: 'POST' | 'DELETE', path: string) => {
    setFailure('')
    try {
      await api(method, path)
      reload()
    } catch (e) {
      setFailure((e as Error).message)
    }
  }
  const by = (s: PracticeSummary['status']) => data?.practices.filter((p) => p.status === s) ?? []
  return (
    <main className="home">
      <header className="top">
        <img src="/icon.svg" alt="" width="32" height="32" />
        <h1>搭橋</h1>
        <span className="muted who">{user.username}</span>
        <button className="quiet" onClick={() => api('POST', '/logout').finally(() => window.dispatchEvent(new Event('signed-out')))}>登出</button>
      </header>
      {(failure || error) && <p className="error" role="alert">{failure || error}</p>}
      {data && (
        <>
          <Practices title="輪到我" list={by('mine')} empty="目前沒有輪到你的牌" />
          <Practices title="等待對方" list={by('theirs')} empty="沒有等待中的練習" />
          {by('done').length > 0 && <Practices title="已完成" list={by('done')} />}
          <section>
            <h2>好友</h2>
            {data.incoming.map((f) => (
              <div className="row" key={f.id}>
                <span className="name">{f.username}<small className="muted">想加你為好友</small></span>
                <button className="primary" onClick={() => run('POST', `/friends/${f.id}/accept`)}>接受</button>
              </div>
            ))}
            {data.friends.map((f) => (
              <div className="row" key={f.id}>
                <span className="name">{f.username}</span>
                <button className="quiet" onClick={() => confirm(`要移除好友${f.username}嗎？`) && run('DELETE', `/friends/${f.id}`)}>移除</button>
                <a className="button" href={`#/new/${f.id}`}>開始練習</a>
              </div>
            ))}
            {!data.friends.length && !data.incoming.length && <p className="muted">還沒有好友，從下方搜尋帳號名稱</p>}
            <Search invite={(id) => run('POST', `/friends/${id}`)} />
          </section>
        </>
      )}
    </main>
  )
}

function Practices({ title, list, empty }: { title: string; list: PracticeSummary[]; empty?: string }) {
  return (
    <section>
      <h2>{title}{list.length > 0 && <span className="count">{list.length}</span>}</h2>
      {list.map((p) => (
        <a className={`row practice ${p.status}`} key={p.id} href={`#/p/${p.id}`}>
          <span className="name">{p.partner}</span>
          {p.opponents === 'compete' && <em className="tag">競叫</em>}
          <span className="muted">{p.finished}／{p.boards}副</span>
        </a>
      ))}
      {!list.length && <p className="muted">{empty}</p>}
    </section>
  )
}

function Search({ invite }: { invite: (id: number) => Promise<void> }) {
  const [results, setResults] = useState<SearchResult[]>()
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const load = async () => {
    if (!query.trim()) return
    setError('')
    try {
      setResults(await api('GET', `/users?q=${encodeURIComponent(query.trim())}`))
    } catch (err) {
      setError((err as Error).message)
    }
  }
  const submit = (e: FormEvent) => { e.preventDefault(); void load() }
  return (
    <>
      <form className="search" onSubmit={submit}>
        <input aria-label="搜尋帳號名稱" placeholder="搜尋帳號名稱" value={query} maxLength={20} autoCapitalize="none"
          onChange={(e) => setQuery(e.target.value)} />
        <button>搜尋</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {results?.map((u) => (
        <div className="row" key={u.id}>
          <span className="name">{u.username}</span>
          {u.relation === 'none'
            ? <button onClick={() => invite(u.id).then(load)}>加好友</button>
            : <span className="muted">{RELATION[u.relation]}</span>}
        </div>
      ))}
      {results?.length === 0 && <p className="muted">找不到這個帳號名稱</p>}
    </>
  )
}

export function NewPractice({ friendId }: { friendId: number }) {
  const { data } = useLive<Home>('/home')
  const [boards, setBoards] = useState(8)
  const [opponents, setOpponents] = useState<Opponents>('pass')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const friend = data?.friends.find((f) => f.id === friendId)
  const start = async () => {
    setBusy(true)
    try {
      const { id } = await api<{ id: string }>('POST', '/practices', { friendId, boards, opponents })
      location.replace(`#/p/${id}`)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <main className="home">
      <header className="top"><Back /><h1>新練習</h1></header>
      {data && !friend && <p className="error">找不到這位好友</p>}
      {friend && (
        <section className="new">
          <p>和<strong>{friend.username}</strong>一起叫</p>
          <div className="stepper">
            <button aria-label="減少一副" disabled={boards <= 1} onClick={() => setBoards(boards - 1)}>−</button>
            <output><b>{boards}</b>副</output>
            <button aria-label="增加一副" disabled={boards >= 32} onClick={() => setBoards(boards + 1)}>＋</button>
          </div>
          <div className="choice" role="group" aria-label="東西方">
            <button aria-pressed={opponents === 'pass'} onClick={() => setOpponents('pass')}>對手pass</button>
            <button aria-pressed={opponents === 'compete'} onClick={() => setOpponents('compete')}>對手競叫</button>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary big" disabled={busy} onClick={start}>開始</button>
        </section>
      )}
    </main>
  )
}
