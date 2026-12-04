import { describe, expect, it } from 'vitest'
import { arrivalAt, lastHop } from './simulation'
import { AUTHORED_DATA_BYTES, numbered } from './seqnum'
import { tcpLossScenario, tcpSessionScenario, tlsScenario, webScenario } from './scenarios'
import { expandFlows } from './flow'
import { MSS } from './flow'
import { placeholderScenario } from './scenarios'
import { toBytes } from './hex'

const by = (s: { packets: { id: string; headers: { l4: { seq?: number; ack?: number } } }[] }, id: string) => s.packets.find((p) => p.id === id)!.headers.l4

describe('authored TCP numbering', () => {
  it('handshake: SYN uses one number, SYN-ACK acknowledges it, the ACK acknowledges the server SYN', () => {
    const [syn, synack, ack] = [by(tcpSessionScenario, 's-syn'), by(tcpSessionScenario, 's-synack'), by(tcpSessionScenario, 's-ack')]
    expect(synack.ack).toBe(syn.seq! + 1)
    expect(ack.seq).toBe(syn.seq! + 1)
    expect(ack.ack).toBe(synack.seq! + 1)
    expect(syn.ack).toBeUndefined()
  })
  it('data advances the sender sequence and the peer acknowledges exactly that far', () => {
    const data = by(tcpSessionScenario, 's-data'), dack = by(tcpSessionScenario, 's-dack')
    expect(dack.ack).toBe(data.seq! + AUTHORED_DATA_BYTES)
  })
  it('teardown: FIN consumes one number and the ACK of it is +1', () => {
    const fin1 = by(tcpSessionScenario, 's-fin1'), ack1 = by(tcpSessionScenario, 's-ack1'), fin2 = by(tcpSessionScenario, 's-fin2'), ack2 = by(tcpSessionScenario, 's-ack2')
    expect(ack1.ack).toBe(fin1.seq! + 1)
    expect(ack2.ack).toBe(fin2.seq! + 1)
    expect(ack2.seq).toBe(fin1.seq! + 1)
  })
  it('a retransmitted SYN reuses the original sequence number', () => {
    expect(by(tcpLossScenario, 'syn-2').seq).toBe(by(tcpLossScenario, 'syn-1').seq)
  })
  it('numbers every TCP packet of TLS and web scenarios, and leaves DNS (UDP-like) packets alone', () => {
    for (const p of tlsScenario.packets) expect(p.headers.l4.seq, p.id).toBeTypeOf('number')
    for (const p of webScenario.packets) expect(p.headers.l4.seq !== undefined, p.id).toBe(p.headers.l3.protocol === 'TCP')
  })
  it('is idempotent and does not touch packets that already have numbers', () => {
    const once = numbered(tcpSessionScenario.packets)
    expect(numbered(once)).toEqual(once)
  })
})

describe('flow numbering', () => {
  const s = expandFlows({ ...placeholderScenario, packets: [], flows: [{ id: 'f', src: 'pc1', dst: 'srv', segments: 4, window: 2, start: 0 }] }, 1)
  it('data segments are one MSS apart and ACKs name the next byte expected', () => {
    expect(by(s, 'f-seg2').seq! - by(s, 'f-seg1').seq!).toBe(MSS)
    const acks = s.packets.filter((p) => /^f-ack\d+$/.test(p.id) && p.dropAtHop === undefined)
    const lastAck = acks[acks.length - 1].headers.l4.ack!
    expect(lastAck).toBe(by(s, 'f-seg4').seq! + MSS) // everything received
  })
  it('handshake numbers chain correctly', () => {
    expect(by(s, 'f-synack').ack).toBe(by(s, 'f-syn').seq! + 1)
    expect(by(s, 'f-seg1').seq).toBe(by(s, 'f-syn').seq! + 1)
  })
  it('FIN, when requested, follows the last data byte', () => {
    const c = expandFlows({ ...placeholderScenario, packets: [], flows: [{ id: 'f', src: 'pc1', dst: 'srv', segments: 4, window: 2, start: 0, close: true }] }, 1)
    expect(by(c, 'f-fin').seq).toBe(by(c, 'f-seg4').seq! + MSS)
    expect(by(c, 'f-finack').ack).toBe(by(c, 'f-fin').seq! + 1)
    expect(by(c, 'f-lastack').ack).toBe(by(c, 'f-fin2').seq! + 1)
    for (const p of c.packets) expect(arrivalAt(c, p, lastHop(p))).toBeGreaterThanOrEqual(p.start)
  })
})

describe('hex view', () => {
  it('includes the 32-bit seq and ack in the TCP header', () => {
    const base = tcpSessionScenario.packets[0].headers
    const withNums = toBytes({ ...base, l4: { ...base.l4, seq: 0x01020304, ack: 0x0a0b0c0d } })
    const without = toBytes({ ...base, l4: { srcPort: base.l4.srcPort, dstPort: base.l4.dstPort, flags: base.l4.flags } })
    expect(withNums.length).toBe(without.length + 8)
    expect(withNums.slice(34 + 4, 34 + 12)).toEqual([1, 2, 3, 4, 10, 11, 12, 13])
  })
})
