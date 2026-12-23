import { SEATS, type Seat, type Strain } from '../shared/bridge'
import { cardsOf, hcpOf, type Hand } from '../shared/cards'

export const SEAT_NAME: Record<Seat, string> = { N: '北', E: '東', S: '南', W: '西' }
const GLYPH: Record<string, string> = { S: '♠\uFE0E', H: '♥\uFE0E', D: '♦\uFE0E', C: '♣\uFE0E', N: 'NT' }
const SUIT_NAME: Record<string, string> = { S: '黑桃', H: '紅心', D: '方塊', C: '梅花', N: '無王' }

export const Bid = ({ level, strain }: { level: number | string; strain: Strain }) => (
  <span className="bid" aria-label={`${level}${SUIT_NAME[strain]}`}>{level}<i className={`s-${strain}`}>{GLYPH[strain]}</i></span>
)
export const CallText = ({ call }: { call: string }) =>
  call === 'P' ? <span className="pass">Pass</span>
    : call === 'X' || call === 'XX' ? <span className={call === 'X' ? 'double' : 'redouble'} aria-label={call === 'X' ? '賭倍' : '再賭倍'}>{call}</span>
    : <Bid level={call[0]} strain={call[1] as Strain} />

export const seatsText = (seats: Seat[]) => SEATS.filter((s) => seats.includes(s)).map((s) => SEAT_NAME[s]).join('／')

export function HandRow({ hand, seat, label }: { hand: Hand; seat: Seat; label: string }) {
  return (
    <section className="hand" aria-label={`${label}的牌`}>
      <div className="hand-info"><span>{label}<small>{SEAT_NAME[seat]}</small></span><span><b>{hcpOf(hand)}</b>點</span></div>
      <ol className="cards">
        {cardsOf(hand).map((c) => (
          <li key={c} className={`card c-${c[0]}`} aria-label={SUIT_NAME[c[0]] + c[1].replace('T', '10')}>
            <b>{c[1].replace('T', '10')}</b><span>{GLYPH[c[0]]}</span>
          </li>
        ))}
      </ol>
    </section>
  )
}

const STAR = 'M12 2.6l2.8 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.4l-5.8 3.3 1.3-6.6L2.6 9.5l6.6-.8z'
export const Stars = ({ value }: { value: number }) => (
  <div className="stars" role="img" aria-label={`${value}顆星`}>
    {[0, 1, 2].map((i) => {
      const fill = Math.min(1, Math.max(0, value - i))
      return (
        <svg key={i} viewBox="0 0 24 24">
          <path d={STAR} className="star-off" />
          {fill > 0 && <path d={STAR} className="star-on" style={{ clipPath: `inset(0 ${(1 - fill) * 100}% 0 0)`, transformBox: 'view-box' }} />}
        </svg>
      )
    })}
  </div>
)

export const Chevron = ({ flip }: { flip?: boolean }) => (
  <svg className="icon" viewBox="0 0 24 24" style={flip ? { transform: 'scaleX(-1)' } : undefined} aria-hidden>
    <path d="M9 5l7 7-7 7" />
  </svg>
)
export const Back = () => (
  <a className="icon-button" href="#/" aria-label="回首頁">
    <svg className="icon" viewBox="0 0 24 24" aria-hidden><path d="M4 11.5L12 5l8 6.5M6.5 10v9h11v-9" /></svg>
  </a>
)
