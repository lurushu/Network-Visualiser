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
