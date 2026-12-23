import { useEffect, useRef, useState } from 'react'
import type { Analysis, BoardView, PracticeView } from '../shared/api'
import { bidRank, highestBid, isVul, STRAINS, type Contract, type Seat } from '../shared/bridge'
import type { ContractAverage } from '../shared/scoring'
import { api, useLive } from './api'
import { Back, Bid, CallText, Chevron, HandRow, SEAT_NAME, seatsText, Stars } from './ui'

/** 進入練習時，先開輪到我的牌，其次是還沒叫完的牌 */
export function OpenPractice({ id }: { id: string }) {
  const { data, error } = useLive<PracticeView>(`/practices/${id}`)
  useEffect(() => {
    if (!data) return
    const pick = [data.boards.indexOf('mine'), data.boards.indexOf('theirs'), 0].find((i) => i >= 0)!
    location.replace(`#/p/${id}/${pick + 1}`)
  }, [data, id])
  return error ? <Problem message={error} /> : null
}

const Problem = ({ message }: { message: string }) => (
  <main className="home"><header className="top"><Back /></header><p className="error" role="alert">{message}</p></main>
)

export function Board({ id, number }: { id: string; number: number }) {
  const practice = useLive<PracticeView>(`/practices/${id}`)
  const board = useLive<BoardView>(`/practices/${id}/boards/${number}`)
  const p = practice.data
  const b = board.data
  const error = practice.error ?? board.error
  if (!p) return error ? <Problem message={error} /> : null

  const total = p.boards.length
  const link = (n: number) => `#/p/${id}/${n}`
  const partnerSeat: Seat = p.seat === 'N' ? 'S' : 'N'
  // 從下一副開始找輪到我的牌，繞一圈
  const nextMine = Array.from({ length: total - 1 }, (_, i) => ((number + i) % total) + 1).find((n) => p.boards[n - 1] === 'mine')
  return (
    <main className="board">
      <header className="top">
        <Back />
        <Step to={number > 1 ? link(number - 1) : undefined} label="上一副" flip />
        <h1>第{number}副<small>共{total}副・{p.partner}</small></h1>
        <Step to={number < total ? link(number + 1) : undefined} label="下一副" />
      </header>
      {error && <p className="error" role="alert">{error}</p>}
      {b && (b.result ? (
        <>
          <HandRow hand={b.result.partnerHand} seat={partnerSeat} label={p.partner} />
          <Result key={number} board={b} me={p.seat} contract={b.result.contract} analysis={b.result.analysis} />
          <HandRow hand={b.hand} seat={p.seat} label="你" />
          <Rating analysis={b.result.analysis} />
          {number < total
            ? <a className="button primary big" href={link(number + 1)}>下一副</a>
            : <a className="button primary big" href="#/">回首頁</a>}
        </>
      ) : (
        <>
          <Auction board={b} me={p.seat} />
          <HandRow hand={b.hand} seat={p.seat} label="你" />
          {b.turn === 'mine' ? (
            <BidBox key={`${number}-${b.calls.length}`} calls={b.calls} send={async (call) => {
              try {
                await api('POST', `/practices/${id}/boards/${number}/calls`, { call, index: b.calls.length })
              } finally {
                board.reload()
                practice.reload()
              }
            }} />
          ) : (
            <div className="waiting">
              <p>等待{p.partner}叫牌</p>
              {nextMine
                ? <a className="button primary big" href={link(nextMine)}>先叫下一副</a>
                : <p className="muted">其他副也都叫完你的部分了，對方叫牌後會自動更新</p>}
            </div>
          )}
        </>
      ))}
    </main>
  )
}

const Step = ({ to, label, flip }: { to?: string; label: string; flip?: boolean }) =>
  to ? <a className="icon-button" href={to} aria-label={label}><Chevron flip={flip} /></a>
    : <span className="icon-button off" aria-hidden><Chevron flip={flip} /></span>

const COLUMNS: Seat[] = ['W', 'N', 'E', 'S']

function Auction({ board, me }: { board: BoardView; me: Seat }) {
  const scroller = useRef<HTMLDivElement>(null)
  const { calls, dealer, vul, turn } = board
  useEffect(() => {
    scroller.current?.scrollTo(0, scroller.current.scrollHeight)
  }, [calls.length])
  const cells: (string | null)[] = [...Array(COLUMNS.indexOf(dealer)).fill(null), ...calls]
  if (turn !== 'done') cells.push('?')
  const rows = Array.from({ length: Math.ceil(cells.length / 4) }, (_, i) => cells.slice(i * 4, i * 4 + 4))
  return (
    <div className="auction" ref={scroller}>
      <table>
        <thead>
          <tr>
            {COLUMNS.map((s) => (
              <th key={s} className={isVul(vul, s) ? 'vul' : 'safe'} aria-label={`${SEAT_NAME[s]}，${isVul(vul, s) ? '有' : '無'}身價${s === dealer ? '，莊家' : ''}`}>
                <span className={s === me ? 'me' : ''}>{SEAT_NAME[s]}</span>
                {s === dealer && <em>莊</em>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {COLUMNS.map((s, j) => <td key={s}>{r[j] === '?' ? <span className="turn">?</span> : r[j] && <CallText call={r[j]} />}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function BidBox({ calls, send }: { calls: string[]; send: (call: string) => Promise<void> }) {
  const [picked, setPicked] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const high = highestBid(calls)
  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      await send(picked)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <div className="bidbox">
      <div className="bids">
        {[1, 2, 3, 4, 5, 6, 7].flatMap((level) => STRAINS.map((strain) => {
          const call = level + strain
          return (
            <button key={call} data-call={call} aria-pressed={picked === call} disabled={busy || bidRank(call) <= high} onClick={() => setPicked(call)}>
              <Bid level={level} strain={strain} />
            </button>
          )
        }))}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="confirm">
        <button data-call="P" aria-pressed={picked === 'P'} disabled={busy} onClick={() => setPicked('P')}>Pass</button>
        <button className="primary" disabled={!picked || busy} onClick={submit}>
          {picked ? <>確定叫{picked === 'P' ? 'Pass' : <Bid level={picked[0]} strain={picked[1] as Contract['strain']} />}</> : '請選擇叫品'}
        </button>
      </div>
    </div>
  )
}

const points = (n: number) => {
  const r = Math.round(n)
  return r > 0 ? `+${r}` : r < 0 ? `−${-r}` : '0'
}
const ContractText = ({ contract }: { contract: ContractAverage['contract'] }) => contract ? <Bid {...contract} /> : <>Pass</>

function Side({ title, contract, declarers, average }: {
  title: string; contract?: ContractAverage['contract']; declarers?: Seat[]; average?: number
}) {
  return (
    <div className="side">
      <h2>{title}</h2>
      {contract !== undefined && <strong><ContractText contract={contract} /></strong>}
      {!!declarers?.length && <p>{seatsText(declarers)}家作莊</p>}
      {average !== undefined && <p className="avg"><small>平均</small>{points(average)}</p>}
    </div>
  )
}

function Result({ board, me, contract, analysis }: { board: BoardView; me: Seat; contract: Contract | null; analysis: Analysis }) {
  const done = analysis.status === 'done' ? analysis : undefined
  return (
    <div className="result">
      <Side title="你們的合約" contract={contract} declarers={contract ? [contract.declarer] : []} average={done?.yours.average} />
      <Auction board={board} me={me} />
      <Side title="最佳合約" contract={done?.best.contract} declarers={done?.best.declarers} average={done?.best.average} />
    </div>
  )
}

function Rating({ analysis }: { analysis: Analysis }) {
  const dialog = useRef<HTMLDialogElement>(null)
  if (analysis.status !== 'done')
    return <div className="rating"><p className="muted" role="status">{analysis.status === 'pending' ? '計算中' : '計算失敗，重新啟動伺服器後會重算'}</p></div>
  return (
    <div className="rating">
      <Stars value={analysis.stars} />
      <button onClick={() => dialog.current?.showModal()}>所有合約</button>
      <dialog ref={dialog} onClick={(e) => e.target === dialog.current && dialog.current?.close()}>
        <header><h2>所有合約</h2><button onClick={() => dialog.current?.close()}>關閉</button></header>
        <ol>
          {analysis.all.map((e) => {
            const same = (o: ContractAverage) => JSON.stringify([o.contract, o.declarers]) === JSON.stringify([e.contract, e.declarers])
            return (
              <li key={JSON.stringify([e.contract, e.declarers])}>
                <strong><ContractText contract={e.contract} /></strong>
                <span className="muted">{seatsText(e.declarers)}</span>
                {same(analysis.best) && <em className="tag best">最佳</em>}
                {same(analysis.yours) && <em className="tag">你們</em>}
                <span className="avg">{points(e.average)}</span>
              </li>
            )
          })}
        </ol>
      </dialog>
    </div>
  )
}
