import type { Seat } from './bridge'

export interface Range { min: number; max: number }
/** 一家牌的條件：大牌點與各花色張數 */
export interface HandRange { hcp: Range; S: Range; H: Range; D: Range; C: Range }
export type Constraints = Record<'E' | 'W', HandRange>

export const MAX_HCP = 37
const SUIT_KEYS = ['S', 'H', 'D', 'C'] as const
const SUIT_NAME: Record<string, string> = { S: '黑桃', H: '紅心', D: '方塊', C: '梅花' }

export const anyHand = (): HandRange => ({
  hcp: { min: 0, max: MAX_HCP },
  S: { min: 0, max: 13 }, H: { min: 0, max: 13 }, D: { min: 0, max: 13 }, C: { min: 0, max: 13 },
})

const intersect = (a: Range, b: Range): Range => ({ min: Math.max(a.min, b.min), max: Math.min(a.max, b.max) })

/** 解析一段範圍，例如'3+!C'、'2-6!D'、'5=!H'、'4-!S'、'12+ HCP'，不是範圍則回傳null */
function parseRange(item: string): { key: keyof HandRange; range: Range } | null {
  const m = /^(\d+)(?:-(\d+)|([+=-]))?\s*(?:!([SHDC])|HCP)$/.exec(item)
  if (!m) return null
  const key = (m[4] ?? 'hcp') as keyof HandRange
  const n = Number(m[1])
  const top = key === 'hcp' ? MAX_HCP : 13
  const range = m[2] ? { min: n, max: Number(m[2]) }
    : m[3] === '+' ? { min: n, max: top }
      : m[3] === '-' ? { min: 0, max: n } : { min: n, max: n }
  return { key, range }
}

const FLAGS: Record<string, string> = { Artificial: '人為叫品', Forcing: '逼叫', GF: '逼叫到成局' }

/** BEN的說明格式是'文字 -- 範圍; 範圍; 標記'。看不懂的範圍會丟出錯誤，避免抽樣時漏掉條件 */
export function parseMeaning(raw: string): { label: string; range: HandRange; flags: string[] } {
  const at = raw.indexOf(' -- ')
  if (at < 0) throw new Error('叫品說明的格式不正確')
  const range = anyHand()
  const flags: string[] = []
  for (const item of raw.slice(at + 4).split(';').map((s) => s.trim()).filter(Boolean)) {
    const parsed = parseRange(item)
    if (parsed) range[parsed.key] = intersect(range[parsed.key], parsed.range)
    else if (item in FLAGS) flags.push(FLAGS[item])
    else throw new Error('叫品說明有看不懂的條件')
  }
  return { label: raw.slice(0, at).trim(), range, flags }
}

/** 同一家所有叫品的條件取交集 */
export function constraintsOf(calls: { seat: Seat; raw: string }[]): Constraints {
  const result: Constraints = { E: anyHand(), W: anyHand() }
  for (const { seat, raw } of calls) {
    if (seat !== 'E' && seat !== 'W') continue
    const { range } = parseMeaning(raw)
    for (const key of ['hcp', ...SUIT_KEYS] as const) result[seat][key] = intersect(result[seat][key], range[key])
  }
  return result
}

/** 依序比對，較長的詞放前面 */
const PHRASES: [RegExp, string][] = [
  [/fourth suit game forc\w*/i, '第四花色逼叫到成局'],
  [/two way new minor forcing/i, '雙向新低花逼叫'],
  [/new minor forcing/i, '新低花逼叫'],
  [/minor suit slam try after 2NT?/i, '低花滿貫試探'],
  [/minor suit stayman(?: after 2NT?)?/i, '低花史泰曼'],
  [/minor suit transfers?(?: after 2NT?)?/i, '低花轉換'],
  [/major direct jump cuebid\s*\w*|minor direct jump cuebid\s*\w*/i, '直接跳扣叫'],
  [/michaels cue ?bid/i, '麥可扣叫，雙套牌'],
  [/strength cue ?bid/i, '扣叫，表示有實力'],
  [/cue ?bid/i, '扣叫'],
  [/two suit(?:er)? takeout double/i, '雙套牌技術性賭倍'],
  [/polish two suiters?/i, '波蘭式雙套牌'],
  [/takeout double/i, '技術性賭倍'],
  [/negative double/i, '負性賭倍'],
  [/responsive double/i, '反應性賭倍'],
  [/maximal double/i, '最高限賭倍'],
  [/support double redouble/i, '支持性賭倍或再賭倍'],
  [/support double/i, '支持性賭倍'],
  [/support redouble/i, '支持性再賭倍'],
  [/lead directing double/i, '指示首攻的賭倍'],
  [/reopening double/i, '平衡位置賭倍'],
  [/penalty(?: double)?/i, '懲罰性'],
  [/limit raise or better in/i, '邀請以上的加叫，花色是'],
  [/limit raise or better/i, '邀請以上的加叫'],
  [/limit raise/i, '邀請性加叫'],
  [/jacoby 2NT?/i, '賈可比2無王，將牌支持且逼叫到成局'],
  [/inverted minors?/i, '反轉低花加叫'],
  [/inviting jump shift/i, '邀請性跳叫新花色'],
  [/(?:strong|weak) jump shifts?/i, '跳叫新花色'],
  [/exclusion/i, '排除性問鍵張'],
  [/splinter/i, '單缺跳叫'],
  [/smolen/i, '史莫林'],
  [/puppet stayman/i, '傀儡史泰曼'],
  [/stayman/i, '史泰曼，問高花'],
  [/texas transfer/i, '德州轉換'],
  [/transfers? (?:completed|accepted)/i, '完成轉換'],
  [/transfers? to clubs?/i, '轉換到梅花'],
  [/transfers? to diamonds?/i, '轉換到方塊'],
  [/transfers? to hearts?/i, '轉換到紅心'],
  [/transfers? to spades?/i, '轉換到黑桃'],
  [/transfers?/i, '轉換叫'],
  [/lebensohl/i, '萊本索'],
  [/drury/i, '德魯利'],
  [/gerber/i, '格伯問A'],
  [/blackwood(?: \d{4})?(?: without K and Q)?/i, '黑木問鍵張'],
  [/grand slam force/i, '大滿貫逼叫'],
  [/king ask(?: by .*)?/i, '問K'],
  [/queen ask/i, '問將牌Q'],
  [/unusual [1-4]NT?/i, '不尋常無王，雙套牌'],
  [/semi forcing 1NT?/i, '半逼叫1無王'],
  [/forcing 1NT?/i, '逼叫1無王'],
  [/game forc\w*/i, '逼叫到成局'],
  [/forc\w*/i, '逼叫'],
  [/invit\w*/i, '邀請'],
  [/preempt\w*/i, '阻擊叫'],
  [/support for both majors/i, '支持雙高花'],
  [/both majors/i, '雙高花'],
  [/both minors/i, '雙低花'],
  [/no major suit/i, '沒有高花'],
  [/asks? (?:for )?(?:a )?stoppers?/i, '問擋張'],
  [/denies stoppers?/i, '沒有擋張'],
  [/stoppers?/i, '有擋張'],
  [/additional length/i, '該花色更長'],
  [/bid+able suit/i, '可叫花色'],
  [/strong support/i, '強支持'],
  [/weak support/i, '弱支持'],
  [/support/i, '支持'],
  [/NT style/i, '無王牌型'],
  [/nat(?:ural\b|\.)/i, '自然叫'],
  [/semi-?balanced/i, '半平均牌型'],
  [/unbalanced/i, '不平均牌型'],
  [/balanced/i, '平均牌型'],
  [/to play|sign ?-?off/i, '停叫'],
  [/strong/i, '強牌'],
  [/weak/i, '弱牌'],
  [/minimum/i, '低限'],
  [/maximum/i, '高限'],
  [/\bfor\b/i, '將牌是'],
  [/\s+or\s+/i, '或'],
  [/\s+and\s+/i, '與'],
]

/** 翻不完整時回傳空字串，畫面改用條件說明，不顯示英文 */
export function translateLabel(label: string): string {
  if (!label) return ''
  const key = /^A=(\d)\/5(?: or (\d)\/5)?(?:, ?Q\(([SHDC])\)=([01]))?$/.exec(label)
  if (key) {
    const count = key[2] ? `${key[1]}或${key[2]}` : key[1]
    return `有${count}個鍵張${key[4] ? `，${key[4] === '1' ? '有' : '沒有'}${SUIT_NAME[key[3]]}Q` : ''}`
  }
  const aces = /^A=(\d)(?:\/4| out of 4)(?: or (\d)\/4)?$/.exec(label)
  if (aces) return `有${aces[2] ? `${aces[1]}或${aces[2]}` : aces[1]}張A`
  const kings = /^K=(\d)$/.exec(label)
  if (kings) return `有${kings[1]}張K`
  let text = label
  for (const [pattern, chinese] of PHRASES) text = text.replace(pattern, chinese)
  text = text
    .replace(/(\d+)\+\s*!([SHDC])/g, (_, n, s) => `${SUIT_NAME[s]}${n}張以上`)
    .replace(/(\d+)-\s*!([SHDC])/g, (_, n, s) => `${SUIT_NAME[s]}${n}張以下`)
    .replace(/!([SHDC])/g, (_, s) => SUIT_NAME[s])
    .replace(/\s*,\s*/g, '，').replace(/\s+/g, '')
  return /[A-Za-z!](?<![AKQ])|[-=/]/.test(text) ? '' : text
}

function rangeText({ min, max }: Range, top: number, unit: string): string {
  if (min === max) return `${min}${unit}`
  if (max >= top) return min > 0 ? `${min}${unit}以上` : ''
  return min > 0 ? `${min}到${max}${unit}` : `${max}${unit}以下`
}

/** 只列出有限制的項目，例如['大牌點8點以上', '黑桃5張以上'] */
export function rangeLines(range: HandRange): string[] {
  const hcp = rangeText(range.hcp, MAX_HCP, '點')
  return [
    ...(hcp ? [`大牌點${hcp}`] : []),
    ...SUIT_KEYS.flatMap((s) => {
      const text = rangeText(range[s], 13, '張')
      return text ? [SUIT_NAME[s] + text] : []
    }),
  ]
}

export interface Meaning { title: string; lines: string[] }
export function describeMeaning(raw: string): Meaning {
  const { label, range, flags } = parseMeaning(raw)
  const lines = [...rangeLines(range), ...flags]
  return { title: translateLabel(label), lines: lines.length ? lines : ['沒有特別限制'] }
}
