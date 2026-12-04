import type { NetNode, PacketSpec, Scenario, SimState } from './types'
import { arrivalAt, lastHop } from './timing'
import { tcpEndTick } from './tcp'
import { placeholderScenario } from './scenarios'
import { diagnostic } from './icmp'
import * as topo from './topology'
import { exportScenario, parseScenario } from './serialize'
import { expandFlows } from './flow'
import { resolveLoss } from './loss'
import { applyFirewall } from './firewall'
import { dnsLookup, normalizeName, validName, type DnsOutcome } from './dns'
import { buildFlow, buildPacket, type FlowRequest, type PacketRequest } from './builder'
import { clearPositions, savePositions, withSavedPositions } from './layout'

/** Ticks advanced per real second at 1x speed. */
export const TICKS_PER_SEC = 2
export const SPEEDS = [0.25, 0.5, 1, 2, 4] as const

export { arrivalAt, hopDuration, lastHop } from './timing'

/** The timeline ends with the last arrival, or when a TIME_WAIT timer runs out if that is later. */
export const durationOf = (s: Scenario) =>
  Math.max(0, tcpEndTick(s), ...s.packets.map((p) => arrivalAt(s, p, lastHop(p))))

export interface PacketView {
  spec: PacketSpec
  x: number
  y: number
}

/** Packets visible at time t, positioned on their current hop. */
export function visiblePackets(s: Scenario, t: number): PacketView[] {
  const out: PacketView[] = []
  for (const p of s.packets) {
    const last = lastHop(p)
    if (last === 0 || t < p.start || t > arrivalAt(s, p, last)) continue
    let i = 0
    while (i < last - 1 && t > arrivalAt(s, p, i + 1)) i++
    const a0 = arrivalAt(s, p, i), a1 = arrivalAt(s, p, i + 1)
    const f = a1 > a0 ? (t - a0) / (a1 - a0) : 0
    const from = s.nodes.find((n) => n.id === p.path[i])
    const to = s.nodes.find((n) => n.id === p.path[i + 1])
    if (!from || !to) continue
    out.push({ spec: p, x: from.x + (to.x - from.x) * f, y: from.y + (to.y - from.y) * f })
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
  /** set for drops caused by an expired TTL */
  reason?: 'ttl'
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
        ...(p.dropAtHop === i + 1 && p.dropReason ? { reason: p.dropReason } : {}),
        tick: arrivalAt(s, p, i + 1),
        packetId: p.id,
        from: p.path[i],
        to,
        protocol: p.headers.l3.protocol,
      })),
    )
    .sort((a, b) => a.tick - b.tick)
}

/** Authored scenario -> simulated scenario: seeded link loss, then simulated flows. */
export const MAX_LOSS_RATE = 0.4

/**
 * `lossRate` raises every link's loss to at least that probability; `forcedDrops` are packets that
 * must be lost. Both are runtime settings: they are applied here and never end up in `source`.
 */
const resolve = (s: Scenario, seed: number, lossRate = 0, forcedDrops: string[] = []) => {
  const withLoss: Scenario = {
    ...s,
    ...(lossRate > 0 ? { links: s.links.map((l) => ({ ...l, loss: Math.max(l.loss ?? 0, lossRate) })) } : {}),
    ...(forcedDrops.length ? { forcedDrops } : {}),
  }
  return expandFlows(resolveLoss(applyFirewall(withLoss), seed), seed)
}

type Listener = () => void

/** Single shared timeline: everything derives from `time` (in ticks). */
class Simulation {
  private state: SimState
  private listeners = new Set<Listener>()
  private raf = 0
  private last = 0

  /** Authored scenario: layout + user packets, but no loss resolution. Exported as-is. */
  private source: Scenario
  /** Node layout as authored, for "reset layout". */
  private baseNodes: Scenario['nodes']

  constructor(scenario: Scenario) {
    this.baseNodes = scenario.nodes
    this.source = withSavedPositions(scenario)
    const prepared = resolve(this.source, 1)
    this.state = { time: 0, playing: false, speed: 1, seed: 1, dirty: false, lossRate: 0, forcedDrops: [], scenario: prepared, duration: durationOf(prepared) }
  }

  /** A change the user made to the scenario itself (as opposed to layout or playback): marks it unsaved. */
  private edit() {
    this.refresh({ dirty: true })
  }

  /** Recompute the simulated scenario from `source` (seeded loss + retransmits). */
  private refresh(patch: Partial<SimState> = {}) {
    const seed = patch.seed ?? this.state.seed
    const scenario = resolve(this.source, seed, patch.lossRate ?? this.state.lossRate, patch.forcedDrops ?? this.state.forcedDrops)
    const duration = durationOf(scenario)
    // editing can shorten the timeline; never leave the playhead beyond its end
    this.set({ ...patch, seed, scenario, duration, time: Math.min(patch.time ?? this.state.time, duration) })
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
    this.source = { ...this.source, nodes: this.source.nodes.map((n) => (n.id === id ? { ...n, x, y } : n)) }
    savePositions(this.source)
    this.refresh()
  }
  /** Drop saved positions and restore the scenario's original layout (user packets are kept). */
  resetLayout = () => {
    clearPositions(this.source.id)
    // authored nodes return to their original spot; nodes added in the editor stay where they are
    const base = new Map(this.baseNodes.map((n) => [n.id, n]))
    this.source = {
      ...this.source,
      nodes: this.source.nodes.map((n) => (base.has(n.id) ? { ...n, x: base.get(n.id)!.x, y: base.get(n.id)!.y } : n)),
    }
    this.refresh()
  }
  /** Append a user-built packet at the current tick; returns an error key on failure. */
  addPacket = (req: Omit<PacketRequest, 'start'>): { id: string } | { error: string } => {
    const { time } = this.state
    const id = `c${this.source.packets.filter((p) => /^c\d+$/.test(p.id)).length + 1}`
    const r = buildPacket(this.source, { ...req, start: Math.ceil(time) }, id)
    if ('error' in r) return r
    this.source = { ...this.source, packets: [...this.source.packets, r.packet] }
    this.edit()
    return { id }
  }
  /** Topology editing: all of these change the authored scenario and rebuild the timeline. */
  addNode = (kind: NetNode['kind'], x: number, y: number) => {
    const r = topo.addNode(this.source, kind, x, y)
    this.source = r.scenario
    this.edit()
    return r.id
  }
  addLink = (a: string, b: string) => {
    const r = topo.addLink(this.source, a, b)
    if (!r) return false
    this.source = r.scenario
    this.edit()
    return true
  }
  /** Run a ping or traceroute from the current tick; returns the id of its first packet or an error key. */
  addDiagnostic = (kind: 'ping' | 'traceroute', src: string, dst: string): { id: string } | { error: string } => {
    const r = diagnostic(this.source, kind, src, dst, Math.ceil(this.state.time))
    if ('error' in r) return r
    this.source = { ...this.source, packets: [...this.source.packets, ...r.packets] }
    this.edit()
    return { id: r.packets[0].id }
  }
  /**
   * Look up a name from the playhead: the packets are added to the scenario and the caches (derived from
   * them) fill as they arrive. Answered from the client cache = no packets. Error key for a malformed name.
   */
  addDnsLookup = (name: string, bypassClient = false): { outcome: DnsOutcome; name: string } | { error: 'err.dnsName' | 'err.dnsNone' } => {
    const qname = normalizeName(name)
    if (!this.source.dns) return { error: 'err.dnsNone' }
    if (!validName(qname)) return { error: 'err.dnsName' }
    const used = new Set(this.source.packets.map((p) => p.id.split('-')[0]))
    let n = 1
    while (used.has(`q${n}`)) n++
    // judge by the resolved timeline: caches fill from every packet that will have arrived by then
    const start = Math.ceil(this.state.time)
    const r = dnsLookup({ ...this.state.scenario, dns: this.source.dns }, qname, start, { prefix: `q${n}`, bypassClient })
    if (r.packets.length) {
      this.source = { ...this.source, packets: [...this.source.packets, ...r.packets] }
      this.edit()
    }
    return { outcome: r.outcome, name: qname }
  }
  /** Add a TCP flow starting at the current tick; returns an error key on failure. */
  addFlow = (req: Omit<FlowRequest, 'start'>): { id: string } | { error: string } => {
    const flows = this.source.flows ?? []
    const id = `u${flows.filter((f) => /^u\d+$/.test(f.id)).length + 1}`
    const r = buildFlow(this.source, { ...req, start: Math.ceil(this.state.time) }, id)
    if ('error' in r) return r
    this.source = { ...this.source, flows: [...flows, r.flow] }
    this.edit()
    return { id }
  }
  removeFlow = (id: string) => {
    this.source = { ...this.source, flows: this.source.flows?.filter((f) => f.id !== id) }
    this.edit()
  }
  renameNode = (id: string, label: string) => {
    this.source = topo.setNodeLabel(this.source, id, label)
    this.edit()
  }
  setLink = (id: string, props: topo.LinkProps) => {
    this.source = topo.setLinkProps(this.source, id, props)
    this.edit()
  }
  removeNode = (id: string) => {
    this.source = topo.removeNode(this.source, id)
    this.edit()
  }
  removeLink = (id: string) => {
    this.source = topo.removeLink(this.source, id)
    this.edit()
  }
  setSpeed = (speed: number) => this.set({ speed })
  /** Replace the packet filter (rule edits). Counts as editing the scenario. */
  setFirewall = (firewall: Scenario['firewall']) => {
    this.source = { ...this.source, firewall }
    this.edit()
  }
  /** Forget unsaved-edit state (used after restoring a shared link, whose firewall rules are part of the link). */
  markClean = () => this.set({ dirty: false })
  /** Extra loss on every link, 0..MAX_LOSS_RATE. A playback setting: does not mark the scenario edited. */
  setLossRate = (rate: number) => this.refresh({ lossRate: Math.min(MAX_LOSS_RATE, Math.max(0, Number.isFinite(rate) ? rate : 0)) })
  /**
   * Lose the next packet that has not left yet (the earliest start at or after the playhead).
   * Returns its id, or undefined when nothing is left to send.
   */
  dropNext = (): string | undefined => {
    const { scenario, time, forcedDrops } = this.state
    const next = scenario.packets
      .filter((p) => p.start >= time && p.dropAtHop === undefined && !forcedDrops.includes(p.id) && p.path.length >= 2)
      .sort((a, b) => a.start - b.start)[0]
    if (!next) return undefined
    this.refresh({ forcedDrops: [...forcedDrops, next.id] })
    return next.id
  }
  clearForcedDrops = () => this.refresh({ forcedDrops: [] })
  loadScenario = (scenario: Scenario) => {
    this.stopLoop()
    this.baseNodes = scenario.nodes
    this.source = withSavedPositions(scenario)
    this.refresh({ time: 0, playing: false, dirty: false, lossRate: 0, forcedDrops: [] }) // runtime loss settings belong to one scenario
  }
  /** Pick a new random seed and replay the current scenario with different losses. */
  reseed = () => {
    this.stopLoop()
    this.refresh({ seed: Math.floor(Math.random() * 1e6), time: 0, playing: false })
  }
  /** The current authored scenario as JSON text (see serialize.ts). Counts as saving: clears `dirty`. */
  exportJson = (name: string) => {
    this.set({ dirty: false }) // what was exported is safe, nothing to warn about
    return exportScenario(this.source, name, { lossRate: this.state.lossRate, seed: this.state.seed })
  }
  /** Restore playback settings (from a share link or a scenario file) without marking the scenario edited. */
  applySettings = (s: { lossRate?: number; seed?: number }) => {
    this.stopLoop()
    this.refresh({
      ...(s.lossRate !== undefined ? { lossRate: Math.min(MAX_LOSS_RATE, Math.max(0, s.lossRate)) } : {}),
      ...(s.seed !== undefined ? { seed: s.seed } : {}),
      time: 0,
      playing: false,
    })
  }
  /** Load a scenario from JSON text; returns an English error message on invalid input. */
  importJson = (text: string): { error: string } | { ok: true } => {
    const r = parseScenario(text)
    if ('error' in r) return r
    this.loadScenario(r.scenario)
    if (r.settings) this.applySettings(r.settings)
    return { ok: true }
  }
}

export const sim = new Simulation(placeholderScenario)
