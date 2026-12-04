import { describe, expect, it } from 'vitest'
import { decodeShare, encodeShare } from './share'
import { exportScenario, parseRules, parseScenario } from './engine/serialize'
import { fwCampusScenario, splitScenario } from './engine/scenarios'
import { flowStats } from './engine/flowstats'
import { sim } from './engine/simulation'

const known = { modules: ['overview', 'firewall', 'compare'], scenarios: ['fw-campus', 'split', 'placeholder'] }
const fw = { rules: [{ id: 'r1', protocol: 'TCP' as const, port: 443, action: 'ALLOW' as const }, { id: 'r2', protocol: 'ANY' as const, port: null, action: 'REJECT' as const }], defaultAction: 'DROP' as const }

describe('share links', () => {
  it('round-trip module, scenario, loss, seed and firewall rules', () => {
    const s = { module: 'firewall', scenario: 'fw-campus', lossRate: 0.25, seed: 777, firewall: fw }
    expect(decodeShare(encodeShare(s), known)).toEqual(s)
  })
  it('omits what is default and still round-trips', () => {
    const h = encodeShare({ module: 'compare', scenario: 'split', lossRate: 0, seed: 1 })
    expect(h).not.toContain('loss=')
    expect(h).not.toContain('fw=')
    expect(decodeShare(h, known)).toEqual({ module: 'compare', scenario: 'split', seed: 1 })
  })
  it('the hash is URL-safe (no + / = characters in the firewall blob)', () => {
    expect(encodeShare({ module: 'firewall', scenario: 'fw-campus', firewall: fw })).toMatch(/^#[A-Za-z0-9_\-=&.%]+$/)
  })
  it('rejects unknown modules/scenarios, out-of-range numbers and corrupt blobs', () => {
    for (const bad of ['', '#', '#m=nope&s=split', '#m=compare&s=nope', '#m=compare', '#m=compare&s=split&loss=0.9', '#m=compare&s=split&loss=abc', '#m=compare&s=split&seed=-1', '#m=compare&s=split&seed=1.5', '#m=firewall&s=fw-campus&fw=%%%', '#m=firewall&s=fw-campus&fw=' + btoa('{"rules":1}'), '#m=firewall&s=fw-campus&fw=' + 'A'.repeat(5000)])
      expect(decodeShare(bad, known), bad).toBeNull()
  })
  it('refuses rules with a bad action even if the JSON parses', () => {
    const blob = btoa(JSON.stringify({ rules: [{ id: 'r1', protocol: 'TCP', port: 80, action: 'EXEC' }], defaultAction: 'DROP' }))
    expect(decodeShare(`#m=firewall&s=fw-campus&fw=${blob}`, known)).toBeNull()
  })
})

describe('parseRules', () => {
  it('keeps only the known fields and rejects duplicates, bad ports and oversized lists', () => {
    expect(parseRules({ ...fw, rules: [{ ...fw.rules[0], evil: 'x' }] })).toEqual({ rules: [fw.rules[0]], defaultAction: 'DROP' })
    expect(parseRules({ ...fw, rules: [fw.rules[0], fw.rules[0]] })).toHaveProperty('error')
    expect(parseRules({ ...fw, rules: [{ ...fw.rules[0], port: 70000 }] })).toHaveProperty('error')
    expect(parseRules({ ...fw, rules: Array.from({ length: 101 }, (_, i) => ({ ...fw.rules[0], id: `r${i}` })) })).toHaveProperty('error')
    expect(parseRules(null)).toHaveProperty('error')
  })
})

describe('scenario file settings', () => {
  it('export carries loss rate and seed, import restores them', () => {
    sim.loadScenario(fwCampusScenario)
    sim.applySettings({ lossRate: 0.15, seed: 4242 })
    const json = sim.exportJson('x')
    expect(JSON.parse(json).settings).toEqual({ lossRate: 0.15, seed: 4242 })
    sim.loadScenario(splitScenario) // resets the loss rate
    expect(sim.getSnapshot().lossRate).toBe(0)
    expect(sim.importJson(json)).toEqual({ ok: true })
    expect(sim.getSnapshot()).toMatchObject({ lossRate: 0.15, seed: 4242, dirty: false })
    expect(sim.getSnapshot().scenario.firewall!.rules).toHaveLength(3) // the firewall rules came along
  })
  it('a file without settings still imports (and resets to no extra loss)', () => {
    const r = parseScenario(exportScenario(splitScenario, 'x'))
    expect('error' in r).toBe(false)
    expect((r as { settings?: unknown }).settings).toBeUndefined()
  })
  it('rejects out-of-range settings', () => {
    for (const st of [{ lossRate: 0.9, seed: 1 }, { lossRate: -0.1, seed: 1 }, { lossRate: 0.1, seed: 1.5 }, { lossRate: 0.1 }, 'x'])
      expect(parseScenario(exportScenario(splitScenario, 'x', st as never)), JSON.stringify(st)).toHaveProperty('error')
  })
  it('a shared firewall edit survives the export and applySettings cycle', () => {
    sim.loadScenario(fwCampusScenario)
    sim.setFirewall({ ...fwCampusScenario.firewall!, rules: [fwCampusScenario.firewall!.rules[0]] })
    const r = parseScenario(sim.exportJson('x'))
    if ('error' in r) throw new Error(r.error)
    expect(r.scenario.firewall!.rules).toHaveLength(1)
  })
})

describe('split view scenario', () => {
  const stat = (id: string, lossRate: number, seed = 1) => {
    sim.loadScenario(splitScenario)
    sim.applySettings({ lossRate, seed })
    const s = sim.getSnapshot()
    const f = s.scenario.flows!.find((x) => x.id === id)!
    return flowStats(s.scenario, f, s.duration + 1)
  }
  it('without loss both deliver everything; UDP finishes sooner (no handshake, no acks)', () => {
    const t = stat('tcp', 0), u = stat('udp', 0)
    expect(t).toMatchObject({ delivered: 20, lost: 0, retransmissions: 0 })
    expect(u).toMatchObject({ delivered: 20, lost: 0 })
    expect(u.completedAt!).toBeLessThan(t.completedAt!)
  })
  it('with 30% loss TCP still delivers all 20 (retransmitting), UDP delivers fewer and never retransmits', () => {
    for (const seed of [1, 2, 3]) {
      const t = stat('tcp', 0.3, seed), u = stat('udp', 0.3, seed)
      expect(t.delivered, `seed ${seed}`).toBe(20)
      expect(t.retransmissions).toBeGreaterThan(0)
      expect(u.delivered).toBeLessThan(20)
      expect(u.lost).toBeGreaterThan(0)
      expect(u.lost).toBe(20 - u.delivered)
      expect(u.retransmissions).toBe(0)
    }
  })
  it('loss makes TCP slower than it was without loss', () => {
    expect(stat('tcp', 0.3).completedAt!).toBeGreaterThan(stat('tcp', 0).completedAt!)
  })
  it('compare refers to real flows; JSON validates that', () => {
    expect(parseScenario(exportScenario(splitScenario, 'x'))).toHaveProperty('scenario')
    expect(parseScenario(exportScenario({ ...splitScenario, compare: { a: 'tcp', b: 'nope' } }, 'x'))).toHaveProperty('error')
    expect(parseScenario(exportScenario({ ...splitScenario, compare: { a: 'tcp', b: 'tcp' } }, 'x'))).toHaveProperty('error')
  })
})
