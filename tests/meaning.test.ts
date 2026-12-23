import { expect, it } from 'vitest'
import { anyHand, constraintsOf, describeMeaning, parseMeaning, translateLabel } from '../shared/meaning'

it('解析BEN的各種範圍寫法', () => {
  expect(parseMeaning('Bidable suit -- 2-6!H; 5+!S; 4-!D; 3=!C; 8-17 HCP; Artificial; Forcing')).toEqual({
    label: 'Bidable suit', flags: ['人為叫品', '逼叫'],
    range: { hcp: { min: 8, max: 17 }, S: { min: 5, max: 13 }, H: { min: 2, max: 6 }, D: { min: 0, max: 4 }, C: { min: 3, max: 3 } },
  })
  expect(parseMeaning(' -- ; 16- HCP').range).toEqual({ ...anyHand(), hcp: { min: 0, max: 16 } })
  expect(parseMeaning(' -- ').range).toEqual(anyHand())
})

it('看不懂的條件丟出錯誤，不會默默漏掉', () => {
  expect(() => parseMeaning('Nat. -- 5+!S or 5+!H; 8+ HCP')).toThrow()
  expect(() => parseMeaning('something else')).toThrow()
})

it('同一家多次叫牌取交集，pass也算，南北不算', () => {
  const c = constraintsOf([
    { seat: 'W', raw: '5+ !S -- 5+!S; 8-17 HCP' },
    { seat: 'N', raw: 'Nat. -- 6+!H; 20+ HCP' },
    { seat: 'E', raw: ' -- ; 9- HCP' },
    { seat: 'W', raw: ' -- 5-6!S; 4-!H; 11- HCP' },
  ])
  expect(c.W).toEqual({ ...anyHand(), hcp: { min: 8, max: 11 }, S: { min: 5, max: 6 }, H: { min: 0, max: 4 } })
  expect(c.E).toEqual({ ...anyHand(), hcp: { min: 0, max: 9 } })
})

it('說明轉成中文，翻不出來的不顯示英文', () => {
  expect(describeMeaning('Takeout double -- 3+!C; 3+!H; 3+!S; 12+ HCP'))
    .toEqual({ title: '技術性賭倍', lines: ['大牌點12點以上', '黑桃3張以上', '紅心3張以上', '梅花3張以上'] })
  expect(describeMeaning('Preemptive -- 8-11!H; 3-10 HCP; Artificial')).toEqual({ title: '阻擊叫', lines: ['大牌點3到10點', '紅心8到11張', '人為叫品'] })
  expect(describeMeaning(' -- ')).toEqual({ title: '', lines: ['沒有特別限制'] })
  expect([
    'Nat.', '5+ !S', 'Bidable suit', 'Michaels Cuebid', 'Limit raise or better in !H', 'Negative double', 'Penalty', 'Splinter',
    'Stopper !C', 'Blackwood 0314, for !S', 'A=2/5 or 5/5, Q(S)=0', 'Transfer to hearts', 'Some new convention',
  ].map(translateLabel)).toEqual([
    '自然叫', '黑桃5張以上', '可叫花色', '麥可扣叫，雙套牌', '邀請以上的加叫，花色是紅心', '負性賭倍', '懲罰性', '單缺跳叫',
    '有擋張梅花', '黑木問鍵張，將牌是黑桃', '有2或5個鍵張，沒有黑桃Q', '轉換到紅心', '',
  ])
})
