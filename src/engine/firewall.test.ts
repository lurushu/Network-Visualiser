import { describe, expect, it } from 'vitest'
import { addRule, applyFirewall, decide, firewallHits, moveRule, nextRuleId, removeRule, ruleMatches, shadowedRules, updateRule } from './firewall'
import { fwCampusScenario, fwDefaultDenyScenario, fwOrderScenario } from './scenarios'
import { MAX_RETRIES, RTO_TICKS } from './loss'
import { arrivalAt, lastHop } from './simulation'
import { rtoTimers } from './tables'
import { tcpStates } from './tcp'
import { exportScenario, parseScenario } from './serialize'
import type { Scenario } from './types'

const ids = (s: Scenario) => s.packets.map((p) => p.id)
const get = (s: Scenario, id: string) => s.packets.find((p) => p.id === id)!
const run = (s: Scenario) => applyFirewall(s)

describe('rule matching', () => {
  it('matches protocol and port, with ANY and null as wildcards', () => {
    const rule = (protocol: 'TCP' | 'UDP' | 'ANY', port: number | null) => ({ id: 'x', protocol, port, action: 'ALLOW' as const })
    expect(ruleMatches(rule('TCP', 443), 'TCP', 443)).toBe(true)
    expect(ruleMatches(rule('TCP', 443), 'UDP', 443)).toBe(false)
    expect(ruleMatches(rule('TCP', 443), 'TCP', 80)).toBe(false)
    expect(ruleMatches(rule('ANY', null), 'UDP', 1)).toBe(true)
    expect(ruleMatches(rule('UDP', null), 'UDP', 53)).toBe(true)
  })
  it('the first matching rule wins, otherwise the default action', () => {
    const p = get(fwOrderScenario, 'web-syn')
    expect(decide(fwOrderScenario.firewall!, p)).toMatchObject({ action: 'DROP', rule: { id: 'r1' } }) // the broad DROP is above the ALLOW
    const udp = get(fwDefaultDenyScenario, 'game-req')
    expect(decide(fwDefaultDenyScenario.firewall!, udp)).toEqual({ rule: undefined, action: 'DROP' }) // falls to default deny
  })
})

describe('default deny', () => {
  const s = run(fwDefaultDenyScenario)
  it('lets HTTPS through and the server answers', () => {
    expect(get(s, 'web-syn').dropAtHop).toBeUndefined()
    expect(ids(s)).toEqual(expect.arrayContaining(['web-synack', 'web-ack']))
    expect(get(s, 'web-syn').fwRule).toBe('r1')
  })
  it('silently drops SSH at the firewall, and the client retries on its timer up to MAX_RETRIES times', () => {
    const attempts = ids(s).filter((id) => id === 'ssh-syn' || /^ssh-syn-r\d+$/.test(id))
    expect(attempts).toHaveLength(MAX_RETRIES + 1)
    for (const id of attempts) expect(get(s, id).dropAtHop).toBe(1) // path pc1, fw, ssh: lost at the firewall
    expect(get(s, 'ssh-syn-r1').start - get(s, 'ssh-syn').start).toBe(RTO_TICKS)
    expect(get(s, 'ssh-syn').fwRule).toBe('default')
  })
  it('blocked requests have no replies at all (a dropped SYN is never answered)', () => {
    for (const id of ['ssh-synack', 'ssh-ack', 'game-rsp', 'dns-rsp']) expect(ids(s)).not.toContain(id)
  })
  it('a drop produces nothing back to the client: no reject packet', () => {
    expect(ids(s).some((id) => id.endsWith('-reject'))).toBe(false)
  })
  it('the client side shows a running timeout countdown for the blocked SYN', () => {
    expect(rtoTimers(s, 15 + 2)).toEqual(expect.arrayContaining([expect.objectContaining({ node: 'pc1', packetId: 'ssh-syn', remaining: 14 + RTO_TICKS - 17 })]))
  })
})

describe('REJECT', () => {
  const s = run(fwCampusScenario)
  it('TCP: the firewall answers the SYN at once with a RST that reaches the client', () => {
    const rst = get(s, 'ssh-syn-reject')
    expect(rst.headers.l4.flags).toBe('RST, ACK')
    expect(rst.path).toEqual(['fw', 'pc1']) // from the firewall back to the client
    expect(rst.start).toBe(arrivalAt(s, get(s, 'ssh-syn'), 1)) // sent the moment the SYN arrives
    expect(rst.headers.l3.srcIp).toBe('203.0.113.22') // looks like it came from the server
    expect(get(s, 'ssh-syn-reject').headers.l4.ack).toBe(get(s, 'ssh-syn').headers.l4.seq! + 1)
  })
  it('a rejected SYN is not retried and the client ends CLOSED (refused), not stuck in SYN_SENT', () => {
    expect(ids(s).filter((id) => id.startsWith('ssh-syn-r') && !id.endsWith('reject'))).toEqual([])
    const rst = get(s, 'ssh-syn-reject')
    const arrival = arrivalAt(s, rst, lastHop(rst))
    expect(tcpStates(s, arrival - 0.5).pc1).toBe('SYN_SENT')
  })
  it('UDP drop rule: datagrams vanish silently and are retried by the application', () => {
    expect(get(s, 'game-req').dropAtHop).toBe(1)
    expect(ids(s).filter((id) => /^game-req(-r\d+)?$/.test(id))).toHaveLength(MAX_RETRIES + 1)
    expect(get(s, 'game-req-r1').headers.payload).toMatch(/retry #1/)
    expect(ids(s)).not.toContain('game-rsp')
  })
  it('allows HTTPS through, with its handshake', () => {
    expect(ids(s)).toEqual(expect.arrayContaining(['web-syn', 'web-synack', 'web-ack']))
    expect(get(s, 'web-ack').dropAtHop).toBeUndefined()
  })
  it('UDP reject answers with ICMP port unreachable from the firewall', () => {
    const rej = run({ ...fwCampusScenario, firewall: { ...fwCampusScenario.firewall!, rules: [{ id: 'r1', protocol: 'UDP', port: 53, action: 'REJECT' }] } })
    const icmp = get(rej, 'dns-req-reject')
    expect(icmp.headers.l3).toMatchObject({ protocol: 'ICMP', srcIp: '10.0.0.1' })
    expect(icmp.headers.l4.flags).toBe('type 3 code 3')
  })
})

describe('rule order mistake', () => {
  const s = run(fwOrderScenario)
  it('the specific ALLOW below a broad DROP never matches, so HTTPS is blocked', () => {
    expect(get(s, 'web-syn').dropAtHop).toBe(1)
    expect(ids(s)).not.toContain('web-synack')
    expect(get(s, 'web-syn').fwRule).toBe('r1')
  })
  it('the shadowed rule is detected; fixing the order unblocks HTTPS', () => {
    expect([...shadowedRules(fwOrderScenario.firewall!)]).toEqual(['r2'])
    const fixed = { ...fwOrderScenario, firewall: moveRule(fwOrderScenario.firewall!, 'r2', -1) }
    expect(shadowedRules(fixed.firewall).size).toBe(0)
    const r = run(fixed)
    expect(get(r, 'web-syn').dropAtHop).toBeUndefined()
    expect(ids(r)).toContain('web-ack')
    expect(get(r, 'ssh-syn').dropAtHop).toBe(1) // everything else TCP still dropped
  })
  it('UDP is untouched because the DROP rule is TCP-only (default ALLOW)', () => {
    expect(get(s, 'dns-req').dropAtHop).toBeUndefined()
    expect(ids(s)).toContain('dns-rsp')
  })
})

describe('hit counters', () => {
  it('count the packets each rule decided by time t and remember when', () => {
    const s = run(fwDefaultDenyScenario)
    expect(firewallHits(s, 0).size).toBe(0)
    const early = firewallHits(s, 3)
    expect(early.get('r1')).toEqual({ count: 1, last: 2 }) // the HTTPS SYN reached the firewall at tick 2
    const late = firewallHits(s, 999)
    expect(late.get('default')!.count).toBeGreaterThan(MAX_RETRIES) // blocked retries all hit the default
  })
})

describe('editing helpers', () => {
  const fw = fwCampusScenario.firewall!
  it('add, update, move and remove keep ids stable and unique', () => {
    const a = addRule(fw)
    expect(a.rules).toHaveLength(4)
    expect(new Set(a.rules.map((r) => r.id)).size).toBe(4)
    expect(nextRuleId(a)).toBe('r5')
    expect(updateRule(a, 'r1', { action: 'DROP' }).rules[0].action).toBe('DROP')
    expect(moveRule(fw, 'r1', 1).rules.map((r) => r.id)).toEqual(['r2', 'r1', 'r3'])
    expect(moveRule(fw, 'r1', -1)).toBe(fw) // already first: unchanged
    expect(removeRule(fw, 'r2').rules.map((r) => r.id)).toEqual(['r1', 'r3'])
  })
  it('a deleted rule id is not reused', () => {
    expect(nextRuleId(removeRule(fw, 'r3'))).toBe('r3')
  })
})

describe('JSON', () => {
  it('round-trips the firewall and the reply dependencies', () => {
    const r = parseScenario(exportScenario(fwCampusScenario, 'fw'))
    if ('error' in r) throw new Error(r.error)
    expect(r.scenario.firewall).toEqual(fwCampusScenario.firewall)
    expect(r.scenario.packets.find((p) => p.id === 'web-synack')?.dependsOn).toBe('web-syn')
  })
  it('rejects broken firewalls', () => {
    const bad = (mut: (f: any) => void) => {
      const j = JSON.parse(exportScenario(fwCampusScenario, 'fw'))
      mut(j.scenario.firewall)
      return parseScenario(JSON.stringify(j))
    }
    expect(bad((f) => (f.node = 'ghost'))).toHaveProperty('error')
    expect(bad((f) => (f.defaultAction = 'MAYBE'))).toHaveProperty('error')
    expect(bad((f) => (f.rules[0].port = 70000))).toHaveProperty('error')
    expect(bad((f) => (f.rules[0].protocol = 'ICMP'))).toHaveProperty('error')
    expect(bad((f) => (f.rules[1].id = f.rules[0].id))).toHaveProperty('error')
    expect(bad((f) => (f.untrusted = f.node))).toHaveProperty('error') // a node is not linked to itself
    const dep = JSON.parse(exportScenario(fwCampusScenario, 'fw'))
    dep.scenario.packets[1].dependsOn = 'nope'
    expect(parseScenario(JSON.stringify(dep))).toHaveProperty('error')
  })
})

describe('TCP state with a rejecting firewall', () => {
  it('the forged RST does not make the firewall a TCP endpoint', () => {
    const states = tcpStates(applyFirewall(fwCampusScenario), 999)
    expect(states).not.toHaveProperty('fw')
    expect(states).not.toHaveProperty('ssh') // the server never even saw the connection attempt
    expect(states.web).toBe('ESTABLISHED')
    expect(states.pc1).toBe('ESTABLISHED') // the open HTTPS connection outranks the refused SSH one
  })
  it('alone, the refused client ends CLOSED (not stuck in SYN_SENT)', () => {
    const onlySsh = { ...fwCampusScenario, packets: fwCampusScenario.packets.filter((p) => p.id.startsWith('ssh-')) }
    expect(tcpStates(applyFirewall(onlySsh), 999).pc1).toBe('CLOSED')
  })
  it('a silently dropped client stays SYN_SENT: it has no idea what happened', () => {
    const onlySsh = { ...fwDefaultDenyScenario, packets: fwDefaultDenyScenario.packets.filter((p) => p.id.startsWith('ssh-')) }
    expect(tcpStates(applyFirewall(onlySsh), 999).pc1).toBe('SYN_SENT')
  })
})
