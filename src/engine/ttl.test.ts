import { describe, expect, it } from 'vitest'
import { ttlProfile } from './ttl'
import { diagnostic, ping } from './icmp'
import { addNode } from './topology'
import { sim } from './simulation'
import { arpScenario, placeholderScenario as lan, tracerouteScenario as tr, ttlLoopScenario as lp } from './scenarios'

const pkt = (s: typeof lan, id: string) => s.packets.find((p) => p.id === id)!

describe('ttlProfile', () => {
  it('only routers decrement, once per forwarding; the destination does not', () => {
    // pc1 -> sw -> rt -> srv: the switch is transparent, only the router lowers it
    expect(ttlProfile(lan, pkt(lan, 'p1'))).toEqual([64, 64, 63, 63])
    expect(ttlProfile(lan, pkt(lan, 'p4'))).toEqual([64, 64, 64]) // pc2 -> sw -> pc1: no router at all
  })
  it('counts down to 0 at the router where a traceroute probe expires', () => {
    expect(ttlProfile(tr, pkt(tr, 'tr1'))).toEqual([1, 1, 0])
    expect(ttlProfile(tr, pkt(tr, 'tr2'))).toEqual([2, 2, 1, 0])
    expect(ttlProfile(tr, pkt(tr, 'tr3'))).toEqual([3, 3, 2, 1, 1]) // reaches the server with TTL 1
  })
  it('follows a routing loop pass by pass', () => {
    // pc1 -> r1 -> r2 -> r1 -> r2 -> r1 -> r2: six router passes take TTL 6 down to 0
    expect(ttlProfile(lp, pkt(lp, 'loop'))).toEqual([6, 5, 4, 3, 2, 1, 0])
  })
  it('never goes below zero and has no TTL for ARP', () => {
    const p = { ...pkt(tr, 'tr1'), headers: { ...pkt(tr, 'tr1').headers, l3: { ...pkt(tr, 'tr1').headers.l3, ttl: 0 } } }
    expect(Math.min(...ttlProfile(tr, p)!)).toBe(0)
    expect(ttlProfile(arpScenario, arpScenario.packets[0])).toBeUndefined()
  })
  it('uses the sent TTL (64) for every authored and generated packet, not an arrival value', () => {
    for (const p of lan.packets) expect(p.headers.l3.ttl).toBe(64)
  })
})

describe('ping and diagnostics', () => {
  it('ping is an echo request plus the reply on the reversed path', () => {
    const [req, rep] = ping(lan, 'pc1', 'srv', 3, 'ping1')
    expect(req).toMatchObject({ id: 'ping1', start: 3, path: ['pc1', 'sw', 'rt', 'srv'] })
    expect(rep).toMatchObject({ id: 'ping1-reply', path: ['srv', 'rt', 'sw', 'pc1'], start: 3 + 6 })
    expect(rep.headers.l3).toMatchObject({ srcIp: '93.184.216.34', dstIp: '10.0.0.11' })
    expect(rep.headers.l4.flags).toBe('echo-reply')
  })
  it('validates requests with the same error keys as the other builders', () => {
    expect(diagnostic(lan, 'ping', 'pc1', 'pc1', 0)).toEqual({ error: 'err.same' })
    expect(diagnostic(lan, 'ping', 'pc1', 'sw', 0)).toEqual({ error: 'err.noIp' })
    expect(diagnostic({ ...lan, links: [] }, 'traceroute', 'pc1', 'srv', 0)).toEqual({ error: 'err.noRoute' })
  })
  it('numbers runs so ids never clash', () => {
    const first = diagnostic(lan, 'ping', 'pc1', 'srv', 0)
    if (!('packets' in first)) throw new Error('expected packets')
    const again = diagnostic({ ...lan, packets: [...lan.packets, ...first.packets] }, 'ping', 'pc1', 'srv', 0)
    if (!('packets' in again)) throw new Error('expected packets')
    expect(first.packets[0].id).toBe('ping1')
    expect(again.packets[0].id).toBe('ping2')
    const t1 = diagnostic(tr, 'traceroute', 'pc1', 'srv', 0)
    if (!('packets' in t1)) throw new Error('expected packets')
    expect(t1.packets[0].id).toBe('tr1.1') // authored 'tr1' of the traceroute scenario is not a UI run
    expect(new Set([...tr.packets, ...t1.packets].map((p) => p.id)).size).toBe(tr.packets.length + t1.packets.length)
  })
  it('sim.addDiagnostic appends packets at the current tick and reports errors', () => {
    sim.loadScenario(lan)
    sim.seek(4)
    const r = sim.addDiagnostic('ping', 'pc2', 'srv')
    expect(r).toEqual({ id: 'ping1' })
    const added = sim.getSnapshot().scenario.packets.filter((p) => p.id.startsWith('ping1'))
    expect(added.map((p) => p.start)).toEqual([4, 4 + 6])
    expect(sim.addDiagnostic('traceroute', 'pc2', 'pc2')).toEqual({ error: 'err.same' })
  })
  it('routers added in the editor get an IP (so they can answer traceroute), switches do not', () => {
    const { scenario, id } = addNode(lan, 'router', 0, 0)
    expect(scenario.nodes.find((n) => n.id === id)?.ip).toBeDefined()
    expect(addNode(lan, 'switch', 0, 0).scenario.nodes.at(-1)?.ip).toBeUndefined()
  })
})
