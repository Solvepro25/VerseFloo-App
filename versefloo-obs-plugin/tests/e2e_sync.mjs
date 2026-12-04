// SPDX-License-Identifier: GPL-2.0-or-later
// The addendum's required synchronisation scenarios between the web console and the real plugin inside
// a portable copy of OBS (Windows), with the real VerseFloo API:
//
//   1. the console's speech detects scripture > OBS updates
//   2. Next Verse in the OBS dock > the console updates
//   3. a translation change in either > both update
//   4. AI song detection > the OBS Lyrics source
//   5. a song picked in the OBS dock > the console updates
//   6. reconnecting after a network drop restores the latest state: tests/e2e_sources.mjs
//   7. Presentation sources in two scenes stay identical, with one session and one OBS client
//
//   E2E_DATABASE_URL=postgresql://…/versefloo_test node tests/e2e_sync.mjs <portable OBS folder> [folder for pictures]
//
// The database needs versefloo-api/tests/e2e-seed.ts (KJV and WEB verses, an approved hymn). Speech is
// the API's mock, which says the next line of a script after every five audio frames, so the console
// sends silence and the script decides what is "heard". The church is moved to the Growth plan, as a
// payment would, so it may use WEB.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { API, call, check, checks, openConsole, signUpChurch, sleep, startApi, stopApi, until } from './e2e_common.mjs';
import { deleteTestSignIn, ObsApp, refuseIfSignedIn, savedSignIns } from './obs_app.mjs';
import { ObsScript, testCollection } from './obs_script.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const apiDir = path.resolve(here, '../../versefloo-api');
const folder = process.argv[2] ? path.resolve(process.argv[2]) : '';
const pictures = process.argv[3] ? path.resolve(process.argv[3]) : '';
const database = process.env.E2E_DATABASE_URL ?? '';
if (!ObsApp.isPortable(folder) || !/test/i.test(database)) {
  console.error('Usage (Windows): E2E_DATABASE_URL=<database with "test" in its name> node tests/e2e_sync.mjs <portable OBS folder> [folder for pictures]');
  process.exit(2);
}
refuseIfSignedIn();

const SONG = 'Amazing Grace (E2E)';
const SCRIPT = ['Let us read John 3:16 together', 'amazing grace how sweet the sound that saved a wretch like me'];
const COLLECTION = 'VerseFloo sync test';
const work = mkdtempSync(path.join(tmpdir(), 'versefloo-obs-')).replaceAll('\\', '/');
const obs = new ObsApp({ folder, apiUrl: API, pictures, args: ['--collection', COLLECTION], env: { VERSEFLOO_TEST_DIR: work } });
const script = new ObsScript(obs, work, pictures);
const collectionFile = path.join(obs.config, 'basic/scenes', 'VerseFloo_sync_test.json');

async function run() {
  await startApi(database, { STT_MOCK_SCRIPT: SCRIPT.join('|') });
  const church = 'Grace Chapel Sync';
  const email = await signUpChurch(church);
  const plan = spawnSync(process.execPath, [path.join(apiDir, 'node_modules/tsx/dist/cli.mjs'), 'tests/e2e-plan.ts', email, 'GROWTH'], { cwd: apiDir, env: { ...process.env, DATABASE_URL: database }, encoding: 'utf8' });
  if (plan.status !== 0) throw new Error(`could not change the plan: ${plan.stderr.slice(-400)}`);
  const hymn = ((await call('GET', `/v1/songs?q=${encodeURIComponent('Amazing Grace')}`)).items ?? []).find((s) => s.title === SONG);
  if (!hymn) throw new Error(`the test database has no "${SONG}": run versefloo-api/tests/e2e-seed.ts against it first`);
  await call('POST', `/v1/songs/${hymn.id}/add`); // song detection looks in the church's own set

  const { socket, seen, send } = await openConsole();
  consoleSocket = socket;
  send({ type: 'session.start', mode: 'auto', language: 'English', bibleCode: 'KJV', listen: true, sampleRate: 16000 });
  await until('the session to start', () => seen.find((m) => m.type === 'session.started'));
  const showingNow = () => seen.filter((m) => m.type === 'now.showing').at(-1)?.item;
  const latestState = () => seen.filter((m) => m.type === 'presentation.state').at(-1)?.state;
  const silence = Buffer.alloc(3200).toString('base64');
  const speak = () => {
    for (let i = 0; i < 5; i++) send({ type: 'audio.chunk', data: silence }); // the mock "hears" one script line
  };

  writeFileSync(collectionFile, JSON.stringify(testCollection(path.dirname(collectionFile), COLLECTION)));
  await obs.open();
  await script.run('scene', 'Second');
  await script.run('add', 'Second', 'versefloo_presentation', 'Presentation B', '{}');
  await script.run('scene', 'Main');
  await script.run('add', 'Main', 'versefloo_presentation', 'Presentation A', '{}');
  await script.run('add', 'Main', 'versefloo_lyrics', 'Lyrics', '{}');
  await obs.openDock();
  const userCode = await obs.connectAccount();
  await call('POST', '/v1/obs/device-authorization/approve', { userCode });
  await obs.shows('link', 'Connected', 30_000);
  await obs.shows('sessionState', 'Live', 30_000);

  /* 7: three sources, one OBS client, one session */
  const presence = await until('the console to see OBS', () => seen.filter((m) => m.type === 'obs.presence').at(-1)?.clients, 20_000);
  check('7. three sources in two scenes attach as one OBS client, not three', presence === 1, `${presence} clients`);

  /* 1: the console's speech detects scripture */
  speak();
  await until('the console to show John 3:16', () => showingNow()?.reference === 'John 3:16', 20_000);
  await obs.shows('currentItem', 'John 3:16');
  const john = await script.untilShot('the verse in OBS', 'Presentation A', (p) => p.ink() > 1000);
  check('1. scripture heard by the console appears in the OBS dock and source without refreshing', john.ink() > 1000);

  /* 7: the same picture in both scenes */
  await sleep(800); // let the cross-fade finish
  const a = await script.shot('Presentation A', 'sync-a');
  await script.run('scene', 'Second');
  const b = await script.untilShot('the second scene to settle', 'Presentation B', (p) => p.difference(a) === 0, 10_000).catch(() => null);
  check('7. the Presentation sources in two scenes show exactly the same picture', b !== null && b.difference(a) === 0);

  /* 2: Next Verse in OBS */
  await obs.ui('click', 'nextVerse');
  await until('the console to show John 3:17', () => showingNow()?.reference === 'John 3:17', 15_000);
  const next = await script.untilShot('the next verse in the scene being shown', 'Presentation B', (p) => p.difference(b ?? a) > 1000);
  check('2. Next Verse in the OBS dock moves the console on, and the source in the scene being shown follows', next.ink() > 1000);

  /* 3: translation, console > OBS */
  send({ type: 'version.change', bibleCode: 'WEB' });
  await until('the console to show WEB', () => showingNow()?.version === 'WEB', 15_000);
  await obs.shows('scriptureReference', 'John 3:17 (WEB)');
  check('3. a translation change in the console reaches the OBS dock', true);
  const web = await script.untilShot('the WEB text in OBS', 'Presentation B', (p) => p.difference(next) > 1000);
  check('3. and the OBS source shows the new translation', web.ink() > 1000);

  /* 3: translation, OBS > console */
  // Windows UI Automation can select an item in a Qt drop-down's list, but Qt then does not report it
  // as the user's choice (QComboBox::activated), so the dock cannot be driven this way. If that ever
  // works, it is checked here; otherwise this direction is covered by test_dock.cpp (choosing in the
  // drop-down sends presentation.version.change) and by the API's scenario 3 test.
  const chosen = await obs.ui('select', 'translation', '(KJV)').catch((e) => e.message);
  const back = await until('the console to show KJV', () => showingNow()?.version === 'KJV' && latestState()?.bibleCode === 'KJV', 8_000).catch(() => false);
  if (back) check('3. a translation chosen in the OBS dock reaches the console', true, chosen);
  else console.log('NOTE  3. choosing a translation in the dock could not be done through UI Automation; covered by test_dock.cpp and the API instead');

  /* 4: AI song detection */
  await script.run('scene', 'Main');
  speak();
  await until('the console to show the hymn', () => showingNow()?.song === SONG, 20_000);
  await obs.shows('songTitle', SONG);
  const lyrics = await script.untilShot('the lyrics in OBS', 'Lyrics', (p) => p.ink() > 1000);
  check('4. a song detected by speech appears in the OBS dock and the Lyrics source', lyrics.ink() > 1000);
  await sleep(800);
  await script.shot('Lyrics', 'sync-lyrics');

  /* 5: a song picked in OBS */
  send({ type: 'show.scripture', reference: 'John 3:16', bibleCode: 'KJV' });
  await until('the console to show scripture again', () => showingNow()?.reference === 'John 3:16', 15_000);
  await script.untilShot('the lyrics to clear', 'Lyrics', (p) => p.ink() === 0);
  await obs.ui('set', 'songSearch', 'Amazing');
  await obs.ui('click', 'searchSongs');
  const picked = await until('the song to be found and chosen', () => obs.ui('select', 'songs', SONG).catch(() => null), 15_000);
  await obs.ui('click', 'showSelectedSong');
  const fromObs = await until('the console to show the song picked in OBS', () => seen.find((m) => m.type === 'now.showing' && m.item.song === SONG && m.trigger === 'MANUAL'), 15_000).catch(() => null);
  check('5. a song picked in the OBS dock appears in the console', Boolean(fromObs), picked ?? '');
  await obs.ui('click', 'nextStanza.button');
  await until('the console to show the next stanza', () => showingNow()?.stanzaLabel === 'Verse 2', 15_000);
  check("5. the dock's Next Stanza moves the console on", true);
  await script.untilShot('the next stanza in OBS', 'Lyrics', (p) => p.ink() > 1000);

  /* the whole run */
  check('only one live session was ever started', new Set(seen.filter((m) => m.type === 'session.started').map((m) => m.sessionId)).size === 1);
  const [average] = (await script.run('frames')).split(' ').map(Number);
  check('OBS stayed fast throughout', average < 8, `${average} ms`);
  check('OBS closed normally', (await obs.close()) === 0);
  const log = obs.log();
  check('the OBS log has no codes, account details, content or plugin errors',
    !log.includes(userCode) && !log.includes(email) && !log.includes(church) && !/John 3:1|amazing grace|begotten/i.test(log) && !/\[versefloo\].*(error|failed|could not)/i.test(log));
}

let consoleSocket = null;
let failure = null;
try {
  await run();
} catch (e) {
  failure = e;
  if (obs.process) await obs.picture('sync-failed').catch(() => null);
} finally {
  const code = await obs.close();
  if (failure) console.error(`      OBS's exit code: ${code}`);
  consoleSocket?.terminate();
  stopApi();
  deleteTestSignIn();
  for (const file of [collectionFile, `${collectionFile}.bak`]) if (existsSync(file)) rmSync(file);
  rmSync(work, { recursive: true, force: true });
}
if (failure) console.error(`FAIL  ${failure.message}`);
console.log(`Saved sign-ins left: ${savedSignIns()}`);
console.log(`${checks.filter(Boolean).length} of ${checks.length} checks passed${failure ? ', then the test stopped early' : ''}`);
process.exit(!failure && checks.length > 0 && checks.every(Boolean) ? 0 : 1);
