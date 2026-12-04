import type { FlowSpec, PacketSpec, Scenario } from './types'

/** Shortest path (fewest hops) between two nodes over the links, or undefined if unreachable. */
export function shortestPath(s: Scenario, from: string, to: string): string[] | undefined {
  const prev = new Map<string, string | null>([[from, null]])
  const queue = [from]
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i]
    if (cur === to) break
    for (const l of s.links) {
      const next = l.a === cur ? l.b : l.b === cur ? l.a : undefined
      if (next && !prev.has(next)) {
        prev.set(next, cur)
        queue.push(next)
      }
    }
  }
  if (!prev.has(to)) return undefined
  const path: string[] = []
  for (let n: string | null = to; n; n = prev.get(n) ?? null) path.unshift(n)
  return path
}

/** Deterministic illustrative MAC from an IPv4 address: 10.0.0.11 -> aa:00:0a:00:00:0b */
export const macFromIp = (ip: string) =>
  'aa:00:' + ip.split('.').map((o) => Number(o).toString(16).padStart(2, '0')).join(':')

export interface PacketRequest {
  src: string
  dst: string
  protocol: 'TCP' | 'UDP' | 'ICMP'
  flags: string
  payload: string
  /** tick at which the packet leaves the source */
  start: number
}

const DST_PORT = { TCP: 80, UDP: 53, ICMP: 0 } as const

/** Build a packet from a user request; returns an error key when it cannot be built. */
export function buildPacket(
  s: Scenario,
  req: PacketRequest,
  id: string,
): { packet: PacketSpec } | { error: 'err.same' | 'err.noIp' | 'err.noRoute' } {
  if (req.src === req.dst) return { error: 'err.same' }
  const src = s.nodes.find((n) => n.id === req.src)
  const dst = s.nodes.find((n) => n.id === req.dst)
  if (!src?.ip || !dst?.ip) return { error: 'err.noIp' }
  const path = shortestPath(s, req.src, req.dst)
  if (!path) return { error: 'err.noRoute' }
  const n = Number(id.replace(/\D/g, '')) || 0
  const icmp = req.protocol === 'ICMP'
  return {
    packet: {
      id,
      path,
      start: req.start,
      hopTicks: 2,
      headers: {
        l2: { srcMac: macFromIp(src.ip), dstMac: macFromIp(dst.ip), etherType: '0x0800 (IPv4)' },
        l3: { srcIp: src.ip, dstIp: dst.ip, protocol: req.protocol, ttl: 64 },
        l4: {
          srcPort: icmp ? 0 : 49200 + n,
          dstPort: DST_PORT[req.protocol],
          flags: req.protocol === 'TCP' ? req.flags || '-' : icmp ? 'echo' : '-',
        },
        payload: req.payload || '(empty)',
      },
    },
  }
}

export interface FlowRequest {
  src: string
  dst: string
  kind?: 'tcp' | 'udp'
  segments: number
  window: number
  /** UDP: ticks between datagrams */
  interval?: number
  congestion: boolean
  /** close with a FIN exchange once all data is acknowledged (TCP) */
  close?: boolean
  /** tick at which the handshake starts */
  start: number
}

export const FLOW_LIMITS = { segments: [1, 200], window: [1, 50], interval: [1, 50] } as const

/** Build a TCP flow from a user request; returns an error key when it cannot be built. */
export function buildFlow(
  s: Scenario,
  req: FlowRequest,
  id: string,
): { flow: FlowSpec } | { error: 'err.same' | 'err.noIp' | 'err.noRoute' | 'err.range' } {
  if (req.src === req.dst) return { error: 'err.same' }
  const src = s.nodes.find((n) => n.id === req.src)
  const dst = s.nodes.find((n) => n.id === req.dst)
  if (!src?.ip || !dst?.ip) return { error: 'err.noIp' }
  if (!shortestPath(s, req.src, req.dst)) return { error: 'err.noRoute' }
  const ok = (v: number, [lo, hi]: readonly [number, number]) => Number.isInteger(v) && v >= lo && v <= hi
  const udp = req.kind === 'udp'
  if (!ok(req.segments, FLOW_LIMITS.segments)) return { error: 'err.range' }
  if (udp ? !ok(req.interval ?? 1, FLOW_LIMITS.interval) : !ok(req.window, FLOW_LIMITS.window)) return { error: 'err.range' }
  if (udp)
    return { flow: { id, src: req.src, dst: req.dst, segments: req.segments, window: 1, start: req.start, kind: 'udp', interval: req.interval ?? 1 } }
  return {
    flow: {
      id, src: req.src, dst: req.dst, segments: req.segments, window: req.window, start: req.start,
      ...(req.congestion ? { congestion: true } : {}),
      ...(req.close ? { close: true } : {}),
    },
  }
}
