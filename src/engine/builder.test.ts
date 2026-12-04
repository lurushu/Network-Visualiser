import { describe, expect, it } from 'vitest'
import { buildPacket, macFromIp, shortestPath } from './builder'
import { placeholderScenario as s } from './scenarios'

const req = { src: 'pc2', dst: 'srv', protocol: 'TCP', flags: 'SYN', payload: 'hi', start: 3 } as const

describe('shortestPath', () => {
  it('finds the fewest-hop route', () => {
    expect(shortestPath(s, 'pc2', 'srv')).toEqual(['pc2', 'sw', 'rt', 'srv'])
    expect(shortestPath(s, 'pc1', 'pc2')).toEqual(['pc1', 'sw', 'pc2'])
    expect(shortestPath(s, 'pc1', 'pc1')).toEqual(['pc1'])
  })
  it('returns undefined for disconnected nodes', () => {
    expect(shortestPath({ ...s, links: [] }, 'pc1', 'srv')).toBeUndefined()
  })
})

describe('buildPacket', () => {
  it('builds headers from node addresses', () => {
    const r = buildPacket(s, req, 'c1')
    if (!('packet' in r)) throw new Error('expected a packet')
    expect(r.packet.start).toBe(3)
    expect(r.packet.headers.l3).toMatchObject({ srcIp: '10.0.0.12', dstIp: '93.184.216.34', ttl: 64 }) // TTL as sent; routers lower it hop by hop (see ttl.ts)
    expect(r.packet.headers.l2.srcMac).toBe(macFromIp('10.0.0.12'))
    expect(r.packet.headers.l4).toMatchObject({ dstPort: 80, flags: 'SYN' })
  })
  it('rejects invalid requests with an error key', () => {
    expect(buildPacket(s, { ...req, dst: 'pc2' }, 'c1')).toEqual({ error: 'err.same' })
    expect(buildPacket(s, { ...req, dst: 'sw' }, 'c1')).toEqual({ error: 'err.noIp' })
    expect(buildPacket({ ...s, links: [] }, req, 'c1')).toEqual({ error: 'err.noRoute' })
  })
})

import { sim } from './simulation'
describe('sim.addPacket', () => {
  it('appends a packet at the current tick and extends the duration', () => {
    sim.loadScenario(s)
    sim.seek(5)
    const before = sim.getSnapshot().duration
    const r = sim.addPacket({ src: 'pc1', dst: 'pc2', protocol: 'UDP', flags: '', payload: 'x' })
    expect(r).toEqual({ id: 'c1' })
    const { scenario, duration } = sim.getSnapshot()
    expect(scenario.packets.at(-1)?.start).toBe(5)
    expect(duration).toBeGreaterThanOrEqual(before)
    expect(s.packets.some((p) => p.id === 'c1')).toBe(false) // original scenario untouched
    expect(sim.addPacket({ src: 'pc1', dst: 'pc1', protocol: 'UDP', flags: '', payload: '' })).toEqual({ error: 'err.same' })
  })
})

import { buildFlow } from './builder'
describe('buildFlow', () => {
  const req = { src: 'pc1', dst: 'srv', segments: 10, window: 4, congestion: true, start: 7 }
  it('builds a flow spec starting at the requested tick', () => {
    expect(buildFlow(s, req, 'u1')).toEqual({
      flow: { id: 'u1', src: 'pc1', dst: 'srv', segments: 10, window: 4, start: 7, congestion: true },
    })
    expect('congestion' in (buildFlow(s, { ...req, congestion: false }, 'u1') as { flow: object }).flow).toBe(false)
  })
  it('rejects invalid requests with an error key', () => {
    expect(buildFlow(s, { ...req, dst: 'pc1' }, 'u1')).toEqual({ error: 'err.same' })
    expect(buildFlow(s, { ...req, dst: 'sw' }, 'u1')).toEqual({ error: 'err.noIp' })
    expect(buildFlow({ ...s, links: [] }, req, 'u1')).toEqual({ error: 'err.noRoute' })
    for (const bad of [{ segments: 0 }, { segments: 201 }, { segments: 2.5 }, { window: 0 }, { window: 51 }])
      expect(buildFlow(s, { ...req, ...bad }, 'u1')).toEqual({ error: 'err.range' })
  })
})

describe('sim.addFlow', () => {
  it('adds a flow that expands into packets, and removes it again', () => {
    sim.loadScenario(s)
    sim.seek(3)
    const r = sim.addFlow({ src: 'pc2', dst: 'srv', segments: 5, window: 2, congestion: false })
    expect(r).toEqual({ id: 'u1' })
    let snap = sim.getSnapshot().scenario
    expect(snap.flows?.[0]).toMatchObject({ id: 'u1', start: 3 })
    expect(snap.packets.filter((p) => p.id.startsWith('u1-seg')).length).toBeGreaterThanOrEqual(5)
    expect(sim.addFlow({ src: 'pc2', dst: 'pc2', segments: 5, window: 2, congestion: false })).toEqual({ error: 'err.same' })
    sim.removeFlow('u1')
    snap = sim.getSnapshot().scenario
    expect(snap.flows).toEqual([])
    expect(snap.packets.some((p) => p.id.startsWith('u1-'))).toBe(false)
  })
})
