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

/**
 * RIP-style periodic updates between directly linked routers. Every `period` ticks each router
 * sends its table to each neighbour (split horizon: routes learned from a neighbour are not
 * advertised back to it). Rounds are synchronous: a round's updates carry the tables as they
 * were when the round began.
 */
export function ripUpdates(nodes: NetNode[], links: NetLink[], rounds: number, period: number): PacketSpec[] {
  const routers = nodes.filter((n) => n.kind === 'router' && n.ip)
  const tables = new Map(routers.map((n) => [n.id, initial(n)]))
  const neighbours = (id: string) =>
    links.flatMap((l) => (l.a === id ? [l.b] : l.b === id ? [l.a] : [])).filter((x) => routers.some((r) => r.id === x))
  const out: PacketSpec[] = []
  for (let k = 0; k < rounds; k++) {
    const start = k * period
    const sent: { to: string; from: string; routes: RipRoute[] }[] = []
    for (const r of routers) {
      for (const nb of neighbours(r.id)) {
        const routes = rows(tables.get(r.id)!).filter((x) => x.via !== nb).map(({ prefix, metric }) => ({ prefix, metric }))
        if (!routes.length) continue
        sent.push({ to: nb, from: r.id, routes })
        out.push({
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
    for (const u of sent) learn(tables.get(u.to)!, u.from, u.routes)
  }
  return out
}
