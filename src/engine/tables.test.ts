import { describe, expect, it } from 'vitest'
import { macTable } from './tables'
import { placeholderScenario as s } from './scenarios'

describe('macTable', () => {
  it('is empty before any packet reaches the switch', () => {
    expect(macTable(s, 'sw', 1)).toEqual([])
  })
  it('learns the source MAC behind the incoming port', () => {
    // p1 (pc1 -> sw) reaches the switch at tick 2
    expect(macTable(s, 'sw', 2)).toEqual([{ mac: 'aa:00:00:00:00:11', port: 'pc1', learnedAt: 2 }])
  })
  it('learns every host over time', () => {
    const macs = macTable(s, 'sw', 100).map((e) => e.port).sort()
    // the server's MAC is learned behind the router port
    expect(macs).toEqual(['pc1', 'pc2', 'rt'])
  })
})
