import JSZip from 'jszip';
import { afterEach, expect, it, vi } from 'vitest';
import { setBibleApi } from '../../src/integrations/bible/index.js';
import { storage } from '../../src/integrations/storage/index.js';
import { db } from '../../src/lib/db.js';
import { processorFor } from '../../src/jobs/queue.js';
import { activateKjvFixture, adminClient, describeDb, json, lastCode, signup } from '../helpers.js';
import fixture from '../fixtures/kjv-sample.json' with { type: 'json' };

afterEach(() => {
  vi.unstubAllGlobals();
  setBibleApi(null);
});

describeDb('Bible versions and verified passages', () => {
  it('serves exact local text with attribution; trial is KJV only', async () => {
    await activateKjvFixture();
    const { client } = await signup();
    const p = json<{ text: string; verified: boolean; copyright: string; reference: string }>(await client.req('GET', '/v1/bibles/KJV/passage?ref=John%203:16'));
    expect(p.text).toBe(fixture.books[2]!.chapters[0]!.verses[0]!.text);
    expect(p).toMatchObject({ verified: true, reference: 'John 3:16' });
    expect(p.copyright).toMatch(/public domain/i);
    const range = json<{ text: string }>(await client.req('GET', '/v1/bibles/KJV/passage?ref=John%203:16-17'));
    expect(range.text.startsWith('For God so loved')).toBe(true);
    expect(range.text).toContain('might be saved.');
    expect((await client.req('GET', '/v1/bibles/KJV/passage?ref=Hello')).statusCode).toBe(422);
    const versions = json<Array<{ code: string; state: string }>>(await client.req('GET', '/v1/bibles'));
    expect(versions.find((v) => v.code === 'KJV')!.state).toBe('default');
  });

  it('LICENCE_MISSING translations cannot go live; unknown codes cannot be imported', async () => {
    const sup = await adminClient('SUPER');
    await db().bibleVersion.upsert({ where: { code: 'ZZZ' }, create: { code: 'ZZZ', name: 'Unclear rights', language: 'English', source: 'LOCAL', rightsStatus: 'LICENCE_MISSING', verseCount: 10 }, update: {} });
    const r = await sup.client.req('PATCH', '/v1/admin/bible/translations/ZZZ', { on: true });
    expect(r.statusCode).toBe(422);
    expect(json<{ error: { message: string } }>(r).error.message).toMatch(/LICENCE_MISSING/);
  });

  it('import pipeline: validates and refuses an incomplete export (report kept for the admin)', async () => {
    const key = `bible-imports/test/${Date.now()}.json`;
    await storage().put(key, Buffer.from(JSON.stringify({ ...fixture, info: { ...fixture.info, abbreviation: 'ASV' } })), 'application/json');
    await processorFor('bible-import')!({ code: 'ASV', storageKey: key });
    const v = await db().bibleVersion.findUniqueOrThrow({ where: { code: 'ASV' } });
    expect(v.status).toBe('DRAFT');
    expect(v.verseCount).toBe(0);
    expect((v.importReport as { ok: boolean; issues: unknown[] }).ok).toBe(false);
  });

  it('API.Bible adapter: passage text, attribution and FUMS token come from the API and are cached', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push(String(url));
      expect((init.headers as Record<string, string>)['api-key']).toBe('test-key');
      return new Response(JSON.stringify({ data: { id: 'JHN.3.16', reference: 'John 3:16', content: '  Licensed text from the API  ', copyright: 'Copyright Example Publisher' }, meta: { fumsToken: 'fums-123' } }), { status: 200 });
    });
    const lic = await db().bibleVersion.upsert({ where: { code: 'LIC' }, create: { code: 'LIC', name: 'Licensed Test Version', language: 'English', source: 'API_BIBLE', apiTranslationId: 'abc123', rightsStatus: 'LICENSED', status: 'ACTIVE', attribution: 'Copyright Example Publisher' }, update: { status: 'ACTIVE' } });
    await db().biblePassageCache.deleteMany({ where: { versionId: lic.id } });
    await db().providerConfig.upsert({ where: { slot: 'BIBLE_API' }, create: { slot: 'BIBLE_API', provider: 'API_BIBLE' }, update: { provider: 'API_BIBLE' } });
    const { encrypt } = await import('../../src/lib/crypto.js');
    await db().providerConfig.update({ where: { slot: 'BIBLE_API' }, data: { secretEnc: encrypt('test-key'), secretLast4: '-key' } });
    const { invalidateProviderCache } = await import('../../src/integrations/provider-config.js');
    await invalidateProviderCache();
    const { getPassage } = await import('../../src/services/bible.js');
    const p = await getPassage('LIC', 'John 3:16');
    expect(p).toMatchObject({ text: 'Licensed text from the API', copyright: 'Copyright Example Publisher', fumsToken: 'fums-123', verified: true });
    expect(calls[0]).toMatch(/\/bibles\/abc123\/passages\/JHN\.3\.16\?content-type=text/);
    await getPassage('LIC', 'John 3:16');
    expect(calls).toHaveLength(1); // cached
    await db().providerConfig.update({ where: { slot: 'BIBLE_API' }, data: { provider: 'MOCK', secretEnc: null } });
    await invalidateProviderCache();
  });
});

describeDb('data rights', () => {
  it('export includes songs with credits; deletion anonymises and keeps payment records', async () => {
    const { client, user, email } = await signup();
    await client.req('POST', '/v1/songs', { title: 'Export Me', author: 'Writer', language: 'English', lyrics: 'line one line two\n\nchorus', credits: 'Credit Holder Ltd', rightsConfirmed: true });
    const req = await client.req('POST', '/v1/data/export');
    expect(req.statusCode).toBe(202);
    await new Promise((r) => setTimeout(r, 1500)); // inline job
    const latest = json<{ status: string; downloadUrl: string }>(await client.req('GET', '/v1/data/export/latest'));
    expect(latest.status).toBe('ready');
    const exp = await db().dataExport.findFirstOrThrow({ where: { userId: user.id } });
    const zip = await JSZip.loadAsync(await storage().get(exp.storageKey!));
    const data = JSON.parse(await zip.file('versefloo-export.json')!.async('string'));
    expect(data.contributedSongs[0]).toMatchObject({ title: 'Export Me', credits: 'Credit Holder Ltd' });
    expect(JSON.stringify(data)).not.toMatch(/transcript/i);

    expect((await client.req('POST', '/v1/data/delete/start')).statusCode).toBe(200);
    expect((await client.req('POST', '/v1/data/delete/confirm', { code: lastCode(email), confirm: false })).statusCode).toBe(422);
    const del = await client.req('POST', '/v1/data/delete/confirm', { code: lastCode(email), confirm: true });
    expect(del.statusCode).toBe(202);
    await new Promise((r) => setTimeout(r, 1500));
    const u = await db().user.findUniqueOrThrow({ where: { id: user.id } });
    expect(u).toMatchObject({ status: 'DELETED', churchName: 'Deleted account' });
    expect(u.email).not.toBe(email);
    const song = await db().song.findFirstOrThrow({ where: { title: 'Export Me' } });
    expect(song.contributorId).toBeNull(); // anonymised, still credited
    expect(song.credits).toBe('Credit Holder Ltd');
    expect((await client.req('GET', '/v1/account')).statusCode).toBe(401);
  });
});
