import { useRef, useState } from 'react'
import { useI18n } from '../i18n'
import { useSimulation } from '../engine/useSimulation'
import { sim } from '../engine/simulation'
import { eventsCsv, packetsCsv } from '../engine/export'
import { confirmDiscard } from './guard'

const btn =
  'flex-1 rounded-md border border-line bg-raised px-3 py-1.5 text-xs font-medium text-fg hover:border-[#3a3a42]'

export default function ScenarioIO() {
  const { t } = useI18n()
  const { scenario } = useSimulation()
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)

  const save = (content: string, type: string, filename: string) => {
    const url = URL.createObjectURL(new Blob([content], { type }))
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    URL.revokeObjectURL(url)
  }
  const download = () => save(sim.exportJson(scenario.name ?? t(scenario.nameKey as never)), 'application/json', `${scenario.id}.scenario.json`)
  // BOM so Excel reads the UTF-8 file (Turkish characters) correctly
  const csvFile = (content: string, suffix: string) => save('﻿' + content, 'text/csv;charset=utf-8', `${scenario.id}.${suffix}.csv`)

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
      <div className="mt-2 flex gap-2">
        <button className={btn} onClick={() => csvFile(packetsCsv(scenario), 'packets')}>{t('io.packetsCsv')}</button>
        <button className={btn} onClick={() => csvFile(eventsCsv(scenario), 'events')}>{t('io.eventsCsv')}</button>
      </div>
      {error && (
        <p className="mt-2 text-xs text-red-400">
          {t('io.invalid')} <span className="font-mono">{error}</span>
        </p>
      )}
    </div>
  )
}
