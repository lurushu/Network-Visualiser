import type { Scenario } from './types'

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
    if (i <= 0) return []
    return [{ at: p.start + p.hopTicks * i, mac: p.headers.l2.srcMac, port: p.path[i - 1] }]
  })
  for (const a of arrivals.sort((x, y) => x.at - y.at)) {
    if (a.at > t) break
    table.set(a.mac, { mac: a.mac, port: a.port, learnedAt: a.at })
  }
  return [...table.values()]
}
