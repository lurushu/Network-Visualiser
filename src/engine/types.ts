export type NodeKind = 'host' | 'switch' | 'router' | 'server'

export type DnsType = 'A' | 'NS' | 'CNAME' | 'SOA'

/** A DNS resource record. `ttl` is in ticks. */
export interface DnsRr {
  name: string
  type: DnsType
  ttl: number
  data: string
}

export interface DnsMessage {
  /** transaction id */
  id: number
  qname: string
  qtype: 'A'
  response: boolean
  rcode: 'NOERROR' | 'NXDOMAIN'
  /** recursion desired (stub -> resolver) */
  rd: boolean
  /** authoritative answer */
  aa?: boolean
  answers: DnsRr[]
  authority: DnsRr[]
  additional: DnsRr[]
}

/** The five roles of a DNS lookup scenario. */
export interface DnsConfig {
  client: string
  resolver: string
  root: string
  tld: string
  auth: string
}

export interface TlsCert {
  subject: string
  issuer: string
  /** last valid day, YYYY-MM-DD */
  notAfter: string
}

export interface TlsRecord {
  record: 'ClientHello' | 'ServerHello' | 'Finished' | 'Alert' | 'ApplicationData'
  /** true: the body is ciphertext on the wire (AES-256-GCM) and the inspector masks it until decrypted */
  encrypted: boolean
  /** what the ciphertext decrypts to */
  plaintext?: string
  /** the certificate the server presented (inside the encrypted handshake in real TLS 1.3) */
  cert?: TlsCert
  alert?: { code: number; name: string }
}

export interface TlsConfig {
  client: string
  /** the node that answers (the real server, or an attacker standing in for it) */
  server: string
  /** the certificate authority node (draws the trust relationship; the client's trust store is local) */
  ca: string
  /** server name the client asked for (SNI) */
  sni: string
  /** the simulated current date, YYYY-MM-DD */
  today: string
  /** issuers the client trusts */
  trusted: string[]
}

export type FwAction = 'ALLOW' | 'DROP' | 'REJECT'

/** One firewall rule. `port` null = any port. Rules are checked top to bottom; the first match decides. */
export interface FwRule {
  id: string
  protocol: 'TCP' | 'UDP' | 'ANY'
  port: number | null
  action: FwAction
}

/**
 * A packet filter on `node`. Only traffic arriving from `untrusted` (a neighbour of the firewall) is
 * filtered; replies coming back the other way pass (stateful). `defaultAction` applies when no rule matches.
 */
export interface Firewall {
  node: string
  untrusted: string
  rules: FwRule[]
  defaultAction: FwAction
}

export interface Route {
  /** CIDR, e.g. 10.0.0.0/24 */
  prefix: string
  /** next-hop node id */
  via: string
}

export interface NetNode {
  id: string
  label: string
  kind: NodeKind
  x: number
  y: number
  ip?: string
  routes?: Route[]
  /** router doing NAT/PAT: the public address inside hosts are translated to */
  natIp?: string
  /** the network directly attached to this router (RIP advertises it with metric 1) */
  connected?: string
}

export interface NetLink {
  id: string
  a: string
  b: string
  /** ticks a packet needs to cross this link; falls back to the packet's hopTicks */
  latency?: number
  /** probability (0..1) that a packet is lost on this link */
  loss?: number
  /**
   * Bottleneck model (flows only): ticks the link needs to transmit one packet. Packets queue
   * behind each other, so delay grows with load.
   */
  serviceTicks?: number
  /** max packets queued or in service on a bottleneck link (default 8); more are dropped */
  queueLimit?: number
  /** the link stops carrying traffic from this tick on (RIP only: routers notice after RIP_TIMEOUT) */
  downAt?: number
}

export interface PacketHeaders {
  l2: { srcMac: string; dstMac: string; etherType: string }
  /** ttl is the value the sender put in the header; see ttl.ts for the value at each hop */
  l3: { srcIp: string; dstIp: string; protocol: string; ttl: number }
  /** seq/ack are the TCP sequence and acknowledgment numbers; absent for protocols without them */
  l4: { srcPort: number; dstPort: number; flags: string; seq?: number; ack?: number }
  payload: string
}

/** A packet travelling along `path` (node ids). Times are in ticks. */
export interface PacketSpec {
  id: string
  path: string[]
  start: number
  /** ticks needed per hop */
  hopTicks: number
  /** index in `path` of the node where the packet is lost (never forwarded further) */
  dropAtHop?: number
  /** why the packet disappears at dropAtHop; 'ttl' = TTL reached 0 (default: lost on the link) */
  dropReason?: 'ttl'
  /** extra ticks spent queueing on hop i (path[i] -> path[i+1]); decided by the flow simulator */
  hopExtra?: number[]
  /** control packets in demos that must not be hit by random link loss */
  lossExempt?: boolean
  /**
   * Marks a packet that left (`out`) or is about to enter (`in`) a NAT router already translated.
   * The router's NAT table gains a row when an `out` packet departs; `in` packets reuse it.
   */
  /** a RIP response: the routes (prefix + metric) the sender advertises */
  rip?: { routes: { prefix: string; metric: number }[] }
  /** this packet only exists if packet `dependsOn` got through (a reply to a request the firewall may block) */
  dependsOn?: string
  /** set by the firewall: id of the rule that decided this packet, or 'default' */
  fwRule?: string
  /** a DNS query or response (shown in the inspector; caches are derived from responses) */
  dns?: DnsMessage
  /** a TLS record (shown masked in the inspector when encrypted) */
  tls?: TlsRecord
  nat?: { router: string; dir: 'out' | 'in'; inside: string; outside: string }
  headers: PacketHeaders
}

/** A bulk TCP transfer simulated by flow.ts: handshake, sliding window, ACKs, retransmits. */
export interface FlowSpec {
  id: string
  src: string
  dst: string
  segments: number
  /** max unacknowledged segments in flight */
  window: number
  start: number
  /** retransmission timeout in ticks; defaults to 2.5 x path RTT */
  rto?: number
  /** 'udp' = constant-rate datagrams without ACKs, windows or retransmission (default 'tcp') */
  kind?: 'tcp' | 'udp'
  /** UDP only: ticks between datagrams */
  interval?: number
  /** Reno-style congestion control; `window` then acts as the receiver window cap */
  congestion?: boolean
  /** TCP only: after the last segment is acknowledged, close with the four-way FIN exchange */
  close?: boolean
}

export interface CwndPoint {
  tick: number
  cwnd: number
  ssthresh: number
}

/** Congestion window over time of one flow, produced by the flow simulator. */
export interface FlowTrace {
  flowId: string
  points: CwndPoint[]
}

export interface Scenario {
  /** two flows shown side by side with live metrics (ids of flows in `flows`) */
  compare?: { a: string; b: string }
  /** TLS lab configuration */
  tls?: TlsConfig
  /** which nodes play client, recursive resolver, root, TLD and authoritative server */
  dns?: DnsConfig
  /** packet filter (see Firewall) */
  firewall?: Firewall
  /** runtime only (set by the simulation, never exported): packet ids that must be lost */
  forcedDrops?: string[]
  id: string
  /** display name for imported scenarios (built-ins use nameKey) */
  name?: string
  nameKey: string
  descKey: string
  nodes: NetNode[]
  links: NetLink[]
  packets: PacketSpec[]
  flows?: FlowSpec[]
  /** derived by the simulator (never authored or exported) */
  traces?: FlowTrace[]
}

export interface SimState {
  /** current time in ticks (float while playing, integer after step/reset) */
  time: number
  playing: boolean
  speed: number
  scenario: Scenario
  duration: number
  /** seed for random link loss; same seed = same losses */
  seed: number
  /** the scenario was edited (nodes, links, packets, flows, properties) since it was loaded or exported */
  dirty: boolean
  /** extra loss probability (0..0.4) applied to every link on top of the link's own loss */
  lossRate: number
  /** ids of packets the user asked to drop ("drop next packet"); they are lost on the way */
  forcedDrops: string[]
}
