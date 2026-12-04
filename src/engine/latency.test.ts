import { describe, expect, it } from 'vitest'
import { arrivalAt, durationOf, eventsOf, hopDuration, visiblePackets } from './simulation'
import { wanScenario as w, placeholderScenario as lan } from './scenarios'
import { tcpStates } from './tcp'

const syn = w.packets[0]

describe('per-link latency', () => {
  it('falls back to hopTicks when a link has no latency', () => {
    expect(hopDuration(lan, lan.packets[0], 0)).toBe(2)
    expect(hopDuration(w, syn, 0)).toBe(2) // l1 has no latency
    expect(hopDuration(w, syn, 1)).toBe(6)
    expect(hopDuration(w, syn, 2)).toBe(8)
  })
  it('accumulates arrival ticks over uneven hops (both directions)', () => {
    expect([0, 1, 2, 3].map((i) => arrivalAt(w, syn, i))).toEqual([0, 2, 8, 16])
    const back = w.packets[1]
    expect([0, 1, 2, 3].map((i) => arrivalAt(w, back, i))).toEqual([17, 25, 31, 33])
    expect(durationOf(w)).toBe(50)
  })
  it('moves a packet at the speed of its current link', () => {
    // t=5 is halfway through sw(340,230) -> rt(560,230): x = 340 + 220*(3/6)
    const p = visiblePackets(w, 5).find((v) => v.spec.id === 'w-syn')!
    expect(p.x).toBeCloseTo(450)
    // the LAN packet on 2-tick links is already finished by then
    expect(visiblePackets(w, 5).some((v) => v.spec.id === 'w-lan')).toBe(false)
  })
  it('keeps event ticks and TCP state consistent with the slower links', () => {
    expect(eventsOf(w).filter((e) => e.packetId === 'w-syn').map((e) => e.tick)).toEqual([2, 8, 16])
    expect(tcpStates(w, 15).srv).toBe('LISTEN')
    expect(tcpStates(w, 16).srv).toBe('SYN_RCVD')
    expect(tcpStates(w, 100)).toEqual({ pc1: 'ESTABLISHED', srv: 'ESTABLISHED' })
  })
})
