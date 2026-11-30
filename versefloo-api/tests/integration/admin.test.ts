import { expect, it } from 'vitest';
import { verifyChain } from '../../src/lib/audit.js';
import { db } from '../../src/lib/db.js';
import { encrypt } from '../../src/lib/crypto.js';
import { hashPassword, totp } from '../../src/lib/password.js';
import { adminClient, Client, describeDb, json, outbox, signup, uniqueEmail } from '../helpers.js';

describeDb('admin authentication', () => {
  it('password + TOTP; enrolment required on first login; recovery codes are single-use', async () => {
    const email = uniqueEmail('newadmin');
    const password = 'correct horse battery staple';
    await db().adminUser.create({ data: { email, name: 'New Admin', role: 'SUPPORT', passwordHash: await hashPassword(password) } });
    const c = new Client();
    // wrong password
    expect((await c.req('POST', '/v1/admin/auth/login', { email, password: 'nope', code: '123456' })).statusCode).toBe(401);
    // first login: no authenticator yet → enrolment required; other routes refused
    const first = await c.req('POST', '/v1/admin/auth/login', { email, password });
    expect(json(first)).toMatchObject({ needsTotpSetup: true });
    expect((await c.req('GET', '/v1/admin/overview')).statusCode).toBe(403);
    const setup = json<{ otpauthUrl: string; recoveryCodes: string[] }>(await c.req('POST', '/v1/admin/auth/totp'));
    expect(setup.otpauthUrl).toMatch(/^otpauth:\/\/totp\/VerseFloo%20Admin/);
    expect(setup.recoveryCodes).toHaveLength(8);
    const secret = new URL(setup.otpauthUrl).searchParams.get('secret')!;
    expect((await c.req('POST', '/v1/admin/auth/totp/confirm', { code: '000000' })).statusCode).toBe(422);
    expect((await c.req('POST', '/v1/admin/auth/totp/confirm', { code: totp.generate(secret) })).statusCode).toBe(204);
    expect((await c.req('GET', '/v1/admin/overview')).statusCode).toBe(200);
    const stored = await db().adminUser.findUniqueOrThrow({ where: { email } });
    expect(stored.totpSecretEnc).not.toContain(secret); // encrypted at rest

    // later logins need the code
    const c2 = new Client();
    expect((await c2.req('POST', '/v1/admin/auth/login', { email, password })).statusCode).toBe(401);
    expect(json(await c2.req('POST', '/v1/admin/auth/login', { email, password, code: totp.generate(secret) }))).toMatchObject({ needsTotpSetup: false });

    // recovery code works once
    const c3 = new Client();
    const code = setup.recoveryCodes[0]!;
    expect((await c3.req('POST', '/v1/admin/auth/recovery', { email, password, recoveryCode: code })).statusCode).toBe(200);
    expect((await new Client().req('POST', '/v1/admin/auth/recovery', { email, password, recoveryCode: code })).statusCode).toBe(401);
  });

  it('locks the account after 5 failed attempts', async () => {
    const { email, password, secret } = await adminClient('SUPPORT');
    const c = new Client();
    for (let i = 0; i < 5; i++) await c.req('POST', '/v1/admin/auth/login', { email, password: 'wrong-password', code: '000000' });
    const locked = await c.req('POST', '/v1/admin/auth/login', { email, password, code: totp.generate(secret) });
    expect(locked.statusCode).toBe(423);
  });

  it('church and admin sessions are separate', async () => {
    const { client } = await signup();
    expect((await client.req('GET', '/v1/admin/auth/me')).statusCode).toBe(401);
    const { client: admin } = await adminClient();
    expect((await admin.req('GET', '/v1/auth/me')).statusCode).toBe(401);
  });
});

describeDb('admin RBAC (server-side) and modules', () => {
  it('SUPPORT gets 403 on every SUPER-only route', async () => {
    const { client } = await adminClient('SUPPORT');
    for (const [m, url] of [
      ['GET', '/v1/admin/pricing'],
      ['GET', '/v1/admin/coverage'],
      ['GET', '/v1/admin/bible/translations'],
      ['GET', '/v1/admin/bible/sources/KJV'],
      ['GET', '/v1/admin/providers'],
      ['PUT', '/v1/admin/keys/speech'],
      ['GET', '/v1/admin/languages'],
      ['GET', '/v1/admin/seo'],
      ['GET', '/v1/admin/legal/terms'],
      ['GET', '/v1/admin/audit'],
      ['GET', '/v1/admin/staff'],
    ] as const) {
      const r = await client.req(m, url, m === 'PUT' ? { key: 'x'.repeat(20) } : undefined);
      expect(r.statusCode, `${m} ${url}`).toBe(403);
    }
    for (const url of ['/v1/admin/overview', '/v1/admin/customers', '/v1/admin/payments', '/v1/admin/songs/reviews', '/v1/admin/songs/takedowns', '/v1/admin/support/messages', '/v1/admin/health']) {
      expect((await client.req('GET', url)).statusCode, url).toBe(200);
    }
  });

  it('customer actions: reset device, extend, grant hours (audited); suspend is SUPER-only', async () => {
    const { user, client: church } = await signup();
    const support = await adminClient('SUPPORT');
    const hours = await support.client.req('POST', `/v1/admin/customers/${user.id}/actions`, { type: 'grant-hours', hours: 2 });
    expect(hours.statusCode, hours.body).toBe(200);
    expect(json<{ hoursIncluded: number }>(hours).hoursIncluded).toBe(3); // 1 trial hour + 2
    expect((await support.client.req('POST', `/v1/admin/customers/${user.id}/actions`, { type: 'suspend', reason: 'abuse report' })).statusCode).toBe(403);
    const sup = await adminClient('SUPER');
    expect((await sup.client.req('POST', `/v1/admin/customers/${user.id}/actions`, { type: 'suspend', reason: 'abuse report' })).statusCode).toBe(200);
    expect((await church.req('GET', '/v1/account')).statusCode).toBe(401); // sessions revoked
    expect((await sup.client.req('POST', `/v1/admin/customers/${user.id}/actions`, { type: 'unsuspend' })).statusCode).toBe(200);
    expect(await db().auditLog.count({ where: { targetId: user.id, action: { startsWith: 'customer.' } } })).toBe(3);
    const csv = await sup.client.req('GET', '/v1/admin/customers/export');
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.body).toContain(user.reference);
  });

  it('team: invite, accept, never remove the last SUPER', async () => {
    const sup = await adminClient('SUPER');
    const email = uniqueEmail('invitee');
    expect((await sup.client.req('POST', '/v1/admin/staff', { email, role: 'support' })).statusCode).toBe(201);
    const link = outbox().latest(email)!.text.match(/token=([\w-]+)/)![1]!;
    const c = new Client();
    const acc = await c.req('POST', '/v1/admin/auth/accept-invite', { token: link, name: 'Invited Person', password: 'a long enough password' });
    expect(acc.statusCode, acc.body).toBe(200);
    expect(json(acc)).toMatchObject({ needsTotpSetup: true, staff: { role: 'support' } });
    // last-SUPER guard: demote every other SUPER first, then try to demote the last one
    const others = await db().adminUser.findMany({ where: { role: 'SUPER', status: 'ACTIVE', id: { not: sup.admin.id } } });
    await db().adminUser.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { status: 'DISABLED' } });
    const r = await sup.client.req('PATCH', `/v1/admin/staff/${sup.admin.id}`, { role: 'support' });
    expect(r.statusCode).toBe(409);
    await db().adminUser.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { status: 'ACTIVE' } });
  });

  it('audit log: append-only at the database, searchable, CSV, chain verifies', async () => {
    const sup = await adminClient('SUPER');
    const row = await db().auditLog.findFirstOrThrow();
    await expect(db().auditLog.update({ where: { id: row.id }, data: { action: 'tampered' } })).rejects.toThrow(/append-only/);
    await expect(db().auditLog.delete({ where: { id: row.id } })).rejects.toThrow(/append-only/);
    const list = json<{ items: unknown[]; total: number }>(await sup.client.req('GET', '/v1/admin/audit?action=admin.login'));
    expect(list.total).toBeGreaterThan(0);
    expect(json(await sup.client.req('GET', '/v1/admin/audit/verify'))).toMatchObject({ ok: true });
    expect((await sup.client.req('GET', '/v1/admin/audit/export')).body).toContain('prev_hash');
    expect((await verifyChain()).ok).toBe(true);
  });

  it('provider keys are encrypted and never returned', async () => {
    const sup = await adminClient('SUPER');
    const key = 'sk-ant-test-0123456789abcdef';
    expect((await sup.client.req('PUT', '/v1/admin/keys/reasoning', { key })).statusCode).toBe(204);
    const row = await db().providerConfig.findUniqueOrThrow({ where: { slot: 'REASONING' } });
    expect(row.secretEnc).not.toContain(key);
    const view = await sup.client.req('GET', '/v1/admin/providers');
    expect(view.body).not.toContain(key);
    expect(json<{ reasoning: { keyLast4: string; keySource: string } }>(view).reasoning).toMatchObject({ keyLast4: 'cdef', keySource: 'admin' });
    // thresholds are validated
    const p = json<Record<string, unknown> & { thresholds: Record<string, number> }>(view);
    const bad = await sup.client.req('PUT', '/v1/admin/providers', { ...p, thresholds: { ...p.thresholds, autoShow: 0.4, suggest: 0.6 } });
    expect(bad.statusCode).toBe(422);
    const ok = await sup.client.req('PUT', '/v1/admin/providers', { ...p, thresholds: { ...p.thresholds, autoShow: 0.9 } });
    expect(ok.statusCode, ok.body).toBe(200);
    expect((await db().aiThresholds.findUniqueOrThrow({ where: { id: 'default' } })).autoShow).toBe(0.9);
    await sup.client.req('PUT', '/v1/admin/providers', { ...p, thresholds: { ...p.thresholds, autoShow: 0.85 } });
  });

  it('legal: draft, publish Terms with ask-to-accept → customers hit the Terms gate', async () => {
    const sup = await adminClient('SUPER');
    const draft = await sup.client.req('PUT', '/v1/admin/legal/terms/draft', { body: '## Terms\n\nUpdated terms for testing the acceptance gate.', emailUsers: false, askToAccept: true, effectiveDate: new Date().toISOString().slice(0, 10), changes: ['Clarified device switching'] });
    expect(draft.statusCode, draft.body).toBe(200);
    expect((await sup.client.req('POST', '/v1/admin/legal/terms/publish')).statusCode).toBe(200);
    const { client } = await signup(); // signs up AFTER publish → already accepted
    expect(json<{ terms: { mustAccept: boolean } }>(await client.req('GET', '/v1/auth/me')).terms.mustAccept).toBe(false);
    const pub = json<{ version: number }>(await client.req('GET', '/v1/public/legal/terms'));
    // publish another version → the earlier signup must accept
    await sup.client.req('PUT', '/v1/admin/legal/terms/draft', { body: '## Terms\n\nSecond revision of the terms for the gate test.', emailUsers: false, askToAccept: true, effectiveDate: new Date().toISOString().slice(0, 10) });
    await sup.client.req('POST', '/v1/admin/legal/terms/publish');
    const me = json<{ terms: { mustAccept: boolean; version: string } }>(await client.req('GET', '/v1/auth/me'));
    expect(me.terms.mustAccept).toBe(true);
    expect(Number(me.terms.version)).toBe(pub.version + 1);
    expect((await client.req('POST', '/v1/auth/terms/accept', { version: me.terms.version })).statusCode).toBe(204);
    expect(json<{ terms: { mustAccept: boolean } }>(await client.req('GET', '/v1/auth/me')).terms.mustAccept).toBe(false);
  });

  it('support inbox: contact form → inbox → reply by email', async () => {
    const email = uniqueEmail('visitor');
    const contact = await new Client().req('POST', '/v1/public/contact', { name: 'Visitor', email, message: 'How do I add our own songs?' });
    expect(contact.statusCode).toBe(201);
    const support = await adminClient('SUPPORT');
    const inbox = json<Array<{ id: string; email: string }>>(await support.client.req('GET', '/v1/admin/support/messages?status=new'));
    const msg = inbox.find((m) => m.email === email)!;
    const reply = await support.client.req('POST', `/v1/admin/support/messages/${msg.id}/reply`, { body: 'Open Songs and choose Add a song.' });
    expect(json(reply)).toMatchObject({ status: 'handled' });
    expect(outbox().latest(email)!.text).toContain('Open Songs');
  });

  it('a disabled admin cannot sign in', async () => {
    const email = uniqueEmail('disabled');
    const secret = totp.newSecret();
    await db().adminUser.create({ data: { email, name: 'D', role: 'SUPPORT', status: 'DISABLED', passwordHash: await hashPassword('a long enough password'), totpSecretEnc: encrypt(secret) } });
    expect((await new Client().req('POST', '/v1/admin/auth/login', { email, password: 'a long enough password', code: totp.generate(secret) })).statusCode).toBe(401);
  });
});
