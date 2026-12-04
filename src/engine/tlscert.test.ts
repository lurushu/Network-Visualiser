import { describe, expect, it } from 'vitest'
import { fakeCiphertext, tlsPath, tlsStatus, verifyCert } from './tlscert'
import { tlsExpiredScenario, tlsMitmScenario, tlsScenario } from './scenarios'
import { arrivalAt, lastHop } from './simulation'
import { tcpStates } from './tcp'
import { exportScenario, parseScenario } from './serialize'

const cfg = { sni: 'example.com', today: '2026-12-04', trusted: ['Lab Root CA'] }
const good = { subject: 'example.com', issuer: 'Lab Root CA', notAfter: '2027-06-30' }
const ids = (s: typeof tlsScenario) => s.packets.map((p) => p.id.replace(/-r\d+$/, '').replace(/^tls(-\w+?)?-/, ''))
const pk = (s: typeof tlsScenario, k: string) => s.packets.find((p) => p.id.endsWith('-' + k))!

describe('verifyCert', () => {
  it('accepts a valid, trusted certificate for the requested name (case-insensitive)', () => {
    expect(verifyCert(cfg, good)).toBeNull()
    expect(verifyCert({ ...cfg, sni: 'EXAMPLE.com' }, good)).toBeNull()
  })
  it('expired -> certificate_expired (45); the last valid day itself is still fine', () => {
    expect(verifyCert(cfg, { ...good, notAfter: '2026-12-03' })).toEqual({ code: 45, name: 'certificate_expired' })
    expect(verifyCert(cfg, { ...good, notAfter: '2026-12-04' })).toBeNull()
  })
  it('wrong name -> bad_certificate (42); untrusted issuer -> unknown_ca (48), reported first', () => {
    expect(verifyCert(cfg, { ...good, subject: 'evil.example.net' })).toEqual({ code: 42, name: 'bad_certificate' })
    expect(verifyCert(cfg, { ...good, issuer: 'Mallory CA' })).toEqual({ code: 48, name: 'unknown_ca' })
    expect(verifyCert(cfg, { subject: 'x', issuer: 'Mallory CA', notAfter: '2000-01-01' })?.name).toBe('unknown_ca')
  })
})

describe('three scenarios', () => {
  it('successful: finished + encrypted request/response, no alert', () => {
    expect(ids(tlsScenario)).toEqual(['syn', 'synack', 'ack', 'clienthello', 'serverhello', 'finished', 'request', 'response'])
    expect(tlsScenario.packets.some((p) => p.tls?.record === 'Alert')).toBe(false)
    expect(pk(tlsScenario, 'request').tls).toMatchObject({ encrypted: true, plaintext: expect.stringContaining('GET /') })
  })
  it('expired: the client alerts certificate_expired and resets; no application data ever flows', () => {
    expect(ids(tlsExpiredScenario)).toEqual(['syn', 'synack', 'ack', 'clienthello', 'serverhello', 'alert', 'rst'])
    expect(pk(tlsExpiredScenario, 'alert').tls!.alert).toEqual({ code: 45, name: 'certificate_expired' })
    expect(tcpStates(tlsExpiredScenario, 999).pc1).toBe('CLOSED')
  })
  it('MITM: a different node answers, with a forged certificate the client rejects', () => {
    expect(tlsMitmScenario.tls!.server).toBe('mitm')
    expect(pk(tlsMitmScenario, 'serverhello').path[0]).toBe('mitm')
    expect(pk(tlsMitmScenario, 'serverhello').tls!.cert).toMatchObject({ subject: 'evil.example.net', issuer: 'Mallory CA' })
    expect(pk(tlsMitmScenario, 'alert').tls!.alert!.name).toBe('unknown_ca')
    expect(tlsMitmScenario.nodes.some((n) => n.id === 'srv')).toBe(false)
  })
  it('every scenario has a CA node linked to the certificate holder', () => {
    for (const s of [tlsScenario, tlsExpiredScenario, tlsMitmScenario]) {
      expect(s.nodes.some((n) => n.id === 'ca')).toBe(true)
      expect(s.links.some((l) => l.a === 'ca' && l.b === s.tls!.server)).toBe(true)
    }
  })
  it('all paths use existing links', () => {
    for (const s of [tlsScenario, tlsExpiredScenario, tlsMitmScenario])
      for (const p of s.packets) for (let i = 1; i < p.path.length; i++)
        expect(s.links.some((l) => (l.a === p.path[i - 1] && l.b === p.path[i]) || (l.b === p.path[i - 1] && l.a === p.path[i])), `${p.id} hop ${i}`).toBe(true)
  })
})

describe('tlsStatus: the tunnel exists only once the handshake completed', () => {
  const s = tlsScenario
  it('none -> handshaking -> secure at the moment the client Finished arrives', () => {
    expect(tlsStatus(s, 0)).toBe('none')
    expect(tlsStatus(s, pk(s, 'clienthello').start)).toBe('handshaking')
    const fin = arrivalAt(s, pk(s, 'finished'), lastHop(pk(s, 'finished')))
    expect(tlsStatus(s, fin - 0.5)).toBe('handshaking')
    expect(tlsStatus(s, fin)).toBe('secure')
  })
  it('a failed handshake never becomes secure', () => {
    expect(tlsStatus(tlsExpiredScenario, pk(tlsExpiredScenario, 'alert').start)).toBe('failed')
    expect(tlsStatus(tlsExpiredScenario, 999)).toBe('failed')
  })
  it('the tunnel path is the ClientHello path', () => {
    expect(tlsPath(s)).toEqual(['pc1', 'sw', 'rt', 'srv'])
    expect(tlsPath({ ...s, packets: [] })).toEqual([])
  })
})

describe('fakeCiphertext', () => {
  it('is deterministic, depends on the packet, and does not reveal the plaintext', () => {
    const a = fakeCiphertext('p1', 'GET /')
    expect(fakeCiphertext('p1', 'GET /')).toBe(a)
    expect(fakeCiphertext('p2', 'GET /')).not.toBe(a)
    expect(a.split(' ')).toHaveLength(24)
    expect(a).toMatch(/^([0-9a-f]{2} ?)+$/)
  })
})

describe('JSON', () => {
  it('round-trips tls config, certificate and alert', () => {
    const r = parseScenario(exportScenario(tlsMitmScenario, 'x'))
    if ('error' in r) throw new Error(r.error)
    expect(r.scenario.tls).toEqual(tlsMitmScenario.tls)
    expect(r.scenario.packets.find((p) => p.tls?.alert)!.tls!.alert).toEqual({ code: 48, name: 'unknown_ca' })
  })
  it('rejects bad tls data', () => {
    const mut = (f: (j: any) => void) => { const j = JSON.parse(exportScenario(tlsMitmScenario, 'x')); f(j); return parseScenario(JSON.stringify(j)) }
    expect(mut((j) => (j.scenario.tls.ca = 'ghost'))).toHaveProperty('error')
    expect(mut((j) => delete j.scenario.tls.trusted)).toHaveProperty('error')
    expect(mut((j) => (j.scenario.packets[3].tls.record = 'Nope'))).toHaveProperty('error')
    expect(mut((j) => (j.scenario.packets[4].tls.cert = { subject: 1 }))).toHaveProperty('error')
  })
})
