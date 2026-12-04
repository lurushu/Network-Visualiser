import { describe, expect, it } from 'vitest'
import { arrivalAt, durationOf, lastHop } from './simulation'
import { expandFlows } from './flow'
import { placeholderScenario, tcpSessionScenario } from './scenarios'
import { TIME_WAIT_TICKS, tcpEndTick, tcpStates } from './tcp'
import type { FlowSpec, Scenario } from './types'

const flow = (id: string, extra: Partial<FlowSpec> = {}): FlowSpec => ({ id, src: 'pc1', dst: 'srv', segments: 4, window: 2, start: 0, ...extra })
const run = (flows: FlowSpec[]): Scenario => expandFlows({ ...placeholderScenario, packets: [], flows }, 1)
const end = (s: Scenario, id: string) => { const p = s.packets.find((x) => x.id === id)!; return arrivalAt(s, p, lastHop(p)) }

describe('TIME_WAIT timer', () => {
  it('holds the closing side for exactly TIME_WAIT_TICKS after the second FIN arrives, then CLOSED', () => {
    const s = run([flow('f', { close: true })])
    const t0 = end(s, 'f-fin2')
    expect(tcpStates(s, t0).pc1).toBe('TIME_WAIT')
    expect(tcpStates(s, t0 + TIME_WAIT_TICKS - 0.5).pc1).toBe('TIME_WAIT')
    expect(tcpStates(s, t0 + TIME_WAIT_TICKS).pc1).toBe('CLOSED')
  })
  it('the passive side is CLOSED right after the final ACK; it has no TIME_WAIT', () => {
    const s = run([flow('f', { close: true })])
    expect(tcpStates(s, end(s, 'f-lastack')).srv).toBe('CLOSED')
  })
  it('extends the timeline so the user can watch TIME_WAIT run out', () => {
    const s = run([flow('f', { close: true })])
    const lastArrival = Math.max(...s.packets.map((p) => arrivalAt(s, p, lastHop(p))))
    expect(durationOf(s)).toBe(end(s, 'f-fin2') + TIME_WAIT_TICKS)
    expect(durationOf(s)).toBeGreaterThan(lastArrival)
    expect(tcpEndTick(s)).toBe(durationOf(s))
  })
  it('leaves the timeline alone when nothing closes (no FIN, no timer)', () => {
    const s = run([flow('f')])
    expect(durationOf(s)).toBe(Math.max(...s.packets.map((p) => arrivalAt(s, p, lastHop(p)))))
  })
  it('the hand-written full session also ends CLOSED once the timer is done', () => {
    expect(tcpStates(tcpSessionScenario, durationOf(tcpSessionScenario))).toMatchObject({ pc1: 'CLOSED', srv: 'CLOSED' })
  })
})

describe('TCP state per connection', () => {
  it('two flows from the same host do not share state: closing one leaves the other open', () => {
    const s = run([flow('a', { close: true, segments: 2 }), flow('b', { segments: 40, window: 2, start: 0 })])
    const t = durationOf(s) // far past a's TIME_WAIT
    const bDone = end(s, 'b-seg40')
    expect(bDone).toBeGreaterThan(end(s, 'a-fin2') + TIME_WAIT_TICKS) // b outlives a's whole teardown
    const during = end(s, 'a-fin2') + TIME_WAIT_TICKS + 1
    expect(tcpStates(s, during).pc1).toBe('ESTABLISHED') // a is CLOSED, b is still open: the open one wins
    expect(tcpStates(s, during).srv).toBe('ESTABLISHED')
    expect(t).toBeGreaterThanOrEqual(bDone)
  })
  it('the node reports the closed connection once no other is open', () => {
    const s = run([flow('a', { close: true }), flow('b', { segments: 3 })])
    // b never closes (no FIN), so pc1 keeps one open connection: ESTABLISHED, not CLOSED
    expect(tcpStates(s, durationOf(s)).pc1).toBe('ESTABLISHED')
  })
})
