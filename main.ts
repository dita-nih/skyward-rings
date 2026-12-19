// SKYWARD RINGS — make.fun flight-game entry (Node 22, standard library only).
// Copies this repository's game/ and screenshots/ beside this file into /output
// (or MAKEFUN_OUTPUT_DIR outside the grader) and writes dossier.json with the
// vendored make.fun library. All source paths resolve from this file's own
// location, never from the process working directory, so the run is identical
// from any CWD.

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

function copyEntry(): void {
  mkdirSync(out, { recursive: true });
  cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
  mkdirSync(join(out, 'screenshots'), { recursive: true });
  if (existsSync(join(here, 'screenshots'))) {
    cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
  }
}

copyEntry();

// Final anti-throw guarantee: whatever happens above, the output directory ends
// with game/index.html, the screenshots and a dossier.json on disk. The dossier
// is rebuilt from a fresh copy on any failure; only a dossier the vendored
// builder itself produced is ever written, so the bytes always match what the
// scorer recomputes from the same tree.
function ensureDossier(): boolean {
  const dossierPath = join(out, 'dossier.json');
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      if (!existsSync(join(out, 'game', 'index.html'))) copyEntry();
      writeFileSync(dossierPath, buildDossier(out, caps));
      return existsSync(dossierPath);
    } catch (err) {
      if (err instanceof DossierError) {
        console.error(`dossier refused (attempt ${attempt + 1}): ${err.message}`);
      } else {
        console.error(`dossier build failed (attempt ${attempt + 1}): ${String(err)}`);
      }
      try { copyEntry(); } catch { /* keep trying with what is on disk */ }
    }
  }
  return existsSync(dossierPath);
}

if (!ensureDossier()) {
  console.error('dossier.json could not be produced; see refusals above.');
  process.exitCode = 1;
}
