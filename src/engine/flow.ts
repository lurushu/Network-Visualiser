import { macFromIp, shortestPath } from './builder'
import { lossHop } from './loss'
import { arrivalAt, lastHop } from './simulation'
import type { CwndPoint, FlowSpec, FlowTrace, PacketSpec, Scenario } from './types'

export const DUP_ACK_THRESHOLD = 3
export const MAX_TX = 4 // original transmission + 3 retransmissions

type Ev =
  | { tick: number; kind: 'data'; seq: number }
  | { tick: number; kind: 'ack'; ack: number }
  | { tick: number; kind: 'timeout'; seq: number; tx: number }
const ORDER = { data: 0, ack: 1, timeout: 2 } as const

/** Round-trip time of the flow's path in ticks (no queueing). */
export function pathRtt(s: Scenario, path: string[]): number {
  const probe = { id: 'rtt', path, start: 0, hopTicks: 2 } as PacketSpec
  return 2 * arrivalAt(s, probe, path.length - 1)
}

/**
 * Event-driven simulation of one bulk TCP transfer, returned as packets.
 *
 * Handshake (lossless) -> sender keeps up to `window` unacknowledged segments in flight.
 * The receiver answers every data segment with a cumulative ACK (next expected seq), so
 * out-of-order arrivals produce duplicate ACKs. The sender slides its window on new ACKs,
 * fast-retransmits after 3 duplicate ACKs and retransmits on RTO. Link loss is the same
 * seeded loss as everywhere else, applied to data and ACKs alike.
 *
 * Every returned packet is `lossExempt` with its fate (`dropAtHop`) already decided,
 * so resolveLoss leaves it alone.
 */
export function simulateFlow(s: Scenario, f: FlowSpec, seed: number): PacketSpec[] {
  return simulateFlowDetailed(s, f, seed).packets
}

/** Like simulateFlow, but also returns the congestion-window trace (empty without congestion control). */
export function simulateFlowDetailed(s: Scenario, f: FlowSpec, seed: number): { packets: PacketSpec[]; trace: FlowTrace } {
  const path = shortestPath(s, f.src, f.dst)
  const src = s.nodes.find((n) => n.id === f.src)
  const dst = s.nodes.find((n) => n.id === f.dst)
  const empty = { packets: [] as PacketSpec[], trace: { flowId: f.id, points: [] as CwndPoint[] } }
  if (!path || path.length < 2 || !src?.ip || !dst?.ip) return empty
  const back = [...path].reverse()
  const rto = f.rto ?? Math.ceil(2.5 * pathRtt(s, path))
  const packets: PacketSpec[] = []
  const events: Ev[] = []

  const make = (id: string, p: string[], start: number, fwd: boolean, flags: string, payload: string): PacketSpec => {
    const [a, b] = fwd ? [src, dst] : [dst, src]
    return {
      id, path: p, start, hopTicks: 2, lossExempt: true,
      headers: {
        l2: { srcMac: macFromIp(a.ip!), dstMac: macFromIp(b.ip!), etherType: '0x0800 (IPv4)' },
        l3: { srcIp: a.ip!, dstIp: b.ip!, protocol: 'TCP', ttl: 64 - (p.length - 1) },
        l4: { srcPort: fwd ? 49300 : 80, dstPort: fwd ? 80 : 49300, flags },
        payload,
      },
    }
  }
  /** Register a packet, decide its fate, and return its arrival tick (undefined if lost). */
  const launch = (p: PacketSpec, lossless = false): number | undefined => {
    const drop = lossless ? undefined : lossHop(s, p, seed)
    packets.push(drop === undefined ? p : { ...p, dropAtHop: drop })
    return drop === undefined ? arrivalAt(s, p, lastHop(p)) : undefined
  }

  // --- handshake (never lost, so the flow always starts) ---
  const syn = make(`${f.id}-syn`, path, f.start, true, 'SYN', 'SYN')
  const synAt = launch(syn, true)!
  const synack = make(`${f.id}-synack`, back, synAt, false, 'SYN, ACK', 'SYN-ACK')
  const synackAt = launch(synack, true)!
  const ack0 = make(`${f.id}-ack0`, path, synackAt, true, 'ACK', 'ACK — connection established')
  launch(ack0, true)

  // --- data transfer ---
  const tx = new Map<number, number>()
  let base = 1, next = 1, expected = 1, lastAck = 1, dup = 0, acks = 0, sendFree = synackAt + 1
  const buffered = new Set<number>()

  const send = (seq: number, now: number, why?: 'fast' | 'rto') => {
    if ((tx.get(seq) ?? 0) >= MAX_TX) return // give up on this segment (applies to RTO and fast retransmit alike)
    const t = Math.max(now, sendFree)
    sendFree = t + 1 // one segment per tick leaves the sender
    const k = tx.get(seq) ?? 0
    tx.set(seq, k + 1)
    const id = k === 0 ? `${f.id}-seg${seq}` : `${f.id}-seg${seq}-r${k}`
    const note = why === 'fast' ? ' (fast retransmit)' : k === 0 ? '' : ` (retransmission #${k})`
    const at = launch(make(id, path, t, true, 'PSH, ACK', `seq=${seq}/${f.segments}${note}`))
    if (at !== undefined) events.push({ tick: at, kind: 'data', seq })
    events.push({ tick: t + rto, kind: 'timeout', seq, tx: k })
  }
  // congestion control (Reno-like): slow start below ssthresh, then +1 segment per RTT
  const trace: CwndPoint[] = []
  let cwnd = f.congestion ? 1 : f.window
  let ssthresh = f.window
  const mark = (tick: number) => {
    if (f.congestion) trace.push({ tick, cwnd: Math.round(cwnd * 100) / 100, ssthresh })
  }
  const inFlightLimit = () => Math.max(1, Math.min(f.window, Math.floor(cwnd)))
  const pump = (now: number) => {
    while (next <= f.segments && next < base + inFlightLimit()) send(next++, now)
  }
  const sendAck = (a: number, now: number) => {
    const p = make(`${f.id}-ack${++acks}`, back, now, false, 'ACK', `ack=${a}${a === lastAck ? ' (dup)' : ''}`)
    lastAck = a
    const at = launch(p)
    if (at !== undefined) events.push({ tick: at, kind: 'ack', ack: a })
  }

  mark(synackAt + 1)
  pump(synackAt + 1)
  for (let guard = 0; events.length && guard < 20000; guard++) {
    events.sort((a, b) => a.tick - b.tick || ORDER[a.kind] - ORDER[b.kind])
    const e = events.shift()!
    if (e.kind === 'data') {
      buffered.add(e.seq)
      while (buffered.has(expected)) buffered.delete(expected++)
      sendAck(expected, e.tick)
    } else if (e.kind === 'ack') {
      if (e.ack > base) {
        if (f.congestion) {
          const acked = e.ack - base
          cwnd = Math.min(f.window, cwnd < ssthresh ? cwnd + acked : cwnd + acked / cwnd)
          mark(e.tick)
        }
        base = e.ack
        dup = 0
        pump(e.tick)
      } else if (e.ack === base && base <= f.segments && ++dup === DUP_ACK_THRESHOLD) {
        if (f.congestion) {
          ssthresh = Math.max(2, Math.floor(cwnd / 2))
          cwnd = ssthresh // fast recovery, simplified: resume at half the window
          mark(e.tick)
        }
        send(base, e.tick, 'fast')
      }
    } else if (e.seq >= base && (tx.get(e.seq) ?? 0) === e.tx + 1) {
      if (f.congestion) {
        ssthresh = Math.max(2, Math.floor(cwnd / 2))
        cwnd = 1 // timeout: back to slow start
        dup = 0
        mark(e.tick)
      }
      send(e.seq, e.tick, 'rto') // RTO fired and this was the latest transmission of an unacked segment
    }
  }
  return { packets, trace: { flowId: f.id, points: trace } }
}

/** Expand every flow of the scenario into packets (appended after the authored ones). */
export function expandFlows(s: Scenario, seed: number): Scenario {
  if (!s.flows?.length) return s
  const runs = s.flows.map((f) => simulateFlowDetailed(s, f, seed))
  return {
    ...s,
    packets: [...s.packets, ...runs.flatMap((r) => r.packets)],
    traces: runs.map((r) => r.trace).filter((t) => t.points.length > 0),
  }
}
