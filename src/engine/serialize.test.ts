import { describe, expect, it } from 'vitest'
import { exportScenario, parseScenario } from './serialize'
import { scenarios, lossyScenario, placeholderScenario as s } from './scenarios'
import { sim } from './simulation'

const wrap = (scenario: unknown) => JSON.stringify({ format: 'network-visualiser/scenario', version: 1, scenario })
const edit = (fn: (c: any) => void) => {
  const c = structuredClone(s) as any
  fn(c)
  return parseScenario(wrap(c))
}

describe('scenario JSON', () => {
  it('round-trips every built-in scenario', () => {
    for (const sc of scenarios) {
      const r = parseScenario(exportScenario(sc, 'X'))
      if ('error' in r) throw new Error(`${sc.id}: ${r.error}`)
      expect(r.scenario.nodes).toEqual(sc.nodes)
      expect(r.scenario.links).toEqual(sc.links)
      expect(r.scenario.packets).toEqual(sc.packets)
      expect(r.scenario.name).toBe('X')
    }
  })
  it('rejects malformed input with a helpful message', () => {
    expect(parseScenario('{nope')).toEqual({ error: 'not valid JSON' })
    expect(parseScenario('{}')).toMatchObject({ error: expect.stringContaining('format') })
    expect(edit((c) => (c.nodes[1].id = 'pc1'))).toEqual({ error: 'duplicate node id "pc1"' })
    expect(edit((c) => (c.links[0].b = 'ghost'))).toMatchObject({ error: expect.stringContaining('unknown node') })
    expect(edit((c) => (c.links[0].loss = 2))).toMatchObject({ error: expect.stringContaining('loss') })
    expect(edit((c) => (c.packets[0].path = ['pc1', 'srv']))).toMatchObject({ error: expect.stringContaining('no link') })
    expect(edit((c) => delete c.packets[0].headers.l4)).toMatchObject({ error: expect.stringContaining('headers') })
    expect(edit((c) => (c.packets[1].id = 'p1'))).toEqual({ error: 'duplicate packet id "p1"' })
    expect(edit((c) => (c.packets[0].dropAtHop = 99))).toMatchObject({ error: expect.stringContaining('dropAtHop') })
  })
})

describe('sim import/export', () => {
  it('exports the authored scenario, without generated retransmissions', () => {
    sim.loadScenario(lossyScenario)
    const exported = JSON.parse(sim.exportJson('Lossy')).scenario
    expect(exported.packets).toHaveLength(lossyScenario.packets.length)
    expect(exported.packets.some((p: { id: string }) => /-r\d+$/.test(p.id))).toBe(false)
  })
  it('imports a valid file and reports invalid ones', () => {
    sim.loadScenario(s)
    expect(sim.importJson('nope')).toEqual({ error: 'not valid JSON' })
    expect(sim.getSnapshot().scenario.id).toBe(s.id) // failed import leaves state alone
    const text = exportScenario({ ...s, id: 'mine' }, 'Mine')
    expect(sim.importJson(text)).toEqual({ ok: true })
    expect(sim.getSnapshot().scenario).toMatchObject({ id: 'mine', name: 'Mine', nameKey: 'scenario.imported.name' })
  })
  it('keeps user packets across reseed and reset-layout', () => {
    sim.loadScenario(lossyScenario)
    sim.seek(0)
    sim.addPacket({ src: 'pc1', dst: 'pc2', protocol: 'UDP', flags: '', payload: 'mine' })
    sim.moveNode('sw', 5, 5)
    sim.reseed()
    sim.resetLayout()
    const { scenario } = sim.getSnapshot()
    expect(scenario.packets.some((p) => p.id === 'c1')).toBe(true)
    expect(scenario.nodes.find((n) => n.id === 'sw')?.x).toBe(340)
  })
})

describe('flows in JSON', () => {
  const withFlow = (patch: Record<string, unknown>) =>
    parseScenario(wrap({ ...structuredClone(s), flows: [{ id: 'f', src: 'pc1', dst: 'srv', segments: 5, window: 2, start: 0, ...patch }] }))
  it('accepts a valid flow and rejects bad ones', () => {
    expect('scenario' in withFlow({})).toBe(true)
    expect(withFlow({ dst: 'ghost' })).toMatchObject({ error: expect.stringContaining('existing node') })
    expect(withFlow({ dst: 'pc1' })).toMatchObject({ error: expect.stringContaining('differ') })
    expect(withFlow({ window: 0 })).toMatchObject({ error: expect.stringContaining('window') })
    expect(withFlow({ segments: 1000 })).toMatchObject({ error: expect.stringContaining('segments') })
    expect(withFlow({ id: 'p1' })).toMatchObject({ error: expect.stringContaining('duplicate flow id') })
  })
})
