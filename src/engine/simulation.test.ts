import { describe, expect, it } from 'vitest'
import { durationOf, lastPacket, visiblePackets } from './simulation'
import { placeholderScenario as s } from './scenarios'

describe('simulation engine', () => {
  it('computes duration from the latest-finishing packet', () => {
    expect(durationOf(s)).toBe(20)
  })
  it('shows no packets before start and after the end', () => {
    expect(visiblePackets(s, -1)).toHaveLength(0)
    expect(visiblePackets(s, 100)).toHaveLength(0)
  })
  it('interpolates position along the first hop', () => {
    const [p] = visiblePackets(s, 1)
    expect(p.spec.id).toBe('p1')
    expect(p.x).toBeCloseTo(230) // halfway pc1(120) -> sw(340)
  })
  it('returns the most recently launched packet', () => {
    expect(lastPacket(s, 0)?.id).toBe('p1')
    expect(lastPacket(s, 5)?.id).toBe('p4')
    expect(lastPacket(s, -1)).toBeUndefined()
  })
})
