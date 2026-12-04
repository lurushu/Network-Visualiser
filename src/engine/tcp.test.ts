import { describe, expect, it } from 'vitest'
import { tcpStates, transition } from './tcp'
import { tcpLossScenario as loss, placeholderScenario as ok } from './scenarios'
import { durationOf, eventsOf, visiblePackets } from './simulation'
import { macTable, routeTable } from './tables'

describe('tcp state machine', () => {
  it('follows the three-way handshake', () => {
    expect(transition('CLOSED', 'tx', new Set(['SYN']))).toBe('SYN_SENT')
    expect(transition('LISTEN', 'rx', new Set(['SYN']))).toBe('SYN_RCVD')
    expect(transition('SYN_SENT', 'rx', new Set(['SYN', 'ACK']))).toBe('ESTABLISHED')
    expect(transition('SYN_RCVD', 'rx', new Set(['ACK']))).toBe('ESTABLISHED')
  })
  it('derives endpoint states over time', () => {
    expect(tcpStates(ok, 0)).toEqual({ pc1: 'SYN_SENT', srv: 'LISTEN' })
    expect(tcpStates(ok, 6)).toMatchObject({ srv: 'SYN_RCVD' })
    expect(tcpStates(ok, 100)).toEqual({ pc1: 'ESTABLISHED', srv: 'ESTABLISHED' })
  })
})

describe('packet loss', () => {
  it('lost SYN never reaches the server; the retransmission does', () => {
    expect(tcpStates(loss, 9).srv).toBe('LISTEN')
    expect(tcpStates(loss, 9).pc1).toBe('SYN_SENT')
    expect(tcpStates(loss, 16).srv).toBe('SYN_RCVD')
    expect(tcpStates(loss, 100)).toEqual({ pc1: 'ESTABLISHED', srv: 'ESTABLISHED' })
  })
  it('stops drawing the packet at the drop point and emits a drop event', () => {
    expect(visiblePackets(loss, 3).map((p) => p.spec.id)).toEqual(['syn-1'])
    expect(visiblePackets(loss, 5)).toHaveLength(0)
    const drops = eventsOf(loss).filter((e) => e.kind === 'drop')
    expect(drops).toEqual([expect.objectContaining({ packetId: 'syn-1', to: 'rt', tick: 4 })])
  })
  it('lost packets do not count as forwarded or reach later switches', () => {
    expect(routeTable(loss, 'rt', 5).every((r) => r.hits === 0)).toBe(true)
    expect(macTable(loss, 'sw', 5).length).toBe(1) // switch still saw the SYN before the loss
    expect(durationOf(loss)).toBe(30)
  })
})

import { tcpSessionScenario as session } from './scenarios'
describe('tcp teardown', () => {
  it('walks both endpoints through the FIN sequence', () => {
    const at = (t: number) => tcpStates(session, t)
    expect(at(30)).toEqual({ pc1: 'ESTABLISHED', srv: 'ESTABLISHED' }) // data exchanged, state unchanged
    expect(at(35)).toMatchObject({ pc1: 'FIN_WAIT_1' })
    expect(at(41)).toMatchObject({ srv: 'CLOSE_WAIT' })
    expect(at(48)).toMatchObject({ pc1: 'FIN_WAIT_2' })
    expect(at(49)).toMatchObject({ srv: 'LAST_ACK' })
    expect(at(55)).toMatchObject({ pc1: 'TIME_WAIT' })
    expect(at(62)).toEqual({ pc1: 'TIME_WAIT', srv: 'CLOSED' })
  })
  it('does not leave ESTABLISHED on plain data segments', () => {
    expect(transition('ESTABLISHED', 'rx', new Set(['PSH', 'ACK']))).toBe('ESTABLISHED')
  })
})
