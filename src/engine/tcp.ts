import type { Scenario } from './types'
import { arrivalAt, lastHop } from './simulation'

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

const flagsOf = (f: string) => new Set(f.split(/[,\s]+/).filter(Boolean))

/** Handshake and teardown transition on sending (`tx`) or receiving (`rx`) a segment with these flags. */
export function transition(state: TcpState, dir: 'tx' | 'rx', flags: Set<string>): TcpState {
  const syn = flags.has('SYN'), ack = flags.has('ACK'), fin = flags.has('FIN')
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

/**
 * TCP state of every endpoint that sends or receives TCP segments at time t.
 * Nodes that never take part in TCP are absent from the result.
 */
export function tcpStates(s: Scenario, t: number): Record<string, TcpState> {
  const steps: { tick: number; order: number; node: string; dir: 'tx' | 'rx'; flags: Set<string> }[] = []
  for (const p of s.packets) {
    if (p.headers.l3.protocol !== 'TCP') continue
    const flags = flagsOf(p.headers.l4.flags)
    steps.push({ tick: p.start, order: 0, node: p.path[0], dir: 'tx', flags })
    // a lost packet never reaches its destination, so there is no receive step
    if (lastHop(p) === p.path.length - 1)
      steps.push({ tick: arrivalAt(s, p, p.path.length - 1), order: 1, node: p.path[p.path.length - 1], dir: 'rx', flags })
  }
  const out: Record<string, TcpState> = {}
  for (const st of steps.sort((a, b) => a.tick - b.tick || a.order - b.order)) {
    if (!(st.node in out)) out[st.node] = s.nodes.find((n) => n.id === st.node)?.kind === 'server' ? 'LISTEN' : 'CLOSED'
    if (st.tick > t) continue
    out[st.node] = transition(out[st.node], st.dir, st.flags)
  }
  return out
}
