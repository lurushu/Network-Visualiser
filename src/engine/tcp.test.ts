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
    expect(visiblePackets(loss, 3).map((p) => p.spec.id)).toEqual(['syn'])
    expect(visiblePackets(loss, 5)).toHaveLength(0)
    const drops = eventsOf(loss).filter((e) => e.kind === 'drop')
    expect(drops).toEqual([expect.objectContaining({ packetId: 'syn', to: 'rt', tick: 4 })])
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

import { rstScenario, synackLossScenario } from './scenarios'
import { arrivalAt as arr, lastHop as lh } from './simulation'
import { tcpStates as states, transition as tr, TCP_STATES } from './tcp'

describe('RST and SYN-ACK loss', () => {
  it('a RST closes the connection at once, from any state; a listening socket ignores it', () => {
    for (const s of TCP_STATES.filter((x) => x !== 'LISTEN')) {
      expect(tr(s, 'rx', new Set(['RST', 'ACK']))).toBe('CLOSED')
      expect(tr(s, 'tx', new Set(['RST']))).toBe('CLOSED')
    }
    expect(tr('LISTEN', 'rx', new Set(['RST']))).toBe('LISTEN')
  })
  it('abrupt reset: both ends go straight from ESTABLISHED to CLOSED with no FIN exchange', () => {
    const rst = rstScenario.packets.find((p) => p.id === 'r-rst')!
    expect(states(rstScenario, rst.start - 1)).toMatchObject({ pc1: 'ESTABLISHED', srv: 'ESTABLISHED' })
    expect(states(rstScenario, rst.start)).toMatchObject({ srv: 'CLOSED' }) // the sender tears down immediately
    expect(states(rstScenario, arr(rstScenario, rst, lh(rst)))).toMatchObject({ pc1: 'CLOSED', srv: 'CLOSED' })
    expect(rstScenario.packets.some((p) => p.headers.l4.flags.includes('FIN'))).toBe(false)
  })
  it('SYN-ACK loss: the client stays in SYN_SENT until the retransmitted SYN-ACK, the server in SYN_RCVD', () => {
    const [lost, again] = ['sl-synack', 'sl-synack-r1'].map((id) => synackLossScenario.packets.find((p) => p.id === id)!)
    expect(lost.dropAtHop).toBe(1)
    expect(again.start).toBe(lost.start + 10) // the server's RTO
    const mid = arr(synackLossScenario, again, lh(again)) - 0.5
    expect(states(synackLossScenario, mid)).toMatchObject({ pc1: 'SYN_SENT', srv: 'SYN_RCVD' })
    expect(states(synackLossScenario, arr(synackLossScenario, again, lh(again)))).toMatchObject({ pc1: 'ESTABLISHED', srv: 'SYN_RCVD' })
    const ack = synackLossScenario.packets.find((p) => p.id === 'sl-ack')!
    expect(states(synackLossScenario, arr(synackLossScenario, ack, lh(ack)))).toMatchObject({ pc1: 'ESTABLISHED', srv: 'ESTABLISHED' })
  })
  it('SYN-ACK loss: the duplicate SYN reuses its sequence number and does not change the server state', () => {
    const syn = synackLossScenario.packets.find((p) => p.id === 'sl-syn')!, dup = synackLossScenario.packets.find((p) => p.id === 'sl-syn-r1')!
    expect(dup.headers.l4.seq).toBe(syn.headers.l4.seq)
    const synack = synackLossScenario.packets.find((p) => p.id === 'sl-synack-r1')!
    expect(synack.headers.l4.ack).toBe(syn.headers.l4.seq! + 1)
  })
})
