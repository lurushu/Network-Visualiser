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
    expect(r.packet.headers.l3).toMatchObject({ srcIp: '10.0.0.12', dstIp: '93.184.216.34', ttl: 61 })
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
