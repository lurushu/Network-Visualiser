import { describe, expect, it } from 'vitest'
import { arrivalAt } from './simulation'
import { dhcpScenario } from './scenarios'
import { exportScenario, parseScenario } from './serialize'

const byId = (id: string) => dhcpScenario.packets.find((p) => p.id === id)!

describe('DHCP scenario', () => {
  it('runs Discover → Offer → Request → Ack in order, each phase after the previous one arrives', () => {
    const phases = ['discover', 'offer', 'request', 'ack'].map((k) => dhcpScenario.packets.filter((p) => p.id.startsWith(`dhcp-${k}`)))
    expect(phases.every((g) => g.length > 0)).toBe(true)
    for (let i = 1; i < phases.length; i++) {
      const prevEnd = Math.max(...phases[i - 1].map((p) => arrivalAt(dhcpScenario, p, p.path.length - 1)))
      expect(Math.min(...phases[i].map((p) => p.start))).toBeGreaterThanOrEqual(prevEnd)
    }
  })
  it('client broadcasts from 0.0.0.0 to 255.255.255.255 (UDP 68 → 67) with a broadcast MAC', () => {
    for (const p of dhcpScenario.packets.filter((x) => x.id.startsWith('dhcp-discover') || x.id.startsWith('dhcp-request'))) {
      expect(p.headers.l3).toMatchObject({ srcIp: '0.0.0.0', dstIp: '255.255.255.255', protocol: 'UDP' })
      expect(p.headers.l2.dstMac).toBe('ff:ff:ff:ff:ff:ff')
      expect(p.headers.l4).toMatchObject({ srcPort: 68, dstPort: 67 })
    }
  })
  it('server replies unicast to the client (UDP 67 → 68), offering the client its address', () => {
    for (const id of ['dhcp-offer', 'dhcp-ack']) {
      const p = byId(id)
      expect(p.headers.l3).toMatchObject({ srcIp: '10.0.0.1', dstIp: '10.0.0.11' })
      expect(p.headers.l2.dstMac).toBe('aa:00:00:00:00:11')
      expect(p.headers.l4).toMatchObject({ srcPort: 67, dstPort: 68 })
      expect(p.path).toEqual(['rt', 'sw', 'pc1'])
    }
  })
  it('the broadcasts are flooded to every other port and the router has the server address', () => {
    expect(byId('dhcp-discover-0').path.at(-1)).toBe('pc2')
    expect(byId('dhcp-discover-1').path.at(-1)).toBe('rt')
    expect(dhcpScenario.nodes.find((n) => n.id === 'rt')!.ip).toBe('10.0.0.1')
  })
  it('survives a JSON round trip', () => {
    const r = parseScenario(exportScenario(dhcpScenario, 'DHCP'))
    if ('error' in r) throw new Error(r.error)
    expect(r.scenario.packets).toHaveLength(dhcpScenario.packets.length)
  })
})
