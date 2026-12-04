// SPDX-License-Identifier: GPL-2.0-or-later
// Shared by the tests that use the real VerseFloo API: starts a private copy of it, and plays the church
// in a browser. Payments, email and speech are the API's mocks.
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const apiDir = path.resolve(here, '../../versefloo-api');
const WebSocket = createRequire(path.join(apiDir, 'package.json'))('ws');

const PORT = 4010;
export const API = `http://127.0.0.1:${PORT}`;
const ORIGIN = 'http://localhost:3001';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const checks = [];
export const check = (name, ok, detail = '') => {
  checks.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `: ${detail}`}`);
};
export async function until(what, ready, ms = 20_000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await ready();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(50);
  }
}

const cookies = new Map();
export async function call(method, url, body) {
  const res = await fetch(API + url, {
    method,
    headers: {
      origin: ORIGIN,
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(cookies.size ? { cookie: cookieHeader() } : {}),
      ...(cookies.has('vf_csrf') ? { 'x-csrf-token': cookies.get('vf_csrf') } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  for (const line of res.headers.getSetCookie()) {
    const [pair] = line.split(';');
    cookies.set(pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1));
  }
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}
const cookieHeader = () => [...cookies].map(([k, v]) => `${k}=${v}`).join('; ');

let api = null;
let apiLog = '';
/** Everything the API has logged so far. */
export const apiOutput = () => apiLog;

/** `extra` adds or replaces settings, for example a script for the mock speech provider. */
export async function startApi(database, extra = {}) {
  api = spawn(process.execPath, [path.join(apiDir, 'node_modules/tsx/dist/cli.mjs'), 'src/server.ts'], {
    cwd: apiDir,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      HOST: '127.0.0.1',
      PORT: String(PORT),
      DATABASE_URL: database,
      REDIS_URL: 'memory://',
      APP_ENCRYPTION_KEY: 'c'.repeat(64),
      SESSION_SECRET: 'obs-e2e-session-secret-long-enough-0123456789',
      PUBLIC_APP_URL: 'http://localhost:3000',
      PUBLIC_CUSTOMER_APP_URL: ORIGIN,
      PUBLIC_ADMIN_URL: 'http://localhost:3002',
      API_URL: API,
      CORS_ALLOWED_ORIGINS: ORIGIN,
      PAYSTACK_MODE: 'mock',
      EMAIL_PROVIDER: 'mock',
      STORAGE_PROVIDER: 'local',
      LOCAL_STORAGE_DIR: '.data/e2e-storage',
      STT_PRIMARY_PROVIDER: 'MOCK',
      STT_FALLBACK_PROVIDER: 'MOCK',
      LLM_PROVIDER: 'MOCK',
      API_BIBLE_MODE: 'mock',
      RATE_LIMIT_SCALE: '50',
      LOG_LEVEL: 'debug', // so the check for leaked secrets covers as much as possible
      ...extra,
    },
  });
  api.stdout.on('data', (d) => (apiLog += d));
  api.stderr.on('data', (d) => (apiLog += d));
  await until('the API to start', async () => {
    if (api.exitCode !== null) throw new Error(`the API stopped: ${apiLog.slice(-600)}`);
    return (await fetch(`${API}/v1/public/health`).catch(() => null))?.ok;
  }, 60_000);
}

/** On Windows this ends the API and anything it started; elsewhere SIGTERM shuts it down cleanly. */
export function stopApi() {
  if (!api) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(api.pid), '/T', '/F'], { stdio: 'ignore' });
  else api.kill('SIGTERM');
}

/** Signs up a new church and stays signed in as its browser. Returns its email address. */
export async function signUpChurch(name) {
  const email = `obs-e2e-${Date.now()}@example.com`;
  await call('POST', '/v1/auth/signup/start', { name, email, city: 'Lagos', country: 'Nigeria', language: 'English', defaultVersion: 'KJV', licenceNumber: '', acceptTerms: true });
  const code = await until('the email code', async () => {
    const reply = await call('GET', `/v1/dev/outbox?to=${encodeURIComponent(email)}`);
    return JSON.stringify(reply).match(/\b(\d{6})\b/)?.[1];
  });
  await call('POST', '/v1/auth/signup/verify', { email, code, deviceId: 'obs-e2e-device' });
  return email;
}

/** Opens the church's web console connection. */
export async function openConsole() {
  const seen = [];
  const socket = new WebSocket(`${API.replace('http', 'ws')}/v1/live/ws`, { headers: { origin: ORIGIN, cookie: cookieHeader() } });
  socket.on('message', (d) => seen.push(JSON.parse(d.toString())));
  await new Promise((resolve, reject) => socket.once('open', resolve).once('error', reject));
  const send = (m) => socket.send(JSON.stringify(m));
  const showing = (reference) => until(`the console to show ${reference}`, () => seen.some((m) => m.type === 'now.showing' && m.item.reference === reference));
  return { socket, seen, send, showing };
}
