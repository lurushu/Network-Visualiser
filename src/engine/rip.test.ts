import { describe, expect, it } from 'vitest'
import { arrivalAt, lastHop } from './simulation'
import { ripScenario as s } from './scenarios'
import { RIP_INFINITY, ripUpdates } from './rip'
import { ripTable } from './tables'
import { exportScenario, parseScenario } from './serialize'

const row = (router: string, t: number, prefix: string) => ripTable(s, router, t).find((r) => r.prefix === prefix)
const arrivalOf = (id: string) => { const p = s.packets.find((x) => x.id === id)!; return arrivalAt(s, p, lastHop(p)) }

describe('RIP distance-vector routing', () => {
  it('starts knowing only the directly connected network', () => {
    for (const r of ['r1', 'r2', 'r3', 'r4']) {
      const t = ripTable(s, r, 0)
      expect(t).toHaveLength(1)
      expect(t[0]).toMatchObject({ metric: 1, via: 'direct' })
    }
  })
  it('learns a neighbour network one round after it starts, at metric 2 via that neighbour', () => {
    expect(row('r1', 1, '10.2.0.0/24')).toBeUndefined() // the update is still on the wire
    const arrived = arrivalOf('rip-1-r2-r1')
    expect(row('r1', arrived, '10.2.0.0/24')).toMatchObject({ metric: 2, via: 'r2' })
  })
  it('converges to shortest paths: R1 reaches R4 through the shortcut via R3, not through R2', () => {
    const end = Math.max(...s.packets.map((p) => arrivalAt(s, p, lastHop(p))))
    const r1 = Object.fromEntries(ripTable(s, 'r1', end).map((r) => [r.prefix, r]))
    expect(r1['10.4.0.0/24']).toMatchObject({ metric: 3, via: 'r3' })
    expect(r1['10.3.0.0/24']).toMatchObject({ metric: 2, via: 'r3' }) // shortcut beats R2's longer way
    expect(r1['10.2.0.0/24']).toMatchObject({ metric: 2, via: 'r2' })
    const r4 = Object.fromEntries(ripTable(s, 'r4', end).map((r) => [r.prefix, r]))
    expect(Object.keys(r4)).toHaveLength(4)
    expect(r4['10.1.0.0/24']).toMatchObject({ metric: 3, via: 'r3' })
  })
  it('a far network needs more rounds: R4 learns R1 later than it learns R3', () => {
    const first = (prefix: string) => ripTable(s, 'r4', 999).length && Array.from({ length: 60 }, (_, t) => t).find((t) => row('r4', t, prefix))
    expect(first('10.3.0.0/24')!).toBeLessThan(first('10.1.0.0/24')!)
  })
  it('split horizon: a router never advertises a route back to the neighbour it learned it from', () => {
    for (const p of s.packets) {
      const to = p.path[1]
      // R1 learns 10.2.0.0/24 from R2, so no update from R1 to R2 may carry it with a learned metric
      if (p.path[0] === 'r1' && to === 'r2') expect(p.rip!.routes.every((r) => !(r.prefix === '10.2.0.0/24'))).toBe(true)
    }
  })
  it('is stable: once converged later rounds change nothing, and nothing reaches infinity', () => {
    const end = Math.max(...s.packets.map((p) => arrivalAt(s, p, lastHop(p))))
    for (const r of ['r1', 'r2', 'r3', 'r4']) {
      expect(ripTable(s, r, end - 12)).toEqual(ripTable(s, r, end))
      expect(ripTable(s, r, end).every((x) => x.metric < RIP_INFINITY)).toBe(true)
    }
  })
  it('an unreachable metric (16) is never installed', () => {
    const nodes = s.nodes
    const forged = [{ ...ripUpdates(nodes, s.links, 1, 8)[0], rip: { routes: [{ prefix: '10.99.0.0/24', metric: 15 }] } }]
    const t = ripTable({ ...s, packets: forged }, forged[0].path[1], 99)
    expect(t.some((r) => r.prefix === '10.99.0.0/24')).toBe(false)
  })
  it('survives a JSON round trip and rejects bad metrics on import', () => {
    const r = parseScenario(exportScenario(s, 'RIP'))
    if ('error' in r) throw new Error(r.error)
    expect(ripTable(r.scenario, 'r1', 999)).toEqual(ripTable(s, 'r1', 999))
    const bad = JSON.parse(exportScenario(s, 'RIP'))
    bad.scenario.packets[0].rip.routes[0].metric = 99
    expect('error' in parseScenario(JSON.stringify(bad))).toBe(true)
  })
})
