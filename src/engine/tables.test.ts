import { describe, expect, it } from 'vitest'
import { macTable } from './tables'
import { placeholderScenario as s } from './scenarios'

describe('macTable', () => {
  it('is empty before any packet reaches the switch', () => {
    expect(macTable(s, 'sw', 1)).toEqual([])
  })
  it('learns the source MAC behind the incoming port', () => {
    // p1 (pc1 -> sw) reaches the switch at tick 2
    expect(macTable(s, 'sw', 2)).toEqual([{ mac: 'aa:00:00:00:00:11', port: 'pc1', learnedAt: 2 }])
  })
  it('learns every host over time', () => {
    const macs = macTable(s, 'sw', 100).map((e) => e.port).sort()
    // the server's MAC is learned behind the router port
    expect(macs).toEqual(['pc1', 'pc2', 'rt'])
  })
})

import { lookupRoute, matches, routeTable } from './tables'
describe('routing', () => {
  const routes = s.nodes.find((n) => n.id === 'rt')!.routes!
  it('matches CIDR prefixes', () => {
    expect(matches('10.0.0.0/24', '10.0.0.99')).toBe(true)
    expect(matches('10.0.0.0/24', '10.0.1.1')).toBe(false)
    expect(matches('0.0.0.0/0', '8.8.8.8')).toBe(true)
  })
  it('prefers the longest prefix over the default route', () => {
    expect(lookupRoute(routes, '93.184.216.34')?.prefix).toBe('93.184.216.0/24')
    expect(lookupRoute(routes, '10.0.0.11')?.via).toBe('sw')
    expect(lookupRoute(routes, '8.8.8.8')?.prefix).toBe('0.0.0.0/0')
  })
  it('counts forwarded packets per route by time t', () => {
    const hits = (t: number) => routeTable(s, 'rt', t).find((r) => r.prefix === '93.184.216.0/24')!.hits
    expect(hits(3)).toBe(0)
    expect(hits(4)).toBe(1) // p1 reaches the router at tick 4
    expect(hits(100)).toBe(2) // p1 and p3 go towards the server
  })
})
