import type { PacketSpec, Scenario } from './types'
import { arrivalAt, lastHop } from './timing'

export type TcpState =
  | 'CLOSED'
  | 'LISTEN'
  | 'SYN_SENT'
  | 'SYN_RCVD'
  | 'ESTABLISHED'
  | 'FIN_WAIT_1'
  | 'FIN_WAIT_2'
  | 'CLOSE_WAIT'
  | 'LAST_ACK'
  | 'TIME_WAIT'

export const TCP_STATES: TcpState[] = ['CLOSED', 'LISTEN', 'SYN_SENT', 'SYN_RCVD', 'ESTABLISHED', 'FIN_WAIT_1', 'FIN_WAIT_2', 'CLOSE_WAIT', 'LAST_ACK', 'TIME_WAIT']

/** How long the side that closed first lingers in TIME_WAIT (2 x MSL) before the connection is CLOSED, in ticks. */
export const TIME_WAIT_TICKS = 20

const flagsOf = (f: string) => new Set(f.split(/[,\s]+/).filter(Boolean))

/** Handshake and teardown transition on sending (`tx`) or receiving (`rx`) a segment with these flags. */
export function transition(state: TcpState, dir: 'tx' | 'rx', flags: Set<string>): TcpState {
  const syn = flags.has('SYN'), ack = flags.has('ACK'), fin = flags.has('FIN')
  // a reset tears the connection down at once, from any state; a listening socket just ignores it
  if (flags.has('RST')) return dir === 'rx' && state === 'LISTEN' ? state : 'CLOSED'
  if (dir === 'tx' && syn && !ack && state === 'CLOSED') return 'SYN_SENT'
  if (dir === 'rx' && syn && !ack && (state === 'LISTEN' || state === 'CLOSED')) return 'SYN_RCVD'
  if (dir === 'rx' && syn && ack && state === 'SYN_SENT') return 'ESTABLISHED'
  if (dir === 'rx' && ack && !syn && state === 'SYN_RCVD') return 'ESTABLISHED'
  // active close (the side that sends FIN first)
  if (dir === 'tx' && fin && state === 'ESTABLISHED') return 'FIN_WAIT_1'
  if (dir === 'rx' && ack && !fin && state === 'FIN_WAIT_1') return 'FIN_WAIT_2'
  if (dir === 'rx' && fin && state === 'FIN_WAIT_2') return 'TIME_WAIT'
  // passive close
  if (dir === 'rx' && fin && state === 'ESTABLISHED') return 'CLOSE_WAIT'
  if (dir === 'tx' && fin && state === 'CLOSE_WAIT') return 'LAST_ACK'
  if (dir === 'rx' && ack && !fin && state === 'LAST_ACK') return 'CLOSED'
  return state
}

/** One connection = one pair of (IP, port) endpoints, whichever direction a segment travels. */
const connectionKey = (p: PacketSpec) => {
  const a = `${p.headers.l3.srcIp}:${p.headers.l4.srcPort}`, b = `${p.headers.l3.dstIp}:${p.headers.l4.dstPort}`
  return a < b ? `${a}|${b}` : `${b}|${a}`
}

interface Step { tick: number; order: number; node: string; dir: 'tx' | 'rx'; flags: Set<string> }
interface Change { tick: number; node: string; state: TcpState }
interface Connection { nodes: Set<string>; changes: Change[] }

const roleState = (s: Scenario, node: string): TcpState => (s.nodes.find((n) => n.id === node)?.kind === 'server' ? 'LISTEN' : 'CLOSED')

/** Every TCP connection of the scenario with the full timeline of state changes of both ends. */
function connections(s: Scenario): Connection[] {
  const groups = new Map<string, Step[]>()
  for (const p of s.packets) {
    if (p.headers.l3.protocol !== 'TCP') continue
    const flags = flagsOf(p.headers.l4.flags)
    const steps = groups.get(connectionKey(p)) ?? []
    // a firewall's RST/reject is forged on behalf of the server: the firewall itself is not a TCP endpoint
    if (!p.id.endsWith('-reject')) steps.push({ tick: p.start, order: 0, node: p.path[0], dir: 'tx', flags })
    // a lost packet never reaches its destination, so there is no receive step
    if (lastHop(p) === p.path.length - 1)
      steps.push({ tick: arrivalAt(s, p, p.path.length - 1), order: 1, node: p.path[p.path.length - 1], dir: 'rx', flags })
    groups.set(connectionKey(p), steps)
  }
  return [...groups.values()].map((steps) => {
    const cur = new Map<string, TcpState>()
    const changes: Change[] = []
    const expiry = new Map<string, number>() // node -> tick its TIME_WAIT runs out
    const nodes = new Set(steps.map((x) => x.node))
    for (const n of nodes) cur.set(n, roleState(s, n))
    const flush = (limit: number) => {
      for (const [node, at] of [...expiry].sort((a, b) => a[1] - b[1])) {
        if (at > limit) continue
        cur.set(node, 'CLOSED')
        changes.push({ tick: at, node, state: 'CLOSED' })
        expiry.delete(node)
      }
    }
    for (const st of steps.sort((a, b) => a.tick - b.tick || a.order - b.order)) {
      flush(st.tick)
      const next = transition(cur.get(st.node)!, st.dir, st.flags)
      if (next === cur.get(st.node)) continue
      cur.set(st.node, next)
      changes.push({ tick: st.tick, node: st.node, state: next })
      if (next === 'TIME_WAIT') expiry.set(st.node, st.tick + TIME_WAIT_TICKS)
    }
    flush(Infinity)
    return { nodes, changes }
  })
}

/**
 * TCP state of every endpoint that sends or receives TCP segments at time t. A node that is part
 * of several connections shows the one that is still open (not CLOSED/LISTEN) and changed most
 * recently; only when none is open does it show the most recent closed one. The side that closes
 * first stays in TIME_WAIT for TIME_WAIT_TICKS before it becomes CLOSED.
 */
export function tcpStates(s: Scenario, t: number): Record<string, TcpState> {
  const best: Record<string, { state: TcpState; tick: number; open: boolean }> = {}
  const consider = (node: string, state: TcpState, tick: number) => {
    const open = state !== 'CLOSED' && state !== 'LISTEN'
    const cur = best[node]
    if (!cur || (open && !cur.open) || (open === cur.open && tick >= cur.tick)) best[node] = { state, tick, open }
  }
  for (const c of connections(s)) {
    for (const n of c.nodes) {
      const last = c.changes.filter((x) => x.node === n && x.tick <= t).pop()
      consider(n, last?.state ?? roleState(s, n), last?.tick ?? -1)
    }
  }
  return Object.fromEntries(Object.entries(best).map(([n, b]) => [n, b.state]))
}

/** The last tick at which any TCP state changes (e.g. when the final TIME_WAIT timer runs out); 0 without TCP. */
export function tcpEndTick(s: Scenario): number {
  return Math.max(0, ...connections(s).flatMap((c) => c.changes.map((x) => x.tick)))
}
