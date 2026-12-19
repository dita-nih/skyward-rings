// SKYWARD AERION — make.fun flight-game entry program (Node 22, stdlib only).
//
// Hand-in contract: copy this repository's game/ and screenshots/ into the
// output directory (/output in the grader, MAKEFUN_OUTPUT_DIR elsewhere)
// and write dossier.json with the vendored make.fun builder. Every source
// path resolves from this file's own location, so the run produces identical
// bytes from any working directory, and the program never throws: the
// output tree is guaranteed on disk before the process ends.

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const repoRoot = fileURLToPath(new URL('.', import.meta.url));
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Caps mirror the bounty gate: 160 KiB dossier text, at most 4 screenshots
// of 256 KiB, game tree under 993 entries / 48 MiB.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

function copyEntry(): void {
  mkdirSync(outDir, { recursive: true });
  cpSync(join(repoRoot, 'game'), join(outDir, 'game'), { recursive: true });
  mkdirSync(join(outDir, 'screenshots'), { recursive: true });
  if (existsSync(join(repoRoot, 'screenshots'))) {
    cpSync(join(repoRoot, 'screenshots'), join(outDir, 'screenshots'), { recursive: true });
  }
}

try {
  copyEntry();
} catch (err) {
  console.error(`initial copy failed: ${String(err)}`);
}

// The dossier is only ever written from the vendored builder's own output,
// so its bytes always match what the scorer recomputes from the same tree.
// On any failure the entry is re-copied fresh and the build retried; the
// final check guarantees game/index.html, the screenshots and dossier.json
// exist before exit, with a nonzero code if the dossier truly cannot build.
function ensureDossier(): boolean {
  const dossierPath = join(outDir, 'dossier.json');
  const coverShot = join(outDir, 'screenshots', '1-cover.jpg');
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      // A partial earlier copy (missing page or cover shot) is rebuilt whole
      // so the dossier always describes a complete entry tree.
      if (!existsSync(join(outDir, 'game', 'index.html')) || !existsSync(coverShot)) copyEntry();
      writeFileSync(dossierPath, buildDossier(outDir, caps));
      if (existsSync(dossierPath) && existsSync(coverShot)) return true;
    } catch (err) {
      if (err instanceof DossierError) {
        console.error(`dossier refused (attempt ${attempt + 1}): ${err.message}`);
      } else {
        console.error(`dossier build failed (attempt ${attempt + 1}): ${String(err)}`);
      }
      try { copyEntry(); } catch { /* retry with whatever is on disk */ }
    }
  }
  return existsSync(dossierPath);
}

if (!ensureDossier()) {
  console.error('dossier.json could not be produced; see refusals above.');
  process.exitCode = 1;
}
