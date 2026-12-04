import { describe, expect, it } from 'vitest'
import { MODULES, inModule, moduleById } from './modules'
import { scenarios } from './engine/scenarios'
import { dict } from './i18n/dict'

const known = scenarios.map((s) => s.id)

describe('modules', () => {
  it('only reference scenarios that exist', () => {
    for (const m of MODULES) for (const id of m.scenarioIds ?? []) expect(known, `${m.id} -> ${id}`).toContain(id)
  })
  it('place every built-in scenario in at least one themed module, with no duplicates inside a module', () => {
    const themed = MODULES.filter((m) => m.scenarioIds)
    for (const id of known) expect(themed.some((m) => m.scenarioIds!.includes(id)), `${id} has no module`).toBe(true)
    for (const m of themed) expect(new Set(m.scenarioIds).size).toBe(m.scenarioIds!.length)
  })
  it('keep Overview as the unfiltered view and every module non-empty', () => {
    expect(MODULES[0].id).toBe('overview')
    expect(known.every((id) => inModule(MODULES[0], id, known))).toBe(true)
    for (const m of MODULES) expect(known.filter((id) => inModule(m, id, known)).length).toBeGreaterThan(0)
  })
  it('show imported (unknown) scenarios in every module but hide other built-ins', () => {
    const dnsModule = moduleById('dns')
    expect(inModule(dnsModule, 'my-imported-lab', known)).toBe(true)
    expect(inModule(dnsModule, 'udp', known)).toBe(false)
    expect(inModule(dnsModule, 'arp', known)).toBe(true)
  })
  it('fall back to Overview for an unknown id and have a label in both languages', () => {
    expect(moduleById('nope').id).toBe('overview')
    for (const m of MODULES) for (const lang of ['en', 'tr'] as const) expect(dict[lang][m.labelKey]).toBeTruthy()
  })
  it('no longer advertise modules as "coming soon"', () => {
    for (const lang of ['en', 'tr'] as const)
      for (const m of MODULES) expect(dict[lang][m.labelKey]).not.toMatch(/soon|yakında/i)
  })
})
