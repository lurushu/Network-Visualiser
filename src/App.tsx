import { useEffect, useState } from 'react'
import { confirmDiscard, shouldWarnOnUnload } from './components/guard'
import { useI18n } from './i18n'
import Sidebar from './components/Sidebar'
import Stage from './components/Stage'
import ControlPanel from './components/ControlPanel'
import { sim } from './engine/simulation'
import { scenarios } from './engine/scenarios'
import { shortcutFor } from './shortcuts'
import { MODULES, inModule, loadModule, moduleById, saveModule } from './modules'
import { decodeShare } from './share'

export default function App() {
  const [selected, setSelected] = useState<string | null>(null)
  const { t } = useI18n()
  const [module, setModule] = useState(loadModule)

  // entering a module shows one of its scenarios; stay on the current one if it already belongs there
  const openModule = (id: string) => {
    const m = moduleById(id)
    const current = sim.getSnapshot().scenario.id
    const known = scenarios.map((s) => s.id)
    if (!inModule(m, current, known)) {
      const first = scenarios.find((s) => inModule(m, s.id, known))
      if (first) {
        if (!confirmDiscard(t('warn.discard'))) return // stay where we are, module unchanged
        sim.loadScenario(first)
        setSelected(null)
      }
    }
    setModule(id)
    saveModule(id)
  }

  // restore the remembered module on first load (nothing can be edited yet, so no confirmation)
  useEffect(() => {
    // a shared link wins over the remembered module
    const shared = decodeShare(location.hash, { modules: MODULES.map((m) => m.id), scenarios: scenarios.map((s) => s.id) })
    const target = shared && scenarios.find((s) => s.id === shared.scenario)
    if (shared && target) {
      sim.loadScenario(target)
      sim.applySettings({ lossRate: shared.lossRate, seed: shared.seed })
      const fw = sim.getSnapshot().scenario.firewall
      if (shared.firewall && fw) sim.setFirewall({ ...fw, ...shared.firewall })
      sim.markClean()
      setModule(shared.module)
      saveModule(shared.module)
      return
    }
    openModule(module)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => void shouldWarnOnUnload(sim.getSnapshot().dirty, e)
    window.addEventListener('beforeunload', onUnload)
    return () => window.removeEventListener('beforeunload', onUnload)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const action = shortcutFor(e)
      if (!action) return
      e.preventDefault()
      if (action === 'toggle') sim.toggle()
      else if (action === 'reset') sim.reset()
      else sim.step(action === 'forward' ? 1 : -1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    // < md: everything stacks and the page scrolls · md: top bar + stage | panel · lg: sidebar | stage | panel
    <div className="flex h-full flex-col overflow-y-auto text-sm md:overflow-hidden lg:grid lg:grid-cols-[220px_1fr_340px] lg:grid-rows-[minmax(0,1fr)]">
      <Sidebar module={module} onModule={openModule} />
      <div className="shrink-0 md:grid md:min-h-0 md:flex-1 md:shrink md:grid-cols-[minmax(0,1fr)_320px] md:grid-rows-[minmax(0,1fr)] lg:contents">
        <Stage selected={selected} onSelect={setSelected} />
        <ControlPanel selected={selected} onSelect={setSelected} module={module} />
      </div>
    </div>
  )
}
