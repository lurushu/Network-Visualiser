import { useCallback, useEffect, useRef, useState } from 'react'
import SwitchTables from './SwitchTables'
import EventLog from './EventLog'
import PropertyPanel from './PropertyPanel'
import CwndChart from './CwndChart'
import { useI18n } from '../i18n'
import { useSimulation } from '../engine/useSimulation'
import { eventsOf, protocolColor, sim, visiblePackets } from '../engine/simulation'
import { tcpStates } from '../engine/tcp'
import { rtoTimers } from '../engine/tables'
import TcpStatePanel from './TcpStatePanel'
import DnsCaches from './DnsCaches'
import SplitMetrics from './SplitMetrics'
import { tlsPath, tlsStatus } from '../engine/tlscert'
import { verdictOf } from '../engine/firewall'
import { queueDepth } from '../engine/queue'
import type { NodeKind } from '../engine/types'
import { findFreeSpot } from '../engine/topology'

type Sel = { type: 'node' | 'link'; id: string } | null
type Tool = 'select' | 'link'
const KINDS: NodeKind[] = ['host', 'switch', 'router', 'server']

interface View { x: number; y: number; k: number }

/** packet colours set by the firewall's verdict: green passes, red is dropped or refused */
const FW_COLOR: Record<string, string> = { ALLOW: '#3ecf8e', DROP: '#f87171', REJECT: '#ef4444' }

/** width reserved on the left for the tables overlay when fitting the view */
const INFO_INSET = 250

export default function Stage({ selected, onSelect }: { selected: string | null; onSelect: (id: string | null) => void }) {
  const { t } = useI18n()
  const { scenario, time } = useSimulation()
  const ref = useRef<SVGSVGElement>(null)
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 })
  const drag = useRef<{ x: number; y: number } | null>(null)
  const dragNode = useRef<string | null>(null)
  const downAt = useRef<{ x: number; y: number } | null>(null)
  // the SVG captures the pointer while a node is pressed, so the browser aims the click at the SVG itself:
  // node clicks are therefore detected on pointer-up, and that stray click must not clear the selection
  const swallowClick = useRef(false)
  const [edit, setEdit] = useState(false)
  const [tool, setTool] = useState<Tool>('select')
  const [sel, setSel] = useState<Sel>(null)
  const [linkFrom, setLinkFrom] = useState<string | null>(null)
  // tables and the cwnd chart are only open by default where the stage is wide enough not to hide the network
  const [showInfo, setShowInfo] = useState(() => typeof window !== 'undefined' && (window.matchMedia?.('(min-width: 1280px)').matches ?? true))

  const leaveEdit = () => {
    setEdit(false)
    setTool('select')
    setSel(null)
    setLinkFrom(null)
  }
  const deleteSel = () => {
    if (!sel) return
    if (sel.type === 'node') sim.removeNode(sel.id)
    else sim.removeLink(sel.id)
    setSel(null)
  }
  useEffect(() => {
    if (!edit) return
    const onKey = (e: KeyboardEvent) => {
      // never hijack Backspace/Delete while typing in a form field (e.g. the packet builder)
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement).tagName)) return
      if (e.key === 'Delete' || e.key === 'Backspace') deleteSel()
      else if (e.key === 'Escape') {
        setLinkFrom(null)
        setTool('select')
        setSel(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edit, sel])
  // switching scenarios invalidates any selection
  useEffect(() => {
    setSel(null)
    setLinkFrom(null)
  }, [scenario.id])

  const nodeClick = (id: string) => {
    if (tool === 'link') {
      if (!linkFrom) setLinkFrom(id)
      else {
        sim.addLink(linkFrom, id)
        setLinkFrom(null)
      }
    } else setSel({ type: 'node', id })
  }

  const addAtCenter = (kind: NodeKind) => {
    const r = ref.current!.getBoundingClientRect()
    // the middle of what is on screen, nudged to a spot that does not cover a node or a link
    const spot = findFreeSpot(scenario, (r.width / 2 - view.x) / view.k, (r.height / 2 - view.y) / view.k)
    const id = sim.addNode(kind, spot.x, spot.y)
    setSel({ type: 'node', id })
  }

  const nodesRef = useRef(scenario.nodes)
  nodesRef.current = scenario.nodes

  const fit = useCallback(() => {
    const el = ref.current
    if (!el) return
    const { width, height } = el.getBoundingClientRect()
    const xs = nodesRef.current.map((n) => n.x)
    const ys = nodesRef.current.map((n) => n.y)
    const pad = 100
    const minX = Math.min(...xs) - pad, maxX = Math.max(...xs) + pad
    const minY = Math.min(...ys) - pad, maxY = Math.max(...ys) + pad
    // the tables/chart column covers the left edge: fit the network into the space to its right
    const inset = showInfo && width >= 600 ? INFO_INSET : 0
    const usable = width - inset
    const k = Math.min(usable / (maxX - minX), height / (maxY - minY))
    setView({ k, x: inset + (usable - (maxX - minX) * k) / 2 - minX * k, y: (height - (maxY - minY) * k) / 2 - minY * k })
  }, [scenario.id, showInfo])

  useEffect(() => {
    fit()
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [fit])

  const onWheel = (e: React.WheelEvent) => {
    const r = ref.current!.getBoundingClientRect()
    const px = e.clientX - r.left, py = e.clientY - r.top
    setView((v) => {
      const k = Math.min(4, Math.max(0.25, v.k * Math.exp(-e.deltaY * 0.0015)))
      const s = k / v.k
      return { k, x: px - (px - v.x) * s, y: py - (py - v.y) * s }
    })
  }

  const node = (id: string) => scenario.nodes.find((n) => n.id === id)!
  const packets = visiblePackets(scenario, time)
  const tcp = tcpStates(scenario, time)
  const rto = rtoTimers(scenario, time)
  const drops = eventsOf(scenario).filter((e) => e.kind === 'drop' && time >= e.tick && time < e.tick + 4)

  return (
    <main className="relative h-[60vh] min-h-[320px] min-w-0 overflow-hidden bg-bg md:h-auto md:min-h-0">
      <svg
        ref={ref}
        className="size-full cursor-grab touch-none select-none active:cursor-grabbing"
        onWheel={onWheel}
        onPointerDown={(e) => {
          swallowClick.current = false
          drag.current = { x: e.clientX, y: e.clientY }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (dragNode.current) {
            const r = ref.current!.getBoundingClientRect()
            sim.moveNode(dragNode.current, (e.clientX - r.left - view.x) / view.k, (e.clientY - r.top - view.y) / view.k)
            return
          }
          const d = drag.current
          if (!d) return
          const dx = e.clientX - d.x, dy = e.clientY - d.y
          drag.current = { x: e.clientX, y: e.clientY }
          setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }))
        }}
        onPointerUp={(e) => {
          const id = dragNode.current, d = downAt.current
          if (id && d && edit && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) nodeClick(id) // a click, not a drag
          drag.current = null
          dragNode.current = null
          downAt.current = null
        }}
        onClick={(e) => {
          if (swallowClick.current) {
            swallowClick.current = false
            return
          }
          if (e.target === e.currentTarget || (e.target as Element).tagName === 'rect') {
            onSelect(null)
            setSel(null)
            setLinkFrom(null)
          }
        }}
      >
        <defs>
          <pattern id="grid" width="24" height="24" patternUnits="userSpaceOnUse">
            <circle cx="1" cy="1" r="1" fill="#26262b" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#grid)" />
        <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
          {scenario.links.map((l) => {
            const a = node(l.a), b = node(l.b)
            const tp = tlsPath(scenario)
            const inTunnel = tp.some((id, i) => i > 0 && ((tp[i - 1] === l.a && id === l.b) || (tp[i - 1] === l.b && id === l.a)))
            const tunnel = inTunnel ? tlsStatus(scenario, time) : 'none'
            return (
              <g key={l.id}>
                {(tunnel === 'secure' || tunnel === 'failed') && (
                  <line data-testid={`tls-tunnel-${tunnel}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={tunnel === 'secure' ? '#3ecf8e' : '#f87171'} strokeOpacity={0.25} strokeWidth={14} strokeLinecap="round" />
                )}
                <line
                  x1={a.x} y1={a.y} x2={b.x} y2={b.y}
                  stroke={sel?.type === 'link' && sel.id === l.id ? '#3ecf8e' : l.downAt !== undefined && time >= l.downAt ? '#f87171' : '#3a3a42'}
                  strokeWidth={2}
                  strokeDasharray={(l.downAt !== undefined && time >= l.downAt) || l.latency || l.loss || l.serviceTicks ? '6 4' : undefined}
                />
                {l.serviceTicks !== undefined && (() => {
                  const limit = l.queueLimit ?? 8
                  const depth = queueDepth(scenario, l, time)
                  const w = 8, gap = 2
                  const x0 = (a.x + b.x) / 2 - (limit * (w + gap) - gap) / 2
                  return (
                    <g role="img" aria-label={`queue ${depth}/${limit}`}>
                      {Array.from({ length: limit }, (_, i) => (
                        <rect
                          key={i} x={x0 + i * (w + gap)} y={(a.y + b.y) / 2 + 8} width={w} height={8} rx={1.5}
                          fill={i < depth ? (depth >= limit ? '#f87171' : '#f5a524') : 'none'}
                          stroke={i < depth ? 'none' : '#4a4a54'}
                        />
                      ))}
                    </g>
                  )
                })()}
                {edit && (
                  <line
                    x1={a.x} y1={a.y} x2={b.x} y2={b.y}
                    stroke="transparent" strokeWidth={16} className="cursor-pointer"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation()
                      setSel({ type: 'link', id: l.id })
                    }}
                  />
                )}
                {(l.latency !== undefined || l.loss !== undefined || l.serviceTicks !== undefined) && (
                  <text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 8} textAnchor="middle" fill="#8b8b93" fontSize={10} fontFamily="monospace">
                    {[l.latency !== undefined && `${l.latency}t`, l.loss !== undefined && `${Math.round(l.loss * 100)}% loss`, l.serviceTicks !== undefined && `${l.serviceTicks}t/pkt · q${l.queueLimit ?? 8}`].filter(Boolean).join(' · ')}
                  </text>
                )}
              </g>
            )
          })}
          {scenario.nodes.map((n) => (
            <g
              key={n.id}
              transform={`translate(${n.x} ${n.y})`}
              className="cursor-move"
              {...(edit
                ? {
                    tabIndex: 0,
                    role: 'button',
                    'aria-label': n.label,
                    onKeyDown: (e: React.KeyboardEvent) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        e.stopPropagation()
                        nodeClick(n.id)
                      }
                    },
                  }
                : {})}
              onPointerDown={(e) => {
                e.stopPropagation()
                dragNode.current = n.id
                downAt.current = { x: e.clientX, y: e.clientY }
                swallowClick.current = true
                ref.current!.setPointerCapture(e.pointerId)
              }}
            >
              <rect
                x={-32} y={-22} width={64} height={44} rx={8} fill="#17171a"
                stroke={linkFrom === n.id || (sel?.type === 'node' && sel.id === n.id) ? '#3ecf8e' : scenario.firewall?.node === n.id ? '#f5a524' : '#4a4a54'}
                strokeWidth={linkFrom === n.id || (sel?.type === 'node' && sel.id === n.id) ? 2 : 1}
              />
              <text y={-2} textAnchor="middle" fill="#ededef" fontSize={12} fontWeight={600}>{n.label}</text>
              <text y={13} textAnchor="middle" fill="#8b8b93" fontSize={9} fontFamily="monospace">{n.ip ?? n.kind}</text>
              {tcp[n.id] && (
                <text y={38} textAnchor="middle" fill={tcp[n.id] === 'ESTABLISHED' ? '#3ecf8e' : tcp[n.id] === 'CLOSED' ? '#8b8b93' : '#f5a524'} fontSize={10} fontFamily="monospace">
                  {tcp[n.id]}
                </text>
              )}
              {(() => {
                const mine = rto.filter((x) => x.node === n.id).sort((x, y) => x.remaining - y.remaining)[0]
                return (
                  mine && (
                    <text y={50} textAnchor="middle" fill="#f5a524" fontSize={10} fontFamily="monospace" aria-label={`RTO ${Math.ceil(mine.remaining)}`}>
                      {`RTO ${Math.ceil(mine.remaining)}`}
                    </text>
                  )
                )
              })()}
            </g>
          ))}
          {drops.map((d) => {
            const n = node(d.to)
            return (
              <text key={`${d.packetId}-x`} x={n.x} y={n.y - 30} textAnchor="middle" fill={d.reason === 'ttl' ? '#fbbf24' : '#f87171'} fontSize={d.reason === 'ttl' ? 13 : 22} fontWeight={700}>
                {d.reason === 'ttl' ? 'TTL=0' : '✕'}
              </text>
            )
          })}
          {packets.map((p) => (
            <g key={p.spec.id}>
            <circle
              cx={p.x}
              cy={p.y}
              r={selected === p.spec.id ? 9 : 7}
              fill={FW_COLOR[verdictOf(scenario.firewall, p.spec) ?? ''] ?? protocolColor(p.spec.headers.l3.protocol)}
              stroke={selected === p.spec.id ? '#fff' : '#0a0a0b'}
              strokeWidth={2}
              className="cursor-pointer"
              tabIndex={0}
              role="button"
              aria-label={`${t('aria.packet')} ${p.spec.id}`}
              onPointerDown={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  e.stopPropagation() // Space must not also toggle playback
                  onSelect(p.spec.id)
                }
              }}
              onClick={(e) => {
                e.stopPropagation()
                onSelect(p.spec.id)
              }}
            />
            {p.spec.tls?.encrypted && (
              <text x={p.x} y={p.y - 11} textAnchor="middle" fontSize={12} pointerEvents="none" aria-hidden="true">🔒</text>
            )}
            {/* sequence/acknowledgment numbers ride along with TCP packets (hidden when many packets would clutter the view) */}
            {p.spec.headers.l4.seq !== undefined && packets.length <= 8 && (
              <text x={p.x} y={p.y - 13} textAnchor="middle" fill="#c9c9d1" fontSize={9} fontFamily="monospace" pointerEvents="none">
                {`seq ${p.spec.headers.l4.seq}${p.spec.headers.l4.ack !== undefined ? ` ack ${p.spec.headers.l4.ack}` : ''}`}
              </text>
            )}
            </g>
          ))}
        </g>
      </svg>

      <button
        onClick={fit}
        className="absolute right-3 top-3 rounded-md border border-line bg-panel px-3 py-1.5 text-xs hover:bg-raised"
      >
        {t('stage.fit')}
      </button>
      <button
        onClick={() => sim.resetLayout()}
        className="absolute right-3 top-12 rounded-md border border-line bg-panel px-3 py-1.5 text-xs hover:bg-raised"
      >
        {t('stage.resetLayout')}
      </button>
      <button
        onClick={() => (edit ? leaveEdit() : setEdit(true))}
        className={`absolute right-3 top-[84px] rounded-md border px-3 py-1.5 text-xs ${
          edit ? 'border-accent bg-accent text-black' : 'border-line bg-panel hover:bg-raised'
        }`}
      >
        {t('edit.toggle')}
      </button>
      {edit && (
        <div className="absolute left-1/2 top-3 flex -translate-x-1/2 items-center gap-1 rounded-md border border-line bg-panel/95 p-1 text-xs backdrop-blur">
          {KINDS.map((k) => (
            <button key={k} onClick={() => addAtCenter(k)} className="rounded px-2 py-1 hover:bg-raised">
              + {t(`kind.${k}` as never)}
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-line" />
          <button
            onClick={() => {
              setTool(tool === 'link' ? 'select' : 'link')
              setLinkFrom(null)
            }}
            className={`rounded px-2 py-1 ${tool === 'link' ? 'bg-fg text-bg' : 'hover:bg-raised'}`}
          >
            {t('edit.link')}
          </button>
          <button disabled={!sel} onClick={deleteSel} className="rounded px-2 py-1 hover:bg-raised disabled:opacity-40">
            {t('edit.delete')}
          </button>
        </div>
      )}
      <button
        onClick={() => setShowInfo((v) => !v)}
        aria-pressed={showInfo}
        className={`absolute right-3 top-[120px] rounded-md border px-3 py-1.5 text-xs ${
          showInfo ? 'border-[#3a3a42] bg-raised' : 'border-line bg-panel hover:bg-raised'
        }`}
      >
        {t('stage.info')}
      </button>
      {showInfo && (
        <div className={`pointer-events-none absolute left-3 flex max-h-[calc(100%-8rem)] flex-col gap-2 overflow-hidden ${edit ? 'top-14' : 'top-3'}`}>
          <SwitchTables />
          <DnsCaches />
          <SplitMetrics />
          <CwndChart />
        </div>
      )}
      {showInfo && (
        <div className="pointer-events-none absolute bottom-10 right-3 hidden lg:block">
          <TcpStatePanel />
        </div>
      )}
      {edit && sel && <PropertyPanel sel={sel} />}
      <EventLog onSelect={onSelect} />
      <p className="pointer-events-none absolute bottom-3 left-3 text-[11px] text-muted">
        {edit ? (tool === 'link' ? t(linkFrom ? 'edit.hintLink2' : 'edit.hintLink1') : t('edit.hint')) : t('stage.hint')}
      </p>
    </main>
  )
}
