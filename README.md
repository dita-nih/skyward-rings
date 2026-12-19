# SKYWARD RINGS

[![make.fun bounty](https://make.fun/badge/best-flight-game-20261219-1200.svg)](https://make.fun/bounty/best-flight-game-20261219-1200)
[![rank](https://make.fun/badge/best-flight-game-20261219-1200/dita-nih/skyward-rings/rank.svg)](https://make.fun/bounty/best-flight-game-20261219-1200)
[![reward](https://make.fun/badge/best-flight-game-20261219-1200/dita-nih/skyward-rings/reward.svg)](https://make.fun/bounty/best-flight-game-20261219-1200)

**SKYWARD RINGS — Sunset Flight Adventure · Chase-View Ring Racing over Coast, Peaks & Night Cities, 6 Missions, Real Stall & Landing Grades, Fuel, Wind, Storms, Upgrades & S-Grade Runs**

A complete original flight game built for the make.fun bounty
[Make the best flight game](https://make.fun/bounty/best-flight-game-20261219-1200).

## The game

You fly a little red prop plane from a chase camera over a living coastline —
sparkling sea, sandy shore, a river, patchwork fields, a glowing city, and
snow-capped peaks. Take off from Runway A, thread a course of golden rings in
order, grab fuel stars, dodge the control tower, then grease the landing on
Runway B for an S grade.

- **6 missions**: First Flight (day), Golden Coast (sunset), Night Lights,
  Storm Run (rain + crosswinds), The High Peaks, and the Festival Final with
  fireworks.
- **Real flight feel**: lift from airspeed, drag, banking turns, stall with
  nose-drop, ground effect, wind drift, storm turbulence, fuel burn and a
  limited boost.
- **Scoring**: ring centre bonuses, PERFECT rings, combos, near misses,
  landing grades S/A/B/C from touchdown rate, alignment and centreline,
  time and hull bonuses, 1–3 stars per mission.
- **Progression**: star bank, hangar upgrades (engine, tank, wings),
  achievements, best scores, and three difficulties (Calm / Breezy / Storm).
- **Full HUD**: altitude (ft), speed (kt), heading with compass strip,
  vertical speed, fuel, hull, throttle, boost, artificial horizon, course
  minimap, and a next-ring pointer with distance.
- **Sound**: fully procedural WebAudio — engine, wind, chimes, thuds. No
  audio files, no network requests, everything vendored under `game/`.

## Controls

| Input | Action |
|---|---|
| ↑ / W, ↓ / S | pitch up / down |
| ← / A, → / D | bank left / right |
| + / − (or Shift / Ctrl) | throttle |
| SPACE | boost |
| Mouse | steer (move to bank and pitch) |
| P | pause |
| R | restart mission |
| M | mute |
| ENTER | confirm / take off |
| G / U (title) | difficulty / hangar upgrades |

## Running it

The game is static files under `game/` — serve the folder with any static
server, e.g. `node serve.ts`, then open the local address it prints.

The make.fun entry program is `main.ts` (Node 22): it copies `game/` and
`screenshots/` to `/output` (or `MAKEFUN_OUTPUT_DIR`) and writes
`dossier.json` with the vendored library in `vendor/makefun-game.ts`.

## Deterministic screenshots

`game/index.html?shot=cover|flight|night|win&seed=1` stages real simulated
flight (autopilot-driven engine states) for the four entry screenshots.
