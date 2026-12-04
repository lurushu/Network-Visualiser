import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sim } from './simulation'
import { exportScenario } from './serialize'
import { loadModule, saveModule, MODULES } from '../modules'
import { placeholderScenario as s, dnsScenario } from './scenarios'

const dirty = () => sim.getSnapshot().dirty

describe('unsaved-edit tracking', () => {
  beforeEach(() => sim.loadScenario(s))

  it('starts clean after loading a scenario', () => {
    expect(dirty()).toBe(false)
  })
  it('stays clean for playback, layout and seed changes', () => {
    // (play/pause need requestAnimationFrame, which does not exist in the Node test environment)
    sim.step(1); sim.seek(3); sim.setSpeed(2); sim.reset()
    sim.moveNode('sw', 10, 10)
    sim.resetLayout()
    sim.reseed()
    expect(dirty()).toBe(false)
  })
  it('becomes dirty after every kind of scenario edit', () => {
    const edits: [string, () => unknown][] = [
      ['addNode', () => sim.addNode('host', 0, 0)],
      ['addLink', () => sim.addLink('pc1', 'pc2')],
      ['removeLink', () => sim.removeLink('l1')],
      ['removeNode', () => sim.removeNode('pc2')],
      ['renameNode', () => sim.renameNode('sw', 'Core')],
      ['setLink', () => sim.setLink('l3', { latency: 5 })],
      ['addPacket', () => sim.addPacket({ src: 'pc1', dst: 'srv', protocol: 'UDP', flags: '', payload: '' })],
      ['addFlow', () => sim.addFlow({ src: 'pc1', dst: 'srv', segments: 3, window: 2, congestion: false })],
      ['addDiagnostic', () => sim.addDiagnostic('ping', 'pc1', 'srv')],
    ]
    for (const [name, edit] of edits) {
      sim.loadScenario(s)
      expect(dirty(), `${name}: clean before`).toBe(false)
      edit()
      expect(dirty(), `${name}: dirty after`).toBe(true)
    }
  })
  it('stays clean when an edit is rejected', () => {
    sim.addPacket({ src: 'pc1', dst: 'pc1', protocol: 'UDP', flags: '', payload: '' })
    sim.addFlow({ src: 'pc1', dst: 'pc1', segments: 3, window: 2, congestion: false })
    sim.addDiagnostic('ping', 'pc1', 'sw')
    expect(sim.addLink('pc1', 'pc1')).toBe(false)
    expect(dirty()).toBe(false)
  })
  it('is cleared by loading another scenario, importing, and exporting', () => {
    sim.renameNode('sw', 'Core')
    sim.loadScenario(dnsScenario)
    expect(dirty()).toBe(false)
    sim.renameNode('sw', 'Core')
    expect(sim.importJson(exportScenario(s, 'x'))).toEqual({ ok: true })
    expect(dirty()).toBe(false)
    sim.renameNode('sw', 'Core')
    sim.exportJson('x')
    expect(dirty()).toBe(false)
  })
  it('survives reseed and reset-layout once dirty', () => {
    sim.renameNode('sw', 'Core')
    sim.reseed()
    sim.resetLayout()
    expect(dirty()).toBe(true)
  })
})

describe('remembered module', () => {
  const mem = new Map<string, string>()
  const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) }
  afterEach(() => mem.clear())

  it('defaults to Overview and round-trips a saved module', () => {
    expect(loadModule(store)).toBe('overview')
    saveModule('routing', store)
    expect(loadModule(store)).toBe('routing')
  })
  it('ignores unknown values and storage that throws', () => {
    mem.set('module', 'deleted-module')
    expect(loadModule(store)).toBe(MODULES[0].id)
    const broken = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') } }
    expect(loadModule(broken)).toBe(MODULES[0].id)
    expect(() => saveModule('tcp', broken)).not.toThrow()
    expect(loadModule(undefined)).toBe(MODULES[0].id) // no localStorage in this environment
  })
})
