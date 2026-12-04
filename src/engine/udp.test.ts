import { describe, expect, it } from 'vitest'
import { simulateFlows } from './flow'
import { flowStats } from './flowstats'
import { expandFlows } from './flow'
import { buildFlow } from './builder'
import { parseScenario, exportScenario } from './serialize'
import { udpScenario as u, bottleneckScenario, placeholderScenario as base } from './scenarios'
import { durationOf } from './simulation'
import type { Scenario } from './types'

const [udp, tcp] = u.flows!
const s: Scenario = { ...u, packets: [] }

describe('UDP flows', () => {
  const [ru] = simulateFlows(s, [udp], 1)
  it('send datagrams at a constant rate with no handshake, ACKs or retransmissions', () => {
    expect(ru.packets).toHaveLength(80)
    expect(ru.packets.every((p) => p.headers.l3.protocol === 'UDP' && p.headers.l4.dstPort === 5001)).toBe(true)
    expect(ru.packets.map((p) => p.start)).toEqual(Array.from({ length: 80 }, (_, i) => i * 4))
    expect(ru.packets.some((p) => /-r\d|syn|ack/.test(p.id))).toBe(false)
    expect(ru.trace.points).toEqual([])
  })
  it('does not back off when packets are lost (the sender never reacts)', () => {
    const lossy: Scenario = { ...s, links: s.links.map((l) => (l.id === 'l4' ? { ...l, loss: 0.5 } : l)) }
    const [r] = simulateFlows(lossy, [udp], 3)
    expect(r.packets.filter((p) => p.dropAtHop !== undefined).length).toBeGreaterThan(10)
    expect(r.packets.map((p) => p.start)).toEqual(ru.packets.map((p) => p.start)) // same send times
    expect(r.packets).toHaveLength(80) // nothing resent
  })
  it('squeezes a TCP flow that shares the bottleneck', () => {
    const aloneTcp = simulateFlows(s, [tcp], 1)[0]
    const shared = simulateFlows(s, [udp, tcp], 1)[1]
    const done = (r: typeof aloneTcp) =>
      durationOf({ ...s, packets: r.packets.filter((p) => /-seg\d+/.test(p.id) && p.dropAtHop === undefined) })
    expect(done(shared)).toBeGreaterThan(done(aloneTcp))
    // TCP reacts to the congestion (UDP does not)
    expect(shared.trace.points.some((p, i) => i > 0 && p.ssthresh < shared.trace.points[i - 1].ssthresh)).toBe(true)
  })
  it('shares one queue chronologically: UDP also waits behind the TCP backlog', () => {
    const maxWait = (ps: { hopExtra?: number[] }[]) => Math.max(0, ...ps.flatMap((p) => p.hopExtra ?? [0]))
    const alone = simulateFlows(s, [udp], 1)[0].packets
    const together = simulateFlows(s, [udp, tcp], 1)[0].packets
    expect(maxWait(alone)).toBe(3) // alone it never queues behind anything: just its own service time
    expect(maxWait(together)).toBeGreaterThan(3) // with TCP in the queue it has to wait
  })
})

describe('flowStats', () => {
  const expanded = expandFlows(u, 1)
  it('counts sent, lost, retransmitted and delivered segments as of time t', () => {
    const f = (t: number) => flowStats(expanded, tcp, t)
    expect(f(0)).toMatchObject({ sent: 0, delivered: 0, lost: 0, retransmissions: 0, completedAt: undefined })
    const end = flowStats(expanded, tcp, 10_000)
    expect(end.delivered).toBe(30)
    expect(end.sent).toBeGreaterThanOrEqual(30)
    expect(end.sent - end.retransmissions).toBe(30) // each segment is sent once for the first time
    expect(end.completedAt).toBeDefined()
    expect(end.lost).toBe(expanded.packets.filter((p) => p.id.startsWith('t-seg') && p.dropAtHop !== undefined).length)
    // monotonic over time
    let prev = f(0)
    for (let t = 1; t < 400; t += 7) {
      const cur = f(t)
      expect(cur.sent).toBeGreaterThanOrEqual(prev.sent)
      expect(cur.delivered).toBeGreaterThanOrEqual(prev.delivered)
      expect(cur.lost).toBeGreaterThanOrEqual(prev.lost)
      prev = cur
    }
  })
  it('reports UDP datagrams and never calls an incomplete transfer finished', () => {
    const end = flowStats(expanded, udp, 10_000)
    expect(end).toMatchObject({ kind: 'udp', sent: 80, retransmissions: 0 })
    expect(end.delivered + end.lost).toBe(80)
    if (end.lost > 0) expect(end.completedAt).toBeUndefined() // lost datagrams are never resent
  })
  it('ignores packets of other flows', () => {
    const none = flowStats(expanded, { ...tcp, id: 'zzz' }, 10_000)
    expect(none).toMatchObject({ sent: 0, delivered: 0 })
    expect(flowStats(bottleneckScenario, bottleneckScenario.flows![0], 5).sent).toBe(0) // unexpanded scenario
  })
})

describe('UDP in builder and JSON', () => {
  const req = { src: 'pc1', dst: 'srv', kind: 'udp', segments: 10, window: 4, interval: 3, congestion: true, start: 2 } as const
  it('builds UDP flows and validates the interval', () => {
    expect(buildFlow(base, req, 'u1')).toEqual({
      flow: { id: 'u1', src: 'pc1', dst: 'srv', segments: 10, window: 1, start: 2, kind: 'udp', interval: 3 },
    })
    expect(buildFlow(base, { ...req, interval: 0 }, 'u1')).toEqual({ error: 'err.range' })
    expect(buildFlow(base, { ...req, interval: 51 }, 'u1')).toEqual({ error: 'err.range' })
    expect('flow' in buildFlow(base, { ...req, window: 0 }, 'u1')).toBe(true) // window is irrelevant for UDP
  })
  it('round-trips and validates kind/interval', () => {
    expect('scenario' in parseScenario(exportScenario(u, 'x'))).toBe(true)
    const bad = (patch: Record<string, unknown>) =>
      parseScenario(JSON.stringify({ format: 'network-visualiser/scenario', version: 1, scenario: { ...base, flows: [{ ...udp, ...patch }] } }))
    expect(bad({ kind: 'sctp' })).toMatchObject({ error: expect.stringContaining('kind') })
    expect(bad({ interval: -1 })).toMatchObject({ error: expect.stringContaining('interval') })
  })
})
