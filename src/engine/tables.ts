import type { Route, Scenario } from './types'
import { lastHop } from './simulation'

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
    return [{ at: p.start + p.hopTicks * i, mac: p.headers.l2.srcMac, port: p.path[i - 1] }]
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
    const i = p.path.indexOf(routerId)
    if (i <= 0 || i >= lastHop(p)) continue
    if (p.start + p.hopTicks * i > t) continue
    const hit = lookupRoute(routes, p.headers.l3.dstIp)
    const row = rows.find((r) => r.prefix === hit?.prefix)
    if (row) row.hits++
  }
  return rows
}
