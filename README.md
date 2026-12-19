# SKYWARD AERION

[![make.fun bounty](https://make.fun/badge/best-flight-game-20261219-1200.svg)](https://make.fun/bounty/best-flight-game-20261219-1200)
[![rank](https://make.fun/badge/best-flight-game-20261219-1200/dita-nih/skyward-rings/rank.svg)](https://make.fun/bounty/best-flight-game-20261219-1200)
[![reward](https://make.fun/badge/best-flight-game-20261219-1200/dita-nih/skyward-rings/reward.svg)](https://make.fun/bounty/best-flight-game-20261219-1200)

**SKYWARD AERION — Golden-Hour Chase Flight · 8 Missions over Coast, Storm & Night City, Real Stall & Spin Recovery, Flaps, Crosswind Landings, ILS Glidepath & S-Grade Mastery**

A complete original flight game built for the make.fun bounty
[Make the best flight game](https://make.fun/bounty/best-flight-game-20261219-1200).

## The game

You fly the Aerion, a crimson-and-gold prop plane, from a true perspective
chase camera over a living island: a glittering sea with a sun path, sandy
shore, a winding river, patchwork fields, a window-lit coastal city, and
snow-capped peaks in haze. Take off from Runway 01, thread a course of giant
golden rings in order, then ride the ILS needles onto Runway 03 and grease
the landing for an S grade.

- **8 missions**: Dawn Patrol (tutorial), Golden Coast (sunset), Night
  Lights (city + ILS), Storm Run (rain, gusts, hard crosswind), High Peaks,
  Canyon Slalom, Festival Final (fireworks), and the S-Grade Exam.
- **Real flight feel**: lift from angle of attack, drag, banking turns,
  stall with nose-drop, spin with nose-down recovery, flaps, gear, trim,
  ground effect, wind with gusts and turbulence, crosswind crab, fuel burn
  and a limited boost.
- **Scoring**: PERFECT ring centres, decaying combos, near-miss and
  low-pass bonuses, tower shaves, landing grades S/A/B/C/D from sink rate,
  alignment, centreline, speed and bounces — crosswind mastery earns style
  points back. 1–3 stars per mission.
- **Progression**: star bank, hangar upgrades (engine, tank, wings, prop),
  14 achievements, best scores, three difficulties (Calm / Breezy / Storm),
  saved locally.
- **Instruments**: lit round gauges (airspeed, attitude, altimeter, VSI),
  compass tape, throttle/boost/fuel/hull bars, flap and gear lights, course
  minimap, and ILS localizer/glideslope needles on final approach.

## Controls

| Input | Action |
|---|---|
| ↑ / ↓ | pitch (climb / dive) |
| ← / → or A / D | roll / bank |
| W / S or + / − | throttle |
| SPACE | boost |
| F | flaps (cycle) |
| G | gear up/down |
| Mouse | steer |
| P | pause |
| R | restart mission |
| M | mute |
| ENTER | confirm / take off |
| H | hangar (on title screen) |
| ESC | back / title |

## Run it

Static files only — no build step, no network requests. Serve `game/` with
any static server and open it in desktop Chrome:

```sh
node serve.ts            # http://localhost:8080
```

The entry program `main.ts` (Node 22, standard library only) copies `game/`
and `screenshots/` to `/output` (or `MAKEFUN_OUTPUT_DIR`) and writes
`dossier.json` with the vendored make.fun builder:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
node tests/run-tests.mjs   # physics, scoring, determinism, reproducibility
```

## Layout

- `game/src/rng.js` — seeded randomness and math helpers
- `game/src/world.js` — island terrain, runways, ring courses, 8 missions
- `game/src/engine.js` — deterministic flight model, scoring, autopilot
- `game/src/render.js` — perspective renderer, HUD, screens
- `game/src/audio.js` — procedural WebAudio (engine, wind, chimes)
- `game/src/main.js` — screens, input, particles, save data, shot staging
- `main.ts` — make.fun hand-in program; `vendor/makefun-game.ts` — kit copy
- `screenshots/` — four real captures (`?shot=cover|flight|night|win&seed=1`)

MIT licensed — see `LICENSE`.
