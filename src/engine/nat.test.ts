import { describe, expect, it } from 'vitest'
import { arrivalAt, lastHop } from './simulation'
import { natScenario as s } from './scenarios'
import { natTable } from './tables'
import { exportScenario, parseScenario } from './serialize'

const pk = (id: string) => s.packets.find((p) => p.id === id)!
const end = (id: string) => arrivalAt(s, pk(id), lastHop(pk(id)))

describe('NAT scenario', () => {
  it('each leg starts only after the leg feeding it has arrived at the router', () => {
    expect(pk('nat-1-out').start).toBeGreaterThanOrEqual(end('nat-1-in'))
    expect(pk('nat-2-out').start).toBeGreaterThanOrEqual(end('nat-2-in'))
    expect(pk('nat-1-deliver').start).toBeGreaterThanOrEqual(end('nat-1-back'))
    expect(pk('nat-2-deliver').start).toBeGreaterThanOrEqual(end('nat-2-back'))
  })
  it('rewrites the source on the way out and the destination on the way back, using the public IP', () => {
    expect(pk('nat-1-in').headers.l3.srcIp).toBe('10.0.0.11')
    expect(pk('nat-1-out').headers.l3.srcIp).toBe('203.0.113.5')
    expect(pk('nat-1-back').headers.l3.dstIp).toBe('203.0.113.5')
    expect(pk('nat-1-deliver').headers.l3.dstIp).toBe('10.0.0.11')
    expect(pk('nat-1-deliver').headers.l4.dstPort).toBe(49200)
  })
  it('PAT: both hosts use source port 49200 inside but get different public ports', () => {
    expect(pk('nat-1-in').headers.l4.srcPort).toBe(49200)
    expect(pk('nat-2-in').headers.l4.srcPort).toBe(49200)
    const [a, b] = [pk('nat-1-out'), pk('nat-2-out')].map((p) => p.headers.l4.srcPort)
    expect(a).not.toBe(b)
  })
  it('the NAT table grows when translated packets leave the router and counts later hits', () => {
    expect(natTable(s, 'rt', 0)).toEqual([])
    expect(natTable(s, 'rt', pk('nat-1-out').start)).toEqual([{ inside: '10.0.0.11:49200', outside: '203.0.113.5:61001', hits: 1, since: 4 }])
    expect(natTable(s, 'rt', pk('nat-2-out').start)).toHaveLength(2)
    const final = natTable(s, 'rt', 999)
    expect(final.map((r) => r.hits)).toEqual([2, 2]) // one outbound + one return each
    expect(final.map((r) => r.outside)).toEqual(['203.0.113.5:61001', '203.0.113.5:61002'])
  })
  it('an unsolicited inbound packet has no mapping: it adds no row and is dropped at the router', () => {
    const u = pk('nat-unsolicited')
    expect(u.dropAtHop).toBe(1)
    expect(u.path[u.dropAtHop!]).toBe('rt')
    expect(natTable(s, 'rt', 999).some((r) => r.outside.endsWith(':61999'))).toBe(false)
  })
  it('the router is the NAT device and survives a JSON round trip including nat tags', () => {
    expect(s.nodes.find((n) => n.id === 'rt')!.natIp).toBe('203.0.113.5')
    const r = parseScenario(exportScenario(s, 'NAT'))
    if ('error' in r) throw new Error(r.error)
    expect(r.scenario.packets.find((p) => p.id === 'nat-1-out')!.nat).toEqual(pk('nat-1-out').nat)
  })
  it('import rejects a nat tag pointing at an unknown router', () => {
    const bad = JSON.parse(exportScenario(s, 'NAT'))
    bad.scenario.packets[2].nat.router = 'ghost'
    expect('error' in parseScenario(JSON.stringify(bad))).toBe(true)
  })
})
