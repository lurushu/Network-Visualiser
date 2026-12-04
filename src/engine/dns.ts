// Pure on purpose: scenarios.ts imports this, so no simulation.ts import (cycle). Uses timing.ts only.
import { arrivalAt, lastHop } from './timing'
import type { DnsConfig, DnsMessage, DnsRr, PacketSpec, Scenario } from './types'

/** TTLs in ticks. Positive answers expire quickly, delegations (NS) live much longer, as in real DNS. */
export const TTL = { a: 60, cname: 60, ns: 300, negative: 30 } as const

const ROOT_NS: DnsRr = { name: 'com', type: 'NS', ttl: TTL.ns, data: 'a.gtld-servers.net' }
const ROOT_GLUE: DnsRr = { name: 'a.gtld-servers.net', type: 'A', ttl: TTL.ns, data: '192.5.6.30' }
const ZONE_NS: DnsRr = { name: 'example.com', type: 'NS', ttl: TTL.ns, data: 'ns1.example.com' }
const ZONE_GLUE: DnsRr = { name: 'ns1.example.com', type: 'A', ttl: TTL.ns, data: '199.43.135.53' }

/** The one zone this lab knows: example.com. */
const ZONE: Record<string, DnsRr> = {
  'example.com': { name: 'example.com', type: 'A', ttl: TTL.a, data: '93.184.216.34' },
  'api.example.com': { name: 'api.example.com', type: 'A', ttl: TTL.a, data: '93.184.216.50' },
  'www.example.com': { name: 'www.example.com', type: 'CNAME', ttl: TTL.cname, data: 'example.com' },
}
/** Names offered in the UI. The last three fail at the authoritative server, the TLD and the root respectively. */
export const DNS_PRESETS = ['example.com', 'www.example.com', 'api.example.com', 'missing.example.com', 'nosuchdomain.com', 'host.invalid'] as const

export const normalizeName = (raw: string) => raw.trim().toLowerCase().replace(/\.$/, '')

/** A name is plausible if it is made of 1-63 char labels (letters, digits, hyphen) and at most 253 chars total. */
export const validName = (n: string) => n.length > 0 && n.length <= 253 && n.split('.').every((l) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(l)) && n.includes('.')

const tldOf = (n: string) => n.split('.').slice(-1)[0]
const sldOf = (n: string) => n.split('.').slice(-2).join('.')

export interface CacheEntry extends DnsRr {
  /** tick at which the record expires */
  expiresAt: number
  remaining: number
}

/**
 * What each node's cache holds at time t, derived from the responses that have arrived: the client keeps
 * answers; the resolver keeps everything it was told (answers, delegations and glue). Expired records are gone.
 * Negative answers are not cached in this model.
 */
export function dnsCaches(s: Scenario, t: number): Record<string, CacheEntry[]> {
  const cfg = s.dns
  if (!cfg) return {}
  const maps: Record<string, Map<string, CacheEntry>> = { [cfg.client]: new Map(), [cfg.resolver]: new Map() }
  const arrivals = s.packets
    .filter((p) => p.dns?.response && p.dns.rcode === 'NOERROR' && lastHop(p) === p.path.length - 1 && p.path[p.path.length - 1] in maps)
    .map((p) => ({ p, at: arrivalAt(s, p, p.path.length - 1) }))
    .filter((x) => x.at <= t)
    .sort((a, b) => a.at - b.at)
  for (const { p, at } of arrivals) {
    const node = p.path[p.path.length - 1]
    const rrs = node === cfg.client ? p.dns!.answers : [...p.dns!.answers, ...p.dns!.authority, ...p.dns!.additional]
    for (const rr of rrs) if (rr.type !== 'SOA') maps[node].set(`${rr.name}|${rr.type}|${rr.data}`, { ...rr, expiresAt: at + rr.ttl, remaining: 0 })
  }
  return Object.fromEntries(
    Object.entries(maps).map(([node, m]) => [
      node,
      [...m.values()].filter((e) => e.expiresAt > t).map((e) => ({ ...e, remaining: e.expiresAt - t })).sort((a, b) => a.name.localeCompare(b.name) || a.type.localeCompare(b.type)),
    ]),
  )
}

/** Follow CNAMEs through a cache: the chain ending in an A record, or undefined if any link is missing. */
export function cachedAnswer(entries: CacheEntry[], name: string): DnsRr[] | undefined {
  const chain: CacheEntry[] = []
  let cur = name
  for (let i = 0; i < 8; i++) {
    const a = entries.find((e) => e.name === cur && e.type === 'A')
    if (a) return [...chain, a].map(({ name, type, data, remaining }) => ({ name, type, data, ttl: remaining }))
    const c = entries.find((e) => e.name === cur && e.type === 'CNAME')
    if (!c) return undefined
    chain.push(c)
    cur = c.data
  }
  return undefined
}

export type DnsOutcome = 'client-cache' | 'resolver-cache' | 'resolved' | 'nxdomain'

export interface DnsLookup {
  packets: PacketSpec[]
  outcome: DnsOutcome
  /** the A record(s) the client ended up with (empty for NXDOMAIN) */
  answers: DnsRr[]
}

const macOf = (id: string) => {
  let h = 0
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) & 0xffffff
  const hex = h.toString(16).padStart(6, '0')
  return `de:00:00:${hex.slice(0, 2)}:${hex.slice(2, 4)}:${hex.slice(4, 6)}`
}

export interface LookupOptions {
  /** ignore the client's own cache (a fresh browser, a flushed OS cache): always ask the resolver */
  bypassClient?: boolean
  /** prefix for packet ids, unique per lookup in a scenario */
  prefix: string
}

/**
 * The packets of one lookup of `qname` starting at tick `start`, given what the caches hold at that time:
 * client -> recursive resolver, then (unless cached) the resolver walks root -> TLD -> authoritative,
 * skipping whatever it already knows, and finally answers the client. Each step starts when the
 * previous packet arrives. Deterministic; the caches then fill from these very packets.
 */
export function dnsLookup(s: Scenario, qnameRaw: string, start: number, opts: LookupOptions): DnsLookup {
  const cfg = s.dns
  const qname = normalizeName(qnameRaw)
  if (!cfg || !validName(qname)) return { packets: [], outcome: 'nxdomain', answers: [] }
  const caches = dnsCaches(s, start)
  const clientHit = opts.bypassClient ? undefined : cachedAnswer(caches[cfg.client] ?? [], qname)
  if (clientHit) return { packets: [], outcome: 'client-cache', answers: clientHit }

  const packets: PacketSpec[] = []
  const txid = 0x1a00 + s.packets.filter((p) => p.dns).length * 8
  let t = start
  const ipOf = (id: string) => s.nodes.find((n) => n.id === id)?.ip ?? '0.0.0.0'
  const send = (name: string, from: string, to: string, msg: Omit<DnsMessage, 'qname' | 'qtype'>, note: string) => {
    const p: PacketSpec = {
      id: `${opts.prefix}-${name}`,
      path: [from, to],
      start: t,
      hopTicks: 2,
      dns: { ...msg, qname, qtype: 'A' },
      headers: {
        l2: { srcMac: macOf(from), dstMac: macOf(to), etherType: '0x0800 (IPv4)' },
        l3: { srcIp: ipOf(from), dstIp: ipOf(to), protocol: 'DNS', ttl: 64 },
        l4: { srcPort: msg.response ? 53 : 40000 + (txid % 20000), dstPort: msg.response ? 40000 + (txid % 20000) : 53, flags: '-' },
        payload: note,
      },
    }
    packets.push(p)
    t = arrivalAt({ ...s, packets: [] }, p, 1)
    return p
  }
  // the client keeps one transaction id for its own exchange; every upstream query gets a fresh one that its response echoes
  const clientId = txid
  let upstream = txid
  const query = (name: string, from: string, to: string, rd: boolean, note: string) =>
    send(name, from, to, { id: from === cfg.client ? clientId : ++upstream, response: false, rcode: 'NOERROR', rd, answers: [], authority: [], additional: [] }, note)
  const reply = (name: string, from: string, to: string, m: Partial<DnsMessage>, note: string) =>
    send(name, from, to, { id: to === cfg.client ? clientId : upstream, response: true, rcode: 'NOERROR', rd: true, answers: [], authority: [], additional: [], ...m }, note)

  query('c2r', cfg.client, cfg.resolver, true, `Query: A ${qname}? (recursion desired)`)

  const rc = caches[cfg.resolver] ?? []
  const fromCache = cachedAnswer(rc, qname)
  if (fromCache) {
    reply('r2c', cfg.resolver, cfg.client, { answers: fromCache }, `Answer from the resolver cache: ${fromCache.map((r) => `${r.type} ${r.data}`).join(', ')}`)
    return { packets, outcome: 'resolver-cache', answers: fromCache.filter((r) => r.type === 'A') }
  }

  // iterative resolution: ask the highest-level server we do not already have a delegation for
  const knowsTld = rc.some((e) => e.type === 'NS' && e.name === tldOf(qname))
  const knowsZone = rc.some((e) => e.type === 'NS' && e.name === sldOf(qname))
  const finish = (rcode: 'NOERROR' | 'NXDOMAIN', answers: DnsRr[], note: string): DnsLookup => {
    reply('r2c', cfg.resolver, cfg.client, { rcode, answers, authority: rcode === 'NXDOMAIN' ? [soa(qname)] : [] }, note)
    return { packets, outcome: rcode === 'NXDOMAIN' ? 'nxdomain' : 'resolved', answers: answers.filter((r) => r.type === 'A') }
  }
  const nx = (name: string, from: string, why: string) => {
    reply(name, from, cfg.resolver, { rcode: 'NXDOMAIN', aa: true, authority: [soa(qname)] }, `NXDOMAIN: ${why}`)
    return finish('NXDOMAIN', [], `NXDOMAIN: ${qname} does not exist`)
  }

  if (!knowsTld && !knowsZone) {
    query('r2root', cfg.resolver, cfg.root, false, `Query: A ${qname}? (to the root: iterative, no recursion)`)
    if (tldOf(qname) !== 'com') return nx('root2r', cfg.root, `there is no .${tldOf(qname)} top-level domain`)
    reply('root2r', cfg.root, cfg.resolver, { authority: [ROOT_NS], additional: [ROOT_GLUE], rd: false }, 'Referral: ask the .com servers (NS a.gtld-servers.net)')
  }
  if (!knowsZone) {
    query('r2tld', cfg.resolver, cfg.tld, false, `Query: A ${qname}? (to the .com TLD server)`)
    if (sldOf(qname) !== 'example.com') return nx('tld2r', cfg.tld, `${sldOf(qname)} is not delegated`)
    reply('tld2r', cfg.tld, cfg.resolver, { authority: [ZONE_NS], additional: [ZONE_GLUE], rd: false }, 'Referral: ask example.com\'s own name server (NS ns1.example.com)')
  }
  query('r2auth', cfg.resolver, cfg.auth, false, `Query: A ${qname}? (to the authoritative server)`)
  const rr = ZONE[qname]
  if (!rr) return nx('auth2r', cfg.auth, `${qname} is not in the example.com zone`)
  const answers = rr.type === 'CNAME' ? [rr, ZONE[rr.data]] : [rr]
  reply('auth2r', cfg.auth, cfg.resolver, { aa: true, answers, rd: false }, `Authoritative answer: ${answers.map((r) => `${r.type} ${r.data}`).join(', ')}`)
  return finish('NOERROR', answers, `Answer: ${answers.map((r) => `${r.type} ${r.data}`).join(', ')}`)
}

const soa = (qname: string): DnsRr => ({ name: sldOf(qname), type: 'SOA', ttl: TTL.negative, data: `ns1.${sldOf(qname)} hostmaster.${sldOf(qname)}` })

/** Shape check for imported scenarios (the DnsConfig node ids are verified against the node list there). */
export const isDnsConfig = (v: unknown): v is DnsConfig =>
  typeof v === 'object' && v !== null && ['client', 'resolver', 'root', 'tld', 'auth'].every((k) => typeof (v as Record<string, unknown>)[k] === 'string')
