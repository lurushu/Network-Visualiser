import { describe, expect, it } from 'vitest'
import { MAX_RETRIES, RTO_TICKS, hash01, resolveLoss } from './loss'
import { lossyScenario, placeholderScenario } from './scenarios'
import { eventsOf } from './simulation'

describe('hash01', () => {
  it('is deterministic and within [0,1)', () => {
    expect(hash01(1, 'a')).toBe(hash01(1, 'a'))
    expect(hash01(1, 'a')).not.toBe(hash01(2, 'a'))
    for (let i = 0; i < 200; i++) {
      const v = hash01(i, `k${i}`)
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(1)
    }
  })
  it('is roughly uniform', () => {
    const n = 4000
    const below = Array.from({ length: n }, (_, i) => hash01(7, `x${i}`)).filter((v) => v < 0.4).length
    expect(below / n).toBeGreaterThan(0.35)
    expect(below / n).toBeLessThan(0.45)
  })
})

describe('resolveLoss', () => {
  it('leaves lossless scenarios untouched', () => {
    expect(resolveLoss(placeholderScenario, 5).packets).toEqual(placeholderScenario.packets)
  })
  it('is reproducible per seed and differs between seeds', () => {
    const run = (seed: number) => JSON.stringify(resolveLoss(lossyScenario, seed).packets)
    expect(run(3)).toBe(run(3))
    expect(new Set([1, 2, 3, 4, 5, 6].map(run)).size).toBeGreaterThan(1)
  })
  it('never drops exempt handshake packets', () => {
    for (let seed = 0; seed < 50; seed++) {
      const ps = resolveLoss(lossyScenario, seed).packets.filter((p) => p.lossExempt)
      expect(ps.every((p) => p.dropAtHop === undefined)).toBe(true)
    }
  })
  it('retransmits each lost segment after the RTO, up to the retry limit', () => {
    for (let seed = 0; seed < 50; seed++) {
      const packets = resolveLoss(lossyScenario, seed).packets
      for (const p of packets.filter((x) => x.dropAtHop !== undefined)) {
        const retry = Number(/-r(\d+)$/.exec(p.id)?.[1] ?? 0)
        const base = p.id.replace(/-r\d+$/, '')
        const next = packets.find((x) => x.id === `${base}-r${retry + 1}`)
        if (retry < MAX_RETRIES) expect(next?.start).toBe(p.start + RTO_TICKS)
        else expect(next).toBeUndefined()
      }
      // every packet id stays unique
      expect(new Set(packets.map((p) => p.id)).size).toBe(packets.length)
    }
  })
  it('drops only where the lossy link is crossed (switch -> router)', () => {
    const seed = [...Array(50).keys()].find((s) => resolveLoss(lossyScenario, s).packets.some((p) => p.dropAtHop))!
    const dropped = resolveLoss(lossyScenario, seed).packets.filter((p) => p.dropAtHop)
    for (const p of dropped) expect(p.path[p.dropAtHop!]).toBe(p.path.indexOf('sw') < p.path.indexOf('rt') ? 'rt' : 'sw')
    expect(eventsOf(resolveLoss(lossyScenario, seed)).some((e) => e.kind === 'drop')).toBe(true)
  })
})
