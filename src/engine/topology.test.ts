import { describe, expect, it } from 'vitest'
import { addLink, addNode, nextIp, removeLink, removeNode } from './topology'
import { placeholderScenario as s } from './scenarios'
import { shortestPath } from './builder'
import { sim } from './simulation'

describe('topology editing', () => {
  it('adds nodes with unique ids, labels and fresh IPs for hosts', () => {
    const a = addNode(s, 'host', 10.4, 20)
    expect(a.scenario.nodes.at(-1)).toMatchObject({ id: 'n1', label: 'Host-3', kind: 'host', x: 10, y: 20, ip: '10.0.0.100' })
    const b = addNode(a.scenario, 'server', 0, 0)
    expect(b.id).toBe('n2')
    expect(b.scenario.nodes.at(-1)?.ip).toBe('10.0.0.101')
    expect(addNode(s, 'switch', 0, 0).scenario.nodes.at(-1)?.ip).toBeUndefined()
    expect(nextIp(s)).toBe('10.0.0.100')
    expect(s.nodes).toHaveLength(5) // input untouched
  })
  it('links nodes, refusing self-links, duplicates and unknown nodes', () => {
    const { scenario, id } = addNode(s, 'host', 0, 0)
    const linked = addLink(scenario, id, 'sw')!
    expect(linked.scenario.links.at(-1)).toEqual({ id: 'k1', a: 'n1', b: 'sw' })
    expect(addLink(linked.scenario, 'sw', 'n1')).toBeUndefined()
    expect(addLink(scenario, 'sw', 'sw')).toBeUndefined()
    expect(addLink(scenario, 'sw', 'ghost')).toBeUndefined()
    expect(shortestPath(linked.scenario, 'n1', 'srv')).toEqual(['n1', 'sw', 'rt', 'srv'])
  })
  it('removing a link drops the packets that used it', () => {
    const r = removeLink(s, 'l4') // rt <-> srv
    expect(r.links.map((l) => l.id)).not.toContain('l4')
    expect(r.packets.map((p) => p.id)).toEqual(['p4']) // only the LAN packet survives
  })
  it('removing a node drops its links and the packets through it', () => {
    const r = removeNode(s, 'sw')
    expect(r.nodes.map((n) => n.id)).not.toContain('sw')
    expect(r.links.map((l) => l.id)).toEqual(['l4'])
    expect(r.packets).toEqual([])
    expect(removeLink(s, 'nope')).toBe(s)
  })
})

describe('sim topology ops', () => {
  it('edits the topology and keeps layout reset sane', () => {
    sim.loadScenario(s)
    const id = sim.addNode('host', 1, 2)
    expect(sim.addLink(id, 'sw')).toBe(true)
    sim.moveNode('sw', 5, 5)
    sim.resetLayout()
    const { scenario } = sim.getSnapshot()
    expect(scenario.nodes.find((n) => n.id === id)).toBeDefined() // added node survives
    expect(scenario.nodes.find((n) => n.id === 'sw')?.x).toBe(340) // authored node is back in place
    sim.removeNode(id)
    expect(sim.getSnapshot().scenario.nodes.some((n) => n.id === id)).toBe(false)
    expect(sim.getSnapshot().scenario.links.some((l) => l.a === id || l.b === id)).toBe(false)
  })
})

import { setLinkProps, setNodeLabel } from './topology'
describe('property editing', () => {
  it('renames nodes, ignoring blank names and trimming', () => {
    expect(setNodeLabel(s, 'sw', '  Core  ').nodes.find((n) => n.id === 'sw')?.label).toBe('Core')
    expect(setNodeLabel(s, 'sw', '   ')).toBe(s)
    expect(setNodeLabel(s, 'sw', 'x'.repeat(50)).nodes.find((n) => n.id === 'sw')?.label).toHaveLength(24)
  })
  it('sets and clears latency and loss, clamping invalid values', () => {
    const link = (sc: typeof s) => sc.links.find((l) => l.id === 'l3')!
    const set = setLinkProps(s, 'l3', { latency: 5, loss: 0.3 })
    expect(link(set)).toMatchObject({ latency: 5, loss: 0.3 })
    expect(link(setLinkProps(set, 'l3', { loss: 7 })).loss).toBe(1)
    expect('loss' in link(setLinkProps(set, 'l3', { loss: 0 }))).toBe(false)
    expect('latency' in link(setLinkProps(set, 'l3', { latency: -2 }))).toBe(false)
    expect(link(setLinkProps(set, 'l3', { loss: null })).latency).toBe(5) // other props untouched
    expect('latency' in (s.links.find((l) => l.id === 'l3') as object)).toBe(false) // input untouched
  })
})

describe('bottleneck properties', () => {
  const link = (sc: typeof s) => sc.links.find((l) => l.id === 'l3')!
  it('sets serviceTicks and queueLimit, and drops the limit when the bottleneck is removed', () => {
    const a = setLinkProps(s, 'l3', { serviceTicks: 3 })
    expect(link(a).serviceTicks).toBe(3)
    const b = setLinkProps(a, 'l3', { queueLimit: 5.9 })
    expect(link(b).queueLimit).toBe(5)
    expect('queueLimit' in link(setLinkProps(b, 'l3', { queueLimit: 0 }))).toBe(false)
    const c = setLinkProps(b, 'l3', { serviceTicks: null })
    expect('serviceTicks' in link(c) || 'queueLimit' in link(c)).toBe(false)
  })
  it('ignores a queue limit on a link without a bottleneck', () => {
    expect('queueLimit' in link(setLinkProps(s, 'l3', { queueLimit: 4 }))).toBe(false)
  })
})

import { findFreeSpot, MIN_LINK_GAP, MIN_NODE_GAP } from './topology'
describe('findFreeSpot', () => {
  const clear = (sc: typeof s, p: { x: number; y: number }) =>
    sc.nodes.every((n) => Math.hypot(n.x - p.x, n.y - p.y) >= MIN_NODE_GAP - 1) &&
    sc.links.every((l) => {
      const a = sc.nodes.find((n) => n.id === l.a)!, b = sc.nodes.find((n) => n.id === l.b)!
      const dx = b.x - a.x, dy = b.y - a.y
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)))
      return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)) >= MIN_LINK_GAP - 1
    })

  it('keeps the requested spot when it is already free', () => {
    expect(findFreeSpot(s, 450, 450)).toEqual({ x: 450, y: 450 })
  })
  it('moves off a node and off a link (the bug: new nodes landed on the switch-router link)', () => {
    const onLink = findFreeSpot(s, 450, 230) // exactly between the switch and the router
    expect(onLink).not.toEqual({ x: 450, y: 230 })
    expect(clear(s, onLink)).toBe(true)
    const onNode = findFreeSpot(s, 340, 230) // exactly on the switch
    expect(clear(s, onNode)).toBe(true)
  })
  it('stays close to where it was asked for and is deterministic', () => {
    const p = findFreeSpot(s, 450, 230)
    expect(Math.hypot(p.x - 450, p.y - 230)).toBeLessThanOrEqual(70 * 3)
    expect(findFreeSpot(s, 450, 230)).toEqual(p)
  })
  it('finds a spot repeatedly as the canvas fills up', () => {
    let sc = s
    for (let i = 0; i < 8; i++) {
      const p = findFreeSpot(sc, 450, 230)
      expect(clear(sc, p)).toBe(true)
      sc = addNode(sc, 'host', p.x, p.y).scenario
    }
    expect(sc.nodes).toHaveLength(13)
  })
})
