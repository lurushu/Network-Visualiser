import { useEffect, useState } from 'react'
import Sidebar from './components/Sidebar'
import Stage from './components/Stage'
import ControlPanel from './components/ControlPanel'
import { sim } from './engine/simulation'

export default function App() {
  const [selected, setSelected] = useState<string | null>(null)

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
    <div className="grid h-full grid-cols-[220px_1fr_340px] text-sm">
      <Sidebar />
      <Stage selected={selected} onSelect={setSelected} />
      <ControlPanel selected={selected} onSelect={setSelected} />
    </div>
  )
}
