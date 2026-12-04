// SPDX-License-Identifier: GPL-2.0-or-later
// Drives tests/obs_sources.lua, which runs inside OBS, through files in a temporary folder (no network
// port), and takes pictures of sources exactly as OBS draws them. Shared by the in-OBS tests.
import { copyFileSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { until } from './e2e_common.mjs';
import { readPng } from './png.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const LUA = path.join(here, 'obs_sources.lua').replaceAll('\\', '/');

export class ObsScript {
  /** `work` is the folder in VERSEFLOO_TEST_DIR; `obs` is the ObsApp running the script. */
  constructor(obs, work, pictures = '') {
    Object.assign(this, { obs, work, pictures, number: 0 });
  }

  /** Runs one command inside OBS and returns its result. Numbers keep rising across OBS restarts. */
  async run(...lines) {
    const number = ++this.number;
    writeFileSync(`${this.work}/command.tmp`, [number, ...lines].join('\n') + '\n');
    await until('the command to be written', () => {
      try {
        renameSync(`${this.work}/command.tmp`, `${this.work}/command.txt`);
        return true;
      } catch {
        return false; // OBS is reading the last one
      }
    });
    const result = await until(
      `OBS to run "${lines.join(' ')}"`,
      () => {
        if (this.obs.process?.exitCode !== null) throw new Error(`OBS stopped during "${lines.join(' ')}"`);
        try {
          const all = readFileSync(`${this.work}/result.txt`, 'utf8').split(/\r?\n/); // Lua writes Windows line endings
          return Number(all[0]) === number ? all : null;
        } catch {
          return null; // it is being replaced
        }
      },
      60_000,
    );
    if (result[1] !== 'ok') throw new Error(`"${lines.join(' ')}" failed in OBS: ${result[2]}`);
    return result[2];
  }

  /** A picture of one source on black, exactly as OBS draws it. `keep` also saves it under that name. */
  async shot(source, keep = '') {
    const before = new Set(readdirSync(this.work));
    await this.run('shot', source);
    return until(`the picture of ${source}`, () => {
      for (const f of readdirSync(this.work)) {
        if (!f.endsWith('.png') || before.has(f)) continue;
        try {
          const picture = readPng(path.join(this.work, f));
          if (keep && this.pictures) copyFileSync(path.join(this.work, f), path.join(this.pictures, `${this.obs.name}-${keep}.png`));
          return picture;
        } catch {
          // still being saved
        }
      }
      return null;
    });
  }

  /** Takes pictures until one is right, and returns it. */
  untilShot(what, source, right, ms = 15_000) {
    return until(
      what,
      async () => {
        const picture = await this.shot(source);
        return right(picture) ? picture : null;
      },
      ms,
    );
  }
}

/** Copies the portable OBS's first scene collection as `name`, with the in-OBS script added. */
export function testCollection(scenes, name) {
  const base = readdirSync(scenes).find((f) => f.endsWith('.json') && !f.startsWith('VerseFloo_'));
  const json = JSON.parse(readFileSync(path.join(scenes, base), 'utf8'));
  json.name = name;
  json.modules = { ...json.modules, 'scripts-tool': [{ path: LUA, settings: {} }] };
  return json;
}
