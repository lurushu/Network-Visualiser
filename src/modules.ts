import type { Key } from './i18n/dict'

export interface Module {
  id: string
  labelKey: Key
  /** scenarios shown in this module; undefined = every scenario */
  scenarioIds?: string[]
}

/** Sidebar sections. Each one is a themed slice of the scenario library. */
export const MODULES: Module[] = [
  { id: 'overview', labelKey: 'module.overview' },
  {
    id: 'tcp',
    labelKey: 'module.tcp',
    scenarioIds: ['tcp-loss', 'tcp-session', 'lossy', 'window', 'congestion', 'bottleneck', 'shared', 'udp', 'wan'],
  },
  { id: 'dns', labelKey: 'module.dns', scenarioIds: ['arp', 'dns'] },
  { id: 'routing', labelKey: 'module.routing', scenarioIds: ['placeholder', 'traceroute', 'ttl-loop'] },
]

export const moduleById = (id: string) => MODULES.find((m) => m.id === id) ?? MODULES[0]

/** Whether `scenarioId` belongs to module `m`. Imported/unknown scenarios are visible everywhere. */
export const inModule = (m: Module, scenarioId: string, known: string[]) =>
  !m.scenarioIds || m.scenarioIds.includes(scenarioId) || !known.includes(scenarioId)
