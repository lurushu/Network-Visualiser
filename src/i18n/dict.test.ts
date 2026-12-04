import { describe, expect, it } from 'vitest'
import { dict } from './dict'
import { scenarios } from '../engine/scenarios'

const en = Object.keys(dict.en).sort()
const tr = Object.keys(dict.tr).sort()

describe('i18n dictionaries', () => {
  it('have exactly the same keys in English and Turkish', () => {
    expect(tr.filter((k) => !en.includes(k))).toEqual([])
    expect(en.filter((k) => !tr.includes(k))).toEqual([])
  })
  it('have no empty strings', () => {
    for (const lang of ['en', 'tr'] as const)
      for (const [k, v] of Object.entries(dict[lang])) expect(v.trim(), `${lang}:${k}`).not.toBe('')
  })
  it('translate every scenario name and description', () => {
    for (const s of scenarios) for (const lang of ['en', 'tr'] as const) {
      expect(dict[lang][s.nameKey as keyof (typeof dict)['en']], `${lang}:${s.nameKey}`).toBeTruthy()
      expect(dict[lang][s.descKey as keyof (typeof dict)['en']], `${lang}:${s.descKey}`).toBeTruthy()
    }
  })
  it('actually translate: most Turkish strings differ from the English ones', () => {
    const same = en.filter((k) => (dict.en as Record<string, string>)[k] === (dict.tr as Record<string, string>)[k])
    expect(same.length / en.length).toBeLessThan(0.25) // protocol names, "Seed", "Ping" … legitimately match
  })
})
