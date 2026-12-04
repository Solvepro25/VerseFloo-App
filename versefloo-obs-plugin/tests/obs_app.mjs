// SPDX-License-Identifier: GPL-2.0-or-later
// Starts, controls and closes a portable copy of OBS (Windows), for the tests that run inside it. It
// never moves the mouse, opens a browser, or touches the normal OBS install.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sleep, until } from './e2e_common.mjs';

const helper = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../scripts/obs_ui.ps1');
const STORE = 'VerseFloo for OBS Studio';
export const DOCK = 'versefloo-control-dock';

/** How many VerseFloo sign-ins Windows Credential Manager holds. */
export const savedSignIns = () => spawnSync('cmdkey', ['/list'], { encoding: 'utf8' }).stdout.split(/\r?\n/).filter((line) => line.includes(STORE)).length;

/** The plugin saves its sign-in under one fixed name, so a test must never run if one is already there. */
export function refuseIfSignedIn() {
  if (savedSignIns() === 0) return;
  console.error(`Windows Credential Manager already has "${STORE}". Sign out in OBS first, so this test cannot change it.`);
  process.exit(2);
}

/** Call it only after refuseIfSignedIn(): any sign-in here now is the test's own. */
export function deleteTestSignIn() {
  for (let attempt = 0; attempt < 3 && savedSignIns() > 0; attempt++) {
    // cmdkey wants the quotes around the name only; Node would put them around the whole argument
    const result = spawnSync('cmdkey', [`/delete:"${STORE}"`], { encoding: 'utf8', windowsVerbatimArguments: true });
    if (savedSignIns() > 0) console.error(`      cmdkey could not delete the test sign-in (exit ${result.status}): ${(result.stdout + result.stderr).trim()}`);
  }
}

export class ObsApp {
  /** `pictures` is a folder for pictures of the dock, or empty. */
  constructor({ folder, apiUrl, pictures = '', args = [], env = {} }) {
    Object.assign(this, { folder, apiUrl, pictures, args, env });
    this.exe = path.join(folder, 'bin/64bit/obs64.exe');
    this.config = path.join(folder, 'config/obs-studio');
    this.logs = path.join(this.config, 'logs');
    this.process = null;
    // a test's --collection becomes OBS's saved choice, so it is put back each time OBS closes
    this.ini = path.join(this.config, 'user.ini');
    this.savedCollection = this.collectionSetting();
  }

  /** OBS's saved scene collection choice, from user.ini. */
  collectionSetting() {
    try {
      const text = readFileSync(this.ini, 'utf8');
      return ['SceneCollection', 'SceneCollectionFile'].map((key) => [key, text.match(new RegExp(`^${key}=(.*)$`, 'm'))?.[1]]).filter(([, value]) => value !== undefined);
    } catch {
      return [];
    }
  }

  /** Puts back the scene collection choice OBS had before the test. Call it only while OBS is closed. */
  restoreCollection() {
    if (!this.savedCollection.length || !existsSync(this.ini)) return;
    let text = readFileSync(this.ini, 'utf8');
    for (const [key, value] of this.savedCollection) text = text.replace(new RegExp(`^${key}=.*$`, 'm'), `${key}=${value}`);
    writeFileSync(this.ini, text);
  }

  static isPortable(folder) {
    return process.platform === 'win32' && Boolean(folder) && existsSync(path.join(folder, 'portable_mode.txt')) && existsSync(path.join(folder, 'bin/64bit/obs64.exe'));
  }

  get name() {
    return path.basename(this.folder);
  }

  async open() {
    const startedAt = Date.now();
    this.process = spawn(this.exe, ['--portable', '--multi', '--disable-updater', '--disable-missing-files-check', ...this.args], {
      cwd: path.dirname(this.exe),
      env: { ...process.env, VERSEFLOO_API_URL: this.apiUrl, ...this.env },
      stdio: 'ignore',
    });
    const isNew = () => readdirSync(this.logs).some((f) => statSync(path.join(this.logs, f)).birthtimeMs >= startedAt - 1000);
    await until('OBS to start', () => isNew() && this.log().includes('Startup complete'), 90_000);
    await sleep(2000);
  }

  /** Closes OBS the way a user would. Returns its exit code, or null if it had to be ended by force. */
  async close() {
    if (!this.process) return 0;
    const p = this.process;
    for (let i = 0; i < 4 && p.exitCode === null; i++) {
      spawnSync('taskkill', ['/PID', String(p.pid)], { stdio: 'ignore' });
      await until('OBS to close', () => p.exitCode !== null, 10_000).catch(() => null);
    }
    const code = p.exitCode;
    if (code === null) {
      p.kill();
      await until('OBS to end', () => p.exitCode !== null || p.signalCode !== null, 10_000).catch(() => null);
    }
    this.process = null;
    this.restoreCollection();
    return code;
  }

  /** The newest OBS log. */
  log() {
    const files = readdirSync(this.logs).map((f) => path.join(this.logs, f));
    return readFileSync(files.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0], 'utf8');
  }

  /** Text in every settings file OBS wrote. Logs are checked separately. */
  settingsText(dir = this.config) {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.name !== 'logs')
      .map((e) => (e.isDirectory() ? this.settingsText(path.join(dir, e.name)) : /\.(json|ini|bak|txt)$/.test(e.name) ? readFileSync(path.join(dir, e.name), 'utf8') : ''))
      .join('\n');
  }

  /** Runs the UI helper without blocking, so other connections stay alive. */
  ui(...args) {
    return new Promise((resolve, reject) => {
      let output = '';
      let errors = '';
      const p = spawn('powershell', ['-NoProfile', '-File', helper, String(this.process.pid), ...args]);
      p.stdout.setEncoding('utf8').on('data', (d) => (output += d));
      p.stderr.setEncoding('utf8').on('data', (d) => (errors += d));
      p.on('error', reject);
      p.on('exit', (code) => (code === 0 ? resolve(output.trim()) : reject(new Error(`${args.join(' ')}: ${errors.slice(0, 300)}`))));
    });
  }

  text(control) {
    return this.ui('text', control);
  }

  shows(control, expected, ms = 20_000) {
    return until(`"${control}" to show ${expected}`, async () => ((await this.text(control)).startsWith(expected) ? true : null), ms);
  }

  async picture(name) {
    if (this.pictures) await this.ui('shot', path.join(this.pictures, `${this.name}-${name}.png`), 'VerseFloo');
  }

  async openDock() {
    if (!(await this.ui('dump', DOCK))) await this.ui('menu', 'Docks', 'VerseFloo');
  }

  /** Presses Connect Account and returns the code the dock shows. */
  async connectAccount() {
    await this.ui('click', 'connect');
    return until('the code', async () => (await this.text('userCode')).match(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/)?.[0]);
  }
}
