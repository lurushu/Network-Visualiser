import { useRef, useState } from 'react'
import { useI18n } from '../i18n'
import { useSimulation } from '../engine/useSimulation'
import { sim } from '../engine/simulation'
import { confirmDiscard } from './guard'

const btn =
  'flex-1 rounded-md border border-line bg-raised px-3 py-1.5 text-xs font-medium text-fg hover:border-[#3a3a42]'

export default function ScenarioIO() {
  const { t } = useI18n()
  const { scenario } = useSimulation()
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)

  const download = () => {
    const name = scenario.name ?? t(scenario.nameKey as never)
    const url = URL.createObjectURL(new Blob([sim.exportJson(name)], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `${scenario.id}.scenario.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  const upload = async (file: File) => {
    if (!confirmDiscard(t('warn.discard'))) return
    const r = sim.importJson(await file.text())
    setError('error' in r ? r.error : null)
  }

  return (
    <div>
      <div className="flex gap-2">
        <button className={btn} onClick={download}>{t('io.export')}</button>
        <button className={btn} onClick={() => input.current?.click()}>{t('io.import')}</button>
        <input
          ref={input}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void upload(f)
            e.target.value = ''
          }}
        />
      </div>
      {error && (
        <p className="mt-2 text-xs text-red-400">
          {t('io.invalid')} <span className="font-mono">{error}</span>
        </p>
      )}
    </div>
  )
}
