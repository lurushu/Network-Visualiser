import { useI18n } from '../i18n'
import { useSimulation } from '../engine/useSimulation'

const W = 232, H = 96, PAD = { l: 24, r: 6, t: 6, b: 14 }

/** Step chart of cwnd (solid) and ssthresh (dashed) with a cursor at the current tick. */
export default function CwndChart() {
  const { t } = useI18n()
  const { scenario, time, duration } = useSimulation()
  const trace = scenario.traces?.[0]
  const flow = scenario.flows?.find((f) => f.id === trace?.flowId)
  if (!trace || !flow) return null

  const pts = trace.points
  const x0 = pts[0].tick
  const yMax = flow.window
  const x = (tick: number) => PAD.l + ((tick - x0) / Math.max(1, duration - x0)) * (W - PAD.l - PAD.r)
  const y = (v: number) => H - PAD.b - (Math.min(v, yMax) / yMax) * (H - PAD.t - PAD.b)

  const step = (key: 'cwnd' | 'ssthresh') =>
    pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.tick)},${y(pts[i - 1]?.[key] ?? p[key])} L${x(p.tick)},${y(p[key])}`).join(' ') +
    ` L${x(duration)},${y(pts[pts.length - 1][key])}`

  const now = [...pts].reverse().find((p) => p.tick <= time)
  const cx = Math.min(x(duration), Math.max(x(x0), x(time)))

  return (
    <div className="absolute right-3 top-[132px] rounded-md border border-line bg-panel/90 p-2 backdrop-blur">
      <h3 className="mb-1 flex justify-between text-[10px] uppercase tracking-wider text-muted">
        {t('cwnd.title')}
        <span className="font-mono normal-case text-fg">
          {now ? `cwnd ${now.cwnd.toFixed(1)} · ssthresh ${now.ssthresh}` : '–'}
        </span>
      </h3>
      <svg width={W} height={H} role="img" aria-label={t('cwnd.title')}>
        {[0, yMax / 2, yMax].map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="#26262b" />
            <text x={PAD.l - 4} y={y(v) + 3} textAnchor="end" fill="#8b8b93" fontSize={9} fontFamily="monospace">{v}</text>
          </g>
        ))}
        <path d={step('ssthresh')} fill="none" stroke="#8b8b93" strokeWidth={1} strokeDasharray="3 3" />
        <path d={step('cwnd')} fill="none" stroke="#3ecf8e" strokeWidth={1.5} />
        <line x1={cx} x2={cx} y1={PAD.t} y2={H - PAD.b} stroke="#ededef" strokeOpacity={0.5} />
      </svg>
    </div>
  )
}
