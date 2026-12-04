import { useI18n } from '../i18n'
import { useSimulation } from '../engine/useSimulation'
import { sim } from '../engine/simulation'
import { addRule, firewallHits, moveRule, removeRule, shadowedRules, updateRule } from '../engine/firewall'
import type { FwAction, FwRule } from '../engine/types'

const field = 'rounded border border-line bg-bg px-1.5 py-1 font-mono text-[11px] text-fg'
const iconBtn = 'rounded border border-line px-1.5 py-0.5 text-[11px] text-muted hover:text-fg disabled:opacity-30'
const ACTION_COLOR: Record<FwAction, string> = { ALLOW: 'text-accent', DROP: 'text-[#f5a524]', REJECT: 'text-red-400' }
const ACTIONS: FwAction[] = ['ALLOW', 'DROP', 'REJECT']

/** How long (ticks) a rule stays lit after it decided a packet. */
const GLOW_TICKS = 3

/** The firewall's rule table: edit, reorder and add rules; the rule that just decided a packet lights up. */
export default function FirewallPanel() {
  const { t } = useI18n()
  const { scenario, time } = useSimulation()
  const fw = scenario.firewall
  if (!fw) return null
  const hits = firewallHits(scenario, time)
  const shadowed = shadowedRules(fw)
  const glow = (id: string) => {
    const h = hits.get(id)
    return h !== undefined && time - h.last >= 0 && time - h.last <= GLOW_TICKS
  }
  const row = (r: FwRule, i: number) => {
    const h = hits.get(r.id)
    return (
      <li
        key={r.id}
        data-testid={`fw-rule-${r.id}`}
        data-glow={glow(r.id) || undefined}
        className={`flex flex-wrap items-center gap-1.5 rounded border p-1.5 ${glow(r.id) ? 'border-accent bg-accent/15' : 'border-line'}`}
      >
        <span className="w-4 font-mono text-[10px] text-muted">{i + 1}</span>
        <select aria-label={t('fw.protocol')} className={field} value={r.protocol} onChange={(e) => sim.setFirewall(updateRule(fw, r.id, { protocol: e.target.value as FwRule['protocol'] }))}>
          {['TCP', 'UDP', 'ANY'].map((p) => <option key={p}>{p}</option>)}
        </select>
        <input
          aria-label={t('fw.port')}
          placeholder={t('fw.anyPort')}
          className={`${field} w-16`}
          defaultValue={r.port ?? ''}
          key={`${r.id}-${r.port}`}
          inputMode="numeric"
          onBlur={(e) => {
            const v = e.currentTarget.value.trim()
            const n = Number(v)
            if (v === '') sim.setFirewall(updateRule(fw, r.id, { port: null }))
            else if (Number.isInteger(n) && n >= 1 && n <= 65535) sim.setFirewall(updateRule(fw, r.id, { port: n }))
            else e.currentTarget.value = r.port === null ? '' : String(r.port) // invalid: put the old value back
          }}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <select aria-label={t('fw.action')} className={`${field} ${ACTION_COLOR[r.action]}`} value={r.action} onChange={(e) => sim.setFirewall(updateRule(fw, r.id, { action: e.target.value as FwAction }))}>
          {ACTIONS.map((a) => <option key={a}>{a}</option>)}
        </select>
        <span className="ml-auto flex items-center gap-1">
          {h && <span className="font-mono text-[10px] text-muted" title={t('fw.hits')}>{h.count}×</span>}
          <button className={iconBtn} aria-label={`${t('fw.up')} ${i + 1}`} disabled={i === 0} onClick={() => sim.setFirewall(moveRule(fw, r.id, -1))}>↑</button>
          <button className={iconBtn} aria-label={`${t('fw.down')} ${i + 1}`} disabled={i === fw.rules.length - 1} onClick={() => sim.setFirewall(moveRule(fw, r.id, 1))}>↓</button>
          <button className={iconBtn} aria-label={`${t('fw.remove')} ${i + 1}`} onClick={() => sim.setFirewall(removeRule(fw, r.id))}>✕</button>
        </span>
        {shadowed.has(r.id) && <p className="w-full text-[10px] text-[#f5a524]">⚠ {t('fw.shadowed')}</p>}
      </li>
    )
  }
  return (
    <div>
      <h3 className="mb-2 text-[11px] uppercase tracking-wider text-muted">{t('fw.title')}</h3>
      <ol className="flex flex-col gap-1.5">{fw.rules.map(row)}</ol>
      <div
        data-testid="fw-default"
        data-glow={glow('default') || undefined}
        className={`mt-1.5 flex items-center gap-2 rounded border p-1.5 text-xs ${glow('default') ? 'border-accent bg-accent/15' : 'border-line'}`}
      >
        <span className="text-muted">{t('fw.default')}</span>
        <select aria-label={t('fw.default')} className={`${field} ${ACTION_COLOR[fw.defaultAction]}`} value={fw.defaultAction} onChange={(e) => sim.setFirewall({ ...fw, defaultAction: e.target.value as FwAction })}>
          {ACTIONS.map((a) => <option key={a}>{a}</option>)}
        </select>
        {hits.get('default') && <span className="ml-auto font-mono text-[10px] text-muted">{hits.get('default')!.count}×</span>}
      </div>
      <button className="mt-2 w-full rounded-md border border-line bg-raised py-1.5 text-xs font-medium hover:border-[#3a3a42]" onClick={() => sim.setFirewall(addRule(fw))}>
        {t('fw.add')}
      </button>
    </div>
  )
}
