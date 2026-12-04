import { describe, expect, it } from 'vitest'
import { csvCell, eventsCsv, packetsCsv } from './export'
import { tcpLossScenario, tracerouteScenario } from './scenarios'
import { eventsOf } from './simulation'

/** Minimal RFC 4180 parser, to check the output round-trips. */
function parse(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ } else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\r') { /* part of CRLF */ }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = '' }
    else cell += c
  }
  return rows
}

describe('csvCell', () => {
  it('quotes commas, quotes and newlines and doubles embedded quotes', () => {
    expect(csvCell('a,b')).toBe('"a,b"')
    expect(csvCell('say "hi"')).toBe('"say ""hi"""')
    expect(csvCell('two\nlines')).toBe('"two\nlines"')
    expect(csvCell('plain')).toBe('plain')
    expect(csvCell(undefined)).toBe('')
    expect(csvCell(0)).toBe('0')
  })
  it('defuses spreadsheet formulas but leaves numbers and the "-" placeholder alone', () => {
    for (const evil of ['=cmd|calc', '+1+1', '@SUM(A1)', '-HYPERLINK("x")']) expect(csvCell(evil).replace(/^"/, '')).toMatch(/^'/)
    expect(csvCell(-5)).toBe('-5')
    expect(csvCell('-')).toBe('-')
    expect(csvCell('-2.5')).toBe('-2.5')
  })
})

describe('packetsCsv / eventsCsv', () => {
  it('has one row per packet plus a header, with consistent column counts', () => {
    const rows = parse(packetsCsv(tcpLossScenario))
    expect(rows).toHaveLength(tcpLossScenario.packets.length + 1)
    expect(new Set(rows.map((r) => r.length)).size).toBe(1)
  })
  it('reports the lost SYN as dropped at the router and the others as delivered', () => {
    const rows = parse(packetsCsv(tcpLossScenario))
    const status = Object.fromEntries(rows.slice(1).map((r) => [r[0], r[3]]))
    expect(status['syn-1']).toBe('dropped at rt')
    expect(status['syn-2']).toBe('delivered')
  })
  it('names the drop reason for a TTL expiry', () => {
    const rows = parse(packetsCsv(tracerouteScenario))
    expect(rows.some((r) => r[3].includes('(ttl)'))).toBe(true)
  })
  it('payload text with commas survives a round trip intact', () => {
    const rows = parse(packetsCsv(tcpLossScenario))
    const want = tcpLossScenario.packets.map((p) => p.headers.payload)
    expect(rows.slice(1).map((r) => r[r.length - 1])).toEqual(want)
  })
  it('events csv matches the event log: same count, time order', () => {
    const rows = parse(eventsCsv(tcpLossScenario)).slice(1)
    expect(rows).toHaveLength(eventsOf(tcpLossScenario).length)
    const ticks = rows.map((r) => Number(r[0]))
    expect(ticks).toEqual([...ticks].sort((a, b) => a - b))
  })
})
