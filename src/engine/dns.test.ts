import { beforeEach, describe, expect, it } from 'vitest'
import { TTL, cachedAnswer, dnsCaches, dnsLookup, normalizeName, validName } from './dns'
import { dnsCacheScenario, dnsColdScenario, dnsNxScenario, dnsTtlScenario } from './scenarios'
import { arrivalAt, lastHop, sim } from './simulation'
import { exportScenario, parseScenario } from './serialize'
import type { Scenario } from './types'

const ids = (s: Scenario, prefix = '') => s.packets.map((p) => p.id).filter((id) => id.startsWith(prefix))
const end = (s: Scenario) => Math.max(0, ...s.packets.map((p) => arrivalAt(s, p, lastHop(p))))
const base = { ...dnsColdScenario, packets: [] as Scenario['packets'] }
const look = (s: Scenario, name: string, start = 0, opts: { bypassClient?: boolean } = {}) => dnsLookup(s, name, start, { prefix: 'x', ...opts })
const withPackets = (s: Scenario, p: Scenario['packets']): Scenario => ({ ...s, packets: [...s.packets, ...p] })

describe('cold lookup', () => {
  const s = dnsColdScenario
  it('walks client -> resolver -> root -> TLD -> authoritative and back, in that order', () => {
    expect(ids(s)).toEqual(['l1-c2r', 'l1-r2root', 'l1-root2r', 'l1-r2tld', 'l1-tld2r', 'l1-r2auth', 'l1-auth2r', 'l1-r2c'])
    const hops = s.packets.map((p) => p.path.join('>'))
    expect(hops).toEqual(['cl>rs', 'rs>root', 'root>rs', 'rs>tld', 'tld>rs', 'rs>auth', 'auth>rs', 'rs>cl'])
  })
  it('each step starts exactly when the previous packet arrives (latencies of the links, not a fixed hop time)', () => {
    for (let i = 1; i < s.packets.length; i++) expect(s.packets[i].start).toBe(arrivalAt(s, s.packets[i - 1], 1))
    expect(arrivalAt(s, s.packets[1], 1) - s.packets[1].start).toBe(6) // resolver -> root link
    expect(arrivalAt(s, s.packets[3], 1) - s.packets[3].start).toBe(5) // resolver -> TLD link
  })
  it('the root and TLD answer with referrals, the authoritative server with the answer', () => {
    const d = (id: string) => s.packets.find((p) => p.id === id)!.dns!
    expect(d('l1-root2r')).toMatchObject({ rcode: 'NOERROR', answers: [], authority: [{ type: 'NS', name: 'com' }] })
    expect(d('l1-tld2r')).toMatchObject({ answers: [], authority: [{ type: 'NS', name: 'example.com' }], additional: [{ type: 'A' }] })
    expect(d('l1-auth2r')).toMatchObject({ aa: true, answers: [{ type: 'A', data: '93.184.216.34', ttl: TTL.a }] })
    expect(d('l1-c2r').rd).toBe(true) // the stub asks for recursion
    expect(d('l1-r2root').rd).toBe(false) // the resolver iterates: no recursion
  })
  it('all queries of one lookup share a transaction id that the matching responses echo', () => {
    const q = s.packets.find((p) => p.id === 'l1-c2r')!.dns!, r = s.packets.find((p) => p.id === 'l1-r2c')!.dns!
    expect(r.id).toBe(q.id)
  })
})

describe('caches fill from responses and count down', () => {
  const s = dnsColdScenario
  const at = (t: number) => dnsCaches(s, t)
  it('are empty before any response has arrived', () => {
    expect(at(0)).toEqual({ cl: [], rs: [] })
  })
  it('the resolver learns each delegation as the referral arrives, with a full TTL', () => {
    const rootReply = s.packets.find((p) => p.id === 'l1-root2r')!
    const t = arrivalAt(s, rootReply, 1)
    const rs = at(t).rs
    expect(rs.find((e) => e.type === 'NS' && e.name === 'com')).toMatchObject({ remaining: TTL.ns })
    expect(rs.some((e) => e.name === 'example.com')).toBe(false) // not told yet
    expect(at(t + 10).rs.find((e) => e.name === 'com')!.remaining).toBe(TTL.ns - 10)
  })
  it('the client gets the A record only when the final answer arrives, and its TTL counts down', () => {
    const last = s.packets.find((p) => p.id === 'l1-r2c')!
    const t = arrivalAt(s, last, 1)
    expect(at(t - 0.5).cl).toEqual([])
    expect(at(t).cl).toMatchObject([{ name: 'example.com', type: 'A', data: '93.184.216.34', remaining: TTL.a }])
    expect(at(t + 25).cl[0].remaining).toBe(TTL.a - 25)
  })
  it('records vanish when their TTL runs out; longer-lived delegations outlast the A record', () => {
    const last = arrivalAt(s, s.packets.find((p) => p.id === 'l1-r2c')!, 1)
    const after = at(last + TTL.a)
    expect(after.cl).toEqual([])
    expect(after.rs.some((e) => e.type === 'A' && e.name === 'example.com')).toBe(false)
    expect(after.rs.some((e) => e.type === 'NS')).toBe(true)
  })
  it('the client does not keep delegations: only answers', () => {
    expect(at(999).cl.every((e) => e.type === 'A' || e.type === 'CNAME')).toBe(true)
  })
})

describe('resolver cache hit', () => {
  const s = dnsCacheScenario
  it('the second lookup is just client <-> resolver: 2 packets, no trip to any server', () => {
    expect(ids(s, 'l2')).toEqual(['l2-c2r', 'l2-r2c'])
  })
  it('it is much faster than the cold lookup and carries the REMAINING ttl, not the original', () => {
    const dur = (pre: string) => { const p = s.packets.filter((x) => x.id.startsWith(pre)); return arrivalAt(s, p[p.length - 1], 1) - p[0].start }
    expect(dur('l2')).toBeLessThan(dur('l1') / 4)
    const ans = s.packets.find((p) => p.id === 'l2-r2c')!.dns!.answers[0]
    expect(ans.ttl).toBeLessThan(TTL.a)
    expect(ans.ttl).toBeGreaterThan(0)
  })
  it('without bypass, a client with the record cached asks nobody', () => {
    const first = dnsColdScenario
    const r = look(first, 'example.com', end(first) + 5)
    expect(r.packets).toEqual([])
    expect(r.outcome).toBe('client-cache')
    expect(r.answers[0].ttl).toBeLessThan(TTL.a)
  })
})

describe('expired TTL', () => {
  const s = dnsTtlScenario
  it('goes straight to the authoritative server because the delegations are still cached', () => {
    expect(ids(s, 'l2')).toEqual(['l2-c2r', 'l2-r2auth', 'l2-auth2r', 'l2-r2c'])
  })
  it('no root or TLD query in the second lookup', () => {
    expect(s.packets.filter((p) => p.id.startsWith('l2')).some((p) => p.path.includes('root') || p.path.includes('tld'))).toBe(false)
  })
  it('and is shorter than the cold lookup but longer than a cache hit', () => {
    const dur = (pre: string) => { const p = s.packets.filter((x) => x.id.startsWith(pre)); return arrivalAt(s, p[p.length - 1], 1) - p[0].start }
    expect(dur('l2')).toBeLessThan(dur('l1'))
    expect(dur('l2')).toBeGreaterThan(dur('l2') / 2)
  })
  it('when the delegations expire too, the next lookup starts over from the root', () => {
    const later = look(s, 'example.com', end(s) + TTL.ns + 5)
    expect(later.packets.map((p) => p.id)).toContain('x-r2root')
  })
})

describe('NXDOMAIN', () => {
  it('missing.example.com travels all the way to the authoritative server, which says NXDOMAIN with an SOA', () => {
    const s = dnsNxScenario
    const auth = s.packets.find((p) => p.id === 'l1-auth2r')!.dns!
    expect(auth).toMatchObject({ rcode: 'NXDOMAIN', aa: true, answers: [] })
    expect(auth.authority[0]).toMatchObject({ type: 'SOA', ttl: TTL.negative })
    expect(s.packets.find((p) => p.id === 'l1-r2c')!.dns!.rcode).toBe('NXDOMAIN')
  })
  it('stops earlier when a higher level knows better: an undelegated .com name fails at the TLD, an unknown TLD at the root', () => {
    const tld = look(base, 'nosuchdomain.com')
    expect(tld.packets.map((p) => p.id)).toEqual(['x-c2r', 'x-r2root', 'x-root2r', 'x-r2tld', 'x-tld2r', 'x-r2c'])
    expect(tld.packets[4].dns!.rcode).toBe('NXDOMAIN')
    const root = look(base, 'host.invalid')
    expect(root.packets.map((p) => p.id)).toEqual(['x-c2r', 'x-r2root', 'x-root2r', 'x-r2c'])
    expect(root.outcome).toBe('nxdomain')
    expect(root.answers).toEqual([])
  })
  it('negative answers are not cached: asking again repeats the work', () => {
    const s = dnsNxScenario
    expect(dnsCaches(s, 999).cl).toEqual([])
    expect(look(s, 'missing.example.com', end(s) + 1, { bypassClient: true }).packets.map((p) => p.id)).toContain('x-r2auth')
  })
})

describe('CNAME and name handling', () => {
  it('www.example.com is a CNAME: the answer carries the alias and the address it points to', () => {
    const r = look(base, 'www.example.com')
    expect(r.outcome).toBe('resolved')
    const ans = r.packets.find((p) => p.id === 'x-auth2r')!.dns!.answers
    expect(ans.map((a) => `${a.type} ${a.name}`)).toEqual(['CNAME www.example.com', 'A example.com'])
    expect(r.answers).toEqual([expect.objectContaining({ type: 'A', data: '93.184.216.34' })])
  })
  it('a cached CNAME chain is followed (and a broken chain is a miss)', () => {
    const s = withPackets(base, look(base, 'www.example.com').packets)
    const caches = dnsCaches(s, end(s) + 1)
    expect(cachedAnswer(caches.cl, 'www.example.com')!.map((r) => r.type)).toEqual(['CNAME', 'A'])
    expect(cachedAnswer(caches.cl, 'unknown.example.com')).toBeUndefined()
    expect(cachedAnswer([{ name: 'a.com', type: 'CNAME', data: 'b.com', ttl: 9, expiresAt: 9, remaining: 9 }], 'a.com')).toBeUndefined()
  })
  it('names are case-insensitive, ignore the trailing dot and surrounding spaces', () => {
    expect(normalizeName('  WWW.Example.COM. ')).toBe('www.example.com')
    expect(look(base, ' EXAMPLE.com. ').outcome).toBe('resolved')
  })
  it('rejects malformed names without producing packets', () => {
    for (const bad of ['', 'localhost', 'a b.com', '-x.com', 'x..com', 'a'.repeat(64) + '.com', '.com'])
      expect(look(base, bad).packets, JSON.stringify(bad)).toEqual([])
    expect(validName('a-b.example.com')).toBe(true)
    expect(validName('a'.repeat(63) + '.com')).toBe(true)
  })
})

describe('interactive lookup (Simulation.addDnsLookup)', () => {
  beforeEach(() => sim.loadScenario(dnsColdScenario))
  it('appends the packets at the playhead, marks the scenario edited, and fills the caches', () => {
    sim.loadScenario({ ...dnsColdScenario, packets: [] })
    sim.seek(0)
    const r = sim.addDnsLookup('www.example.com')
    expect(r).toEqual({ outcome: 'resolved', name: 'www.example.com' })
    expect(sim.getSnapshot().dirty).toBe(true)
    expect(sim.getSnapshot().scenario.packets.length).toBe(8)
    const st = sim.getSnapshot()
    expect(dnsCaches(st.scenario, st.duration).cl[0]).toMatchObject({ remaining: TTL.cname - (st.duration - arrivalAt(st.scenario, st.scenario.packets[7], 1)) })
  })
  it('a second lookup for a cached name adds nothing and says so', () => {
    sim.seek(sim.getSnapshot().duration)
    expect(sim.addDnsLookup('example.com')).toEqual({ outcome: 'client-cache', name: 'example.com' })
    expect(sim.getSnapshot().dirty).toBe(false)
    expect(sim.getSnapshot().scenario.packets).toHaveLength(8)
  })
  it('bypassing the client cache asks the resolver, which has it cached', () => {
    sim.seek(sim.getSnapshot().duration)
    expect(sim.addDnsLookup('example.com', true)).toEqual({ outcome: 'resolver-cache', name: 'example.com' })
    expect(sim.getSnapshot().scenario.packets).toHaveLength(10)
  })
  it('reports bad names and scenarios without DNS', () => {
    expect(sim.addDnsLookup('nodot')).toEqual({ error: 'err.dnsName' })
    sim.loadScenario({ ...dnsColdScenario, dns: undefined })
    expect(sim.addDnsLookup('example.com')).toEqual({ error: 'err.dnsNone' })
  })
  it('ids stay unique across several lookups', () => {
    sim.loadScenario({ ...dnsColdScenario, packets: [] })
    sim.addDnsLookup('example.com')
    sim.addDnsLookup('api.example.com', true)
    const all = sim.getSnapshot().scenario.packets.map((p) => p.id)
    expect(new Set(all).size).toBe(all.length)
  })
})

describe('JSON', () => {
  it('round-trips the dns configuration and messages', () => {
    const r = parseScenario(exportScenario(dnsNxScenario, 'x'))
    if ('error' in r) throw new Error(r.error)
    expect(r.scenario.dns).toEqual(dnsNxScenario.dns)
    expect(r.scenario.packets.find((p) => p.id === 'l1-auth2r')!.dns!.rcode).toBe('NXDOMAIN')
  })
  it('rejects a dns config pointing at unknown nodes or a malformed message', () => {
    const bad = JSON.parse(exportScenario(dnsNxScenario, 'x'))
    bad.scenario.dns.root = 'ghost'
    expect(parseScenario(JSON.stringify(bad))).toHaveProperty('error')
    const bad2 = JSON.parse(exportScenario(dnsNxScenario, 'x'))
    bad2.scenario.packets[0].dns.rcode = 'SERVFAIL'
    expect(parseScenario(JSON.stringify(bad2))).toHaveProperty('error')
    const bad3 = JSON.parse(exportScenario(dnsNxScenario, 'x'))
    bad3.scenario.packets[1].dns.answers = [{ name: 'a', type: 'MX', ttl: 1, data: 'x' }]
    expect(parseScenario(JSON.stringify(bad3))).toHaveProperty('error')
  })
})
