import { describe, expect, it } from 'vitest'
import { arrivalAt, lastHop } from './simulation'
import { webScenario as s } from './scenarios'
import { tcpStates } from './tcp'

const end = (i: number) => arrivalAt(s, s.packets[i], lastHop(s.packets[i]))

describe('web page load scenario', () => {
  it('chains DNS, TCP, TLS and HTTP: each step starts exactly when the previous one arrives', () => {
    expect(s.packets).toHaveLength(10)
    for (let i = 1; i < s.packets.length; i++) expect(s.packets[i].start, s.packets[i].id).toBe(end(i - 1))
  })
  it('layers appear in the order a browser uses them', () => {
    const protos = s.packets.map((p) => p.headers.l3.protocol)
    expect(protos.slice(0, 2)).toEqual(['DNS', 'DNS'])
    expect(protos.slice(2).every((p) => p === 'TCP')).toBe(true)
    expect(s.packets[2].headers.l4).toMatchObject({ dstPort: 443, flags: 'SYN' })
    expect(s.packets[2].headers.payload).toMatch(/DNS just returned/)
  })
  it('TCP is only opened after the DNS answer, and data (TLS) only once ESTABLISHED', () => {
    const synStart = s.packets.find((p) => p.id === 'web-syn')!.start
    expect(synStart).toBeGreaterThanOrEqual(end(1))
    expect(tcpStates(s, synStart - 1)).toMatchObject({ pc1: 'CLOSED', srv: 'LISTEN' }) // nothing has happened on TCP yet
    const hello = s.packets.find((p) => p.id === 'web-hello')!
    expect(tcpStates(s, hello.start).pc1).toBe('ESTABLISHED')
  })
})
