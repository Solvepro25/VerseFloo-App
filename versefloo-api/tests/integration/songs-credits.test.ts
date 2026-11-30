/** Must-pass assertions (6)–(12): credits entered, stored, shown in details, My Songs and admin moderation; updates preserve/update credits; no approval without the rights declaration. */
import { expect, it } from 'vitest';
import { db } from '../../src/lib/db.js';
import { adminClient, describeDb, json, signup } from '../helpers.js';

const lyrics = 'First stanza line one\nFirst stanza line two\n\nChorus line one\nChorus line two';

describeDb('song credits and moderation', () => {
  it('credits flow end to end, separate from the rights declaration', async () => {
    const { client, user } = await signup();
    const credits = 'Words & music: Jane Doe <jane@example.com> © 2019 "Example Music"';

    // (6) credits can be entered (and the rights declaration is required separately)
    const noRights = await client.req('POST', '/v1/songs', { title: 'Morning Light', author: 'Jane Doe', language: 'English', lyrics, credits, rightsConfirmed: false });
    expect(noRights.statusCode).toBe(422);
    const created = await client.req('POST', '/v1/songs', { title: 'Morning Light', author: 'Jane Doe', language: 'English', lyrics, credits, rightsConfirmed: true, permissionSource: 'Permission letter from the publisher, 2024.' });
    expect(created.statusCode, created.body).toBe(201);
    const { id } = json<{ id: string; status: string }>(created);
    expect(json(created)).toMatchObject({ status: 'in-review', credits });

    // (7) stored exactly, not merged with author, plain text
    const row = await db().song.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ credits, author: 'Jane Doe', status: 'PENDING', rightsAttested: true });

    // (8) returned in song details
    expect(json(await client.req('GET', `/v1/songs/${id}`))).toMatchObject({ credits, author: 'Jane Doe', canEdit: true });

    // (9) shown in My Songs
    const mine = json<{ contributions: Array<{ id: string; credits: string }> }>(await client.req('GET', '/v1/songs/mine'));
    expect(mine.contributions.find((c) => c.id === id)!.credits).toBe(credits);

    // (11) edit/resubmit preserves credits when omitted and updates them when given
    const edit1 = await client.req('PUT', `/v1/songs/${id}`, { title: 'Morning Light', author: 'Jane Doe', language: 'English', lyrics: `${lyrics}\n\nThird stanza`, rightsConfirmed: true });
    expect(edit1.statusCode, edit1.body).toBe(200);
    expect(json(edit1)).toMatchObject({ credits });
    const edit2 = await client.req('PUT', `/v1/songs/${id}`, { title: 'Morning Light', author: 'Jane Doe', language: 'English', lyrics, credits: 'Jane Doe (words), John Roe (music)', rightsConfirmed: true });
    expect(json(edit2)).toMatchObject({ credits: 'Jane Doe (words), John Roe (music)' });
    expect(await db().auditLog.count({ where: { targetId: id, action: { in: ['song.submitted', 'song.resubmitted'] } } })).toBe(3);

    // (10) admin moderation shows title, contributor, author, credits, language, rights declaration, status, date
    const mod = await adminClient('SUPPORT');
    const queue = json<Array<Record<string, unknown>>>(await mod.client.req('GET', '/v1/admin/songs/reviews?tab=pending'));
    const item = queue.find((q) => q.id === id)!;
    expect(item).toMatchObject({ title: 'Morning Light', author: 'Jane Doe', credits: 'Jane Doe (words), John Roe (music)', language: 'English', rightsDeclared: true, status: 'pending', submittedBy: 'Grace Chapel', canApprove: true });
    expect(item.permissionSource).toMatch(/Permission letter/);

    // approve → in the library, evidence kept
    expect((await mod.client.req('POST', `/v1/admin/songs/reviews/${id}`, { decision: 'approve', displayCredits: true })).statusCode).toBe(204);
    const ev = await db().songModeration.findFirstOrThrow({ where: { songId: id } });
    expect((ev.evidence as { credits: string }).credits).toBe('Jane Doe (words), John Roe (music)');
    const search = json<{ items: Array<{ id: string; credits: string }> }>(await client.req('GET', '/v1/songs?q=John%20Roe'));
    expect(search.items.map((s) => s.id)).toContain(id); // credits are searchable metadata

    // (12) credits without a rights declaration can never be approved
    const legacy = await db().song.create({ data: { title: 'Unattested', author: 'Someone', credits: 'Fully credited Ltd.', language: 'English', rights: 'COMMUNITY', status: 'PENDING', contributorId: user.id, rightsAttested: false, stanzas: { create: [{ ordinal: 0, label: 'Verse 1', text: 'line' }] } } });
    const refused = await mod.client.req('POST', `/v1/admin/songs/reviews/${legacy.id}`, { decision: 'approve' });
    expect(refused.statusCode).toBe(422);
    expect(json<{ error: { message: string } }>(refused).error.message).toMatch(/Credits do not grant permission/);
    expect((await db().song.findUniqueOrThrow({ where: { id: legacy.id } })).status).toBe('PENDING');

    // set management and reports
    expect(json(await client.req('POST', `/v1/songs/${id}/add`))).toMatchObject({ inSet: true, usedBy: 1 });
    expect((await client.req('POST', `/v1/songs/${id}/report`, { reason: 'wrong-lyrics', details: 'Line 2 is wrong' })).statusCode).toBe(204);
    expect(json(await client.req('DELETE', `/v1/songs/${id}/remove`))).toMatchObject({ inSet: false, usedBy: 0 });
  });
});
