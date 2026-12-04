import type { FwAction, FwRule, Scenario } from './types'
import { isDnsConfig } from './dns'

export const FORMAT = 'network-visualiser/scenario'
export const VERSION = 1

/** Serialize an authored scenario (before loss resolution) as pretty JSON. */
export function exportScenario(s: Scenario, name: string, settings?: ScenarioSettings): string {
  return JSON.stringify({ format: FORMAT, version: VERSION, ...(settings ? { settings } : {}), scenario: { ...s, name } }, null, 2)
}

/** Playback settings that travel with a scenario file (not part of the topology): loss rate and random seed. */
export interface ScenarioSettings {
  lossRate: number
  seed: number
}

const ACTIONS = ['ALLOW', 'DROP', 'REJECT']

/** Validate a firewall's editable part (the rule list and the default action); also used by share links. */
export function parseRules(v: unknown): { rules: FwRule[]; defaultAction: FwAction } | { error: string } {
  if (!isObj(v)) return { error: 'firewall rules must be an object' }
  if (!ACTIONS.includes(v.defaultAction as string)) return { error: 'firewall.defaultAction must be ALLOW, DROP or REJECT' }
  if (!Array.isArray(v.rules)) return { error: 'firewall.rules must be an array' }
  if (v.rules.length > 100) return { error: 'firewall.rules: at most 100 rules' }
  const ids = new Set<string>()
  for (const [i, r] of v.rules.entries()) {
    if (!isObj(r) || !isStr(r.id)) return { error: `firewall.rules[${i}] needs an id` }
    if (ids.has(r.id)) return { error: `duplicate firewall rule id "${r.id}"` }
    ids.add(r.id)
    if (!['TCP', 'UDP', 'ANY'].includes(r.protocol as string)) return { error: `firewall.rules[${i}].protocol must be TCP, UDP or ANY` }
    if (r.port !== null && !(isNum(r.port) && Number.isInteger(r.port) && r.port >= 1 && r.port <= 65535)) return { error: `firewall.rules[${i}].port must be null or 1..65535` }
    if (!ACTIONS.includes(r.action as string)) return { error: `firewall.rules[${i}].action must be ALLOW, DROP or REJECT` }
  }
  return { rules: v.rules.map((r) => ({ id: r.id, protocol: r.protocol, port: r.port, action: r.action })) as FwRule[], defaultAction: v.defaultAction as FwAction }
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Parse and validate scenario JSON. Errors are short English messages naming the offending field. */
export function parseScenario(text: string): { scenario: Scenario; settings?: ScenarioSettings } | { error: string } {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { error: 'not valid JSON' }
  }
  if (!isObj(raw) || raw.format !== FORMAT) return { error: `missing format "${FORMAT}"` }
  if (raw.version !== VERSION) return { error: `unsupported version ${String(raw.version)}` }
  const s = raw.scenario
  if (!isObj(s)) return { error: 'scenario must be an object' }
  if (!isStr(s.id)) return { error: 'scenario.id must be a non-empty string' }
  if (!Array.isArray(s.nodes) || s.nodes.length === 0) return { error: 'scenario.nodes must be a non-empty array' }
  if (!Array.isArray(s.links)) return { error: 'scenario.links must be an array' }
  if (!Array.isArray(s.packets)) return { error: 'scenario.packets must be an array' }

  const kinds = ['host', 'switch', 'router', 'server']
  const nodeIds = new Set<string>()
  for (const [i, n] of s.nodes.entries()) {
    if (!isObj(n) || !isStr(n.id) || !isStr(n.label) || !isNum(n.x) || !isNum(n.y) || !kinds.includes(n.kind as string))
      return { error: `nodes[${i}] needs id, label, kind (${kinds.join('/')}), x, y` }
    if (nodeIds.has(n.id)) return { error: `duplicate node id "${n.id}"` }
    nodeIds.add(n.id)
  }

  const linked = new Set<string>()
  for (const [i, l] of s.links.entries()) {
    if (!isObj(l) || !isStr(l.id) || !isStr(l.a) || !isStr(l.b)) return { error: `links[${i}] needs id, a, b` }
    if (!nodeIds.has(l.a) || !nodeIds.has(l.b)) return { error: `links[${i}] references an unknown node` }
    if (l.latency !== undefined && !(isNum(l.latency) && l.latency > 0)) return { error: `links[${i}].latency must be > 0` }
    if (l.downAt !== undefined && !(isNum(l.downAt) && l.downAt >= 0)) return { error: `links[${i}].downAt must be >= 0` }
    if (l.loss !== undefined && !(isNum(l.loss) && l.loss >= 0 && l.loss <= 1)) return { error: `links[${i}].loss must be 0..1` }
    if (l.serviceTicks !== undefined && !(isNum(l.serviceTicks) && l.serviceTicks > 0)) return { error: `links[${i}].serviceTicks must be > 0` }
    if (l.queueLimit !== undefined && !(isNum(l.queueLimit) && Number.isInteger(l.queueLimit) && l.queueLimit >= 1))
      return { error: `links[${i}].queueLimit must be an integer >= 1` }
    linked.add(`${l.a}|${l.b}`).add(`${l.b}|${l.a}`)
  }

  const packetIds = new Set<string>()
  for (const [i, p] of s.packets.entries()) {
    if (!isObj(p) || !isStr(p.id)) return { error: `packets[${i}] needs an id` }
    if (packetIds.has(p.id)) return { error: `duplicate packet id "${p.id}"` }
    packetIds.add(p.id)
    if (!isNum(p.start) || p.start < 0) return { error: `packets[${i}].start must be >= 0` }
    if (!isNum(p.hopTicks) || p.hopTicks <= 0) return { error: `packets[${i}].hopTicks must be > 0` }
    if (!Array.isArray(p.path) || p.path.length < 2 || !p.path.every(isStr))
      return { error: `packets[${i}].path needs at least two node ids` }
    for (let k = 0; k < p.path.length - 1; k++)
      if (!linked.has(`${p.path[k]}|${p.path[k + 1]}`))
        return { error: `packets[${i}] hop ${p.path[k]} → ${p.path[k + 1]} has no link` }
    if (p.dropAtHop !== undefined && !(isNum(p.dropAtHop) && Number.isInteger(p.dropAtHop) && p.dropAtHop >= 1 && p.dropAtHop < p.path.length))
      return { error: `packets[${i}].dropAtHop is out of range` }
    if (p.dropReason !== undefined && p.dropReason !== 'ttl') return { error: `packets[${i}].dropReason must be "ttl"` }
    if (p.rip !== undefined) {
      const r = p.rip
      if (!isObj(r) || !Array.isArray(r.routes) || !r.routes.every((x) => isObj(x) && isStr(x.prefix) && isNum(x.metric) && x.metric >= 1 && x.metric <= 16))
        return { error: `packets[${i}].rip.routes needs prefix and metric 1..16` }
    }
    if (p.nat !== undefined) {
      const n = p.nat
      if (!isObj(n) || !isStr(n.router) || !nodeIds.has(n.router) || (n.dir !== 'out' && n.dir !== 'in') || !isStr(n.inside) || !isStr(n.outside))
        return { error: `packets[${i}].nat needs an existing router id, dir "out"/"in", inside, outside` }
    }
    const h = p.headers
    if (!isObj(h) || !isObj(h.l2) || !isObj(h.l3) || !isObj(h.l4) || typeof h.payload !== 'string')
      return { error: `packets[${i}].headers needs l2, l3, l4, payload` }
    if (!isStr(h.l3.srcIp) || !isStr(h.l3.dstIp) || !isStr(h.l3.protocol) || !isNum(h.l3.ttl))
      return { error: `packets[${i}].headers.l3 needs srcIp, dstIp, protocol, ttl` }
    if (!isStr(h.l2.srcMac) || !isStr(h.l2.dstMac) || !isStr(h.l2.etherType))
      return { error: `packets[${i}].headers.l2 needs srcMac, dstMac, etherType` }
    if (!isNum(h.l4.srcPort) || !isNum(h.l4.dstPort) || typeof h.l4.flags !== 'string')
      return { error: `packets[${i}].headers.l4 needs srcPort, dstPort, flags` }
    for (const k of ['seq', 'ack'] as const)
      if (h.l4[k] !== undefined && !(isNum(h.l4[k]) && Number.isInteger(h.l4[k]) && (h.l4[k] as number) >= 0 && (h.l4[k] as number) <= 4294967295))
        return { error: `packets[${i}].headers.l4.${k} must be an integer 0..4294967295` }
  }

  for (const [i, p] of s.packets.entries()) {
    const q = p as Obj
    if (q.dependsOn !== undefined && !(isStr(q.dependsOn) && packetIds.has(q.dependsOn)))
      return { error: `packets[${i}].dependsOn must be the id of another packet` }
  }
  if (s.dns !== undefined) {
    if (!isDnsConfig(s.dns) || !Object.values(s.dns).every((id) => nodeIds.has(id))) return { error: 'dns needs client, resolver, root, tld and auth, all existing node ids' }
  }
  const rrOk = (r: unknown) => isObj(r) && isStr(r.name) && ['A', 'NS', 'CNAME', 'SOA'].includes(r.type as string) && isNum(r.ttl) && r.ttl >= 0 && typeof r.data === 'string'
  for (const [i, p] of s.packets.entries()) {
    const m = (p as Obj).dns
    if (m === undefined) continue
    if (!isObj(m) || !isStr(m.qname) || m.qtype !== 'A' || typeof m.response !== 'boolean' || typeof m.rd !== 'boolean' || !isNum(m.id))
      return { error: `packets[${i}].dns needs id, qname, qtype "A", response and rd` }
    if (m.rcode !== 'NOERROR' && m.rcode !== 'NXDOMAIN') return { error: `packets[${i}].dns.rcode must be NOERROR or NXDOMAIN` }
    for (const k of ['answers', 'authority', 'additional'] as const)
      if (!Array.isArray(m[k]) || !(m[k] as unknown[]).every(rrOk)) return { error: `packets[${i}].dns.${k} must be a list of records (A, NS, CNAME, SOA)` }
  }
  if (s.tls !== undefined) {
    const c = s.tls as Obj
    if (!isObj(c) || !['client', 'server', 'ca', 'sni', 'today'].every((k) => isStr(c[k])) || !Array.isArray(c.trusted) || !c.trusted.every(isStr))
      return { error: 'tls needs client, server, ca, sni, today and a trusted list' }
    if (![c.client, c.server, c.ca].every((id) => nodeIds.has(id as string))) return { error: 'tls client, server and ca must be existing node ids' }
  }
  for (const [i, p] of s.packets.entries()) {
    const r = (p as Obj).tls
    if (r === undefined) continue
    if (!isObj(r) || !['ClientHello', 'ServerHello', 'Finished', 'Alert', 'ApplicationData'].includes(r.record as string) || typeof r.encrypted !== 'boolean')
      return { error: `packets[${i}].tls needs a known record type and encrypted true/false` }
    if (r.plaintext !== undefined && typeof r.plaintext !== 'string') return { error: `packets[${i}].tls.plaintext must be text` }
    if (r.cert !== undefined && (!isObj(r.cert) || !isStr(r.cert.subject) || !isStr(r.cert.issuer) || !isStr(r.cert.notAfter)))
      return { error: `packets[${i}].tls.cert needs subject, issuer and notAfter` }
    if (r.alert !== undefined && (!isObj(r.alert) || !isNum(r.alert.code) || !isStr(r.alert.name))) return { error: `packets[${i}].tls.alert needs code and name` }
  }
  if (s.firewall !== undefined) {
    const f = s.firewall
    if (!isObj(f) || !isStr(f.node) || !nodeIds.has(f.node) || !isStr(f.untrusted) || !nodeIds.has(f.untrusted))
      return { error: 'firewall needs node and untrusted, both existing node ids' }
    if (!linked.has(`${f.node}|${f.untrusted}`)) return { error: 'firewall.untrusted must be linked to firewall.node' }
    const rr = parseRules({ rules: f.rules, defaultAction: f.defaultAction })
    if ('error' in rr) return rr
  }

  if (s.compare !== undefined) {
    const c = s.compare
    const flowIds = Array.isArray(s.flows) ? s.flows.map((f) => (isObj(f) ? f.id : undefined)) : []
    if (!isObj(c) || !flowIds.includes(c.a) || !flowIds.includes(c.b) || c.a === c.b) return { error: 'compare needs two different existing flow ids a and b' }
  }

  let settings: ScenarioSettings | undefined
  if (raw.settings !== undefined) {
    const st = raw.settings
    if (!isObj(st) || !isNum(st.lossRate) || st.lossRate < 0 || st.lossRate > 0.4 || !isNum(st.seed) || !Number.isInteger(st.seed) || st.seed < 0)
      return { error: 'settings needs lossRate 0..0.4 and an integer seed >= 0' }
    settings = { lossRate: st.lossRate, seed: st.seed }
  }

  if (s.flows !== undefined) {
    if (!Array.isArray(s.flows)) return { error: 'scenario.flows must be an array' }
    const flowIds = new Set<string>()
    for (const [i, f] of s.flows.entries()) {
      if (!isObj(f) || !isStr(f.id)) return { error: `flows[${i}] needs an id` }
      if (flowIds.has(f.id) || packetIds.has(f.id)) return { error: `duplicate flow id "${f.id}"` }
      flowIds.add(f.id)
      if (!isStr(f.src) || !isStr(f.dst) || !nodeIds.has(f.src) || !nodeIds.has(f.dst))
        return { error: `flows[${i}] src/dst must be existing node ids` }
      if (f.src === f.dst) return { error: `flows[${i}] src and dst must differ` }
      if (!isNum(f.segments) || !Number.isInteger(f.segments) || f.segments < 1 || f.segments > 500)
        return { error: `flows[${i}].segments must be an integer 1..500` }
      if (!isNum(f.window) || !Number.isInteger(f.window) || f.window < 1 || f.window > 100)
        return { error: `flows[${i}].window must be an integer 1..100` }
      if (!isNum(f.start) || f.start < 0) return { error: `flows[${i}].start must be >= 0` }
      if (f.kind !== undefined && f.kind !== 'tcp' && f.kind !== 'udp') return { error: `flows[${i}].kind must be "tcp" or "udp"` }
      if (f.interval !== undefined && !(isNum(f.interval) && f.interval > 0)) return { error: `flows[${i}].interval must be > 0` }
      if (f.congestion !== undefined && typeof f.congestion !== 'boolean') return { error: `flows[${i}].congestion must be true or false` }
      if (f.close !== undefined && typeof f.close !== 'boolean') return { error: `flows[${i}].close must be true or false` }
      if (f.close && f.kind === 'udp') return { error: `flows[${i}].close only applies to TCP flows` }
      if (f.rto !== undefined && !(isNum(f.rto) && f.rto > 0)) return { error: `flows[${i}].rto must be > 0` }
    }
  }

  return {
    ...(settings ? { settings } : {}),
    scenario: {
      ...(s as unknown as Scenario),
      nameKey: 'scenario.imported.name',
      descKey: 'scenario.imported.desc',
      name: isStr(s.name) ? s.name : s.id,
    },
  }
}
