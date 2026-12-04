# Network & Packet Visualizer

[Live Demo](https://lurushu.github.io/Network-Visualiser/) · [Türkçe README](./README.tr.md)

![Preview](./docs/preview.png)

An interactive network and packet simulator for learning. Watch packets travel between nodes, inspect their L2/L3/L4 headers, and see switch, router, NAT and RIP tables fill in as time advances. Everything runs in the browser; the simulation engine is plain TypeScript with no runtime dependencies beyond React.

## Modules

| Module | What it shows |
|---|---|
| Network Overview | A LAN reaching a web server through a switch and router |
| TCP & Transport | Handshake, loss and retransmission, sliding window, congestion control, bottleneck queues, UDP, TLS 1.3 (successful, expired certificate and man-in-the-middle scenarios with a CA node, an encrypted-tunnel overlay and masked payloads you can decrypt with the session key), FIN teardown with TIME_WAIT |
| TCP vs UDP | A split view: the same 20 segments over two identical links, one TCP and one UDP, with live delivered / lost / retransmission / completion metrics; raise the loss rate to 40% and watch TCP get slower while UDP gets holes |
| DNS & ARP | ARP, DHCP (DORA), NAT/PAT, DNS, and a full web page load (DNS, TCP, TLS, HTTP) |
| DNS Resolution | A stub client, a recursive resolver and root / .com TLD / authoritative servers: cold lookups, resolver cache hits, expired TTLs, CNAME chains and NXDOMAIN; both caches count their TTLs down live, and you can type any name to resolve |
| Firewall | An editable first-match rule table (ALLOW / DROP / REJECT by protocol and port) in front of four services: allowed packets turn green, DROP vanishes silently while the client's timeout counts down, REJECT answers at once with a RST or ICMP unreachable; shadowed rules are flagged |
| Routing & ICMP | Traceroute, a routing loop ending in TTL expiry, RIP convergence and link failure |

## Features

- **One timeline.** Every packet position, table and TCP state is a pure function of the current tick, so play, pause, step, seek and rewind are always consistent. Loss is seeded: same seed, same result.
- **Packet Inspector.** Click a packet (or an event-log row) for L2/L3/L4 headers, per-hop TTL, a payload summary and a hex view.
- **Firewall rule engine.** Edit, reorder and add rules; the rule that just decided a packet lights up and counts its hits. Rules ship inside the scenario JSON.
- **TCP in detail.** Real Seq/Ack numbers, both ends' state machines, RTO countdowns, RST, TIME_WAIT, a loss-rate slider and a "drop next packet" button.
- **Live tables.** Switch MAC table, router routing table, NAT/PAT table, RIP table, bottleneck queue gauges and a congestion-window chart.
- **Topology editor.** Add hosts, switches, routers and servers, link them, edit latency, loss, service time and queue limit, then run ping or traceroute on your own network.
- **Flow builder.** Start TCP (optionally with congestion control and FIN close) or UDP flows between any two hosts and compare their statistics.
- **Import / export / share.** Scenarios (with firewall rules, loss rate and seed) as validated JSON; packets and the event log as CSV; a **Copy link** button that reopens the module, scenario, loss rate, seed and edited firewall rules from the URL hash.
- **i18n.** Full English and Turkish UI.
- **Verified.** 318 unit tests, plus Playwright runs that visit every scenario in both languages at four widths, checking console errors, horizontal overflow and axe violations.
- **Accessible and responsive.** Keyboard navigation, focus rings, axe-clean at four widths, and a layout that stacks on small screens.

## Known limits

- It is a teaching model, not a packet-accurate emulator: TLS records are simulated (no real cryptography), DNS knows one zone (`example.com`), TCP uses a fixed 20-tick TIME_WAIT and a node with several open connections shows one state label.
- Link failure (`downAt`) affects only RIP; negative DNS answers are not cached.
- Topology edits are not part of share links; export JSON for those.

## Tech

React 19, TypeScript (strict), Vite, Tailwind CSS v4. Tested with Vitest (unit) and Playwright with axe-core (end to end).

## Run locally

```bash
npm install
npm run dev       # development server
npm test          # unit tests
npm run build     # type-check and production build into dist/
npx playwright install chromium   # once
npm run e2e       # end-to-end tests against the production build
```

## Deploy

Vercel: import the repository; `vercel.json` already sets the Vite build. GitHub Pages: `.github/workflows/pages.yml` deploys on every push to `main` (enable Settings → Pages → Source: GitHub Actions).

## Project layout

```
src/engine/       simulation engine (framework-free, unit tested)
src/components/   stage, control panel, inspector and other UI
src/i18n/         EN/TR dictionaries
e2e/              Playwright tests
```

The detailed model description and known limits are in [README.tr.md](./README.tr.md) (Turkish).
