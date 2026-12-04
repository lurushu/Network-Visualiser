import { useEffect, useState } from 'react'
import { confirmDiscard } from './components/guard'
import { useI18n } from './i18n'
import Sidebar from './components/Sidebar'
import Stage from './components/Stage'
import ControlPanel from './components/ControlPanel'
import { sim } from './engine/simulation'
import { scenarios } from './engine/scenarios'
import { inModule, loadModule, moduleById, saveModule } from './modules'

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
    openModule(module)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return
      if (e.code === 'Space') {
        e.preventDefault()
        sim.toggle()
      } else if (e.key === 'r' || e.key === 'R') sim.reset()
      else if (e.key === 'ArrowRight') sim.step(1)
      else if (e.key === 'ArrowLeft') sim.step(-1)
      else return
      if (e.key !== ' ') e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="grid h-full grid-cols-[220px_1fr_340px] grid-rows-[minmax(0,1fr)] overflow-hidden text-sm">
      <Sidebar module={module} onModule={openModule} />
      <Stage selected={selected} onSelect={setSelected} />
      <ControlPanel selected={selected} onSelect={setSelected} module={module} />
    </div>
  )
}
