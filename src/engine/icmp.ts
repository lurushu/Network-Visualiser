import { macFromIp, shortestPath } from './builder'
import type { PacketSpec, Scenario } from './types'

// NOTE: this module must not import simulation.ts (scenarios.ts builds its packets with it
// while simulation.ts is still loading), so travel times are computed locally.

const HOP_TICKS = 2

/** Tick at which a packet that leaves path[0] at `start` reaches path[last]. */
function travel(s: Scenario, path: string[], start: number): number {
  let t = start
  for (let i = 0; i < path.length - 1; i++) {
    const link = s.links.find((l) => (l.a === path[i] && l.b === path[i + 1]) || (l.a === path[i + 1] && l.b === path[i]))
    t += link?.latency ?? HOP_TICKS
  }
  return t
}

function icmp(
  id: string, path: string[], start: number, srcIp: string, dstIp: string, ttl: number, flags: string, payload: string,
): PacketSpec {
  return {
    id, path, start, hopTicks: HOP_TICKS,
    headers: {
      l2: { srcMac: macFromIp(srcIp), dstMac: macFromIp(dstIp), etherType: '0x0800 (IPv4)' },
      l3: { srcIp, dstIp, protocol: 'ICMP', ttl },
      l4: { srcPort: 0, dstPort: 0, flags },
      payload,
    },
  }
}

const ipOf = (s: Scenario, id: string) => s.nodes.find((n) => n.id === id)?.ip
const isRouter = (s: Scenario, id: string) => s.nodes.find((n) => n.id === id)?.kind === 'router'

/** Time Exceeded sent by the node where `forward` expired, back to the original sender. */
function timeExceeded(s: Scenario, id: string, forward: string[], at: number, srcIp: string): PacketSpec | undefined {
  const where = forward[forward.length - 1]
  const ip = ipOf(s, where)
  if (!ip) return undefined // a silent router: no reply, the sender only sees a timeout
  return icmp(id, [...forward].reverse(), at, ip, srcIp, 64, 'ttl-exceeded', 'Time to live exceeded in transit')
}

/**
 * Classic traceroute: probes with TTL 1, 2, 3, … each travel until a router decrements the TTL to 0.
 * That router answers with ICMP Time Exceeded (unless it has no IP and stays silent); the destination
 * answers with an echo reply and ends the trace. Only routers decrement TTL, switches are transparent.
 * Probes are sent one after another, like the real tool.
 */
export function traceroute(s: Scenario, src: string, dst: string, start = 0, prefix = 'tr', maxTtl = 8): PacketSpec[] {
  const path = shortestPath(s, src, dst)
  const srcIp = ipOf(s, src), dstIp = ipOf(s, dst)
  if (!path || !srcIp || !dstIp) return []
  const out: PacketSpec[] = []
  let t = start
  for (let ttl = 1; ttl <= maxTtl; ttl++) {
    let left = ttl
    let expireAt = -1
    for (let i = 1; i < path.length - 1 && expireAt < 0; i++) if (isRouter(s, path[i]) && --left === 0) expireAt = i
    if (expireAt < 0) {
      // the probe reaches the destination, which answers
      const req = icmp(`${prefix}${ttl}`, path, t, srcIp, dstIp, ttl, 'echo', `traceroute probe, TTL=${ttl}`)
      const rep = icmp(`${prefix}${ttl}-reply`, [...path].reverse(), travel(s, path, t), dstIp, srcIp, 64, 'echo-reply', 'Echo reply — destination reached')
      out.push(req, rep)
      break
    }
    const forward = path.slice(0, expireAt + 1)
    const arrive = travel(s, forward, t)
    out.push({ ...icmp(`${prefix}${ttl}`, forward, t, srcIp, dstIp, ttl, 'echo', `traceroute probe, TTL=${ttl}`), dropAtHop: expireAt, dropReason: 'ttl' })
    const reply = timeExceeded(s, `${prefix}${ttl}-reply`, forward, arrive, srcIp)
    if (reply) {
      out.push(reply)
      t = travel(s, reply.path, arrive) + 1
    } else {
      t = arrive + 6 // no answer: the real tool waits for a timeout, shown as a pause
    }
  }
  return out
}

/**
 * A packet caught in a routing loop: it bounces around `cycle` until its TTL runs out, then the
 * router where it expired sends Time Exceeded back to `src`.
 */
export function ttlLoop(s: Scenario, src: string, cycle: string[], dstIp: string, ttl: number, start = 0, id = 'loop'): PacketSpec[] {
  const srcIp = ipOf(s, src)
  if (!srcIp || cycle.length < 2 || ttl < 1) return []
  const path = [src, ...Array.from({ length: ttl }, (_, k) => cycle[k % cycle.length])]
  const packet = {
    ...icmp(id, path, start, srcIp, dstIp, ttl, 'echo', `ping into a routing loop, TTL=${ttl}`),
    dropAtHop: path.length - 1, dropReason: 'ttl' as const,
  }
  const back = shortestPath(s, path[path.length - 1], src)
  const reply = back && timeExceeded(s, `${id}-reply`, [...back].reverse(), travel(s, path, start), srcIp)
  return reply ? [packet, reply] : [packet]
}

/** Echo request plus the destination's echo reply. */
export function ping(s: Scenario, src: string, dst: string, start: number, id: string): PacketSpec[] {
  const path = shortestPath(s, src, dst)
  const srcIp = ipOf(s, src), dstIp = ipOf(s, dst)
  if (!path || !srcIp || !dstIp) return []
  return [
    icmp(id, path, start, srcIp, dstIp, 64, 'echo', 'ping'),
    icmp(`${id}-reply`, [...path].reverse(), travel(s, path, start), dstIp, srcIp, 64, 'echo-reply', 'ping reply'),
  ]
}

export type DiagnosticError = 'err.same' | 'err.noIp' | 'err.noRoute'

/** A ping or traceroute requested from the UI; returns an error key when it cannot run. */
export function diagnostic(
  s: Scenario, kind: 'ping' | 'traceroute', src: string, dst: string, start: number,
): { packets: PacketSpec[] } | { error: DiagnosticError } {
  if (src === dst) return { error: 'err.same' }
  if (!ipOf(s, src) || !ipOf(s, dst)) return { error: 'err.noIp' }
  if (!shortestPath(s, src, dst)) return { error: 'err.noRoute' }
  // ids must not clash with earlier runs: ping1, ping2, … and tr1.1, tr2.1, …
  const ids = s.packets.map((p) => p.id)
  const next = (re: RegExp) => 1 + Math.max(0, ...ids.map((id) => Number(re.exec(id)?.[1] ?? 0)))
  return kind === 'ping'
    ? { packets: ping(s, src, dst, start, `ping${next(/^ping(\d+)/)}`) }
    : { packets: traceroute(s, src, dst, start, `tr${next(/^tr(\d+)\./)}.`) }
}
