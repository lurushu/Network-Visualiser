// Pure on purpose: scenarios.ts imports this, so it must not import simulation.ts (circular).
// The time-derived ripTable() lives in tables.ts.
import type { NetLink, NetNode, PacketSpec } from './types'

/** RIP's "infinity": a route with this metric is unreachable. */
export const RIP_INFINITY = 16

export interface RipRoute {
  prefix: string
  metric: number
}

export interface RipRow extends RipRoute {
  /** neighbour router the route was learned from, or 'direct' for the router's own network */
  via: string
}

type Table = Map<string, RipRow>

/**
 * Apply one received update to a table (Bellman-Ford step): every advertised metric grows by one hop.
 * A route is replaced when the new one is strictly better, or when it comes from the neighbour we
 * already use for it (that neighbour's word is always the latest news about the route).
 */
export function learn(table: Table, from: string, routes: RipRoute[]) {
  for (const r of routes) {
    const metric = Math.min(r.metric + 1, RIP_INFINITY)
    if (metric >= RIP_INFINITY) continue
    const cur = table.get(r.prefix)
    if (!cur || metric < cur.metric || (cur.via === from && metric !== cur.metric)) table.set(r.prefix, { prefix: r.prefix, metric, via: from })
  }
}

export const initial = (n: NetNode): Table => new Map(n.connected ? [[n.connected, { prefix: n.connected, metric: 1, via: 'direct' }]] : [])
export const rows = (t: Table): RipRow[] => [...t.values()].sort((a, b) => a.prefix.localeCompare(b.prefix, undefined, { numeric: true }))
const MULTICAST_MAC = '01:00:5e:00:00:09'
const macOf = (n: NetNode) => `aa:00:00:00:${(n.id.charCodeAt(1) || 0).toString(16).padStart(2, '0')}:01`

/** Ticks without hearing from a neighbour over a dead link before its routes are dropped (RIP's timeout timer). */
export const RIP_TIMEOUT = 12

const linkBetween = (links: NetLink[], a: string, b: string) => links.find((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a))
const isDown = (l: NetLink | undefined, t: number) => l?.downAt !== undefined && t >= l.downAt

/**
 * A router's table at time t, replayed from the update packets that have arrived by then. Routes
 * learned through a neighbour are dropped RIP_TIMEOUT ticks after the link to it went down.
 * Pure (no simulation.ts import): the update generator below uses it too, so there is a single
 * definition of "what a router knows at time t".
 */
export function ripTableAt(nodes: NetNode[], links: NetLink[], packets: PacketSpec[], routerId: string, t: number): RipRow[] {
  const node = nodes.find((n) => n.id === routerId)
  if (!node) return []
  const table = initial(node)
  type Event = { at: number; order: number; apply: () => void }
  const events: Event[] = []
  for (const p of packets) {
    if (!p.rip || p.path[1] !== routerId || p.dropAtHop !== undefined) continue
    const link = linkBetween(links, p.path[0], routerId)
    events.push({ at: p.start + (link?.latency ?? p.hopTicks), order: 0, apply: () => learn(table, p.path[0], p.rip!.routes) })
  }
  for (const l of links) {
    if (l.downAt === undefined || (l.a !== routerId && l.b !== routerId)) continue
    const nb = l.a === routerId ? l.b : l.a
    events.push({
      at: l.downAt + RIP_TIMEOUT,
      order: 1, // after updates that arrive at the same tick
      apply: () => { for (const [k, v] of table) if (v.via === nb) table.delete(k) },
    })
  }
  for (const e of events.filter((x) => x.at <= t).sort((x, y) => x.at - y.at || x.order - y.order)) e.apply()
  return rows(table)
}

/**
 * RIP-style periodic updates between directly linked routers. Every `period` ticks each router
 * sends its table to each neighbour (split horizon: routes learned from a neighbour are not
 * advertised back to it); nothing is sent over a link that is down. A round's updates carry the
 * tables as they were when the round began.
 */
export function ripUpdates(nodes: NetNode[], links: NetLink[], rounds: number, period: number): PacketSpec[] {
  const routers = nodes.filter((n) => n.kind === 'router' && n.ip)
  const neighbours = (id: string) =>
    links.flatMap((l) => (l.a === id ? [l.b] : l.b === id ? [l.a] : [])).filter((x) => routers.some((r) => r.id === x))
  const out: PacketSpec[] = []
  for (let k = 0; k < rounds; k++) {
    const start = k * period
    const round: PacketSpec[] = []
    for (const r of routers) {
      const known = ripTableAt(nodes, links, out, r.id, start)
      for (const nb of neighbours(r.id)) {
        if (isDown(linkBetween(links, r.id, nb), start)) continue
        const routes = known.filter((x) => x.via !== nb).map(({ prefix, metric }) => ({ prefix, metric }))
        if (!routes.length) continue
        round.push({
          id: `rip-${k + 1}-${r.id}-${nb}`,
          path: [r.id, nb],
          start,
          hopTicks: 2,
          rip: { routes },
          headers: {
            l2: { srcMac: macOf(r), dstMac: MULTICAST_MAC, etherType: '0x0800 (IPv4)' },
            l3: { srcIp: r.ip!, dstIp: '224.0.0.9', protocol: 'UDP', ttl: 1 },
            l4: { srcPort: 520, dstPort: 520, flags: '-' },
            payload: `RIPv2 response (round ${k + 1}): ${routes.map((x) => `${x.prefix} m${x.metric}`).join(', ')}`,
          },
        })
      }
    }
    out.push(...round) // every table in this round was read before any of its updates existed
  }
  return out
}
