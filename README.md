# Token Radar (radar-4) — a make.fun token-radar-01 entry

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
launch_odds = clamp( category_launch_rate x (1 - 0.5 x min(age_days, 1460) / 1460), 0.01, 0.95 )
expected_value = round( implied x launch_odds )
net_per_hour = round( (expected_value - farm_gas_usd) / farm_hours )
```

In radar-4 the `implied` above is the peer value; the board's implied value is
its geometric blend with the fitted value2 value:
`implied_board = round( exp( 0.5 ln(peer_value) + 0.5 ln(fitted_value) ) )`,
and launch odds, expected value and farm economics are computed from that
blended value.

- **Peer multiple** — the median market-cap / TVL of the live-token protocols in the same
  category, read out of the same snapshot (categories with fewer than 5 live peers fall back
  to the global live median). Capped to [0.03, 1.2]. No name is ever special-cased.
- **Genuine pre-token filter** — the watchlist's own rule applied to the whole universe: no
  token on record, and not a wrapped, staked or bridged product of a token that already
  trades (bridge / liquid staking / restaking / exchange categories, wrapped-staked-staking
  names, exchange-name prefixes, version markers). 198 of the snapshot's 758 protocols are
  ranked; all 40 watchlist protocols are covered.
- **Launch odds** — the share of protocols in the same category whose token already
  trades (the global share where a category is too thin to read), decayed with age:
  a protocol that has run four years with no token on record keeps half its
  category's odds. Expected value is the implied value times those odds.
- **Blended value (radar-4)** — the implied value is the geometric mean of the
  peer-median value above and a second, fitted value from `lib/value2.ts`: an
  OLS regression of log market cap on log TVL, seven-day growth and log age,
  fit on the same live peers, with per-category residual effects shrunk by
  n/(n+8) and clamped to ±0.7. Both components (`peer_value_usd`,
  `fitted_value_usd`) ship on every row, so the blend is auditable.
- **Held-out validation** — one in five live-token protocols is set aside, the peer
  table is fit on the rest, and the held-out market caps are predicted from TVL
  alone; the dashboard reports the median absolute log error and the share within
  2x, so the peer multiple is checked, not trusted. The value2 regression is
  validated the same way (slug order, every fifth peer held out, base model
  only) and the dashboard reports both validations side by side in its
  integrity strip, alongside a client-side board-gate check.
- **Farm plans** — seven concrete steps per row, generated from the row's own category,
  chains, TVL and age: wallet setup with chain-realistic gas, a core action, a second
  different qualifying action, a weekly cadence, a hold with a TVL exit rule, a claim-safety
  step and a logging step. Every step states its cost and its time. Each row also
  carries a farm verdict: the plan's total gas and hours, and the net expected value
  per farm-hour (expected value less gas, over the plan's hours), sortable on the
  board as EV / hour.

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
