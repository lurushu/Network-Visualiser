import { describe, expect, it } from 'vitest'
import { arrivalAt, lastHop } from './simulation'
import { expandFlows } from './flow'
import { lossyScenario, placeholderScenario } from './scenarios'
import { tcpStates } from './tcp'
import { buildFlow } from './builder'
import { exportScenario, parseScenario } from './serialize'
import type { FlowSpec, Scenario } from './types'

const flow = (extra: Partial<FlowSpec> = {}): FlowSpec => ({ id: 'f', src: 'pc1', dst: 'srv', segments: 6, window: 3, start: 0, ...extra })
const run = (base: Scenario, f: FlowSpec) => expandFlows({ ...base, packets: [], flows: [f] }, 1)
const end = (s: Scenario, id: string) => {
  const p = s.packets.find((x) => x.id === id)!
  return arrivalAt(s, p, lastHop(p))
}

describe('FIN teardown on flows', () => {
  it('adds no teardown packets unless asked', () => {
    expect(run(placeholderScenario, flow()).packets.some((p) => /-(fin|finack|fin2|lastack)$/.test(p.id))).toBe(false)
  })
  it('sends FIN, ACK, FIN, ACK in order, all after the last data ACK', () => {
    const s = run(placeholderScenario, flow({ close: true }))
    const ids = ['fin', 'finack', 'fin2', 'lastack'].map((k) => `f-${k}`)
    expect(ids.every((id) => s.packets.some((p) => p.id === id))).toBe(true)
    const flags = ids.map((id) => s.packets.find((p) => p.id === id)!.headers.l4.flags)
    expect(flags).toEqual(['FIN, ACK', 'ACK', 'FIN, ACK', 'ACK'])
    for (let i = 1; i < ids.length; i++) expect(s.packets.find((p) => p.id === ids[i])!.start).toBeGreaterThanOrEqual(end(s, ids[i - 1]))
    const lastDataAck = Math.max(...s.packets.filter((p) => /^f-ack\d+$/.test(p.id) && p.dropAtHop === undefined).map((p) => end(s, p.id)))
    expect(s.packets.find((p) => p.id === 'f-fin')!.start).toBeGreaterThanOrEqual(lastDataAck - 1)
  })
  it('walks the sender to TIME_WAIT and the receiver to CLOSED (passive close)', () => {
    const s = run(placeholderScenario, flow({ close: true }))
    const st = (t: number) => tcpStates(s, t)
    expect(st(end(s, 'f-ack0'))).toMatchObject({ pc1: 'ESTABLISHED', srv: 'ESTABLISHED' })
    const fin = s.packets.find((p) => p.id === 'f-fin')!
    expect(st(fin.start)).toMatchObject({ pc1: 'FIN_WAIT_1' })
    expect(st(end(s, 'f-fin'))).toMatchObject({ srv: 'CLOSE_WAIT' })
    expect(st(end(s, 'f-finack'))).toMatchObject({ pc1: 'FIN_WAIT_2' })
    expect(st(end(s, 'f-fin2'))).toMatchObject({ pc1: 'TIME_WAIT', srv: 'LAST_ACK' })
    expect(st(end(s, 'f-lastack'))).toMatchObject({ pc1: 'TIME_WAIT', srv: 'CLOSED' })
  })
  it('still closes exactly once on a lossy path, after every segment was delivered', () => {
    const s = run(lossyScenario, flow({ close: true, segments: 12 }))
    expect(s.packets.filter((p) => p.id === 'f-fin')).toHaveLength(1)
    const delivered = new Set(s.packets.filter((p) => /-seg(\d+)/.test(p.id) && p.dropAtHop === undefined).map((p) => /-seg(\d+)/.exec(p.id)![1]))
    expect(delivered.size).toBe(12)
  })
  it('is only built for TCP and is validated on import', () => {
    expect('flow' in buildFlow(placeholderScenario, { src: 'pc1', dst: 'srv', segments: 5, window: 2, congestion: false, close: true, start: 0 }, 'u1')).toBe(true)
    const udp = buildFlow(placeholderScenario, { src: 'pc1', dst: 'srv', kind: 'udp', segments: 5, window: 1, interval: 2, congestion: false, close: true, start: 0 }, 'u2')
    expect('flow' in udp && udp.flow.close).toBeFalsy()
    const json = JSON.parse(exportScenario({ ...placeholderScenario, flows: [flow({ close: true })] }, 'x'))
    expect('error' in parseScenario(JSON.stringify(json))).toBe(false)
    json.scenario.flows[0].close = 'yes'
    expect(parseScenario(JSON.stringify(json))).toEqual({ error: 'flows[0].close must be true or false' })
    json.scenario.flows[0] = { ...flow({ kind: 'udp', close: true }), interval: 2 }
    expect(parseScenario(JSON.stringify(json))).toEqual({ error: 'flows[0].close only applies to TCP flows' })
  })
})

describe('FIN teardown under loss', () => {
  const lossy = (loss: number): Scenario => ({ ...placeholderScenario, links: placeholderScenario.links.map((l) => ({ ...l, loss })) })
  const at = (loss: number, seed: number) => expandFlows({ ...lossy(loss), packets: [], flows: [flow({ close: true, segments: 2, window: 2 })] }, seed)
  const teardownIds = (s: Scenario) => s.packets.map((p) => p.id).filter((id) => /^f-(fin|finack|fin2|lastack)/.test(id))
  const completed = (s: Scenario) => s.packets.some((p) => p.id.startsWith('f-lastack') && p.dropAtHop === undefined)

  it('a lost FIN is retransmitted after the RTO and the connection still closes', () => {
    const seeds = Array.from({ length: 300 }, (_, i) => i + 1)
    const hit = seeds.map((sd) => at(0.25, sd)).find((s) => s.packets.some((p) => p.id === 'f-fin-r1') && completed(s))
    expect(hit, 'some seed loses the first FIN yet closes').toBeDefined()
    const first = hit!.packets.find((p) => p.id === 'f-fin')!
    const retry = hit!.packets.find((p) => p.id === 'f-fin-r1')!
    expect(first.dropAtHop).toBeDefined()
    expect(retry.start).toBeGreaterThan(first.start)
    expect(retry.headers.payload).toContain('retransmission #1')
    expect(tcpStates(hit!, 9999)).toMatchObject({ pc1: 'CLOSED', srv: 'CLOSED' }) // TIME_WAIT has run out by now
  })
  it('a lost final ACK makes the receiver resend its FIN and the sender answers again', () => {
    const hit = Array.from({ length: 400 }, (_, i) => at(0.25, i + 1)).find((s) => s.packets.some((p) => p.id === 'f-lastack' && p.dropAtHop !== undefined) && s.packets.some((p) => p.id === 'f-fin2-r1'))
    expect(hit, 'some seed loses the first last-ACK').toBeDefined()
    expect(hit!.packets.find((p) => p.id === 'f-fin2-r1')!.path[0]).toBe('srv') // the receiver retransmits, not the sender
  })
  it('gives up after MAX_TX attempts and leaves the connection half-closed', () => {
    const hit = Array.from({ length: 600 }, (_, i) => at(0.55, i + 1)).find((s) => s.packets.some((p) => p.id === 'f-fin')
      && ['', '-r1', '-r2', '-r3'].every((x) => s.packets.some((p) => p.id === `f-fin${x}`) && s.packets.find((p) => p.id === `f-fin${x}`)!.dropAtHop !== undefined || s.packets.some((p) => p.id === `f-finack${x}` && p.dropAtHop !== undefined)))
    expect(hit, 'some seed exhausts the FIN retries').toBeDefined()
    expect(hit!.packets.some((p) => p.id === 'f-fin-r4')).toBe(false) // never more than MAX_TX attempts
    expect(hit!.packets.some((p) => p.id.startsWith('f-fin2'))).toBe(false)
    expect(tcpStates(hit!, 9999).pc1).not.toBe('TIME_WAIT')
  })
  it('is deterministic per seed and never exceeds MAX_TX attempts of any teardown packet', () => {
    for (let sd = 1; sd <= 80; sd++) {
      const a = teardownIds(at(0.4, sd)), b = teardownIds(at(0.4, sd))
      expect(a).toEqual(b)
      expect(a.every((id) => !/-r[4-9]$/.test(id))).toBe(true)
    }
  })
})
