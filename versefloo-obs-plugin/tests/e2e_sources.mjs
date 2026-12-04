// SPDX-License-Identifier: GPL-2.0-or-later
// Uses the Scripture, Lyrics and Presentation sources inside a real, portable copy of OBS (Windows) with
// the real VerseFloo API, and checks the pictures OBS draws. Email and speech are the API's mocks.
//
//   E2E_DATABASE_URL=postgresql://…/versefloo_test node tests/e2e_sources.mjs <portable OBS folder> [folder for pictures]
//
// What it needs, and what it never touches, are the same as for tests/e2e_obs.mjs. OBS itself runs
// tests/obs_sources.lua, which is controlled through a temporary folder, so no network port is opened for it.
// The test uses its own scene collection and deletes it at the end. The plugin reaches the API through a
// small local proxy, so the connection can be cut the way a network drop would cut it.
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { API, call, check, checks, openConsole, signUpChurch, sleep, startApi, stopApi, until } from './e2e_common.mjs';
import { deleteTestSignIn, ObsApp, refuseIfSignedIn, savedSignIns } from './obs_app.mjs';
import { readPng } from './png.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const folder = process.argv[2] ? path.resolve(process.argv[2]) : '';
const pictures = process.argv[3] ? path.resolve(process.argv[3]) : '';
const database = process.env.E2E_DATABASE_URL ?? '';
if (!ObsApp.isPortable(folder) || !/test/i.test(database)) {
  console.error('Usage (Windows): E2E_DATABASE_URL=<database with "test" in its name> node tests/e2e_sources.mjs <portable OBS folder> [folder for pictures]');
  process.exit(2);
}
refuseIfSignedIn();

/* ───── a connection that can be cut ───── */

const PROXY_PORT = 4011;
const open = new Set();
let blocked = false;
const proxy = net.createServer((client) => {
  if (blocked) return void client.destroy();
  const server = net.connect(Number(new URL(API).port), '127.0.0.1');
  for (const [from, to] of [
    [client, server],
    [server, client],
  ]) {
    open.add(from);
    from.on('error', () => undefined);
    from.on('close', () => {
      open.delete(from);
      to.destroy();
    });
    from.pipe(to);
  }
});
const cutConnection = () => {
  blocked = true;
  for (const socket of open) socket.destroy();
};
const restoreConnection = () => (blocked = false);

/* ───── OBS, and the script running inside it ───── */

const COLLECTION = 'VerseFloo sources test';
const work = mkdtempSync(path.join(tmpdir(), 'versefloo-obs-')).replaceAll('\\', '/');
const obs = new ObsApp({ folder, apiUrl: `http://127.0.0.1:${PROXY_PORT}`, pictures, args: ['--collection', COLLECTION], env: { VERSEFLOO_TEST_DIR: work } });
const scenes = path.join(obs.config, 'basic/scenes');
const collectionFile = path.join(scenes, 'VerseFloo_sources_test.json');

function makeCollection() {
  const base = readdirSync(scenes).find((f) => f.endsWith('.json') && f !== path.basename(collectionFile));
  const json = JSON.parse(readFileSync(path.join(scenes, base), 'utf8'));
  json.name = COLLECTION;
  json.modules = { ...json.modules, 'scripts-tool': [{ path: path.join(here, 'obs_sources.lua').replaceAll('\\', '/'), settings: {} }] };
  writeFileSync(collectionFile, JSON.stringify(json));
}

// each number is higher than any from before OBS restarts
let commandNumber = 0;
async function lua(...lines) {
  const number = ++commandNumber;
  writeFileSync(`${work}/command.tmp`, [number, ...lines].join('\n') + '\n');
  await until('the command to be written', () => {
    try {
      renameSync(`${work}/command.tmp`, `${work}/command.txt`);
      return true;
    } catch {
      return false; // OBS is reading the last one
    }
  });
  const result = await until(
    `OBS to run "${lines.join(' ')}"`,
    () => {
      if (obs.process?.exitCode !== null) throw new Error(`OBS stopped during "${lines.join(' ')}" (${obs.process?.exitCode})`);
      try {
        const all = readFileSync(`${work}/result.txt`, 'utf8').split(/\r?\n/); // Lua writes Windows line endings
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
const set = (source, settings) => lua('set', source, JSON.stringify(settings));

/** A picture of one source on black, exactly as OBS draws it. */
async function shot(source, keep = '') {
  const before = new Set(readdirSync(work));
  await lua('shot', source);
  return until(`the picture of ${source}`, () => {
    for (const f of readdirSync(work)) {
      if (!f.endsWith('.png') || before.has(f)) continue;
      try {
        const picture = readPng(path.join(work, f));
        if (keep && pictures) copyFileSync(path.join(work, f), path.join(pictures, `${obs.name}-${keep}.png`));
        return picture;
      } catch {
        // still being saved
      }
    }
    return null;
  });
}
/** Takes pictures until one is right. */
const untilShot = (what, source, right, ms = 15_000) =>
  until(
    what,
    async () => {
      const picture = await shot(source);
      return right(picture) ? picture : null;
    },
    ms,
  );
const near = (pixel, expected, by = 1) => pixel.every((v, i) => Math.abs(v - expected[i]) <= by);
const leaks = () => Number(obs.log().match(/Number of memory leaks: (-?\d+)/)?.[1] ?? NaN);

/** The brightness OBS should show for an sRGB value mixed with black in linear light. */
function overBlack(value, opacity) {
  const v = value / 255;
  const linear = (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4) * opacity;
  return Math.round(255 * (linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055));
}

const BACKGROUND = [0x7a, 0x1f, 0x2b];
const SETTINGS = new Set(
  ('session offline offline_message width height fit theme lyrics_theme own_font font own_layout align line_spacing margin own_text_color text_color ' +
    'own_background background_color own_opacity background_opacity own_transition transition transition_ms show_reference show_translation show_attribution show_title show_credits').split(' '),
);

async function run() {
  await new Promise((resolve, reject) => proxy.once('error', reject).listen(PROXY_PORT, '127.0.0.1', resolve));
  await startApi(database);
  const church = 'Grace Chapel Sources';
  const email = await signUpChurch(church);
  const { socket, seen, send, showing } = await openConsole();
  consoleSocket = socket;
  send({ type: 'session.start', mode: 'manual', language: 'English', bibleCode: 'KJV', listen: false, sampleRate: 16000 });
  send({ type: 'show.scripture', reference: 'John 3:16', bibleCode: 'KJV' });
  await showing('John 3:16');

  /* the same run with no sources, to compare memory leaks */
  makeCollection();
  await obs.open();
  await lua('scene', 'Main');
  await obs.close();
  const leaksWithout = leaks();

  makeCollection();
  await obs.open();
  await lua('scene', 'Main');
  const names = { Scripture: 'versefloo_scripture', Lyrics: 'versefloo_lyrics', Presentation: 'versefloo_presentation' };
  for (const [name, id] of Object.entries(names)) await lua('add', 'Main', id, name, '{}');
  const sizes = await Promise.resolve([await lua('size', 'Scripture'), await lua('size', 'Lyrics'), await lua('size', 'Presentation')]);
  check(`all three sources were added to a scene at the canvas size (${sizes[0]})`, /^\d{3,4}x\d{3,4}$/.test(sizes[0]) && new Set(sizes).size === 1, sizes.join(' '));
  check('signed out, the sources are empty', (await shot('Scripture')).ink() === 0 && (await shot('Presentation')).ink() === 0);

  await obs.openDock();
  const userCode = await obs.connectAccount();
  await call('POST', '/v1/obs/device-authorization/approve', { userCode });
  await obs.shows('link', 'Connected', 30_000);

  /* the right item in each source */
  const john = await untilShot('the verse to appear', 'Scripture', (p) => p.ink() > 1000);
  await sleep(600);
  const johnSettled = await shot('Scripture', 'scripture');
  check('the verse appears in Scripture and Presentation, exactly the same, and not in Lyrics', john.ink() > 1000 && (await shot('Presentation')).difference(johnSettled) === 0 && (await shot('Lyrics')).ink() === 0);
  send({ type: 'control.next' });
  await showing('John 3:17');
  const next = await untilShot('the next verse', 'Scripture', (p) => p.difference(johnSettled) > 1000);
  check('a verse change in the web console updates the source without refreshing', next.ink() > 1000);

  // a new test database has no songs; a church can always use the songs it has contributed
  const findSong = async () => ((await call('GET', '/v1/songs?q=')).items ?? [])[0];
  if (!(await findSong()))
    await call('POST', '/v1/songs', { title: 'Morning Light Test', author: 'Test Writer', language: 'English', lyrics: 'Morning light is breaking\nEvery heart is waking\n\nSing to the Lord a new song\nSing to the Lord all day long', credits: 'Test Writer, public domain test text', rightsConfirmed: true });
  const song = await findSong();
  send({ type: 'show.song', songId: song.id, stanza: 0 });
  await untilShot('the lyrics', 'Lyrics', (p) => p.ink() > 1000);
  await untilShot('the scripture to go', 'Scripture', (p) => p.ink() === 0);
  await sleep(600);
  check('a song appears in Lyrics and Presentation, and Scripture becomes empty', (await shot('Lyrics', 'lyrics')).ink() > 1000 && (await shot('Presentation')).ink() > 1000);

  /* colours */
  await set('Presentation', { own_opacity: true, background_opacity: 100 });
  send({ type: 'show.scripture', reference: 'John 3:16', bibleCode: 'KJV' });
  const solid = await untilShot('the solid background', 'Presentation', (p) => near(p.pixel(3, 3), BACKGROUND));
  check('a solid background has the exact theme colour', near(solid.pixel(3, 3), BACKGROUND), solid.pixel(3, 3).join());
  await sleep(600);
  await shot('Presentation', 'presentation');
  await set('Presentation', { background_opacity: 50 });
  const expected = BACKGROUND.map((v) => overBlack(v, 0.5));
  const half = await untilShot('the half-transparent background', 'Presentation', (p) => near(p.pixel(3, 3), expected, 2)).catch(() => null);
  check(`a half-transparent background is mixed correctly, in linear light (${expected})`, Boolean(half), String((await shot('Presentation')).pixel(3, 3)));

  /* fades */
  await set('Presentation', { background_opacity: 100, own_transition: true, transition: 'fade', transition_ms: 3000 });
  await untilShot('the solid background again', 'Presentation', (p) => near(p.pixel(3, 3), BACKGROUND));
  await sleep(3500);
  const from = await shot('Presentation');
  send({ type: 'show.scripture', reference: 'Genesis 1:1', bibleCode: 'KJV' });
  await showing('Genesis 1:1');
  await sleep(900);
  const middle = await shot('Presentation', 'fade');
  await sleep(4000);
  const to = await shot('Presentation');
  check('a long fade shows a mix of both verses, then the new one', middle.difference(from) > 500 && middle.difference(to) > 500 && to.difference(from) > 500);
  const corners = [
    [3, 3],
    [middle.width - 4, 3],
    [3, middle.height - 4],
  ];
  check('the background stays solid in the middle of a fade', corners.every(([x, y]) => near(middle.pixel(x, y), BACKGROUND)), corners.map(([x, y]) => middle.pixel(x, y)).join(' | '));
  send({ type: 'control.clear' });
  const cleared = await untilShot('everything to clear', 'Presentation', (p) => p.ink() === 0);
  check('clearing removes the text and the background', near(cleared.pixel(3, 3), [0, 0, 0]));

  /* the shared appearance, saved in the web app */
  await set('Presentation', { own_transition: false, own_opacity: false });
  send({ type: 'show.scripture', reference: 'John 3:16', bibleCode: 'KJV' });
  await untilShot('the verse', 'Scripture', (p) => p.ink() > 1000);
  const settings = await call('GET', '/v1/settings/presentation');
  await call('PUT', '/v1/settings/presentation', { ...settings, appearance: { textColor: '#FF0000' } });
  const isRed = (p) => {
    for (let i = 0; i < p.data.length; i += p.channels) if (p.data[i] > 250 && p.data[i + 1] < 5 && p.data[i + 2] < 5) return true;
    return false;
  };
  check('a colour saved in the web app changes the sources straight away', Boolean(await untilShot('red text', 'Scripture', isRed)));
  await set('Lyrics', { offline: 'message', offline_message: 'We will be right back' });

  /* several scenes */
  await lua('scene', 'Second');
  await lua('add', 'Second', 'versefloo_scripture', 'Scripture 2', '{}');
  const old = await shot('Scripture');
  send({ type: 'show.scripture', reference: 'Genesis 1:1', bibleCode: 'KJV' });
  await showing('Genesis 1:1');
  await untilShot('the new verse', 'Scripture 2', (p) => p.difference(old) > 500 && p.ink() > 1000);
  await sleep(600);
  await lua('scene', 'Main');
  const back = await shot('Scripture');
  check('after switching scenes, both scenes show the newest verse', back.difference(old) > 500 && back.difference(await shot('Scripture 2')) === 0);

  /* pausing and refreshing */
  await set('Scripture 2', { session: 'none' });
  await untilShot('the paused source to empty', 'Scripture 2', (p) => p.ink() === 0);
  await set('Scripture 2', { session: 'current' });
  await untilShot('it to come back', 'Scripture 2', (p) => p.ink() > 1000);
  check('a source can be paused and turned on again', true);
  check('the Refresh button works', (await lua('refresh', 'Scripture')) === 'true' && (await untilShot('the same verse', 'Scripture', (p) => p.difference(back) === 0)).ink() > 1000);

  /* a network drop */
  const cutAt = Date.now();
  cutConnection();
  await untilShot('the old verse to disappear', 'Scripture', (p) => p.ink() === 0);
  console.log(`      old content was gone ${Date.now() - cutAt} ms after the connection dropped, including the time to take the picture`);
  check('when the connection drops, the verse disappears', true);
  check('a source can show its own message instead', (await untilShot('the message', 'Lyrics', (p) => p.ink() > 500)).ink() > 500);
  await shot('Lyrics', 'offline');
  send({ type: 'show.scripture', reference: 'John 3:16', bibleCode: 'KJV' });
  await until('the console to change', () => seen.filter((m) => m.type === 'now.showing').at(-1).item.reference === 'John 3:16');
  await sleep(3000);
  check('nothing appears while it is disconnected', (await shot('Scripture')).ink() === 0 && (await shot('Presentation')).ink() === 0);
  restoreConnection();
  const restored = await untilShot('the newest verse', 'Scripture', (p) => p.ink() > 1000, 30_000);
  await sleep(600);
  await obs.shows('scriptureReference', 'John 3:16 (KJV)');
  check('after reconnecting, the verse chosen during the drop appears', restored.ink() > 1000 && (await shot('Scripture')).difference(back) > 500);
  check('the message is gone', (await untilShot('the message to go', 'Lyrics', (p) => p.ink() === 0)).ink() === 0);

  /* many sources while verses change */
  const changes = setInterval(() => send({ type: changes.n++ % 2 ? 'control.previous' : 'control.next' }), 400);
  changes.n = 0;
  const started = Date.now();
  let deleted = 0;
  for (let i = 0; i < 30; i++) {
    deleted += Number(await lua('stress', 'Main', 10));
    await sleep(250); // long enough for OBS to draw them, and for verses to change
  }
  clearInterval(changes);
  console.log(`      ${deleted} sources were created and deleted in ${Date.now() - started} ms, during ${changes.n} verse changes`);
  send({ type: 'show.scripture', reference: 'Genesis 1:1', bibleCode: 'KJV' });
  check('all 300 sources were deleted during at least 10 verse changes, and OBS still works', deleted === 300 && changes.n >= 10 && (await untilShot('the verse', 'Scripture', (p) => p.difference(back) === 0, 20_000)).ink() > 1000, `${deleted} deleted, ${changes.n} changes`);
  await sleep(3000);
  const [average, late, total] = (await lua('frames')).split(' ').map(Number);
  console.log(`      average frame time ${average} ms; ${late} of ${total} frames were late since OBS started`);
  check('drawing one frame takes far less than the 16.7 ms that 60 frames a second allow', average < 8, `${average} ms`);

  /* restart */
  const before = await lua('settings', 'Lyrics');
  check('OBS closed normally', (await obs.close()) === 0);
  const leaksWith = leaks();
  check(`the sources added no memory leaks (${leaksWith}, and ${leaksWithout} without them)`, leaksWith <= leaksWithout);
  const collection = JSON.parse(readFileSync(collectionFile, 'utf8'));
  const saved = collection.sources.filter((s) => s.id.startsWith('versefloo_'));
  const inScenes = new Set(collection.sources.flatMap((s) => s.settings?.items ?? []).map((item) => item.name));
  const describe = saved.map((s) => `${s.name}${inScenes.has(s.name) ? '' : ' (in no scene)'}`).join(', ');
  const unknown = saved.flatMap((s) => Object.keys(s.settings)).filter((k) => !SETTINGS.has(k));
  check('the scene file has the four sources, with only display settings', saved.length === 4 && unknown.length === 0, `${saved.length} sources: ${describe}; unknown settings: ${unknown}`);
  const everything = obs.settingsText();
  const secrets = [userCode, userCode.replace('-', ''), email, church, song.title, song.author];
  check("OBS's settings and scene files have no codes, account details or content", !secrets.some((s) => s && everything.includes(s)) && !/refreshToken|accessToken|John 3:1|Genesis 1:1|begotten|created the heaven/.test(everything));

  await obs.open();
  check('settings survive a restart', (await lua('settings', 'Lyrics')) === before);
  const again = await untilShot('the verse after the restart', 'Scripture', (p) => p.ink() > 1000, 40_000);
  await sleep(600);
  check('after a restart, the sources show the current verse by themselves', again.ink() > 1000 && (await shot('Scripture')).difference(back) === 0);

  /* removed from the account */
  const list = await call('GET', '/v1/obs/connections');
  await call('DELETE', `/v1/obs/connections/${list.items[0].id}`);
  await untilShot('the verse to go', 'Scripture', (p) => p.ink() === 0);
  check('removing this OBS from the account empties the sources', (await shot('Presentation')).ink() === 0);
  await until('the sign-in to be deleted', () => savedSignIns() === 0, 5000);
  check('it also deletes the saved sign-in', true);
  check('OBS closed normally at the end', (await obs.close()) === 0);

  const log = obs.log();
  check('the OBS log has no codes, account details, content or plugin errors', !secrets.some((s) => s && log.includes(s)) && !/John 3:1|Genesis 1:1|begotten/.test(log) && !/\[versefloo\].*(failed|could not)/i.test(log));
  check('there was only ever one live session', new Set(seen.filter((m) => m.type === 'session.started').map((m) => m.sessionId)).size === 1);
}

let consoleSocket = null;
let failure = null;
try {
  await run();
} catch (e) {
  failure = e;
  if (obs.process) await obs.picture('sources-failed').catch(() => null);
} finally {
  const code = await obs.close();
  if (failure) console.error(`      OBS's exit code: ${code}`);
  consoleSocket?.terminate();
  stopApi();
  cutConnection();
  proxy.close();
  deleteTestSignIn();
  for (const file of [collectionFile, `${collectionFile}.bak`]) if (existsSync(file)) rmSync(file);
  rmSync(work, { recursive: true, force: true });
}
if (failure) console.error(`FAIL  ${failure.message}`);
console.log(`Saved sign-ins left: ${savedSignIns()}`);
console.log(`${checks.filter(Boolean).length} of ${checks.length} checks passed${failure ? ', then the test stopped early' : ''}`);
process.exit(!failure && checks.length > 0 && checks.every(Boolean) ? 0 : 1);
