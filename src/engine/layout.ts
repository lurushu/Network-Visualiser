import type { Scenario } from './types'

type Positions = Record<string, { x: number; y: number }>
const key = (id: string) => `layout:${id}`

// localStorage is absent in non-browser environments (tests), so every access is guarded.
const storage = (): Storage | undefined => (typeof localStorage === 'undefined' ? undefined : localStorage)

export function loadPositions(id: string): Positions {
  try {
    return JSON.parse(storage()?.getItem(key(id)) ?? '{}') as Positions
  } catch {
    return {}
  }
}

export function savePositions(s: Scenario) {
  const pos: Positions = Object.fromEntries(s.nodes.map((n) => [n.id, { x: n.x, y: n.y }]))
  storage()?.setItem(key(s.id), JSON.stringify(pos))
}

export function clearPositions(id: string) {
  storage()?.removeItem(key(id))
}

/** Overlay saved positions onto a scenario; unknown node ids are ignored. */
export function withSavedPositions(s: Scenario): Scenario {
  const saved = loadPositions(s.id)
  return { ...s, nodes: s.nodes.map((n) => (saved[n.id] ? { ...n, ...saved[n.id] } : n)) }
}
