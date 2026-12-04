// SPDX-License-Identifier: GPL-2.0-or-later
// Uses the dock inside a real, portable copy of OBS (Windows) with the real VerseFloo API, and plays
// the church in a browser. Payments, email and speech are the API's mocks.
//
//   E2E_DATABASE_URL=postgresql://…/versefloo_test node tests/e2e_obs.mjs <portable OBS folder> [folder for pictures]
//
// Build the plugin and load-test it first (scripts/smoke_test_obs.py installs it). The database needs
// are the same as for tests/e2e_api.mjs.
//
// It never moves the mouse, opens a browser, or touches the normal OBS install. The plugin saves its
// sign-in in Windows Credential Manager under one fixed name, so the test refuses to start if a
// VerseFloo sign-in is already there, and deletes only the one it made.
import path from 'node:path';
import { API, apiOutput, call, check, checks, openConsole, signUpChurch, startApi, stopApi, until } from './e2e_common.mjs';
import { deleteTestSignIn, ObsApp, refuseIfSignedIn, savedSignIns } from './obs_app.mjs';

const folder = process.argv[2] ? path.resolve(process.argv[2]) : '';
const pictures = process.argv[3] ? path.resolve(process.argv[3]) : '';
const database = process.env.E2E_DATABASE_URL ?? '';
if (!ObsApp.isPortable(folder) || !/test/i.test(database)) {
  console.error('Usage (Windows): E2E_DATABASE_URL=<database with "test" in its name> node tests/e2e_obs.mjs <portable OBS folder> [folder for pictures]');
  process.exit(2);
}
refuseIfSignedIn();

const obs = new ObsApp({ folder, apiUrl: API, pictures });
const text = (control) => obs.text(control);
const shows = (control, expected, ms) => obs.shows(control, expected, ms);
const picture = (name) => obs.picture(name);
const ui = (...args) => obs.ui(...args);
let consoleSocket = null;

async function run() {
  await startApi(database);
  const church = 'Grace Chapel OBS';
  const email = await signUpChurch(church);
  const live = await openConsole();
  consoleSocket = live.socket;
  const { seen, send, showing } = live;
  send({ type: 'session.start', mode: 'auto', language: 'English', bibleCode: 'KJV', listen: false, sampleRate: 16000 });
  send({ type: 'show.scripture', reference: 'John 3:16', bibleCode: 'KJV' });
  await showing('John 3:16');

  await obs.open();
  await obs.openDock();
  await shows('signInState', 'Authentication required');
  check('OBS opened the dock, signed out', true);

  /* sign in */
  const userCode = await obs.connectAccount();
  await picture('code');
  const request = await call('GET', `/v1/obs/device-authorization/status?userCode=${userCode}`);
  const version = obs.log().match(/OBS (\d+\.\d+\.\d+)/)?.[1];
  check('the approval page shows this computer and OBS version', request.status === 'pending' && request.os === 'windows' && request.obsVersion === version, JSON.stringify(request));
  await call('POST', '/v1/obs/device-authorization/approve', { userCode });
  await shows('link', 'Connected', 30_000);
  await shows('church', church);
  await shows('scriptureReference', 'John 3:16 (KJV)');
  check('after approval the dock connected and shows the church and the verse on screen', true);
  check('the sign-in was saved in Windows Credential Manager', savedSignIns() === 1);
  check('the console knows OBS is attached', seen.some((m) => m.type === 'obs.presence' && m.clients === 1));
  await picture('connected');

  /* control the service from both sides */
  await ui('click', 'nextVerse');
  await showing('John 3:17');
  await shows('scriptureReference', 'John 3:17 (KJV)');
  check('Next Verse in the dock reached the web console', true);
  send({ type: 'show.scripture', reference: 'Genesis 1:1', bibleCode: 'KJV' });
  await shows('scriptureReference', 'Genesis 1:1 (KJV)');
  check('a verse from the web console reached the dock', true);
  await ui('set', 'reference', 'John 3:16');
  await ui('click', 'showReference');
  await shows('scriptureReference', 'John 3:16 (KJV)');
  check('a reference typed in the dock was shown', seen.filter((m) => m.type === 'now.showing').at(-1).item.reference === 'John 3:16');
  await ui('set', 'reference', 'Not a verse');
  await ui('click', 'showReference');
  const problem = await until('the problem to be explained', async () => (await text('message')) || null);
  check('a mistake is explained in the dock', /not recognised/i.test(problem), problem);
  await ui('click', 'modeManual');
  await until('the console to see manual mode', () => seen.some((m) => m.type === 'presentation.state' && m.state.mode === 'manual'));
  check('Manual mode in the dock reached the web console', true);
  await ui('click', 'searchSongs');
  const found = await until('the song search to finish', async () => {
    const message = await text('songMessage');
    if (/searching/i.test(message)) return null;
    const rows = (await ui('dump', '.songs')).split('\n').filter((line) => line.includes('ListItem'));
    return rows.length > 0 || /no songs/i.test(message) ? { message, rows: rows.length } : null;
  });
  check(`the song search reached the API (${found.rows} songs)`, found.rows > 0 || /no songs found/i.test(found.message), JSON.stringify(found));
  await picture('in-use');

  /* restart */
  check('OBS closed normally while connected', (await obs.close()) === 0);
  await obs.open();
  await shows('link', 'Connected', 30_000);
  await shows('scriptureReference', 'John 3:16 (KJV)');
  check('after a restart, OBS reopened the dock and reconnected without signing in again', (await call('GET', '/v1/obs/connections')).items.length === 1);

  await ui('click', 'clearScripture');
  await until('the console to clear', () => seen.filter((m) => m.type === 'now.showing').at(-1).item.type === 'waiting');
  await shows('scriptureReference', 'No scripture on screen');
  check('Clear in the dock cleared the web console', true);

  /* sign out */
  await ui('click', 'signOut');
  await ui('click', 'confirmSignOut');
  await shows('signInState', 'Authentication required');
  await until('the church name to be cleared', async () => (await text('church')) !== church);
  check('signing out cleared the dock', true);
  await until('the sign-in to be deleted', () => savedSignIns() === 0, 5000);
  check('signing out deleted the saved sign-in', true);
  const after = await until('the server to end the connection', async () => {
    const list = await call('GET', '/v1/obs/connections');
    return list.items.every((c) => !c.online) ? list : null;
  });
  check('signing out ended the connection on the server', after.items.length === 0, JSON.stringify(after));
  check('OBS closed normally after signing out', (await obs.close()) === 0);

  /* secrets */
  const log = obs.log();
  const saved = obs.settingsText();
  const secrets = [userCode, userCode.replace('-', ''), email, church];
  check('the OBS log has no codes, account details or content', !secrets.some((s) => log.includes(s)) && !/John 3:1|Genesis 1:1/.test(log));
  check("OBS's settings and scene files have no codes, account details or content", !secrets.some((s) => saved.includes(s)) && !/refreshToken|accessToken|John 3:1|Genesis 1:1/.test(saved));
  check('the plugin ran and unloaded cleanly', log.includes('[versefloo] Unloaded') && !/\[versefloo\].*(failed|could not)/i.test(log));
  check('the API log has no sign-in codes or tokens', !apiOutput().includes(userCode) && !apiOutput().includes(userCode.replace('-', '')) && !/Bearer [A-Za-z0-9_-]{20}/.test(apiOutput()));
  check('there was only ever one live session', new Set(seen.filter((m) => m.type === 'session.started').map((m) => m.sessionId)).size === 1);
}

let failure = null;
try {
  await run();
} catch (e) {
  failure = e;
  if (obs.process) await picture('failed').catch(() => null);
} finally {
  await obs.close();
  consoleSocket?.terminate();
  stopApi();
  deleteTestSignIn();
}
if (failure) console.error(`FAIL  ${failure.message}`);
console.log(`Saved sign-ins left: ${savedSignIns()}`);
console.log(`${checks.filter(Boolean).length} of ${checks.length} checks passed${failure ? ', then the test stopped early' : ''}`);
process.exit(!failure && checks.length > 0 && checks.every(Boolean) ? 0 : 1);
