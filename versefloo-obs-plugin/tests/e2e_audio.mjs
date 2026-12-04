// SPDX-License-Identifier: GPL-2.0-or-later
// Listening from inside a real, portable copy of OBS (Windows) with the real VerseFloo API. A Media
// Source plays a tone in a scene, the dock's chosen audio source is that Media Source, and Start
// Listening makes this OBS the session's audio source.
//
//   E2E_DATABASE_URL=postgresql://…/versefloo_test node tests/e2e_audio.mjs <portable OBS folder> [folder for pictures]
//
// Speech is the API's mock: it never recognises real audio, but says the next line of a script after
// every five audio frames it receives. So a verse appearing in the web console proves that frames
// captured in OBS reached the speech pipeline as the session's audio publisher. The tone itself is not
// checked here: its conversion is covered by the unit tests in test_audio.cpp.
//
// The test uses its own scene collection and deletes it at the end, never touches the normal OBS
// install, and refuses to run if OBS already has a saved VerseFloo sign-in.
import { mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { API, call, check, checks, openConsole, signUpChurch, sleep, startApi, stopApi, until, apiOutput } from './e2e_common.mjs';
import { deleteTestSignIn, ObsApp, refuseIfSignedIn, savedSignIns } from './obs_app.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const folder = process.argv[2] ? path.resolve(process.argv[2]) : '';
const pictures = process.argv[3] ? path.resolve(process.argv[3]) : '';
const database = process.env.E2E_DATABASE_URL ?? '';
if (!ObsApp.isPortable(folder) || !/test/i.test(database)) {
  console.error('Usage (Windows): E2E_DATABASE_URL=<database with "test" in its name> node tests/e2e_audio.mjs <portable OBS folder> [folder for pictures]');
  process.exit(2);
}
refuseIfSignedIn();

const SCRIPT = ['Let us read John 3:16 together', 'Now turn to Romans 8:28', 'And Psalms 23:1'];
const COLLECTION = 'VerseFloo audio test';
const TONE = 'VerseFloo test tone';
const toneId = randomUUID();
const work = mkdtempSync(path.join(tmpdir(), 'versefloo-obs-')).replaceAll('\\', '/');
const obs = new ObsApp({ folder, apiUrl: API, pictures, args: ['--collection', COLLECTION], env: { VERSEFLOO_TEST_DIR: work } });
const scenes = path.join(obs.config, 'basic/scenes');
const collectionFile = path.join(scenes, 'VerseFloo_audio_test.json');
const toneFile = `${work}/tone.wav`;
let sceneName = '';

/** Ten seconds of a 440 Hz tone, 48 kHz stereo 16-bit, which the Media Source loops. */
function writeTone() {
  const rate = 48000;
  const frames = rate * 10;
  const data = Buffer.alloc(frames * 4);
  for (let i = 0; i < frames; i++) {
    const v = Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 8000);
    data.writeInt16LE(v, i * 4);
    data.writeInt16LE(v, i * 4 + 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  writeFileSync(toneFile, Buffer.concat([header, data]));
}

/**
 * The test's scene collection: the in-OBS test script, a looping tone in the first scene, and the tone
 * chosen in the dock. OBS discards a source that no scene uses as soon as it loads, so the tone must be
 * in a scene, and a Media Source plays only while its scene is shown.
 */
function makeCollection() {
  const base = readdirSync(scenes).find((f) => f.endsWith('.json') && f !== path.basename(collectionFile) && !f.startsWith('VerseFloo_'));
  const json = JSON.parse(readFileSync(path.join(scenes, base), 'utf8'));
  json.name = COLLECTION;
  json.sources = [
    ...(json.sources ?? []),
    { id: 'ffmpeg_source', versioned_id: 'ffmpeg_source', name: TONE, uuid: toneId, settings: { local_file: toneFile, is_local_file: true, looping: true, restart_on_activate: false } },
  ];
  const scene = json.sources.find((s) => s.id === 'scene');
  if (!scene) throw new Error(`${base} has no scene to put the tone in`);
  sceneName = scene.name;
  scene.settings.items = [
    ...(scene.settings.items ?? []),
    { name: TONE, source_uuid: toneId, id: 1000, visible: true, locked: false, rot: 0, align: 5, pos: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, bounds_type: 0 },
  ];
  scene.settings.id_counter = Math.max(scene.settings.id_counter ?? 0, 1000);
  json.current_scene = json.current_program_scene = scene.name;
  json.modules = {
    ...json.modules,
    'scripts-tool': [{ path: path.join(here, 'obs_sources.lua').replaceAll('\\', '/'), settings: {} }],
    versefloo: { audio_source: toneId },
  };
  writeFileSync(collectionFile, JSON.stringify(json));
}

let commandNumber = 0;
async function lua(...lines) {
  const number = ++commandNumber;
  writeFileSync(`${work}/command.tmp`, [number, ...lines].join('\n') + '\n');
  await until('the command to be written', () => {
    try {
      renameSync(`${work}/command.tmp`, `${work}/command.txt`);
      return true;
    } catch {
      return false;
    }
  });
  const result = await until(`OBS to run "${lines.join(' ')}"`, () => {
    if (obs.process?.exitCode !== null) throw new Error(`OBS stopped during "${lines.join(' ')}"`);
    try {
      const all = readFileSync(`${work}/result.txt`, 'utf8').split(/\r?\n/);
      return Number(all[0]) === number ? all : null;
    } catch {
      return null;
    }
  }, 60_000);
  if (result[1] !== 'ok') throw new Error(`"${lines.join(' ')}" failed in OBS: ${result[2]}`);
  return result[2];
}

/**
 * Each time the plugin listened, from OBS's log: seconds between its "Listening to" and "Stopped
 * listening" lines, and the frames sent, not sent and dropped during that time (the log's counts add up).
 */
function listens() {
  const seconds = (t) => t.split(':').reduce((a, v) => a * 60 + Number(v), 0);
  const result = [];
  let start = null;
  let before = [0, 0, 0];
  for (const m of obs.log().matchAll(/^(\d\d:\d\d:\d\d\.\d+): \[versefloo\] (Listening to|Stopped listening \((\d+) frames sent, (\d+) not sent, (\d+) blocks dropped)/gm)) {
    if (m[2] === 'Listening to') start = seconds(m[1]);
    else if (start !== null) {
      const totals = [Number(m[3]), Number(m[4]), Number(m[5])];
      result.push({ seconds: seconds(m[1]) - start, sent: totals[0] - before[0], refused: totals[1] - before[1], dropped: totals[2] - before[2] });
      before = totals;
      start = null;
    }
  }
  return result;
}

async function run() {
  writeTone();
  await startApi(database, { STT_MOCK_SCRIPT: SCRIPT.join('|') });
  const church = 'Grace Chapel Audio';
  const email = await signUpChurch(church);
  const { socket, seen, send } = await openConsole();
  consoleSocket = socket;
  send({ type: 'session.start', mode: 'auto', language: 'English', bibleCode: 'KJV', listen: false, sampleRate: 16000 });
  const consoleId = await until('the session to start', () => seen.find((m) => m.type === 'session.started')?.clientId);
  const latest = () => seen.filter((m) => m.type === 'presentation.state').at(-1)?.state;
  const showing = (reference) => seen.some((m) => m.type === 'now.showing' && m.item.reference === reference);

  makeCollection();
  await obs.open();
  await lua('scene', sceneName);
  await obs.openDock();
  const userCode = await obs.connectAccount();
  await call('POST', '/v1/obs/device-authorization/approve', { userCode });
  await obs.shows('link', 'Connected', 30_000);
  await obs.shows('sessionState', 'Live', 30_000);
  // the dock allows Start Listening only when the source chosen in the scene collection exists and has audio
  const startButton = await until('Start Listening to be offered', async () => {
    const line = await obs.ui('dump', 'startListening');
    return /enabled=True/.test(line) ? line : null;
  }, 15_000).catch(async () => obs.ui('dump', 'startListening'));
  check('the tone chosen in the scene collection is offered as the audio source', /enabled=True/.test(startButton), startButton);

  /* start listening in OBS */
  const before = seen.length;
  await obs.ui('click', 'startListening');
  const publisher = await until('OBS to become the audio source', () => {
    const s = latest();
    return s?.listening && s.audioPublisher ? s.audioPublisher : null;
  }, 20_000);
  check('Start Listening in the dock makes this OBS the audio source for the whole session', publisher.kind === 'obs' && publisher.clientId !== consoleId, JSON.stringify(publisher));
  await obs.shows('listening', 'Listening to this computer');
  check('the dock says it is listening to this computer', true);
  const started = Date.now();
  await obs.picture('listening');

  /* the speech pipeline gets the audio */
  await until('the first scripted line to be heard', () => showing('John 3:16'), 20_000);
  check(`audio captured in OBS reached speech recognition, and the verse it heard appeared (${Date.now() - started} ms)`, seen.slice(before).some((m) => m.type === 'now.showing' && m.item.reference === 'John 3:16' && m.trigger === 'AUTO'));
  await until('the second line', () => showing('Romans 8:28'), 20_000);
  check('audio keeps arriving: the next line was heard too', true);
  // the script's lines come half a second apart, so compare the dock with the last one heard
  const last = await until('the last line', () => seen.filter((m) => m.type === 'now.showing').at(-1)?.item.reference.startsWith('Psalm') && seen.filter((m) => m.type === 'now.showing').at(-1).item.reference, 20_000);
  await obs.shows('currentItem', last);
  check(`the dock shows what listening put on screen (${last})`, true);

  /* stop in the dock */
  await sleep(2000);
  await obs.ui('click', 'stopListening');
  await until('listening to stop', () => latest()?.listening === false && latest()?.audioPublisher === null, 20_000);
  check('Stop Listening in the dock stops listening for the whole session', true);
  const { seconds, sent, refused, dropped } = await until('OBS to log the stop', () => listens()[0], 10_000);
  console.log(`      ${sent} frames sent in ${seconds.toFixed(2)} s of listening (${refused} not sent, ${dropped} blocks dropped)`);
  // the first frame needs 100 ms of audio, so a run can be one frame short
  check('OBS sent ten 100 ms frames a second, and none were lost', sent >= Math.floor(seconds * 10) - 2 && sent <= Math.ceil(seconds * 10) && refused === 0 && dropped === 0, `${sent} frames in ${seconds} s`);

  /* deleting the source being listened to */
  await obs.ui('click', 'startListening');
  await until('listening again', () => latest()?.listening && latest()?.audioPublisher?.kind === 'obs', 20_000);
  await sleep(1500);
  await lua('remove', TONE);
  await until('listening to stop after the source was deleted', () => latest()?.listening === false && latest()?.audioPublisher === null, 20_000);
  check('deleting the audio source being listened to stops listening, instead of sending nothing', obs.log().includes('The audio source being listened to was deleted'));
  await obs.shows('startListening', 'Start Listening');

  /* nothing kept */
  const [average, late, total] = (await lua('frames')).split(' ').map(Number);
  console.log(`      average frame time ${average} ms; ${late} of ${total} frames were late since OBS started`);
  check('listening did not slow OBS down', average < 8, `${average} ms`);
  check('OBS closed normally', (await obs.close()) === 0);
  const log = obs.log();
  check("the OBS log has no codes, account details, speech or plugin errors",
    !log.includes(userCode) && !log.includes(email) && !log.includes(church) && !SCRIPT.some((line) => log.includes(line)) && !/\[versefloo\].*(error|failed)/i.test(log));
  const audioFiles = [];
  const look = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) look(p);
      else if (/\.(wav|pcm|raw|mp3|ogg|flac|opus)$/i.test(e.name) && statSync(p).mtimeMs >= started - 60_000) audioFiles.push(p);
    }
  };
  look(obs.config);
  check('no audio was written to disk', audioFiles.length === 0, audioFiles.join(', '));
  check('the API logged no speech text', !SCRIPT.some((line) => apiOutput().includes(line)));
}

let consoleSocket = null;
let failure = null;
try {
  await run();
} catch (e) {
  failure = e;
  if (obs.process) await obs.picture('audio-failed').catch(() => null);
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
