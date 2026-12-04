import { describe, expect, it } from 'vitest'
import { traceroute, ttlLoop } from './icmp'
import { tracerouteScenario as tr, ttlLoopScenario as lp, placeholderScenario as lan } from './scenarios'
import { arrivalAt, eventsOf, lastHop, visiblePackets } from './simulation'
import { routeTable } from './tables'
import { parseScenario, exportScenario } from './serialize'

const byId = (s: typeof tr, id: string) => s.packets.find((p) => p.id === id)!

describe('traceroute', () => {
  it('sends probes with increasing TTL until the destination answers', () => {
    const probes = tr.packets.filter((p) => !p.id.endsWith('-reply')).map((p) => p.headers.l3.ttl)
    expect(probes).toEqual([1, 2, 3])
    expect(byId(tr, 'tr3-reply').headers.l4.flags).toBe('echo-reply')
    expect(byId(tr, 'tr3').dropAtHop).toBeUndefined() // the last probe is not expired
  })
  it('expires each probe at the router where the TTL reaches 0; switches do not count', () => {
    const p1 = byId(tr, 'tr1')
    expect(p1.path).toEqual(['pc1', 'sw', 'r1']) // TTL=1 dies at the first ROUTER, passing the switch
    expect(p1.dropAtHop).toBe(2)
    expect(p1.dropReason).toBe('ttl')
    expect(byId(tr, 'tr2').path).toEqual(['pc1', 'sw', 'r1', 'r2'])
  })
  it('answers with Time Exceeded from the router that expired the packet', () => {
    const r = byId(tr, 'tr1-reply')
    expect(r.path).toEqual(['r1', 'sw', 'pc1'])
    expect(r.headers.l3).toMatchObject({ srcIp: '10.0.0.1', dstIp: '10.0.0.11', protocol: 'ICMP' })
    expect(r.headers.l4.flags).toBe('ttl-exceeded')
    expect(r.start).toBe(arrivalAt(tr, byId(tr, 'tr1'), lastHop(byId(tr, 'tr1')))) // sent the moment the probe arrives
  })
  it('keeps a router without an IP silent (no reply, like "* * *")', () => {
    expect(tr.packets.some((p) => p.id === 'tr2-reply')).toBe(false)
    expect(byId(tr, 'tr2').dropAtHop).toBe(3)
  })
  it('sends probes one after another, never overlapping', () => {
    const starts = ['tr1', 'tr2', 'tr3'].map((id) => byId(tr, id).start)
    expect(starts[1]).toBeGreaterThan(arrivalAt(tr, byId(tr, 'tr1-reply'), lastHop(byId(tr, 'tr1-reply'))))
    expect(starts[2]).toBeGreaterThan(arrivalAt(tr, byId(tr, 'tr2'), lastHop(byId(tr, 'tr2')))) // waited out the silent hop
  })
  it('works on a plain LAN too and returns nothing for impossible traces', () => {
    // the LAN's only router has no IP: TTL=1 dies silently there, TTL=2 reaches the server
    const probes = traceroute(lan, 'pc1', 'srv').filter((p) => !p.id.endsWith('-reply'))
    expect(probes.map((p) => p.headers.l3.ttl)).toEqual([1, 2])
    expect(probes.map((p) => p.dropAtHop)).toEqual([2, undefined])
    expect(traceroute(lan, 'pc1', 'sw')).toEqual([]) // switch has no IP
    expect(traceroute({ ...lan, links: [] }, 'pc1', 'srv')).toEqual([])
  })
  it('marks TTL expiry as a drop event with a reason', () => {
    const drops = eventsOf(tr).filter((e) => e.kind === 'drop')
    expect(drops.map((d) => [d.packetId, d.to, d.reason])).toEqual([['tr1', 'r1', 'ttl'], ['tr2', 'r2', 'ttl']])
  })
})

describe('routing loop', () => {
  const pkt = byId(lp, 'loop')
  it('bounces between the two routers until TTL=6 is used up', () => {
    expect(pkt.path).toEqual(['pc1', 'r1', 'r2', 'r1', 'r2', 'r1', 'r2'])
    expect(pkt.dropAtHop).toBe(6)
    expect(pkt.headers.l3.ttl).toBe(6)
    expect(pkt.path.filter((n) => n.startsWith('r'))).toHaveLength(6) // one decrement per router pass
  })
  it('the router where the TTL expired reports back to the sender', () => {
    const r = byId(lp, 'loop-reply')
    expect(r.path).toEqual(['r2', 'r1', 'pc1'])
    expect(r.headers.l3.srcIp).toBe('10.0.1.1')
  })
  it('draws the packet on every pass and then removes it', () => {
    const last = arrivalAt(lp, pkt, 6)
    expect(visiblePackets(lp, last - 1).some((v) => v.spec.id === 'loop')).toBe(true)
    expect(visiblePackets(lp, last + 0.5).some((v) => v.spec.id === 'loop')).toBe(false)
  })
  it('counts every pass through a router in its routing table', () => {
    const hits = (id: string, prefix: string, t = 1000) => routeTable(lp, id, t).find((r) => r.prefix === prefix)!.hits
    expect(hits('r1', '93.184.216.0/24')).toBe(3) // hops 1, 3, 5
    expect(hits('r2', '93.184.216.0/24')).toBe(2) // hops 2, 4 — the 6th pass expired instead of being forwarded
    expect(hits('r1', '93.184.216.0/24', arrivalAt(lp, pkt, 3))).toBe(2) // counted as time advances
  })
  it('handles degenerate input', () => {
    expect(ttlLoop(lp, 'pc1', ['r1'], '1.2.3.4', 5)).toEqual([])
    expect(ttlLoop(lp, 'pc1', ['r1', 'r2'], '1.2.3.4', 0)).toEqual([])
    expect(ttlLoop(lp, 'r1', ['r1', 'r2'], '1.2.3.4', 3).length).toBeGreaterThan(0)
  })
})

describe('JSON', () => {
  it('round-trips dropReason and validates it', () => {
    const r = parseScenario(exportScenario(tr, 'x'))
    expect('scenario' in r && r.scenario.packets.find((p) => p.id === 'tr1')?.dropReason).toBe('ttl')
    const bad = structuredClone(tr) as any
    bad.packets[0].dropReason = 'nope'
    expect(parseScenario(JSON.stringify({ format: 'network-visualiser/scenario', version: 1, scenario: bad }))).toMatchObject({
      error: expect.stringContaining('dropReason'),
    })
  })
})
