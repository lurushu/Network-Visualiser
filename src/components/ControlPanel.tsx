import { useI18n } from '../i18n'
import { useSimulation } from '../engine/useSimulation'
import { MAX_LOSS_RATE, SPEEDS, sim } from '../engine/simulation'
import { scenarios } from '../engine/scenarios'
import Diagnostics from './Diagnostics'
import FlowStatsTable from './FlowStatsTable'
import FlowBuilder from './FlowBuilder'
import ScenarioIO from './ScenarioIO'
import PacketBuilder from './PacketBuilder'
import { confirmDiscard } from './guard'
import { inModule, moduleById } from '../modules'
import PacketInspector from './PacketInspector'
import FirewallPanel from './FirewallPanel'
import DnsLookupPanel from './DnsLookupPanel'

const btn =
  'rounded-md border border-line bg-raised px-3 py-1.5 text-xs font-medium text-fg hover:border-[#3a3a42] disabled:opacity-40'

export default function ControlPanel({ selected, onSelect, module }: { selected: string | null; onSelect: (id: string) => void; module: string }) {
  const { t } = useI18n()
  const { playing, speed, time, duration, scenario, seed, lossRate, forcedDrops } = useSimulation()
  const lossy = scenario.links.some((l) => l.loss)
  const known = scenarios.map((s) => s.id)
  return (
    <aside aria-label={t('aria.controls')} className="flex min-h-0 flex-col border-t border-line bg-panel md:h-full md:border-l md:border-t-0">
      {/* the controls scroll on their own so the inspector below stays visible */}
      <div className="flex flex-col gap-5 p-4 md:min-h-0 md:flex-[5] md:overflow-y-auto">
        <h2 className="text-[11px] uppercase tracking-wider text-muted">{t('ctrl.title')}</h2>

        <div className="flex gap-2">
          <button
            onClick={sim.toggle}
            className="rounded-md bg-accent px-4 py-1.5 text-xs font-semibold text-black hover:brightness-110"
          >
            {playing ? t('ctrl.pause') : t('ctrl.play')}
          </button>
          <button className={btn} onClick={() => sim.step(1)}>{t('ctrl.step')}</button>
          <button className={btn} onClick={sim.reset}>{t('ctrl.reset')}</button>
        </div>

        <div>
          <div className="mb-1.5 flex justify-between text-xs text-muted">
            <span>{t('ctrl.speed')}</span>
            <span className="font-mono text-fg">{speed}x</span>
          </div>
          <div className="grid grid-cols-5 gap-1">
            {SPEEDS.map((s) => (
              <button
                key={s}
                onClick={() => sim.setSpeed(s)}
                className={`rounded border py-1 font-mono text-[11px] ${
                  s === speed ? 'border-fg bg-fg text-bg' : 'border-line text-muted hover:text-fg'
                }`}
              >
                {s}x
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="mb-1.5 flex justify-between text-xs text-muted">
            <span>{t('ctrl.tick')}</span>
            <span className="font-mono text-fg">{time.toFixed(1)} / {duration}</span>
          </div>
          <input
            type="range"
            min={0}
            max={duration}
            step={0.1}
            value={time}
            onChange={(e) => sim.seek(Number(e.target.value))}
            className="w-full accent-[#3ecf8e]"
            aria-label={t('ctrl.tick')}
          />
        </div>

        <div>
          <div className="mb-1.5 flex justify-between text-xs text-muted">
            <span>{t('ctrl.lossRate')}</span>
            <span className="font-mono text-fg">{Math.round(lossRate * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={MAX_LOSS_RATE * 100}
            step={1}
            value={Math.round(lossRate * 100)}
            onChange={(e) => sim.setLossRate(Number(e.target.value) / 100)}
            className="w-full accent-[#3ecf8e]"
            aria-label={t('ctrl.lossRate')}
          />
          <div className="mt-2 flex items-center gap-2">
            <button className={btn} onClick={() => sim.dropNext()}>{t('ctrl.dropNext')}</button>
            {forcedDrops.length > 0 && (
              <button className={btn} onClick={sim.clearForcedDrops}>
                {t('ctrl.clearDrops')} ({forcedDrops.length})
              </button>
            )}
          </div>
        </div>

        <div>
          <h3 className="mb-2 text-[11px] uppercase tracking-wider text-muted">{t('ctrl.scenarios')}</h3>
          <ul className="flex flex-col gap-1">
            {!scenarios.some((s) => s.id === scenario.id) && (
              <li>
                <div className="w-full rounded-md border border-[#3a3a42] bg-raised p-2 text-left">
                  <div className="text-xs font-medium">{scenario.name ?? scenario.id}</div>
                  <div className="text-[11px] text-muted">{t('scenario.imported.desc')}</div>
                </div>
              </li>
            )}
            {scenarios.filter((s) => inModule(moduleById(module), s.id, known)).map((s) => (
              <li key={s.id}>
                <button
                  onClick={() => {
                    if (!confirmDiscard(t('warn.discard'))) return // also when re-opening the current one: that discards edits too
                    sim.loadScenario(s)
                  }}
                  className={`w-full rounded-md border p-2 text-left ${
                    s.id === scenario.id ? 'border-[#3a3a42] bg-raised' : 'border-line hover:bg-raised'
                  }`}
                >
                  <div className="text-xs font-medium">{t(s.nameKey as never)}</div>
                  <div className="text-[11px] text-muted">{t(s.descKey as never)}</div>
                </button>
              </li>
            ))}
          </ul>
          {lossy && (
            <div className="mt-2 flex items-center justify-between text-xs text-muted">
              <span>{t('ctrl.seed')} <span className="font-mono text-fg">{seed}</span></span>
              <button className={btn} onClick={sim.reseed}>{t('ctrl.reseed')}</button>
            </div>
          )}
        </div>

        <DnsLookupPanel />
        <FirewallPanel />
        <FlowStatsTable />

        <PacketBuilder onCreated={onSelect} />
        <Diagnostics onCreated={onSelect} />
        <FlowBuilder />
        <ScenarioIO module={module} />
      </div>

      <PacketInspector selected={selected} />
    </aside>
  )
}
