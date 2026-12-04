// Pure on purpose: scenarios.ts and simulation.ts use it, so it imports only types, timing and loss constants.
import { MAX_RETRIES, RTO_TICKS } from './loss'
import { arrivalAt } from './timing'
import type { Firewall, FwAction, FwRule, PacketSpec, Scenario } from './types'

const layer4 = (p: PacketSpec): 'TCP' | 'UDP' | undefined => {
  const proto = p.headers.l3.protocol
  return proto === 'TCP' ? 'TCP' : proto === 'UDP' || proto === 'DNS' ? 'UDP' : undefined
}

/** Whether `rule` applies to a packet of protocol `proto` going to `port`. */
export const ruleMatches = (rule: FwRule, proto: 'TCP' | 'UDP' | undefined, port: number) =>
  (rule.protocol === 'ANY' || rule.protocol === proto) && (rule.port === null || rule.port === port)

/** First-match lookup: the deciding rule (undefined = the default action) and its action. */
export function decide(fw: Firewall, p: PacketSpec): { rule?: FwRule; action: FwAction } {
  const proto = layer4(p), port = p.headers.l4.dstPort
  const rule = fw.rules.find((r) => ruleMatches(r, proto, port))
  return { rule, action: rule?.action ?? fw.defaultAction }
}

/** Index of the firewall in the packet's path if it filters this packet (it enters from the untrusted side), else -1. */
function filterIndex(fw: Firewall, p: PacketSpec): number {
  const i = p.path.indexOf(fw.node)
  return i > 0 && i < p.path.length - 1 && p.path[i - 1] === fw.untrusted ? i : -1
}

const baseId = (id: string) => id.replace(/-r\d+$/, '')

/** The packet the firewall sends back for a REJECT: TCP RST for TCP, ICMP port unreachable for UDP. */
function rejection(s: Scenario, p: PacketSpec, i: number): PacketSpec {
  const tcp = layer4(p) === 'TCP'
  const h = p.headers
  const fwNode = s.nodes.find((n) => n.id === p.path[i])
  return {
    id: `${p.id}-reject`,
    path: p.path.slice(0, i + 1).reverse(),
    start: arrivalAt(s, p, i),
    hopTicks: p.hopTicks,
    lossExempt: true,
    headers: {
      l2: { srcMac: h.l2.dstMac, dstMac: h.l2.srcMac, etherType: '0x0800 (IPv4)' },
      l3: { srcIp: tcp ? h.l3.dstIp : (fwNode?.ip ?? h.l3.dstIp), dstIp: h.l3.srcIp, protocol: tcp ? 'TCP' : 'ICMP', ttl: 64 },
      l4: tcp
        ? { srcPort: h.l4.dstPort, dstPort: h.l4.srcPort, flags: 'RST, ACK', ...(h.l4.seq !== undefined ? { seq: 0, ack: h.l4.seq + 1 } : {}) }
        : { srcPort: 0, dstPort: 0, flags: 'type 3 code 3' },
      payload: tcp ? 'RST: the firewall refuses the connection at once' : 'ICMP destination unreachable (port unreachable): the firewall refuses at once',
    },
  }
}

/**
 * Run the packet filter over the scenario. ALLOW leaves the packet alone; DROP makes it vanish at the
 * firewall and the sender retries on its timer (the packets just disappear, so nothing tells it why);
 * REJECT also drops it but the firewall immediately answers with a RST / ICMP unreachable. Replies
 * that `dependsOn` a blocked request are removed (they would never exist). Pure and deterministic.
 */
export function applyFirewall(s: Scenario): Scenario {
  const fw = s.firewall
  if (!fw) return s
  const out: PacketSpec[] = []
  const blocked = new Set<string>()
  for (const p of s.packets) {
    const i = filterIndex(fw, p)
    if (i < 0) { out.push(p); continue }
    const { rule, action } = decide(fw, p)
    const tagged = { ...p, fwRule: rule?.id ?? 'default' }
    if (action === 'ALLOW') { out.push(tagged); continue }
    blocked.add(baseId(p.id))
    if (action === 'REJECT') {
      out.push({ ...tagged, dropAtHop: i, lossExempt: true })
      out.push(rejection(s, tagged, i))
      continue
    }
    // DROP: silence. The sender's timer fires again and again (the retries are dropped just the same).
    const noun = layer4(p) === 'TCP' ? 'retransmission' : 'retry'
    for (let k = 0; k <= MAX_RETRIES; k++) {
      out.push({
        ...tagged,
        id: k === 0 ? p.id : `${baseId(p.id)}-r${k}`,
        start: p.start + k * RTO_TICKS,
        dropAtHop: i,
        lossExempt: true,
        headers: k === 0 ? p.headers : { ...p.headers, payload: `${p.headers.payload} (${noun} #${k})` },
      })
    }
  }
  // a reply to a blocked request never exists, and neither does anything that depends on that reply
  let changed = true
  let kept = out
  while (changed) {
    const next = kept.filter((p) => !(p.dependsOn && blocked.has(p.dependsOn)))
    changed = next.length !== kept.length
    for (const p of kept) if (!next.includes(p)) blocked.add(baseId(p.id))
    kept = next
  }
  return { ...s, packets: kept }
}

/** Rules that can never match because an earlier rule already covers everything they would match. */
export function shadowedRules(fw: Firewall): Set<string> {
  const out = new Set<string>()
  fw.rules.forEach((r, j) => {
    const covered = fw.rules.slice(0, j).some((e) => (e.protocol === 'ANY' || e.protocol === r.protocol) && (e.port === null || e.port === r.port))
    if (covered) out.add(r.id)
  })
  return out
}

export interface RuleHits { count: number; last: number }

/** How often each rule (and 'default') has decided a packet by time t, and when it last did. */
export function firewallHits(s: Scenario, t: number): Map<string, RuleHits> {
  const hits = new Map<string, RuleHits>()
  const fw = s.firewall
  if (!fw) return hits
  for (const p of s.packets) {
    if (!p.fwRule) continue
    const i = p.path.indexOf(fw.node)
    if (i < 0) continue
    const at = arrivalAt(s, p, i)
    if (at > t) continue
    const h = hits.get(p.fwRule) ?? { count: 0, last: -Infinity }
    hits.set(p.fwRule, { count: h.count + 1, last: Math.max(h.last, at) })
  }
  return hits
}

// ---- editing (used by the rule table) ----

export const nextRuleId = (fw: Firewall) => `r${1 + Math.max(0, ...fw.rules.map((r) => Number(r.id.replace(/\D/g, '')) || 0))}`
export const addRule = (fw: Firewall, rule: Omit<FwRule, 'id'> = { protocol: 'TCP', port: null, action: 'DROP' }): Firewall => ({ ...fw, rules: [...fw.rules, { ...rule, id: nextRuleId(fw) }] })
export const removeRule = (fw: Firewall, id: string): Firewall => ({ ...fw, rules: fw.rules.filter((r) => r.id !== id) })
export const updateRule = (fw: Firewall, id: string, patch: Partial<Omit<FwRule, 'id'>>): Firewall => ({ ...fw, rules: fw.rules.map((r) => (r.id === id ? { ...r, ...patch } : r)) })
export function moveRule(fw: Firewall, id: string, by: -1 | 1): Firewall {
  const i = fw.rules.findIndex((r) => r.id === id), j = i + by
  if (i < 0 || j < 0 || j >= fw.rules.length) return fw
  const rules = [...fw.rules]
  ;[rules[i], rules[j]] = [rules[j], rules[i]]
  return { ...fw, rules }
}

/** What the firewall decided for this packet (undefined if it never filtered it, e.g. a reply). */
export function verdictOf(fw: Firewall | undefined, p: PacketSpec): FwAction | undefined {
  if (!fw) return undefined
  if (p.id.endsWith('-reject')) return 'REJECT'
  if (!p.fwRule) return undefined
  return p.fwRule === 'default' ? fw.defaultAction : fw.rules.find((r) => r.id === p.fwRule)?.action
}
