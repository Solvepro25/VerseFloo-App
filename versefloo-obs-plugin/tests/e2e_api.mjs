// SPDX-License-Identifier: GPL-2.0-or-later
// Runs the plugin's real sign-in and session code against the real VerseFloo API, and plays the
// church in a browser. Payments, email and speech are the API's mocks.
//
//   E2E_DATABASE_URL=postgresql://…/versefloo_test node tests/e2e_api.mjs <network test program>
//
// The database must be a disposable test database, migrated and seeded, with the KJV test verses live
// (the API's test suite sets all of this up).
import { spawn } from 'node:child_process';
import { API, apiOutput, call, check, checks, openConsole, signUpChurch, startApi, stopApi, until } from './e2e_common.mjs';

const program = process.argv[2];
const database = process.env.E2E_DATABASE_URL ?? '';
if (!program || !/test/i.test(database)) {
  console.error('Usage: E2E_DATABASE_URL=<database with "test" in its name> node tests/e2e_api.mjs <network test program>');
  process.exit(2);
}

let plugin = null;
let consoleSocket = null;

async function run() {
  await startApi(database);
  await signUpChurch('Grace Chapel E2E');

  // a present-only service in the web console
  const live = await openConsole();
  consoleSocket = live.socket;
  const { seen, send, showing } = live;
  send({ type: 'session.start', mode: 'auto', language: 'English', bibleCode: 'KJV', listen: false, sampleRate: 16000 });
  send({ type: 'show.scripture', reference: 'John 3:16', bibleCode: 'KJV' });
  await showing('John 3:16');

  // the plugin runs separately and prints a line when it needs the church to do something
  let output = '';
  let exitCode = null;
  plugin = spawn(program, ['[.e2e]'], { env: { ...process.env, VERSEFLOO_E2E_API: API } });
  plugin.stdout.on('data', (d) => (output += d));
  plugin.stderr.on('data', (d) => (output += d));
  plugin.on('exit', (c) => (exitCode = c ?? 1));
  const says = (pattern, ms) =>
    until(`the plugin to say ${pattern}`, () => {
      const found = output.match(pattern);
      if (!found && exitCode !== null) throw new Error(`the plugin stopped early (${exitCode}):\n${output.slice(-1500)}`);
      return found;
    }, ms);

  const userCode = (await says(/E2E CODE (\S+)/))[1];
  const request = await call('GET', `/v1/obs/device-authorization/status?userCode=${userCode}`);
  check('the approval page shows the right computer', request.status === 'pending' && request.clientName === 'E2E test PC' && request.os === 'windows' && request.pluginVersion === '1.0.0', JSON.stringify(request));
  await call('POST', '/v1/obs/device-authorization/approve', { userCode });

  await says(/E2E SHOWED John 3:17/, 45_000);
  await showing('John 3:17');
  check('Next Verse in OBS reached the web console', true);
  check('the console knows OBS is attached', seen.some((m) => m.type === 'obs.presence' && m.clients === 1));
  const list = await call('GET', '/v1/obs/connections');
  check('the account page lists this OBS as online', list.items.length === 1 && list.items[0].online && list.items[0].clientName === 'E2E test PC', JSON.stringify(list));

  send({ type: 'show.scripture', reference: 'Genesis 1:1', bibleCode: 'KJV' }); // the plugin waits for this verse
  await says(/E2E CLEARED/, 60_000);
  check('the console saw OBS become the audio source', seen.some((m) => m.type === 'presentation.state' && m.state.audioPublisher?.kind === 'obs' && m.state.listening));
  check('the console saw mode and appearance changes from OBS', seen.some((m) => m.type === 'presentation.state' && m.state.mode === 'manual' && m.state.appearance?.fontSize === 72));
  check('OBS cleared the console', seen.filter((m) => m.type === 'now.showing').at(-1).item.type === 'waiting');

  await says(/E2E READY FOR REVOKE/, 30_000);
  check('OBS stayed signed in after restarting, with no second connection', (await call('GET', '/v1/obs/connections')).items.length === 1);
  const removedAt = Date.now();
  await call('DELETE', `/v1/obs/connections/${list.items[0].id}`);
  await says(/E2E SIGNED OUT/);
  check(`removing access signed OBS out (${Date.now() - removedAt} ms)`, true);

  await until('the plugin to finish', () => exitCode !== null);
  check('every check inside the plugin passed', exitCode === 0, output.slice(-2000));
  console.log(`      ${output.match(/All tests passed.*/)?.[0] ?? ''}`);

  const started = new Set(seen.filter((m) => m.type === 'session.started').map((m) => m.sessionId));
  check('there was only ever one live session', started.size === 1);
  send({ type: 'session.stop' });
  await until('the session to stop', () => seen.some((m) => m.type === 'listening.state' && m.state === 'stopped'));
  check('the API log has no sign-in codes or tokens', !apiOutput().includes(userCode) && !apiOutput().includes(userCode.replace('-', '')) && !/Bearer [A-Za-z0-9_-]{20}/.test(apiOutput()));
}

let failure = null;
try {
  await run();
} catch (e) {
  failure = e;
} finally {
  plugin?.kill();
  consoleSocket?.terminate();
  stopApi();
}
if (failure) {
  console.error(`FAIL  ${failure.message}`);
  console.error(`--- end of the API log\n${apiOutput().slice(-800)}`);
}
console.log(`${checks.filter(Boolean).length} of ${checks.length} checks passed${failure ? ', then the test stopped early' : ''}`);
process.exit(!failure && checks.length > 0 && checks.every(Boolean) ? 0 : 1);
