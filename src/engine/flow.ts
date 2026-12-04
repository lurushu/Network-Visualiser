import { macFromIp, shortestPath } from './builder'
import { lossHop } from './loss'
import { arrivalAt, lastHop } from './simulation'
import type { CwndPoint, FlowSpec, FlowTrace, PacketSpec, Scenario } from './types'

export const DUP_ACK_THRESHOLD = 3
export const DEFAULT_QUEUE = 8
export const MAX_TX = 4 // original transmission + 3 retransmissions
/** bytes per data segment; sequence numbers advance by this much per segment */
export const MSS = 1460

type Ev =
  | { tick: number; kind: 'start' }
  | { tick: number; kind: 'emit'; n: number }
  | { tick: number; kind: 'data'; seq: number }
  | { tick: number; kind: 'ack'; ack: number }
  | { tick: number; kind: 'timeout'; seq: number; tx: number }
const ORDER = { start: 0, emit: 1, data: 2, ack: 3, timeout: 4 } as const

/** An event of flow number `fi`; all flows share one event loop (and therefore the bottleneck queues). */
type Tagged = Ev & { fi: number }

interface Ctx {
  s: Scenario
  seed: number
  /** packets accepted by each bottleneck link: when they arrived and when they finish transmission */
  queues: Map<string, { arr: number; dep: number }[]>
  events: Tagged[]
}

interface FlowRun {
  packets: PacketSpec[]
  trace: FlowTrace
  handle: (e: Ev) => void
}

/** Round-trip time of the flow's path in ticks (no queueing). */
export function pathRtt(s: Scenario, path: string[]): number {
  const probe = { id: 'rtt', path, start: 0, hopTicks: 2 } as PacketSpec
  return 2 * arrivalAt(s, probe, path.length - 1)
}

/**
 * Event-driven simulation of bulk TCP transfers, returned as packets.
 *
 * Handshake (lossless) -> sender keeps up to `window` unacknowledged segments in flight.
 * The receiver answers every data segment with a cumulative ACK (next expected seq), so
 * out-of-order arrivals produce duplicate ACKs. The sender slides its window on new ACKs,
 * fast-retransmits after 3 duplicate ACKs and retransmits on RTO. Link loss is the same
 * seeded loss as everywhere else, applied to data and ACKs alike.
 *
 * All flows run in one shared event loop, so flows crossing the same bottleneck link
 * fill the same queue and see each other's delay and drops.
 *
 * Every returned packet is `lossExempt` with its fate (`dropAtHop`) already decided,
 * so resolveLoss leaves it alone.
 */
export function simulateFlow(s: Scenario, f: FlowSpec, seed: number): PacketSpec[] {
  return simulateFlowDetailed(s, f, seed).packets
}

/** Like simulateFlow, but also returns the congestion-window trace (empty without congestion control). */
export function simulateFlowDetailed(s: Scenario, f: FlowSpec, seed: number): { packets: PacketSpec[]; trace: FlowTrace } {
  return simulateFlows(s, [f], seed)[0]
}

/** Simulate several flows together; results are in the order of `flows`. */
export function simulateFlows(s: Scenario, flows: FlowSpec[], seed: number): { packets: PacketSpec[]; trace: FlowTrace }[] {
  const ctx: Ctx = { s, seed, queues: new Map(), events: [] }
  const runs = flows.map((f, fi) => setupFlow(ctx, f, fi))
  for (let guard = 0; ctx.events.length && guard < 20000 * Math.max(1, flows.length); guard++) {
    ctx.events.sort((a, b) => a.tick - b.tick || ORDER[a.kind] - ORDER[b.kind] || a.fi - b.fi)
    const e = ctx.events.shift()!
    runs[e.fi]?.handle(e)
  }
  return flows.map((f, i) => runs[i] ?? { packets: [], trace: { flowId: f.id, points: [] } })
}

/** Handshake and state of one flow; its data phase starts with a 'start' event on the shared loop. */
function setupFlow(ctx: Ctx, f: FlowSpec, fi: number): FlowRun | undefined {
  const { s, seed, queues, events } = ctx
  const path = shortestPath(s, f.src, f.dst)
  const src = s.nodes.find((n) => n.id === f.src)
  const dst = s.nodes.find((n) => n.id === f.dst)
  if (!path || path.length < 2 || !src?.ip || !dst?.ip) return undefined
  const back = [...path].reverse()
  const linkOf = (a: string, b: string) => s.links.find((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a))
  // a full queue adds up to serviceTicks x queueLimit of delay per bottleneck; leave room for it in the RTO
  const queueDelay = path.slice(1).reduce((sum, n, i) => {
    const l = linkOf(path[i], n)
    return sum + (l?.serviceTicks ? l.serviceTicks * (l.queueLimit ?? DEFAULT_QUEUE) : 0)
  }, 0)
  const rto = f.rto ?? Math.ceil(2.5 * (pathRtt(s, path) + queueDelay))
  const packets: PacketSpec[] = []

  // initial sequence numbers: distinct per flow so two flows on one path are told apart in the inspector
  const isnC = 1000 + fi * 10000, isnS = 5000 + fi * 10000
  const seqOf = (n: number) => isnC + 1 + (n - 1) * MSS // first byte of data segment n (1-based)
  const make = (id: string, p: string[], start: number, fwd: boolean, flags: string, payload: string, seq?: number, ack?: number): PacketSpec => {
    const [a, b] = fwd ? [src, dst] : [dst, src]
    return {
      id, path: p, start, hopTicks: 2, lossExempt: true,
      headers: {
        l2: { srcMac: macFromIp(a.ip!), dstMac: macFromIp(b.ip!), etherType: '0x0800 (IPv4)' },
        l3: { srcIp: a.ip!, dstIp: b.ip!, protocol: 'TCP', ttl: 64 },
        l4: { srcPort: fwd ? 49300 + fi : 80, dstPort: fwd ? 80 : 49300 + fi, flags, ...(seq !== undefined ? { seq } : {}), ...(ack !== undefined ? { ack } : {}) },
        payload,
      },
    }
  }
  /**
   * Register a packet and decide its fate: queueing on bottleneck links (delay or tail drop),
   * then seeded random loss. Returns its arrival tick, or undefined if it is lost.
   * Handshake packets (`lossless`) bypass both.
   */
  const launch = (p: PacketSpec, lossless = false): number | undefined => {
    const random = lossless ? undefined : lossHop(s, p, seed)
    const extra: number[] = []
    let drop: number | undefined
    let t = p.start
    for (let i = 0; i < (random ?? p.path.length - 1); i++) {
      const link = linkOf(p.path[i], p.path[i + 1])
      let wait = 0
      if (!lossless && link?.serviceTicks) {
        const q = queues.get(link.id) ?? []
        if (q.filter((e) => e.arr <= t && e.dep > t).length >= (link.queueLimit ?? DEFAULT_QUEUE)) {
          drop = i + 1 // tail drop: queue is full
          break
        }
        const dep = Math.max(t, ...q.filter((e) => e.arr <= t).map((e) => e.dep)) + link.serviceTicks
        queues.set(link.id, [...q, { arr: t, dep }])
        wait = dep - t
      }
      extra.push(wait)
      t += (link?.latency ?? p.hopTicks) + wait
    }
    drop ??= random
    const out: PacketSpec = { ...p, ...(extra.some(Boolean) ? { hopExtra: extra } : {}), ...(drop !== undefined ? { dropAtHop: drop } : {}) }
    packets.push(out)
    return drop === undefined ? arrivalAt(s, out, lastHop(out)) : undefined
  }

  // --- UDP: constant-rate datagrams, no handshake / ACKs / retransmission ---
  if (f.kind === 'udp') {
    const gap = f.interval ?? 1
    for (let n = 1; n <= f.segments; n++) events.push({ fi, tick: f.start + (n - 1) * gap, kind: 'emit', n })
    return {
      packets,
      trace: { flowId: f.id, points: [] },
      handle: (e) => {
        if (e.kind !== 'emit') return
        const p = make(`${f.id}-dg${e.n}`, path, e.tick, true, '-', `datagram ${e.n}/${f.segments}`)
        launch({ ...p, headers: { ...p.headers, l3: { ...p.headers.l3, protocol: 'UDP' }, l4: { ...p.headers.l4, dstPort: 5001 } } })
      },
    }
  }

  // --- handshake (never lost, so the flow always starts) ---
  const syn = make(`${f.id}-syn`, path, f.start, true, 'SYN', 'SYN', isnC)
  const synAt = launch(syn, true)!
  const synack = make(`${f.id}-synack`, back, synAt, false, 'SYN, ACK', 'SYN-ACK', isnS, isnC + 1)
  const synackAt = launch(synack, true)!
  const ack0 = make(`${f.id}-ack0`, path, synackAt, true, 'ACK', 'ACK — connection established', isnC + 1, isnS + 1)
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
    const at = launch(make(id, path, t, true, 'PSH, ACK', `seq=${seq}/${f.segments}${note}`, seqOf(seq), isnS + 1))
    if (at !== undefined) events.push({ fi, tick: at, kind: 'data', seq })
    events.push({ fi, tick: t + rto, kind: 'timeout', seq, tx: k })
  }
  // congestion control (Reno-like): slow start below ssthresh, then +1 segment per RTT
  const trace: CwndPoint[] = []
  let cwnd = f.congestion ? 1 : f.window
  let ssthresh = f.window
  let collapsed = false // one window collapse per loss episode, however many timers fire
  const mark = (tick: number) => {
    if (f.congestion) trace.push({ tick, cwnd: Math.round(cwnd * 100) / 100, ssthresh })
  }
  const inFlightLimit = () => Math.max(1, Math.min(f.window, Math.floor(cwnd)))
  const pump = (now: number) => {
    while (next <= f.segments && next < base + inFlightLimit()) send(next++, now)
  }
  let closed = false
  /**
   * One request/response pair of the teardown (FIN then its ACK). Unlike the handshake these can
   * be lost: when either is, the side that sent the request retransmits it after the RTO (the
   * peer simply answers again), up to MAX_TX times. Returns the tick the pair completed, or
   * undefined if it gave up.
   */
  const exchange = (name: [string, string], req: [string[], string, string, number, number], rsp: [string[], string, string, number, number], start: number): number | undefined => {
    let t = start
    for (let k = 0; k < MAX_TX; k++) {
      const sfx = k === 0 ? '' : `-r${k}`
      const note = k === 0 ? '' : ` (retransmission #${k})`
      const reqAt = launch(make(`${f.id}-${name[0]}${sfx}`, req[0], t, req[0] === path, req[1], req[2] + note, req[3], req[4]))
      const rspAt = reqAt === undefined ? undefined : launch(make(`${f.id}-${name[1]}${sfx}`, rsp[0], reqAt, rsp[0] === path, rsp[1], rsp[2] + note, rsp[3], rsp[4]))
      if (rspAt !== undefined) return rspAt
      t += rto // the requester's timer fires
    }
    return undefined
  }
  /** Four-way teardown: FIN / ACK, then the receiver's FIN / ACK. The sender closes first. */
  const teardown = (now: number) => {
    const finSeq = seqOf(f.segments + 1) // the FIN uses the first sequence number after the data
    const half = exchange(['fin', 'finack'], [path, 'FIN, ACK', 'FIN: sender has no more data', finSeq, isnS + 1], [back, 'ACK', 'ACK of the FIN', isnS + 1, finSeq + 1], now)
    if (half === undefined) return // gave up: the connection stays half-open
    exchange(['fin2', 'lastack'], [back, 'FIN, ACK', 'FIN: receiver closes its side', isnS + 1, finSeq + 1], [path, 'ACK', 'Final ACK', finSeq + 1, isnS + 2], half + 1)
  }
  const sendAck = (a: number, now: number) => {
    const p = make(`${f.id}-ack${++acks}`, back, now, false, 'ACK', `ack=${a}${a === lastAck ? ' (dup)' : ''}`, isnS + 1, seqOf(a))
    lastAck = a
    const at = launch(p)
    if (at !== undefined) events.push({ fi, tick: at, kind: 'ack', ack: a })
  }

  events.push({ fi, tick: synackAt + 1, kind: 'start' })

  const handle = (e: Ev) => {
    if (e.kind === 'emit') return
    if (e.kind === 'start') {
      mark(e.tick)
      pump(e.tick)
    } else if (e.kind === 'data') {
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
        collapsed = false
        pump(e.tick)
        if (f.close && base > f.segments && !closed) {
          closed = true
          teardown(e.tick + 1)
        }
      } else if (e.ack === base && base <= f.segments && ++dup === DUP_ACK_THRESHOLD) {
        if (f.congestion) {
          ssthresh = Math.max(2, Math.floor(cwnd / 2))
          cwnd = ssthresh // fast recovery, simplified: resume at half the window
          mark(e.tick)
        }
        send(base, e.tick, 'fast')
      }
    } else if (e.seq >= base && (tx.get(e.seq) ?? 0) === e.tx + 1) {
      if (f.congestion && !collapsed) {
        ssthresh = Math.max(2, Math.floor(cwnd / 2))
        cwnd = 1 // timeout: back to slow start
        dup = 0
        collapsed = true
        mark(e.tick)
      }
      send(e.seq, e.tick, 'rto') // RTO fired and this was the latest transmission of an unacked segment
    }
  }
  return { packets, trace: { flowId: f.id, points: trace }, handle }
}

/** Expand every flow of the scenario into packets (appended after the authored ones). */
export function expandFlows(s: Scenario, seed: number): Scenario {
  if (!s.flows?.length) return s
  const runs = simulateFlows(s, s.flows, seed)
  return {
    ...s,
    packets: [...s.packets, ...runs.flatMap((r) => r.packets)],
    traces: runs.map((r) => r.trace).filter((t) => t.points.length > 0),
  }
}
