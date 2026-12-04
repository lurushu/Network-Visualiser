import { describe, expect, it } from 'vitest'
import { arrivalAt, lastHop } from './simulation'
import { tlsScenario as s } from './scenarios'
import { tcpStates } from './tcp'

const ids = ['syn', 'synack', 'ack', 'clienthello', 'serverhello', 'finished', 'request', 'response'].map((k) => `tls-${k}`)
const pk = (id: string) => s.packets.find((p) => p.id === id)!
const end = (id: string) => arrivalAt(s, pk(id), lastHop(pk(id)))

describe('TLS 1.3 scenario', () => {
  it('every step starts after the previous one has arrived (strict request/response order)', () => {
    for (let i = 1; i < ids.length; i++) expect(pk(ids[i]).start, ids[i]).toBeGreaterThanOrEqual(end(ids[i - 1]))
  })
  it('TLS needs the TCP connection first: ClientHello goes out only once TCP is ESTABLISHED', () => {
    const hello = pk('tls-clienthello')
    expect(tcpStates(s, hello.start).pc1).toBe('ESTABLISHED')
    expect(tcpStates(s, end('tls-ack')).srv).toBe('ESTABLISHED')
    expect(tcpStates(s, 0).srv).toBe('LISTEN')
  })
  it('takes exactly one TLS round trip: ClientHello out, server flight back, then the client may send data', () => {
    const tlsRtt = end('tls-serverhello') - pk('tls-clienthello').start
    const tcpRtt = end('tls-synack') - pk('tls-syn').start
    expect(tlsRtt).toBe(tcpRtt)
  })
  it('uses port 443 both ways and carries no loss', () => {
    for (const p of s.packets) {
      expect([p.headers.l4.srcPort, p.headers.l4.dstPort]).toContain(443)
      expect(p.dropAtHop).toBeUndefined()
    }
  })
})
