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
    scenarioIds: ['tcp-loss', 'tcp-session', 'tcp-synack-loss', 'tcp-rst', 'tls', 'tls-expired', 'tls-mitm', 'lossy', 'window', 'congestion', 'bottleneck', 'shared', 'udp', 'wan'],
  },
  { id: 'compare', labelKey: 'module.compare', scenarioIds: ['split'] },
  { id: 'dns', labelKey: 'module.dns', scenarioIds: ['arp', 'dhcp', 'nat', 'dns', 'web'] },
  { id: 'dnsres', labelKey: 'module.dnsres', scenarioIds: ['dns-cold', 'dns-cache', 'dns-ttl', 'dns-nx'] },
  { id: 'firewall', labelKey: 'module.firewall', scenarioIds: ['fw-default-deny', 'fw-campus', 'fw-order'] },
  { id: 'routing', labelKey: 'module.routing', scenarioIds: ['placeholder', 'traceroute', 'ttl-loop', 'rip'] },
]

export const moduleById = (id: string) => MODULES.find((m) => m.id === id) ?? MODULES[0]

/** Whether `scenarioId` belongs to module `m`. Imported/unknown scenarios are visible everywhere. */
export const inModule = (m: Module, scenarioId: string, known: string[]) =>
  !m.scenarioIds || m.scenarioIds.includes(scenarioId) || !known.includes(scenarioId)

const KEY = 'module'
type Store = Pick<Storage, 'getItem' | 'setItem'>
const defaultStore = (): Store | undefined => (typeof localStorage === 'undefined' ? undefined : localStorage)

/** The module remembered from the last visit; anything unknown or unreadable falls back to Overview. */
export function loadModule(store: Store | undefined = defaultStore()): string {
  try {
    const id = store?.getItem(KEY)
    return MODULES.some((m) => m.id === id) ? (id as string) : MODULES[0].id
  } catch {
    return MODULES[0].id
  }
}

export function saveModule(id: string, store: Store | undefined = defaultStore()) {
  try {
    store?.setItem(KEY, id)
  } catch {
    /* private mode / quota: remembering the module is a convenience, never an error */
  }
}
