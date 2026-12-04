import { describe, expect, it } from 'vitest'
import { DUP_ACK_THRESHOLD, MAX_TX, pathRtt, simulateFlow } from './flow'
import { placeholderScenario as base, windowScenario as w } from './scenarios'
import { arrivalAt, lastHop } from './simulation'
import { tcpStates } from './tcp'
import type { FlowSpec, PacketSpec, Scenario } from './types'

const flow: FlowSpec = { id: 'f', src: 'pc1', dst: 'srv', segments: 10, window: 4, start: 0 }
const lossless: Scenario = { ...base, packets: [] }
const lossy = (p: number): Scenario => ({ ...lossless, links: lossless.links.map((l) => (l.id === 'l3' ? { ...l, loss: p } : l)) })

const data = (ps: PacketSpec[]) => ps.filter((p) => /-seg\d+/.test(p.id))
const acks = (ps: PacketSpec[]) => ps.filter((p) => /-ack[1-9]/.test(p.id))
const delivered = (ps: PacketSpec[]) =>
  new Set(data(ps).filter((p) => p.dropAtHop === undefined).map((p) => Number(/seg(\d+)/.exec(p.id)![1])))
  .size

describe('simulateFlow, no loss', () => {
  const ps = simulateFlow(lossless, flow, 1)
  it('does a lossless handshake and then sends each segment exactly once', () => {
    expect(ps.slice(0, 3).map((p) => p.headers.l4.flags)).toEqual(['SYN', 'SYN, ACK', 'ACK'])
    expect(data(ps).map((p) => p.id)).toEqual(Array.from({ length: 10 }, (_, i) => `f-seg${i + 1}`))
    expect(ps.every((p) => p.lossExempt && p.dropAtHop === undefined)).toBe(true)
  })
  it('acknowledges cumulatively, one ACK per segment, ending at ack=11', () => {
    expect(acks(ps)).toHaveLength(10)
    expect(acks(ps).map((p) => p.headers.payload)).toEqual(Array.from({ length: 10 }, (_, i) => `ack=${i + 2}`))
  })
  it('never exceeds the window of unacknowledged segments', () => {
    const ackAt = (n: number) => arrivalAt(lossless, acks(ps)[n - 2], lastHop(acks(ps)[n - 2]))
    for (const seg of data(ps)) {
      const n = Number(/seg(\d+)/.exec(seg.id)![1])
      if (n > flow.window) expect(seg.start).toBeGreaterThanOrEqual(ackAt(n - flow.window + 1)) // ack of seg (n-window)
    }
  })
  it('takes the RTO from the path RTT', () => {
    expect(pathRtt(lossless, ['pc1', 'sw', 'rt', 'srv'])).toBe(12)
  })
  it('leaves both endpoints ESTABLISHED', () => {
    expect(tcpStates({ ...lossless, packets: ps }, 1000)).toEqual({ pc1: 'ESTABLISHED', srv: 'ESTABLISHED' })
  })
})

describe('simulateFlow, with loss', () => {
  it('is deterministic per seed', () => {
    expect(simulateFlow(lossy(0.3), flow, 4)).toEqual(simulateFlow(lossy(0.3), flow, 4))
  })
  it('retransmits until everything is delivered (usually) and never exceeds MAX_TX per segment', () => {
    let sawRetx = false
    for (let seed = 0; seed < 40; seed++) {
      const ps = simulateFlow(lossy(0.25), flow, seed)
      const perSeg = new Map<string, number>()
      for (const p of data(ps)) {
        const k = /seg(\d+)/.exec(p.id)![1]
        perSeg.set(k, (perSeg.get(k) ?? 0) + 1)
      }
      for (const n of perSeg.values()) expect(n).toBeLessThanOrEqual(MAX_TX)
      expect(new Set(ps.map((p) => p.id)).size).toBe(ps.length) // ids unique
      if ([...perSeg.values()].some((n) => n > 1)) sawRetx = true
    }
    expect(sawRetx).toBe(true)
    // with moderate loss and 3 retries nearly every seed delivers all 10 segments
    const full = Array.from({ length: 40 }, (_, seed) => delivered(simulateFlow(lossy(0.25), flow, seed))).filter((n) => n === 10)
    expect(full.length).toBeGreaterThan(30)
  })
  it('duplicate ACKs trigger a fast retransmit before the RTO', () => {
    let found = false
    for (let seed = 0; seed < 60 && !found; seed++) {
      const ps = simulateFlow(lossy(0.2), flow, seed)
      // the first retransmission of a segment, triggered by duplicate ACKs rather than the timer
      const fast = data(ps).find((p) => p.id.endsWith('-r1') && p.headers.payload.includes('fast retransmit'))
      if (!fast) continue
      found = true
      const n = Number(/seg(\d+)/.exec(fast.id)![1])
      const original = data(ps).find((p) => p.id === `f-seg${n}`)!
      expect(fast.start - original.start).toBeLessThan(Math.ceil(2.5 * 12)) // sooner than the RTO
      const dups = acks(ps).filter((p) => p.headers.payload === `ack=${n} (dup)`)
      expect(dups.length).toBeGreaterThanOrEqual(DUP_ACK_THRESHOLD)
    }
    expect(found).toBe(true)
  })
  it('gives up on a dead link instead of looping forever', () => {
    const ps = simulateFlow(lossy(1), flow, 1)
    expect(data(ps).length).toBeLessThanOrEqual(flow.window * MAX_TX)
    expect(delivered(ps)).toBe(0)
  })
  it('returns nothing for unreachable or address-less endpoints', () => {
    expect(simulateFlow({ ...lossless, links: [] }, flow, 1)).toEqual([])
    expect(simulateFlow(lossless, { ...flow, dst: 'sw' }, 1)).toEqual([])
  })
})

describe('window scenario', () => {
  it('is registered with a flow and no hand-written packets', () => {
    expect(w.flows).toHaveLength(1)
    expect(w.packets).toEqual([])
  })
})

import { simulateFlowDetailed, expandFlows } from './flow'
import { congestionScenario as cong } from './scenarios'

describe('congestion control', () => {
  const cflow: FlowSpec = { id: 'c', src: 'pc1', dst: 'srv', segments: 40, window: 16, start: 0, congestion: true }
  const run = (loss: number, seed = 1) => simulateFlowDetailed(lossy(loss), cflow, seed)

  it('records no trace without congestion control', () => {
    expect(simulateFlowDetailed(lossless, flow, 1).trace.points).toEqual([])
  })
  it('starts at 1, grows through slow start and never exceeds the receiver window', () => {
    const { points } = run(0).trace
    expect(points[0]).toMatchObject({ cwnd: 1, ssthresh: 16 })
    expect(points[1].cwnd).toBe(2) // first ACK: +1 segment
    for (let i = 1; i < points.length; i++) {
      expect(points[i].cwnd).toBeGreaterThanOrEqual(points[i - 1].cwnd)
      expect(points[i].tick).toBeGreaterThanOrEqual(points[i - 1].tick)
    }
    expect(Math.max(...points.map((p) => p.cwnd))).toBeLessThanOrEqual(16)
    expect(points.at(-1)!.cwnd).toBe(16)
  })
  it('keeps the number of segments in flight within cwnd', () => {
    const { packets, trace } = run(0)
    const segs = packets.filter((p) => /-seg\d+$/.test(p.id))
    const acks = packets.filter((p) => /-ack[1-9]/.test(p.id))
    const cwndAt = (t: number) => [...trace.points].reverse().find((p) => p.tick <= t)?.cwnd ?? 1
    for (const seg of segs) {
      const n = Number(/seg(\d+)/.exec(seg.id)![1])
      const ackedBefore = acks.filter((a) => arrivalAt(lossless, a, lastHop(a)) <= seg.start && Number(/ack=(\d+)/.exec(a.headers.payload)![1]) > 0)
      const base = Math.max(1, ...ackedBefore.map((a) => Number(/ack=(\d+)/.exec(a.headers.payload)![1])))
      expect(n - base + 1).toBeLessThanOrEqual(Math.max(1, Math.floor(cwndAt(seg.start))))
    }
  })
  it('reacts to loss: ssthresh halves and cwnd collapses to 1 on a timeout', () => {
    let sawCollapse = false, sawHalve = false
    for (let seed = 0; seed < 60; seed++) {
      const { points } = run(0.12, seed).trace
      for (let i = 1; i < points.length; i++) {
        const [a, b] = [points[i - 1], points[i]]
        if (b.ssthresh < a.ssthresh) {
          expect(b.ssthresh).toBe(Math.max(2, Math.floor(a.cwnd / 2)))
          if (b.cwnd === 1) sawCollapse = true
          else {
            expect(b.cwnd).toBe(b.ssthresh)
            sawHalve = true
          }
        }
      }
    }
    expect(sawCollapse).toBe(true)
    expect(sawHalve).toBe(true)
  })
  it('exposes traces on the expanded scenario only', () => {
    const expanded = expandFlows({ ...cong, packets: [] }, 2)
    expect(expanded.traces).toHaveLength(1)
    expect(expanded.traces![0].flowId).toBe('c')
    expect(expandFlows(lossless, 2).traces).toBeUndefined()
    expect(expandFlows({ ...lossless, flows: [flow] }, 2).traces).toEqual([]) // flow without congestion control
  })
})

import { bottleneckScenario as bn } from './scenarios'
import { hopDuration } from './simulation'

describe('bottleneck queueing', () => {
  const s: Scenario = { ...bn, packets: [] }
  const bflow = bn.flows![0]
  const cross = (p: PacketSpec) => {
    const i = p.path.findIndex((n, k) => (n === 'sw' && p.path[k + 1] === 'rt') || (n === 'rt' && p.path[k + 1] === 'sw'))
    return i
  }

  it('is deterministic and independent of the random-loss seed (the link has no random loss)', () => {
    const a = JSON.stringify(simulateFlow(s, bflow, 1))
    expect(JSON.stringify(simulateFlow(s, bflow, 99))).toBe(a)
  })
  it('creates congestion drops purely from the finite queue', () => {
    const ps = simulateFlow(s, bflow, 1)
    const drops = ps.filter((p) => p.dropAtHop !== undefined)
    expect(drops.length).toBeGreaterThan(0)
    // every drop happens at the bottleneck link's far side, on the way in or out
    for (const d of drops) expect(['sw', 'rt']).toContain(d.path[d.dropAtHop! - 1])
    expect(drops.some((d) => /-seg\d+/.test(d.id))).toBe(true)
  })
  it('serves packets no faster than serviceTicks and delays them behind earlier ones', () => {
    const ps = simulateFlow(s, bflow, 1).filter((p) => p.hopExtra && (p.dropAtHop === undefined || p.dropAtHop > cross(p)))
    const exits = ps
      .map((p) => {
        const i = cross(p)
        const enter = arrivalAt(s, p, i)
        return { enter, leave: enter + hopDuration(s, p, i) - 2 /* link latency = hopTicks */ }
      })
      .sort((a, b) => a.leave - b.leave)
    for (let k = 1; k < exits.length; k++) expect(exits[k].leave - exits[k - 1].leave).toBeGreaterThanOrEqual(3)
    expect(Math.max(...ps.map((p) => p.hopExtra![cross(p)]))).toBeGreaterThan(3) // someone had to wait
  })
  it('never holds more than queueLimit packets', () => {
    const ps = simulateFlow(s, bflow, 1).filter((p) => p.hopExtra && cross(p) >= 0 && (p.dropAtHop === undefined || p.dropAtHop > cross(p)))
    const spans = ps.map((p) => {
      const enter = arrivalAt(s, p, cross(p))
      return [enter, enter + p.hopExtra![cross(p)]] as const
    })
    for (const [t] of spans) expect(spans.filter(([a, d]) => a <= t && d > t).length).toBeLessThanOrEqual(5)
  })
  it('makes cwnd react to queue drops (halving or collapse) and keeps the flow completing', () => {
    const { packets, trace } = simulateFlowDetailed(s, bflow, 1)
    expect(trace.points.some((p, i) => i > 0 && p.ssthresh < trace.points[i - 1].ssthresh)).toBe(true)
    expect(delivered(packets)).toBeGreaterThanOrEqual(35)
  })
  it('keeps lossless-link behaviour unchanged (no hopExtra without serviceTicks)', () => {
    expect(simulateFlow(lossless, flow, 1).some((p) => p.hopExtra)).toBe(false)
  })
})

describe('one collapse per loss episode', () => {
  it('never records two collapses in a row without an ACK in between', () => {
    const cases: [Scenario, number][] = [[{ ...bn, packets: [] }, 1], [lossy(0.2), 3], [lossy(0.2), 8], [lossy(0.3), 5]]
    for (const [sc, seed] of cases) {
      const { points } = simulateFlowDetailed(sc, { ...flow, segments: 40, window: 16, congestion: true }, seed).trace
      // points[0] is the initial window, not a collapse, so a lost first segment may legitimately give 1, 1
      for (let i = 2; i < points.length; i++) expect(points[i - 1].cwnd === 1 && points[i].cwnd === 1).toBe(false)
    }
  })
})

import { simulateFlows } from './flow'
import { queueDepth } from './queue'
import { sharedScenario as shared } from './scenarios'

describe('flows sharing a bottleneck', () => {
  const s: Scenario = { ...shared, packets: [] }
  const [fa, fb] = shared.flows!
  const link = s.links.find((l) => l.id === 'l3')!

  it('runs all flows in one deterministic loop', () => {
    const run = () => JSON.stringify(simulateFlows(s, [fa, fb], 1))
    expect(run()).toBe(run())
    expect(simulateFlows(s, [fa, fb], 1)).toHaveLength(2)
  })
  it('gives every flow its own ids, ports and trace', () => {
    const [ra, rb] = simulateFlows(s, [fa, fb], 1)
    expect(ra.packets.every((p) => p.id.startsWith('a-'))).toBe(true)
    expect(rb.packets.every((p) => p.id.startsWith('b-'))).toBe(true)
    expect(ra.packets[0].headers.l4.srcPort).toBe(49300)
    expect(rb.packets[0].headers.l4.srcPort).toBe(49301)
    expect(ra.trace.flowId).toBe('a')
    expect(rb.trace.flowId).toBe('b')
    expect(rb.packets[0].start).toBe(12) // second flow starts later
  })
  it('lets one flow slow the other down through the shared queue', () => {
    const alone = simulateFlows(s, [fa], 1)[0]
    const together = simulateFlows(s, [fa, fb], 1)[0]
    expect(JSON.stringify(together.packets)).not.toBe(JSON.stringify(alone.packets))
    // when the last delivered data segment arrives: the competitor must make a finish later
    const finish = (r: typeof alone) =>
      durationOfScenario({ ...s, packets: r.packets.filter((p) => /-seg\d+/.test(p.id) && p.dropAtHop === undefined) })
    expect(finish(together)).toBeGreaterThan(finish(alone))
  })
  it('keeps the combined queue within its limit', () => {
    const expanded = expandFlows(shared, 1)
    const depths = Array.from({ length: durationOfScenario(expanded) * 2 }, (_, i) => queueDepth(expanded, link, i / 2))
    expect(Math.max(...depths)).toBe(link.queueLimit)
    expect(depths.every((d) => d <= link.queueLimit!)).toBe(true)
  })
  it('would overflow the limit if each flow had a private queue (proves the sharing)', () => {
    const [a, b] = [simulateFlows(s, [fa], 1)[0], simulateFlows(s, [fb], 1)[0]]
    const merged: Scenario = { ...s, packets: [...a.packets, ...b.packets] }
    const depths = Array.from({ length: durationOfScenario(merged) * 2 }, (_, i) => queueDepth(merged, link, i / 2))
    expect(Math.max(...depths)).toBeGreaterThan(link.queueLimit!)
  })
  it('traces both flows on the expanded scenario', () => {
    expect(expandFlows(shared, 1).traces?.map((t) => t.flowId)).toEqual(['a', 'b'])
  })
})

import { durationOf as durationOfScenario } from './simulation'
