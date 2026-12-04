import { useI18n } from '../i18n'
import { useSimulation } from '../engine/useSimulation'
import { sim } from '../engine/simulation'

const input = 'w-24 rounded border border-line bg-bg px-2 py-1 font-mono text-xs text-fg'

/** Parse a form field: blank clears (null), garbage is also null. */
const num = (v: string) => (v.trim() === '' ? null : Number(v))

export default function PropertyPanel({ sel }: { sel: { type: 'node' | 'link'; id: string } }) {
  const { t } = useI18n()
  const { scenario } = useSimulation()
  const commit = (e: React.FocusEvent<HTMLInputElement> | React.KeyboardEvent<HTMLInputElement>, fn: (v: string) => void) => {
    if ('key' in e) {
      if (e.key !== 'Enter') return
      e.currentTarget.blur() // blur commits
      return
    }
    fn(e.currentTarget.value)
  }

  const node = sel.type === 'node' ? scenario.nodes.find((n) => n.id === sel.id) : undefined
  const link = sel.type === 'link' ? scenario.links.find((l) => l.id === sel.id) : undefined
  if (!node && !link) return null

  return (
    <div className="absolute right-3 top-[164px] w-60 rounded-md border border-line bg-panel/95 p-3 text-xs backdrop-blur">
      <h3 className="mb-2 text-[10px] uppercase tracking-wider text-muted">{t('prop.title')}</h3>
      {node && (
        <label className="flex items-center justify-between gap-2 text-muted">
          {t('prop.name')}
          <input
            key={`${node.id}-${node.label}`}
            className={input}
            defaultValue={node.label}
            maxLength={24}
            onBlur={(e) => commit(e, (v) => sim.renameNode(node.id, v))}
            onKeyDown={(e) => commit(e, () => {})}
          />
        </label>
      )}
      {link && (
        <div className="grid gap-2">
          <p className="font-mono text-fg">{link.a} ↔ {link.b}</p>
          <label className="flex items-center justify-between gap-2 text-muted">
            {t('prop.latency')}
            <input
              key={`${link.id}-lat-${link.latency}`}
              className={input}
              type="number" min={0} step={1} placeholder="2"
              defaultValue={link.latency ?? ''}
              onBlur={(e) => commit(e, (v) => sim.setLink(link.id, { latency: num(v) }))}
              onKeyDown={(e) => commit(e, () => {})}
            />
          </label>
          <label className="flex items-center justify-between gap-2 text-muted">
            {t('prop.loss')}
            <input
              key={`${link.id}-loss-${link.loss}`}
              className={input}
              type="number" min={0} max={100} step={5} placeholder="0"
              defaultValue={link.loss !== undefined ? Math.round(link.loss * 100) : ''}
              onBlur={(e) => commit(e, (v) => {
                const n = num(v)
                sim.setLink(link.id, { loss: n === null ? null : n / 100 })
              })}
              onKeyDown={(e) => commit(e, () => {})}
            />
          </label>
          <label className="flex items-center justify-between gap-2 text-muted">
            {t('prop.service')}
            <input
              key={`${link.id}-svc-${link.serviceTicks}`}
              className={input}
              type="number" min={0} step={1} placeholder="–"
              defaultValue={link.serviceTicks ?? ''}
              onBlur={(e) => commit(e, (v) => sim.setLink(link.id, { serviceTicks: num(v) }))}
              onKeyDown={(e) => commit(e, () => {})}
            />
          </label>
          {link.serviceTicks !== undefined && (
            <label className="flex items-center justify-between gap-2 text-muted">
              {t('prop.queue')}
              <input
                key={`${link.id}-q-${link.queueLimit}`}
                className={input}
                type="number" min={1} step={1} placeholder="8"
                defaultValue={link.queueLimit ?? ''}
                onBlur={(e) => commit(e, (v) => sim.setLink(link.id, { queueLimit: num(v) }))}
                onKeyDown={(e) => commit(e, () => {})}
              />
            </label>
          )}
        </div>
      )}
    </div>
  )
}
