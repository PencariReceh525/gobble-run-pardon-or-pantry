// Gobble Run: Pardon or Pantry — a turkey escape game for make.fun's
// turkey-run-game-01 bounty (Node 22, standard library only).
//
// The playable game lives in game/ as plain static files: game/index.html
// plus its ES modules under game/src/. Nothing is built and nothing is
// fetched over the network when it plays.
//
// This program is the hand-in step. It mirrors game/ and screenshots/
// into the output directory and writes dossier.json there with
// buildDossier from the vendored make.fun library, exactly the summary
// the judge rebuilds and compares. Locally, MAKEFUN_OUTPUT_DIR names
// the output directory; in the grader it defaults to /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
// Serve the game itself with any static file server rooted at game/.

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

const rootDir = fileURLToPath(new URL('.', import.meta.url));
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(outputDir, { recursive: true });
cpSync(join(rootDir, 'game'), join(outputDir, 'game'), { recursive: true });

const shotsDir = join(rootDir, 'screenshots');
const outShotsDir = join(outputDir, 'screenshots');
mkdirSync(outShotsDir, { recursive: true });
if (existsSync(shotsDir)) {
  cpSync(shotsDir, outShotsDir, { recursive: true });
}

// Caps come from the competition's gate: at most 4 screenshots of at
// most 256 KiB each, at most 993 entries / 48 MiB under game/, and no
// game path longer than 1000 bytes. text_max_bytes shapes the dossier
// text the judge reads.
const dossier = buildDossier(outputDir, {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
});
writeFileSync(join(outputDir, 'dossier.json'), dossier);
