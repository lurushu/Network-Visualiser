import { useSyncExternalStore } from 'react'
import { sim } from './simulation'

export const useSimulation = () => useSyncExternalStore(sim.subscribe, sim.getSnapshot)
