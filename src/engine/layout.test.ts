import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadPositions, savePositions, withSavedPositions } from './layout'
import { placeholderScenario as s } from './scenarios'

const mem = new Map<string, string>()
beforeEach(() => {
  mem.clear()
  ;(globalThis as { localStorage?: Storage }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  } as Storage
})
afterEach(() => {
  delete (globalThis as { localStorage?: Storage }).localStorage
})

describe('layout persistence', () => {
  it('round-trips positions and overlays them on the scenario', () => {
    const moved = { ...s, nodes: s.nodes.map((n) => (n.id === 'sw' ? { ...n, x: 7, y: 9 } : n)) }
    savePositions(moved)
    expect(loadPositions(s.id).sw).toEqual({ x: 7, y: 9 })
    const restored = withSavedPositions(s)
    expect(restored.nodes.find((n) => n.id === 'sw')).toMatchObject({ x: 7, y: 9 })
    expect(restored.nodes.find((n) => n.id === 'pc1')?.x).toBe(120)
  })
  it('ignores corrupt storage', () => {
    mem.set(`layout:${s.id}`, '{not json')
    expect(loadPositions(s.id)).toEqual({})
  })
})
