import { useEffect, useRef, useState } from 'react'
import type { Analysis, BoardView, PracticeView } from '../shared/api'
import { bidRank, highestBid, isLegalCall, isVul, STRAINS, type Contract, type Seat } from '../shared/bridge'
import type { Meaning } from '../shared/meaning'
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
  const compete = p.opponents === 'compete'
  const meanings = compete ? `/practices/${id}/boards/${number}/calls` : undefined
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
          <Result key={number} meanings={meanings} board={b} me={p.seat} contract={b.result.contract} analysis={b.result.analysis} />
          <HandRow hand={b.hand} seat={p.seat} label="你" />
          {b.bot === 'failed' ? <Retry id={id} reload={board.reload} /> : <Rating analysis={b.result.analysis} compete={compete} />}
          {number < total
            ? <a className="button primary big" href={link(number + 1)}>下一副</a>
            : <a className="button primary big" href="#/">回首頁</a>}
        </>
      ) : (
        <>
          <Auction key={number} board={b} me={p.seat} meanings={meanings} />
          <HandRow hand={b.hand} seat={p.seat} label="你" />
          {b.turn === 'mine' ? (
            <BidBox key={`${number}-${b.calls.length}`} calls={b.calls} compete={compete} send={async (call) => {
              try {
                await api('POST', `/practices/${id}/boards/${number}/calls`, { call, index: b.calls.length })
              } finally {
                board.reload()
                practice.reload()
              }
            }} />
          ) : (
            <div className="waiting">
              {b.bot === 'failed' ? <Retry id={id} reload={board.reload} /> : <p>{b.bot ? '對手思考中' : `等待${p.partner}叫牌`}</p>}
              {nextMine
                ? <a className="button primary big" href={link(nextMine)}>先叫下一副</a>
                : <p className="muted">其他副也都叫完你的部分了，有人叫牌後會自動更新</p>}
            </div>
          )}
        </>
      ))}
    </main>
  )
}

/** 機器人停下時，進度都還在，可以要求再試 */
function Retry({ id, reload }: { id: string; reload: () => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const retry = async () => {
    setBusy(true)
    await api('POST', `/practices/${id}/retry`).then(() => setError(''), (e: Error) => setError(e.message))
    setBusy(false)
    reload()
  }
  return (
    <div className="retry" role="alert">
      <p>{error || '對手暫時沒有回應，進度已保留，請稍後再試'}</p>
      <button disabled={busy} onClick={retry}>再試一次</button>
    </div>
  )
}

const Step = ({ to, label, flip }: { to?: string; label: string; flip?: boolean }) =>
  to ? <a className="icon-button" href={to} aria-label={label}><Chevron flip={flip} /></a>
    : <span className="icon-button off" aria-hidden><Chevron flip={flip} /></span>

const COLUMNS: Seat[] = ['W', 'N', 'E', 'S']

/** meanings是查詢說明的路徑，有給時東西的叫品可以點 */
function Auction({ board, me, meanings }: { board: BoardView; me: Seat; meanings?: string }) {
  const scroller = useRef<HTMLDivElement>(null)
  const [asked, setAsked] = useState<number>()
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
              {COLUMNS.map((s, j) => {
                const call = r[j]
                const index = i * 4 + j - COLUMNS.indexOf(dealer)
                return (
                  <td key={s}>
                    {call === '?' ? <span className="turn">?</span>
                      : call && (meanings && (s === 'E' || s === 'W')
                        ? <button onClick={() => setAsked(index)}><CallText call={call} /></button>
                        : <CallText call={call} />)}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {meanings && asked !== undefined && (
        <MeaningDialog path={`${meanings}/${asked}`} call={calls[asked]} seat={COLUMNS[(COLUMNS.indexOf(dealer) + asked) % 4]} close={() => setAsked(undefined)} />
      )}
    </div>
  )
}

function MeaningDialog({ path, call, seat, close }: { path: string; call: string; seat: Seat; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [data, setData] = useState<Meaning>()
  const [error, setError] = useState('')
  useEffect(() => {
    dialog.current?.showModal()
    let current = true
    api<Meaning>('GET', path).then((d) => current && setData(d), (e: Error) => current && setError(e.message))
    return () => { current = false }
  }, [path])
  return (
    <dialog ref={dialog} onClose={close} onClick={(e) => e.target === dialog.current && dialog.current?.close()}>
      <header><h2>{SEAT_NAME[seat]}家叫<CallText call={call} /></h2><button onClick={() => dialog.current?.close()}>關閉</button></header>
      <div className="meaning">
        {error && <p className="error" role="alert">{error}</p>}
        {!data && !error && <p className="muted" role="status">讀取中</p>}
        {data?.title && <strong>{data.title}</strong>}
        {data?.lines.map((l) => <p key={l}>{l}</p>)}
      </div>
    </dialog>
  )
}

function BidBox({ calls, compete, send }: { calls: string[]; compete: boolean; send: (call: string) => Promise<void> }) {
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
      <div className={compete ? 'confirm compete' : 'confirm'}>
        <button data-call="P" aria-pressed={picked === 'P'} disabled={busy} onClick={() => setPicked('P')}>Pass</button>
        {compete && ['X', 'XX'].map((call) => (
          <button key={call} data-call={call} aria-pressed={picked === call} disabled={busy || !isLegalCall(calls, call)} onClick={() => setPicked(call)}>
            <CallText call={call} />
          </button>
        ))}
        <button className="primary" disabled={!picked || busy} onClick={submit}>
          {picked ? <>確定叫{picked === 'P' ? 'Pass' : <CallText call={picked} />}</> : '請選擇叫品'}
        </button>
      </div>
    </div>
  )
}

const points = (n: number) => {
  const r = Math.round(n)
  return r > 0 ? `+${r}` : r < 0 ? `−${-r}` : '0'
}
const ContractText = ({ contract, doubled }: Pick<ContractAverage, 'contract' | 'doubled'>) =>
  contract ? <><Bid {...contract} />{doubled && <CallText call={doubled === 2 ? 'XX' : 'X'} />}</> : <>Pass</>

function Side({ title, contract, doubled, declarers, average }: {
  title: string; doubled?: 1 | 2; contract?: ContractAverage['contract']; declarers?: Seat[]; average?: number
}) {
  return (
    <div className="side">
      <h2>{title}</h2>
      {contract !== undefined && <strong><ContractText contract={contract} doubled={doubled} /></strong>}
      {!!declarers?.length && <p>{seatsText(declarers)}家作莊</p>}
      {average !== undefined && <p className="avg"><small>平均</small>{points(average)}</p>}
    </div>
  )
}

function Result({ board, me, meanings, contract, analysis }: { board: BoardView; me: Seat; meanings?: string; contract: Contract | null; analysis: Analysis }) {
  const done = analysis.status === 'done' ? analysis : undefined
  return (
    <div className="result">
      <Side title={meanings ? '實際合約' : '你們的合約'} contract={contract} doubled={contract?.doubled} declarers={contract ? [contract.declarer] : []} average={done?.yours.average} />
      <Auction board={board} me={me} meanings={meanings} />
      <Side title="最佳合約" contract={done?.best.contract} doubled={done?.best.doubled} declarers={done?.best.declarers} average={done?.best.average} />
    </div>
  )
}

function Rating({ analysis, compete }: { analysis: Analysis; compete: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  if (analysis.status !== 'done')
    return <div className="rating"><p className="muted" role="status">{analysis.status === 'pending' ? '計算中' : '計算失敗，重新啟動伺服器後會重算'}</p></div>
  return (
    <>
      {analysis.relaxed && <p className="relaxed">條件已放寬</p>}
      <div className="rating">
        <Stars value={analysis.stars} />
        <button onClick={() => {
          dialog.current?.showModal()
          // 競叫時最佳合約通常不在最上面
          if (compete) dialog.current?.querySelector('.best')?.scrollIntoView({ block: 'center' })
        }}>所有合約</button>
        <dialog ref={dialog} onClick={(e) => e.target === dialog.current && dialog.current?.close()}>
          <header><h2>所有合約</h2><button onClick={() => dialog.current?.close()}>關閉</button></header>
          <ol className={compete ? 'doubled' : undefined}>
            {analysis.all.map((e) => {
              const same = (o: ContractAverage) => JSON.stringify([o.contract, o.declarers, o.doubled]) === JSON.stringify([e.contract, e.declarers, e.doubled])
              return (
                <li key={JSON.stringify([e.contract, e.declarers, e.doubled])}>
                  <strong><ContractText contract={e.contract} doubled={e.doubled} /></strong>
                  <span className="muted">{seatsText(e.declarers)}</span>
                  {same(analysis.best) && <em className="tag best">最佳</em>}
                  {same(analysis.yours) && <em className="tag">{compete ? '實際' : '你們'}</em>}
                  <span className="avg">{points(e.average)}</span>
                </li>
              )
            })}
          </ol>
        </dialog>
      </div>
    </>
  )
}
