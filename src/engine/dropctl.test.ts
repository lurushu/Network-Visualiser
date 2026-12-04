import { beforeEach, describe, expect, it } from 'vitest'
import { MAX_LOSS_RATE, sim } from './simulation'
import { RTO_TICKS } from './loss'
import { placeholderScenario, tcpSessionScenario, tcpLossScenario } from './scenarios'
import { retransmissionId, rtoTimers } from './tables'

const state = () => sim.getSnapshot()
const pkt = (id: string) => state().scenario.packets.find((p) => p.id === id)

beforeEach(() => sim.loadScenario(tcpSessionScenario))

describe('Drop next packet', () => {
  it('loses the earliest packet that has not left yet, mid-way, and TCP retransmits it after the RTO', () => {
    expect(sim.dropNext()).toBe('s-syn')
    expect(pkt('s-syn')?.dropAtHop).toBe(2) // 4-node path: lost at the router
    expect(pkt('s-syn-r1')?.start).toBe(RTO_TICKS)
    expect(state().forcedDrops).toEqual(['s-syn'])
  })
  it('starts from the playhead: packets already sent cannot be dropped any more', () => {
    sim.seek(14)
    expect(sim.dropNext()).toBe('s-ack') // the SYN-ACK at 7 has left; the ACK at 14 is next
    expect(pkt('s-synack')?.dropAtHop).toBeUndefined()
  })
  it('successive clicks walk forward through the packets and never pick the same one twice', () => {
    const ids = [sim.dropNext(), sim.dropNext(), sim.dropNext()]
    expect(new Set(ids).size).toBe(3)
  })
  it('clearing restores the original timeline', () => {
    sim.dropNext()
    sim.clearForcedDrops()
    expect(pkt('s-syn')?.dropAtHop).toBeUndefined()
    expect(pkt('s-syn-r1')).toBeUndefined()
  })
  it('does nothing once everything has been sent', () => {
    sim.seek(state().duration)
    expect(sim.dropNext()).toBeUndefined()
  })
  it('is a playback setting: it does not mark the scenario edited and never enters the exported JSON', () => {
    sim.dropNext()
    sim.setLossRate(0.2)
    expect(state().dirty).toBe(false)
    const json = sim.exportJson('x')
    expect(json).not.toContain('forcedDrops')
    expect(json).not.toContain('"loss"')
  })
  it('belongs to one scenario: loading another resets it', () => {
    sim.dropNext()
    sim.setLossRate(0.3)
    sim.loadScenario(placeholderScenario)
    expect(state().forcedDrops).toEqual([])
    expect(state().lossRate).toBe(0)
  })
  it('also works on flow packets: the lost segment is retransmitted', () => {
    sim.loadScenario(placeholderScenario)
    expect(sim.addFlow({ src: 'pc1', dst: 'srv', segments: 6, window: 2, congestion: false })).toEqual({ id: 'u1' })
    sim.seek(0)
    // the placeholder's own SYN and the flow handshake go first; keep dropping until a data segment is hit
    let hit: string | undefined
    for (let i = 0; i < 20 && !hit; i++) {
      const id = sim.dropNext()
      if (id && /-seg\d+$/.test(id)) hit = id
    }
    expect(hit).toBeDefined()
    expect(pkt(hit!)?.dropAtHop).toBeDefined()
    expect(pkt(retransmissionId(hit!))).toBeDefined()
  })
})

describe('Packet loss rate slider', () => {
  it('0% loses nothing; 40% loses some packets, deterministically for a seed', () => {
    const lost = () => state().scenario.packets.filter((p) => p.dropAtHop !== undefined).length
    expect(lost()).toBe(0)
    sim.setLossRate(MAX_LOSS_RATE)
    const first = lost()
    expect(first).toBeGreaterThan(0)
    sim.setLossRate(0)
    sim.setLossRate(MAX_LOSS_RATE)
    expect(lost()).toBe(first)
  })
  it('is clamped to 0..40% and ignores garbage', () => {
    sim.setLossRate(0.9)
    expect(state().lossRate).toBe(MAX_LOSS_RATE)
    sim.setLossRate(-1)
    expect(state().lossRate).toBe(0)
    sim.setLossRate(Number.NaN)
    expect(state().lossRate).toBe(0)
  })
  it('raises loss to at least the slider but never lowers a link that is already lossier', () => {
    sim.loadScenario({ ...tcpSessionScenario, links: tcpSessionScenario.links.map((l) => ({ ...l, loss: 0.9 })) })
    sim.setLossRate(0.1)
    expect(state().scenario.links.every((l) => l.loss === 0.9)).toBe(true)
  })
})

describe('RTO countdown', () => {
  it('counts down from the send of a lost TCP packet to its retransmission', () => {
    sim.loadScenario(tcpLossScenario) // 'syn' is lost at the router and 'syn-r1' goes at tick 10
    const at = (t: number) => rtoTimers(state().scenario, t)
    expect(at(0)).toEqual([{ node: 'pc1', packetId: 'syn', remaining: 10, total: 10 }])
    expect(at(4)[0].remaining).toBe(6)
    expect(at(9.5)[0].remaining).toBeCloseTo(0.5)
    expect(at(10)).toEqual([]) // the timer fired: the retransmission is out
  })
  it('shows nothing for delivered packets', () => {
    expect(rtoTimers(tcpSessionScenario, 5)).toEqual([])
  })
  it('names retransmissions like loss.ts does', () => {
    expect(retransmissionId('seg3')).toBe('seg3-r1')
    expect(retransmissionId('seg3-r1')).toBe('seg3-r2')
  })
})
