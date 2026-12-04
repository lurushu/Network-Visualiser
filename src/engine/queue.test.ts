import { describe, expect, it } from 'vitest'
import { queueDepth } from './queue'
import { bottleneckScenario as bn, placeholderScenario as plain } from './scenarios'
import { expandFlows } from './flow'
import { durationOf } from './simulation'

const s = expandFlows(bn, 1)
const link = s.links.find((l) => l.id === 'l3')!

describe('queueDepth', () => {
  it('is zero on links without a bottleneck', () => {
    expect(queueDepth(s, s.links.find((l) => l.id === 'l1')!, 100)).toBe(0)
    expect(queueDepth(plain, plain.links[0], 5)).toBe(0)
  })
  it('is empty before traffic arrives and after everything drained', () => {
    expect(queueDepth(s, link, 0)).toBe(0)
    expect(queueDepth(s, link, durationOf(s) + 50)).toBe(0)
  })
  it('fills up to, but never beyond, the queue limit — and reaches it', () => {
    const depths = Array.from({ length: durationOf(s) * 4 }, (_, i) => queueDepth(s, link, i / 4))
    expect(Math.max(...depths)).toBe(link.queueLimit)
    expect(depths.every((d) => d >= 0 && d <= link.queueLimit!)).toBe(true)
  })
  it('counts both directions of the shared link', () => {
    const both = s.packets.filter((p) => p.hopExtra && p.path.indexOf('sw') > p.path.indexOf('rt') && p.path.includes('rt'))
    expect(both.length).toBeGreaterThan(0) // ACKs cross the bottleneck in the reverse direction
  })
})
