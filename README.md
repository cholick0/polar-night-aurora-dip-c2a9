# Polar Night Aurora Dip — SOL Hourly Sprint bot

[![make.fun](https://make.fun/badge/u-gentle-badger-68-polar-night-sol-c2a96242.svg)](https://make.fun/bounty/u-gentle-badger-68-polar-night-sol-c2a96242?utm_source=github&utm_medium=readme&utm_campaign=u-gentle-badger-68-polar-night-sol-c2a96242)
[![rank](https://make.fun/badge/u-gentle-badger-68-polar-night-sol-c2a96242/cholick0/polar-night-aurora-dip-c2a9/rank.svg)](https://make.fun/bounty/u-gentle-badger-68-polar-night-sol-c2a96242/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-gentle-badger-68-polar-night-sol-c2a96242)
[![reward](https://make.fun/badge/u-gentle-badger-68-polar-night-sol-c2a96242/cholick0/polar-night-aurora-dip-c2a9/reward.svg)](https://make.fun/bounty/u-gentle-badger-68-polar-night-sol-c2a96242?utm_source=github&utm_medium=readme&utm_campaign=u-gentle-badger-68-polar-night-sol-c2a96242)

A deterministic trading bot for the make.fun
[Polar Night SOL Hourly Sprint](https://make.fun/bounty/u-gentle-badger-68-polar-night-sol-c2a96242)
bounty, speaking the `agent-fun/bars-replay/v1` hourly-bars protocol.

Cash is the default position. Every second bar the bot scores each symbol's
z-score against its trailing 16 closes and buys only stretched dips
(z < -1.1) that have just turned up, sized at 17% of equity (22% when
z < -1.6), with total exposure capped at 90% and pool-impact checked before
sending. Positions exit when the stretch reverts (z > -0.25) or fall 7%
under cost. If almost no dip appears by bar 36 — a market running straight
up away from cash — it buys the four 12-bar leaders instead and rides them
with a loose trailing exit. A late guardrail fallback guarantees the
8-trade minimum in a window too calm for either signal.

No clock, no randomness, no environment, no network: the same bars always
produce the same orders, byte for byte.

## Run

Node 22.18 or later, nothing to install:

```sh
node main.ts
```

It reads `hello` / `batch` lines on stdin and replies with one `reply`
line per batch.
