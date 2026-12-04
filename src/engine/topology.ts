import type { NetLink, NetNode, NodeKind, Scenario } from './types'

const LABEL: Record<NodeKind, string> = { host: 'Host', switch: 'Switch', router: 'Router', server: 'Server' }

const nextId = (taken: Set<string>, prefix: string) => {
  let n = 1
  while (taken.has(`${prefix}${n}`)) n++
  return `${prefix}${n}`
}

/** Next free 10.0.0.x address (starting at .100) for a host, server or router. */
export function nextIp(s: Scenario): string {
  const used = s.nodes.flatMap((n) => (n.ip?.startsWith('10.0.0.') ? [Number(n.ip.split('.')[3])] : []))
  return `10.0.0.${Math.max(99, ...used) + 1}`
}

export function addNode(s: Scenario, kind: NodeKind, x: number, y: number): { scenario: Scenario; id: string } {
  const id = nextId(new Set(s.nodes.map((n) => n.id)), 'n')
  const same = s.nodes.filter((n) => n.kind === kind).length
  const node: NetNode = {
    id,
    label: `${LABEL[kind]}-${same + 1}`,
    kind,
    x: Math.round(x),
    y: Math.round(y),
    // switches are layer 2 and have no address; everything else does
    ...(kind !== 'switch' ? { ip: nextIp(s) } : {}),
  }
  return { scenario: { ...s, nodes: [...s.nodes, node] }, id }
}

/** Connect two distinct nodes; returns undefined when the link would be invalid or a duplicate. */
export function addLink(s: Scenario, a: string, b: string): { scenario: Scenario; id: string } | undefined {
  const ids = new Set(s.nodes.map((n) => n.id))
  if (a === b || !ids.has(a) || !ids.has(b)) return undefined
  if (s.links.some((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a))) return undefined
  const id = nextId(new Set(s.links.map((l) => l.id)), 'k')
  const link: NetLink = { id, a, b }
  return { scenario: { ...s, links: [...s.links, link] }, id }
}

const usesLink = (path: string[], a: string, b: string) =>
  path.some((n, i) => i < path.length - 1 && ((n === a && path[i + 1] === b) || (n === b && path[i + 1] === a)))

/** Remove a link and every packet that travels over it. */
export function removeLink(s: Scenario, id: string): Scenario {
  const link = s.links.find((l) => l.id === id)
  if (!link) return s
  return {
    ...s,
    links: s.links.filter((l) => l.id !== id),
    packets: s.packets.filter((p) => !usesLink(p.path, link.a, link.b)),
  }
}

/** Remove a node, its links and every packet that passes through it. */
export function removeNode(s: Scenario, id: string): Scenario {
  return {
    ...s,
    nodes: s.nodes.filter((n) => n.id !== id),
    links: s.links.filter((l) => l.a !== id && l.b !== id),
    packets: s.packets.filter((p) => !p.path.includes(id)),
    flows: s.flows?.filter((f) => f.src !== id && f.dst !== id),
  }
}

/** Rename a node; blank names are ignored. */
export function setNodeLabel(s: Scenario, id: string, label: string): Scenario {
  const trimmed = label.trim().slice(0, 24)
  if (!trimmed) return s
  return { ...s, nodes: s.nodes.map((n) => (n.id === id ? { ...n, label: trimmed } : n)) }
}

export interface LinkProps {
  latency?: number | null
  loss?: number | null
  serviceTicks?: number | null
  queueLimit?: number | null
}

/**
 * Set link properties. `null` (or an invalid value) clears the property:
 * latency must be > 0 ticks, loss is a probability in (0, 1] (0 means "no loss" and is removed).
 */
export function setLinkProps(s: Scenario, id: string, props: LinkProps): Scenario {
  return {
    ...s,
    links: s.links.map((l) => {
      if (l.id !== id) return l
      const next = { ...l }
      if ('latency' in props) {
        if (props.latency != null && Number.isFinite(props.latency) && props.latency > 0) next.latency = Math.round(props.latency * 10) / 10
        else delete next.latency
      }
      if ('loss' in props) {
        if (props.loss != null && Number.isFinite(props.loss) && props.loss > 0) next.loss = Math.min(1, props.loss)
        else delete next.loss
      }
      if ('serviceTicks' in props) {
        if (props.serviceTicks != null && Number.isFinite(props.serviceTicks) && props.serviceTicks > 0) next.serviceTicks = Math.round(props.serviceTicks * 10) / 10
        else {
          delete next.serviceTicks
          delete next.queueLimit // a queue limit means nothing without a bottleneck
        }
      }
      if ('queueLimit' in props && next.serviceTicks !== undefined) {
        if (props.queueLimit != null && Number.isFinite(props.queueLimit) && props.queueLimit >= 1) next.queueLimit = Math.floor(props.queueLimit)
        else delete next.queueLimit
      }
      return next
    }),
  }
}

const distToSegment = (px: number, py: number, ax: number, ay: number, bx: number, by: number) => {
  const dx = bx - ax, dy = by - ay
  const len2 = dx * dx + dy * dy
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

export const MIN_NODE_GAP = 90
export const MIN_LINK_GAP = 45

/**
 * A spot near (cx, cy) that does not sit on top of an existing node or link, searching outwards
 * in rings. Falls back to (cx, cy) if the canvas is completely full.
 */
export function findFreeSpot(s: Scenario, cx: number, cy: number): { x: number; y: number } {
  const free = (x: number, y: number) =>
    s.nodes.every((n) => Math.hypot(n.x - x, n.y - y) >= MIN_NODE_GAP) &&
    s.links.every((l) => {
      const a = s.nodes.find((n) => n.id === l.a), b = s.nodes.find((n) => n.id === l.b)
      return !a || !b || distToSegment(x, y, a.x, a.y, b.x, b.y) >= MIN_LINK_GAP
    })
  if (free(cx, cy)) return { x: cx, y: cy }
  for (let ring = 1; ring <= 12; ring++) {
    const r = ring * 70
    const steps = ring * 8
    for (let k = 0; k < steps; k++) {
      const a = (k / steps) * Math.PI * 2
      const x = cx + r * Math.cos(a), y = cy + r * Math.sin(a)
      if (free(x, y)) return { x: Math.round(x), y: Math.round(y) }
    }
  }
  return { x: cx, y: cy }
}
