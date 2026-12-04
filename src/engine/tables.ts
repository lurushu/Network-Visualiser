import type { Route, Scenario } from './types'
import { arrivalAt, lastHop } from './simulation'
import { ripTableAt, type RipRow } from './rip'

export interface MacEntry {
  mac: string
  /** neighbour node the frame arrived from (the "port") */
  port: string
  learnedAt: number
}

/**
 * MAC address table of a switch at time t: each packet that has arrived at the
 * switch teaches it "src MAC lives behind the previous hop". Latest learning wins.
 */
export function macTable(s: Scenario, switchId: string, t: number): MacEntry[] {
  const table = new Map<string, MacEntry>()
  const arrivals = s.packets.flatMap((p) => {
    const i = p.path.indexOf(switchId)
    if (i <= 0 || i > lastHop(p)) return []
    return [{ at: arrivalAt(s, p, i), mac: p.headers.l2.srcMac, port: p.path[i - 1] }]
  })
  for (const a of arrivals.sort((x, y) => x.at - y.at)) {
    if (a.at > t) break
    table.set(a.mac, { mac: a.mac, port: a.port, learnedAt: a.at })
  }
  return [...table.values()]
}

const ipToInt = (ip: string) => ip.split('.').reduce((a, o) => ((a << 8) | Number(o)) >>> 0, 0)

export const prefixLength = (prefix: string) => Number(prefix.split('/')[1])

export function matches(prefix: string, ip: string): boolean {
  const [net, len] = prefix.split('/')
  const bits = Number(len)
  if (bits === 0) return true
  const mask = (~0 << (32 - bits)) >>> 0
  return ((ipToInt(net) & mask) >>> 0) === ((ipToInt(ip) & mask) >>> 0)
}

/** Longest-prefix match: the most specific matching route wins. */
export function lookupRoute(routes: Route[], ip: string): Route | undefined {
  return routes
    .filter((r) => matches(r.prefix, ip))
    .sort((a, b) => prefixLength(b.prefix) - prefixLength(a.prefix))[0]
}

export interface RouteRow extends Route {
  hits: number
}

/** A router's routes with the number of packets each has forwarded by time t. */
export function routeTable(s: Scenario, routerId: string, t: number): RouteRow[] {
  const routes = s.nodes.find((n) => n.id === routerId)?.routes ?? []
  const rows: RouteRow[] = routes.map((r) => ({ ...r, hits: 0 }))
  for (const p of s.packets) {
    // a packet can pass the same router several times (routing loop): count every pass
    const hit = lookupRoute(routes, p.headers.l3.dstIp)
    const row = rows.find((r) => r.prefix === hit?.prefix)
    if (!row) continue
    for (let i = 1; i < lastHop(p); i++) if (p.path[i] === routerId && arrivalAt(s, p, i) <= t) row.hits++
  }
  return rows
}

export interface NatRow {
  inside: string
  outside: string
  /** translated packets seen so far, both directions */
  hits: number
  since: number
}

/**
 * NAT/PAT table of a router at time t. A row appears when the first translated outbound packet
 * leaves the router; every later packet with the same mapping (either direction) counts as a hit.
 */
export function natTable(s: Scenario, routerId: string, t: number): NatRow[] {
  const rows = new Map<string, NatRow>()
  const seen = s.packets
    .filter((p) => p.nat?.router === routerId && p.start <= t)
    .sort((a, b) => a.start - b.start || (a.nat!.dir === 'out' ? -1 : 1))
  for (const p of seen) {
    const { inside, outside } = p.nat!
    const key = `${inside}|${outside}`
    const row = rows.get(key)
    if (row) row.hits++
    else if (p.nat!.dir === 'out') rows.set(key, { inside, outside, hits: 1, since: p.start })
    // an inbound packet without a mapping is not translated (it is dropped at the router)
  }
  return [...rows.values()]
}

/** A router's RIP table at time t (see ripTableAt: replayed from the update packets and link failures). */
export function ripTable(s: Scenario, routerId: string, t: number): RipRow[] {
  return ripTableAt(s.nodes, s.links, s.packets, routerId, t)
}

export interface RtoTimer {
  /** the node whose retransmission timer is running (the sender of the lost packet) */
  node: string
  packetId: string
  remaining: number
  total: number
}

/** id of the retransmission that follows packet `id`: seg3 -> seg3-r1 -> seg3-r2 */
export const retransmissionId = (id: string) => (/-r(\d+)$/.test(id) ? id.replace(/-r(\d+)$/, (_, n) => `-r${Number(n) + 1}`) : `${id}-r1`)

/**
 * Retransmission timers that are running at time t: a lost TCP packet starts its sender's timer when
 * it leaves; the timer ends when the retransmission is sent. Only lost packets are listed (for a
 * delivered one the ACK cancels the timer, so there is nothing to count down to).
 */
export function rtoTimers(s: Scenario, t: number): RtoTimer[] {
  const byId = new Map(s.packets.map((p) => [p.id, p]))
  const out: RtoTimer[] = []
  for (const p of s.packets) {
    if (p.dropAtHop === undefined || p.headers.l3.protocol !== 'TCP') continue
    const retry = byId.get(retransmissionId(p.id))
    if (retry && t >= p.start && t < retry.start) out.push({ node: p.path[0], packetId: p.id, remaining: retry.start - t, total: retry.start - p.start })
  }
  return out
}
