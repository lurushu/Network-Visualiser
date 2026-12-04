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
