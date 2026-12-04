import type { PacketSpec, Scenario, SimState } from './types'
import { placeholderScenario, scenarios } from './scenarios'
import { buildPacket, type PacketRequest } from './builder'
import { clearPositions, savePositions, withSavedPositions } from './layout'

/** Ticks advanced per real second at 1x speed. */
export const TICKS_PER_SEC = 2
export const SPEEDS = [0.25, 0.5, 1, 2, 4] as const

/** Index of the last node the packet actually reaches. */
export const lastHop = (p: PacketSpec) => p.dropAtHop ?? p.path.length - 1

export const durationOf = (s: Scenario) =>
  Math.max(0, ...s.packets.map((p) => p.start + p.hopTicks * lastHop(p)))

export interface PacketView {
  spec: PacketSpec
  x: number
  y: number
}

/** Packets visible at time t, positioned on their current hop. */
export function visiblePackets(s: Scenario, t: number): PacketView[] {
  const out: PacketView[] = []
  for (const p of s.packets) {
    const prog = (t - p.start) / p.hopTicks
    const last = lastHop(p)
    if (prog < 0 || prog > last || last === 0) continue
    const i = Math.min(Math.floor(prog), last - 1)
    const f = prog - i
    const a = s.nodes.find((n) => n.id === p.path[i])
    const b = s.nodes.find((n) => n.id === p.path[i + 1])
    if (!a || !b) continue
    out.push({ spec: p, x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f })
  }
  return out
}

/** The most recently launched packet at time t (for the inspector default). */
export function lastPacket(s: Scenario, t: number): PacketSpec | undefined {
  return s.packets
    .filter((p) => p.start <= t)
    .sort((a, b) => b.start - a.start)[0]
}

export const protocolColor = (proto: string) =>
  ({ TCP: '#3ecf8e', UDP: '#4c9aff', ICMP: '#f5a524', ARP: '#c678dd', DNS: '#ff6b81' })[proto] ?? '#8b8b93'

export interface SimEvent {
  kind: 'hop' | 'drop'
  tick: number
  packetId: string
  from: string
  to: string
  protocol: string
}

/** One event per hop arrival, ordered by tick. Pure function of the scenario. */
export function eventsOf(s: Scenario): SimEvent[] {
  return s.packets
    .flatMap((p) =>
      p.path.slice(1, lastHop(p) + 1).map((to, i) => ({
        kind: (p.dropAtHop === i + 1 ? 'drop' : 'hop') as 'hop' | 'drop',
        tick: p.start + p.hopTicks * (i + 1),
        packetId: p.id,
        from: p.path[i],
        to,
        protocol: p.headers.l3.protocol,
      })),
    )
    .sort((a, b) => a.tick - b.tick)
}

type Listener = () => void

/** Single shared timeline: everything derives from `time` (in ticks). */
class Simulation {
  private state: SimState
  private listeners = new Set<Listener>()
  private raf = 0
  private last = 0

  constructor(scenario: Scenario) {
    this.state = {
      time: 0,
      playing: false,
      speed: 1,
      scenario,
      duration: durationOf(scenario),
    }
  }

  subscribe = (l: Listener) => {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }
  getSnapshot = () => this.state

  private set(patch: Partial<SimState>) {
    this.state = { ...this.state, ...patch }
    this.listeners.forEach((l) => l())
  }

  private loop = (now: number) => {
    const dt = (now - this.last) / 1000
    this.last = now
    const { time, speed, duration } = this.state
    const next = time + dt * speed * TICKS_PER_SEC
    if (next >= duration) {
      this.stopLoop()
      this.set({ time: duration, playing: false })
      return
    }
    this.set({ time: next })
    this.raf = requestAnimationFrame(this.loop)
  }

  private stopLoop() {
    if (this.raf) cancelAnimationFrame(this.raf)
    this.raf = 0
  }

  play = () => {
    if (this.state.playing) return
    if (this.state.time >= this.state.duration) this.state = { ...this.state, time: 0 }
    this.last = performance.now()
    this.set({ playing: true })
    this.raf = requestAnimationFrame(this.loop)
  }
  pause = () => {
    this.stopLoop()
    this.set({ playing: false })
  }
  toggle = () => (this.state.playing ? this.pause() : this.play())
  /** Move by whole ticks (negative = back); pauses and snaps to integer ticks. */
  step = (delta = 1) => {
    this.stopLoop()
    const { time, duration } = this.state
    const base = delta > 0 ? Math.floor(time) : Math.ceil(time)
    const t = Math.min(duration, Math.max(0, base + delta))
    this.set({ time: t, playing: false })
  }
  reset = () => {
    this.stopLoop()
    this.set({ time: 0, playing: false })
  }
  /** Jump to an absolute tick (clamped); pauses playback. */
  seek = (t: number) => {
    this.stopLoop()
    this.set({ time: Math.min(this.state.duration, Math.max(0, t)), playing: false })
  }
  /** Reposition a node; packets follow because positions derive from the scenario. */
  moveNode = (id: string, x: number, y: number) => {
    const { scenario } = this.state
    const moved = { ...scenario, nodes: scenario.nodes.map((n) => (n.id === id ? { ...n, x, y } : n)) }
    savePositions(moved)
    this.set({ scenario: moved })
  }
  /** Drop saved positions and restore the scenario's original layout. */
  resetLayout = () => {
    const original = scenarios.find((s) => s.id === this.state.scenario.id)
    if (!original) return
    clearPositions(original.id)
    this.set({ scenario: original })
  }
  /** Append a user-built packet at the current tick; returns an error key on failure. */
  addPacket = (req: Omit<PacketRequest, 'start'>): { id: string } | { error: string } => {
    const { scenario, time } = this.state
    const id = `c${scenario.packets.filter((p) => p.id.startsWith('c')).length + 1}`
    const r = buildPacket(scenario, { ...req, start: Math.ceil(time) }, id)
    if ('error' in r) return r
    const next = { ...scenario, packets: [...scenario.packets, r.packet] }
    this.set({ scenario: next, duration: durationOf(next) })
    return { id }
  }
  setSpeed = (speed: number) => this.set({ speed })
  loadScenario = (scenario: Scenario) => {
    this.stopLoop()
    const laidOut = withSavedPositions(scenario)
    this.set({ scenario: laidOut, duration: durationOf(laidOut), time: 0, playing: false })
  }
}

export const sim = new Simulation(withSavedPositions(placeholderScenario))
