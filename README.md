# Token Radar (radar-2) — a make.fun token-radar-01 entry

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/kajeenonchalant/makefun-token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/kajeenonchalant/makefun-token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)


A token launch radar: a Node 22 program (`main.ts`, standard library only) that reads the
sealed DefiLlama snapshot, prices every genuine pre-token protocol like the live peers in its
own category, and writes a ranked board plus a static, no-network dashboard.

## The model

```
implied = round( tvl_usd x peer_multiple(category)
                 x (1 + clamp(change_7d, -50, 100) / 100 x 0.6)
                 x (0.55 + min(age_days, 1460) / 1460 x 0.55)
                 x (1 + min(chains - 1, 7) x 0.02) )
```

- **Peer multiple** — the median market-cap / TVL of the live-token protocols in the same
  category, read out of the same snapshot (categories with fewer than 5 live peers fall back
  to the global live median). Capped to [0.03, 1.2]. No name is ever special-cased.
- **Genuine pre-token filter** — the watchlist's own rule applied to the whole universe: no
  token on record, and not a wrapped, staked or bridged product of a token that already
  trades (bridge / liquid staking / restaking / exchange categories, wrapped-staked-staking
  names, exchange-name prefixes, version markers). 198 of the snapshot's 758 protocols are
  ranked; all 40 watchlist protocols are covered.
- **Farm plans** — seven concrete steps per row, generated from the row's own category,
  chains, TVL and age: wallet setup with chain-realistic gas, a core action, a second
  different qualifying action, a weekly cadence, a hold with a TVL exit rule, a claim-safety
  step and a logging step. Every step states its cost and its time.

## Run it

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to>/snapshot.json
```

Writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` to the output
directory. Two runs write identical bytes.

## Layout

- `main.ts` — the entrypoint
- `lib/model.ts` — the model, the farm plans and the board checks
- `vendor/makefun-board.ts` — make.fun's dossier library, byte for byte as shipped in the kit
- `dashboard/` — the static page (board, filters, detail drawer, model panel)
- `screenshots/` — the board, a detail view and a filtered view, rendered from the page itself

## Run it

```sh
node main.ts
```

This reads the sealed snapshot and writes the ranked board (`board.json`), the dashboard data, and the dossier; the dashboard itself is the static site in `dashboard/`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=w2n3ja7k&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
