import { describe, expect, it } from 'vitest'
import { durationOf, lastPacket, visiblePackets } from './simulation'
import { placeholderScenario as s } from './scenarios'

describe('simulation engine', () => {
  it('computes duration from the latest-finishing packet', () => {
    expect(durationOf(s)).toBe(20)
  })
  it('shows no packets before start and after the end', () => {
    expect(visiblePackets(s, -1)).toHaveLength(0)
    expect(visiblePackets(s, 100)).toHaveLength(0)
  })
  it('interpolates position along the first hop', () => {
    const [p] = visiblePackets(s, 1)
    expect(p.spec.id).toBe('p1')
    expect(p.x).toBeCloseTo(230) // halfway pc1(120) -> sw(340)
  })
  it('returns the most recently launched packet', () => {
    expect(lastPacket(s, 0)?.id).toBe('p1')
    expect(lastPacket(s, 5)?.id).toBe('p4')
    expect(lastPacket(s, -1)).toBeUndefined()
  })
})

import { protocolColor, sim } from './simulation'
describe('seek & colors', () => {
  it('clamps seek to the timeline', () => {
    sim.seek(999)
    expect(sim.getSnapshot().time).toBe(sim.getSnapshot().duration)
    sim.seek(-5)
    expect(sim.getSnapshot().time).toBe(0)
  })
  it('falls back to a neutral color for unknown protocols', () => {
    expect(protocolColor('TCP')).not.toBe(protocolColor('XYZ'))
  })
})

import { scenarios } from './scenarios'
describe('scenarios', () => {
  it('only reference existing nodes and have unique packet ids', () => {
    for (const sc of scenarios) {
      const ids = new Set(sc.nodes.map((n) => n.id))
      expect(new Set(sc.packets.map((p) => p.id)).size).toBe(sc.packets.length)
      for (const p of sc.packets) for (const n of p.path) expect(ids.has(n)).toBe(true)
    }
  })
})

import { eventsOf } from './simulation'
describe('eventsOf', () => {
  it('emits one sorted event per hop', () => {
    const ev = eventsOf(s)
    expect(ev).toHaveLength(3 + 3 + 3 + 2)
    expect(ev.map((e) => e.tick)).toEqual([...ev.map((e) => e.tick)].sort((a, b) => a - b))
  })
})

describe('moveNode', () => {
  it('moves a node without mutating the original scenario', () => {
    const before = sim.getSnapshot().scenario
    sim.moveNode('sw', 1, 2)
    const n = sim.getSnapshot().scenario.nodes.find((x) => x.id === 'sw')
    expect(n).toMatchObject({ x: 1, y: 2 })
    expect(before.nodes.find((x) => x.id === 'sw')?.x).toBe(340)
  })
})
