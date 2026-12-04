/**
 * Job processors (shared by the BullMQ worker and inline mode). Every processor is idempotent:
 * re-running a job after a crash or retry never double-charges, double-emails or double-imports.
 */
import JSZip from 'jszip';
import PDFDocument from 'pdfkit';
import { Prisma } from '@prisma/client';
import { branding } from '../config/branding.js';
import { env } from '../config/env.js';
import { BtExport, validateExport } from '../domain/bible/import-validation.js';
import { bookCodeForName } from '../domain/bible/import-validation.js';
import { BOOK_BY_CODE } from '../domain/bible/books.js';
import { dueEvent } from '../domain/subscription.js';
import { bibleApiHealth, bibleApi } from '../integrations/bible/index.js';
import { emailHealth } from '../integrations/email/index.js';
import { emails, noticeEmail } from '../integrations/email/templates.js';
import { recordHealth } from '../integrations/provider-config.js';
import { storage, objectKey } from '../integrations/storage/index.js';
import { audit } from '../lib/audit.js';
import { sha256 } from '../lib/crypto.js';
import { db } from '../lib/db.js';
import { formatMoney } from '../lib/money.js';
import { redis } from '../lib/redis.js';
import { completeEmergencySwitch } from '../modules/devices.js';
import { applyTransition } from '../services/accounts.js';
import { chargeRenewal, verifyAndApply } from '../services/billing.js';
import { sendEmail } from '../services/notify.js';
import { pricingSettings } from '../services/pricing.js';
import { recordMetric } from '../services/system.js';
import { EXPORT_DAYS } from '../modules/data-rights.js';
import { registerProcessor } from './queue.js';

const SYSTEM = { actorType: 'SYSTEM' as const, actorId: null, actorLabel: 'scheduler' };
const once = async (key: string, ttlSeconds: number) => (await redis().set(`vf:once:${key}`, '1', 'EX', ttlSeconds, 'NX')) === 'OK';

/* ───────────── tasks ───────────── */

registerProcessor('emergency-switch', async (d) => completeEmergencySwitch(String(d.requestId), 'job'));

registerProcessor('data-export', async (d) => {
  const exp = await db().dataExport.findUnique({ where: { id: String(d.exportId) } });
  if (!exp || exp.status !== 'PENDING') return;
  const userId = exp.userId;
  try {
    const [user, sub, payments, devices, sessions, songs, set, support, terms, obsConnections] = await Promise.all([
      db().user.findUniqueOrThrow({ where: { id: userId } }),
      db().subscription.findUnique({ where: { userId }, include: { plan: true } }),
      db().payment.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } }),
      db().device.findMany({ where: { userId } }),
      db().serviceSession.findMany({ where: { userId }, include: { events: true } }),
      db().song.findMany({ where: { contributorId: userId }, include: { stanzas: { orderBy: { ordinal: 'asc' } } } }),
      db().userSong.findMany({ where: { userId }, include: { song: true } }),
      db().supportMessage.findMany({ where: { userId } }),
      db().userTermsAcceptance.findMany({ where: { userId }, include: { legalVersion: { include: { document: true } } } }),
      // named fields only: token hashes must never be exported
      db().obsConnection.findMany({ where: { userId }, select: { clientName: true, os: true, osVersion: true, arch: true, obsVersion: true, pluginVersion: true, status: true, createdAt: true, lastActiveAt: true, revokedAt: true } }),
    ]);
    const data = {
      exportedAt: new Date().toISOString(),
      obsConnections,
      product: branding.product,
      account: { reference: user.reference, churchName: user.churchName, email: user.email, city: user.city, country: user.country, presentationLanguage: user.presentationLanguage, defaultBibleVersion: user.defaultBibleCode, musicLicenceNumber: user.musicLicenceNo, createdAt: user.createdAt },
      subscription: sub ? { state: sub.state, plan: sub.plan?.name ?? null, interval: sub.interval, agreedPriceMinor: sub.priceMinor, currency: sub.currency, trialEndsAt: sub.trialEndsAt, currentPeriodEnd: sub.currentPeriodEnd, card: sub.cardLast4 ? `${sub.cardBrand ?? 'card'} ending ${sub.cardLast4}` : null } : null,
      payments: payments.map((p) => ({ reference: p.reference, plan: p.planCode, interval: p.interval, amount: formatMoney(p.amountMinor, p.currency), status: p.status, paidAt: p.paidAt, createdAt: p.createdAt })),
      devices: devices.map((d) => ({ label: d.label, active: d.active, registeredAt: d.registeredAt, lastSeenAt: d.lastSeenAt })),
      // metadata only: no transcripts or audio exist anywhere
      services: sessions.map((s) => ({ startedAt: s.startedAt, endedAt: s.endedAt, durationSeconds: s.durationSeconds, language: s.language, shown: s.events.filter((e) => e.kind === 'SCRIPTURE' || e.kind === 'SONG').map((e) => ({ at: e.at, kind: e.kind, reference: e.reference, version: e.bibleCode, song: e.songTitle, stanza: e.stanzaIndex, trigger: e.trigger })) })),
      contributedSongs: songs.map((s) => ({ title: s.title, author: s.author, credits: s.credits, language: s.language, status: s.status, rightsDeclaration: s.rightsAttested ? s.rightsStatement : null, permissionSource: s.permissionSource, submittedAt: s.createdAt, stanzas: s.stanzas.map((x) => ({ label: x.label, text: x.text })) })),
      songSet: set.map((u) => ({ title: u.song.title, author: u.song.author, credits: u.song.credits, addedAt: u.addedAt })),
      supportMessages: support.map((m) => ({ message: m.message, createdAt: m.createdAt, status: m.status })),
      termsAccepted: terms.map((t) => ({ document: t.legalVersion.document.type, version: t.legalVersion.version, acceptedAt: t.acceptedAt })),
    };
    const zip = new JSZip();
    zip.file('versefloo-export.json', JSON.stringify(data, null, 2));
    zip.file('README.txt', `${branding.product} data export for ${user.churchName}.\nCreated ${data.exportedAt}. Contains your account, billing history, devices, service history (metadata only), songs with credits and support messages.\nQuestions: ${branding.supportEmail}\n`);
    const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    const key = objectKey('exports', userId, 'zip');
    await storage().put(key, buf, 'application/zip');
    await db().dataExport.update({ where: { id: exp.id }, data: { status: 'READY', storageKey: key, completedAt: new Date(), expiresAt: new Date(Date.now() + EXPORT_DAYS * 86_400_000) } });
    await audit({ ...SYSTEM, action: 'storage.upload', targetType: 'DataExport', targetId: exp.id, after: { bytes: buf.length } });
    await sendEmail(user.email, emails.exportReady(`${env().PUBLIC_CUSTOMER_APP_URL}/settings/data`, EXPORT_DAYS), 'export-ready');
  } catch (e) {
    await db().dataExport.update({ where: { id: exp.id }, data: { status: 'FAILED', error: e instanceof Error ? e.message.slice(0, 300) : 'failed' } });
    throw e;
  }
});

registerProcessor('data-deletion', async (d) => {
  const r = await db().deletionRequest.findUnique({ where: { id: String(d.requestId) } });
  if (!r || r.status !== 'PENDING') return;
  const user = await db().user.findUniqueOrThrow({ where: { id: r.userId } });
  const originalEmail = user.email;
  const exportsToDelete = await db().dataExport.findMany({ where: { userId: user.id, storageKey: { not: null } } });
  for (const e of exportsToDelete) await storage().delete(e.storageKey!).catch(() => undefined);
  const report = await db().$transaction(async (tx) => {
    const sub = await tx.subscription.findUnique({ where: { userId: user.id } });
    if (sub && sub.state !== 'EXPIRED') await tx.subscription.update({ where: { id: sub.id }, data: { state: 'EXPIRED', authorizationEnc: null, cardLast4: null, cardBrand: null, pendingPlanId: null } });
    await tx.session.deleteMany({ where: { userId: user.id } });
    await tx.device.deleteMany({ where: { userId: user.id } });
    await tx.obsConnection.deleteMany({ where: { userId: user.id } }); // also deletes its tokens and session links
    await tx.obsDeviceAuthorization.deleteMany({ where: { userId: user.id } });
    await tx.obsAuditEvent.deleteMany({ where: { userId: user.id } });
    await tx.emailOtp.deleteMany({ where: { email: user.email } });
    await tx.userBibleVersion.deleteMany({ where: { userId: user.id } });
    await tx.userSong.deleteMany({ where: { userId: user.id } });
    await tx.audienceLink.deleteMany({ where: { userId: user.id } });
    await tx.dataExport.deleteMany({ where: { userId: user.id } });
    await tx.serviceSession.deleteMany({ where: { userId: user.id } });
    await tx.emergencySwitchRequest.deleteMany({ where: { userId: user.id } });
    // community songs stay in the library, anonymised (credits are attribution of the song, not of the church)
    const songs = await tx.song.updateMany({ where: { contributorId: user.id }, data: { contributorId: null, permissionSource: null } });
    await tx.supportMessage.updateMany({ where: { userId: user.id }, data: { userId: null, name: 'Deleted account', email: 'deleted', message: '[deleted]' } });
    // payment records are kept as the law requires; the account row is anonymised
    await tx.user.update({
      where: { id: user.id },
      data: { status: 'DELETED', deletedAt: new Date(), email: `deleted+${user.id}@deleted.invalid`, churchName: 'Deleted account', city: '', country: '', musicLicenceNo: null, microphoneId: null, presentationAppearance: Prisma.DbNull },
    });
    return { songsAnonymised: songs.count, paymentsKept: await tx.payment.count({ where: { userId: user.id } }) };
  });
  await db().deletionRequest.update({ where: { id: r.id }, data: { status: 'COMPLETED', completedAt: new Date(), report } });
  await audit({ ...SYSTEM, action: 'data.deleted', targetType: 'User', targetId: user.id, after: report });
  await sendEmail(originalEmail, emails.deletionConfirmed(), 'deletion-confirmed');
});

registerProcessor('receipt-pdf', async (d) => {
  const payment = await db().payment.findUnique({ where: { id: String(d.paymentId) }, include: { user: true, receipt: true } });
  if (!payment || payment.status !== 'SUCCESS' || payment.receipt?.storageKey) return;
  const year = (payment.paidAt ?? new Date()).getUTCFullYear();
  const number = payment.receipt?.number ?? `${branding.receiptPrefix}-${year}-${payment.reference.slice(3)}`;
  const snap = payment.priceSnapshot as { planName?: string };
  const doc = new PDFDocument({ size: 'A4', margin: 56 });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((res) => doc.on('end', () => res(Buffer.concat(chunks))));
  doc.fontSize(20).fillColor('#1F3A8A').text(branding.product);
  doc.moveDown(0.3).fontSize(10).fillColor('#5B6478').text(`${branding.domain} · ${branding.supportEmail}`);
  doc.moveDown(1.5).fontSize(16).fillColor('#16213E').text('Receipt');
  doc.moveDown(0.5).fontSize(11);
  const rows: Array<[string, string]> = [
    ['Receipt number', number],
    ['Payment reference', payment.reference],
    ['Date (UTC)', (payment.paidAt ?? payment.createdAt).toISOString().slice(0, 10)],
    ['Billed to', `${payment.user?.churchName ?? ''} (${payment.user?.reference ?? ''})`],
    ['Plan', `${snap.planName ?? payment.planCode}, ${payment.interval === 'ANNUAL' ? 'annual' : 'monthly'}`],
    ['Amount paid', formatMoney(payment.amountMinor, payment.currency)],
    ['Payment method', `Paystack (${payment.channel ?? 'card'})`],
  ];
  for (const [k, v] of rows) doc.text(`${k}: ${v}`);
  doc.moveDown(2).fontSize(9).fillColor('#5B6478').text(`Thank you for using ${branding.product}. Keep this receipt for your records.`);
  doc.end();
  const pdf = await done;
  const key = objectKey('receipts', payment.userId ?? 'deleted', 'pdf');
  await storage().put(key, pdf, 'application/pdf');
  await db().receipt.upsert({ where: { paymentId: payment.id }, create: { number, paymentId: payment.id, userId: payment.userId, storageKey: key }, update: { storageKey: key } });
  await audit({ ...SYSTEM, action: 'storage.upload', targetType: 'Receipt', targetId: payment.id, after: { number } });
  if (payment.user) await sendEmail(payment.user.email, emails.receipt(number, `${env().PUBLIC_CUSTOMER_APP_URL}/billing`), 'receipt');
});

registerProcessor('bible-import', async (d) => {
  const code = String(d.code);
  const raw = await storage().get(String(d.storageKey));
  const hash = sha256(raw).slice(0, 16);
  const version = await db().bibleVersion.findUniqueOrThrow({ where: { code } });
  if (version.importVersion === hash && version.verseCount > 0) {
    await db().bibleVersion.update({ where: { id: version.id }, data: { status: version.status === 'IMPORTING' ? 'PENDING_APPROVAL' : version.status } });
    return { skipped: 'same file already imported' };
  }
  const parsed = BtExport.safeParse(JSON.parse(raw.toString('utf8')));
  if (!parsed.success) {
    await db().bibleVersion.update({ where: { id: version.id }, data: { status: 'DRAFT', importReport: { ok: false, issues: [{ level: 'error', message: 'File is not a bible-translations JSON export' }] } } });
    return;
  }
  const report = validateExport(parsed.data);
  if (report.code !== code) report.issues.unshift({ level: 'error', message: `File is ${report.code}, not ${code}.` });
  const ok = report.ok && report.code === code;
  if (!ok) {
    await db().bibleVersion.update({ where: { id: version.id }, data: { status: 'DRAFT', importReport: { ...report, ok: false } as unknown as Prisma.InputJsonValue } });
    return report;
  }
  await db().$transaction(
    async (tx) => {
      await tx.bibleVerse.deleteMany({ where: { versionId: version.id } });
      await tx.bibleBook.deleteMany({ where: { versionId: version.id } });
      let ordinal = 0;
      for (const b of parsed.data.books) {
        const bc = bookCodeForName(b.name);
        if (!bc) continue;
        const book = await tx.bibleBook.create({ data: { versionId: version.id, code: bc, name: BOOK_BY_CODE.get(bc)?.name ?? b.name, ordinal: ordinal++, chapterCount: b.chapters.length } });
        const rows = b.chapters.flatMap((c) => c.verses.map((v) => ({ versionId: version.id, bookId: book.id, chapter: c.number, verse: v.number, text: v.text })));
        for (let i = 0; i < rows.length; i += 2000) await tx.bibleVerse.createMany({ data: rows.slice(i, i + 2000), skipDuplicates: true });
      }
    },
    { timeout: 600_000, maxWait: 30_000 },
  );
  await db().bibleVersion.update({
    where: { id: version.id },
    data: { status: version.status === 'ACTIVE' ? 'ACTIVE' : 'PENDING_APPROVAL', importVersion: hash, importedAt: new Date(), verseCount: report.verses, importReport: report as unknown as Prisma.InputJsonValue, language: parsed.data.info.language || version.language },
  });
  await audit({ actorType: d.adminId ? 'ADMIN' : 'SYSTEM', actorId: d.adminId ? String(d.adminId) : null, actorLabel: d.adminId ? 'admin import' : 'bible import CLI', action: 'bible.imported', targetType: 'BibleVersion', targetId: version.id, after: { verses: report.verses, books: report.books, hash } });
  return report;
});

registerProcessor('language-evaluation', async () => {
  // Provider language lists as published by Gemini Live and Deepgram (re-check their docs before enabling).
  const GEMINI = new Set(['en', 'fr', 'es', 'pt', 'de', 'it', 'nl', 'sw', 'yo', 'ig', 'ha']);
  const DEEPGRAM = new Set(['en', 'fr', 'es', 'pt', 'de', 'it', 'nl']);
  const langs = await db().languageSupport.findMany();
  for (const l of langs) {
    await db().languageSupport.update({
      where: { code: l.code },
      data: {
        geminiStatus: GEMINI.has(l.code) ? 'unverified' : 'not-listed',
        deepgramStatus: DEEPGRAM.has(l.code) ? 'unverified' : 'not-listed',
        // an automated accuracy test needs reference recordings; until they exist the test stays "not-run"
        testStatus: l.testStatus === 'passed' ? 'passed' : 'not-run',
        evaluatedAt: new Date(),
      },
    });
  }
});

registerProcessor('send-email', async (d) => {
  if (d.template === 'legal-updated') {
    await sendEmail(String(d.to), noticeEmail(`Updated ${String(d.title)}`, `We updated our ${String(d.title)}`, [`The new version takes effect on ${String(d.effectiveDate)}.`], { label: 'Read it', url: `${env().PUBLIC_APP_URL}` }), 'legal-updated');
  }
});

/* ───────────── maintenance ───────────── */

registerProcessor('trial-expiry', async () => {
  const now = new Date();
  const ending = await db().subscription.findMany({ where: { state: 'TRIAL', trialEndsAt: { gt: now, lte: new Date(now.getTime() + 2 * 86_400_000) } }, include: { user: true } });
  for (const s of ending) {
    const days = Math.max(1, Math.ceil((s.trialEndsAt!.getTime() - now.getTime()) / 86_400_000));
    if (await once(`trial-ending:${s.id}`, 3 * 86400)) await sendEmail(s.user.email, emails.trialEnding(days), 'trial-ending');
  }
  const due = await db().subscription.findMany({ where: { state: 'TRIAL', trialEndsAt: { lte: now } }, include: { user: true } });
  for (const s of due) {
    await db().$transaction((tx) => applyTransition(tx, s, 'TRIAL_ENDED', {}, SYSTEM));
    await sendEmail(s.user.email, emails.trialEnded(), 'trial-ended');
  }
  return { reminded: ending.length, ended: due.length };
});

registerProcessor('renewals', async () => {
  const now = new Date();
  const settings = await pricingSettings();
  const due = await db().subscription.findMany({ where: { state: 'ACTIVE', currentPeriodEnd: { lte: new Date(now.getTime() + 3600_000) } }, include: { user: true } });
  let charged = 0;
  let grace = 0;
  for (const s of due) {
    const paid = s.authorizationEnc ? await chargeRenewal(s.id) : null;
    if (paid) {
      charged++;
      continue;
    }
    if (s.currentPeriodEnd && s.currentPeriodEnd <= now && dueEvent(s, now) === 'PERIOD_ENDED_UNPAID') {
      await db().$transaction((tx) => applyTransition(tx, s, 'PERIOD_ENDED_UNPAID', { graceUntil: new Date(now.getTime() + settings.graceDays * 86_400_000) }, SYSTEM));
      await sendEmail(s.user.email, emails.statusChanged('grace period (please update your payment)'), 'status-grace');
      grace++;
    }
  }
  return { charged, grace };
});

registerProcessor('grace-expiry', async () => {
  const now = new Date();
  const subs = await db().subscription.findMany({ where: { OR: [{ state: 'GRACE', graceUntil: { lte: now } }, { state: 'CANCELLED_PENDING_END', currentPeriodEnd: { lte: now } }] }, include: { user: true } });
  for (const s of subs) {
    const ev = dueEvent(s, now);
    if (!ev) continue;
    await db().$transaction((tx) => applyTransition(tx, s, ev, {}, SYSTEM));
    await sendEmail(s.user.email, emails.statusChanged('expired'), 'status-expired');
  }
  return { expired: subs.length };
});

registerProcessor('renewal-reminders', async () => {
  const settings = await pricingSettings();
  const now = new Date();
  const subs = await db().subscription.findMany({ where: { state: 'ACTIVE', currentPeriodEnd: { gt: now, lte: new Date(now.getTime() + settings.renewalReminderDays * 86_400_000) } }, include: { user: true, plan: true } });
  for (const s of subs) {
    if (!s.priceMinor || !s.currency || !s.currentPeriodEnd) continue;
    if (await once(`renewal-reminder:${s.id}:${s.currentPeriodEnd.toISOString()}`, 40 * 86400)) {
      await sendEmail(s.user.email, emails.renewalReminder(s.plan?.name ?? 'Your plan', s.currentPeriodEnd.toISOString().slice(0, 10), formatMoney(s.priceMinor, s.currency)), 'renewal-reminder');
    }
  }
});

registerProcessor('usage-reset', async () => {
  // allowances reset implicitly at cycle boundaries (domain/usage.ts cycleBounds); record a metric for monitoring
  const live = await db().subscription.count({ where: { state: { in: ['TRIAL', 'ACTIVE', 'GRACE', 'CANCELLED_PENDING_END'] } } });
  await recordMetric('usage.cycle_check', live);
});

registerProcessor('paystack-reconciliation', async () => {
  const now = Date.now();
  const pending = await db().payment.findMany({ where: { status: 'PENDING', createdAt: { lte: new Date(now - 10 * 60_000), gte: new Date(now - 3 * 86_400_000) } }, take: 200 });
  for (const p of pending) await verifyAndApply(p.reference, 'reconcile');
  const stale = await db().payment.updateMany({ where: { status: 'PENDING', createdAt: { lt: new Date(now - 3 * 86_400_000) } }, data: { status: 'ABANDONED', failureReason: 'not completed within 3 days' } });
  return { checked: pending.length, abandoned: stale.count };
});

registerProcessor('health-checks', async () => {
  const [bible, email] = await Promise.all([bibleApiHealth(), emailHealth()]);
  await recordHealth('BIBLE_API', bible.state, bible.latencyMs, bible.ok ? null : bible.detail);
  await recordMetric('health.email', email.ok ? 1 : 0);
});

registerProcessor('bible-cache-refresh', async () => {
  const soon = new Date(Date.now() + 86_400_000);
  const rows = await db().biblePassageCache.findMany({ where: { expiresAt: { lte: soon } }, include: { version: true }, take: 200 });
  const api = await bibleApi().catch(() => null);
  let refreshed = 0;
  for (const r of rows) {
    if (!api || !r.version.apiTranslationId) continue;
    try {
      const p = r.passageId.split('.').length === 2 ? await api.chapter(r.version.apiTranslationId, r.passageId) : await api.passage(r.version.apiTranslationId, r.passageId);
      const days = Math.min(30, Math.max(1, r.version.refreshDays));
      await db().biblePassageCache.update({ where: { id: r.id }, data: { content: p.content, copyright: p.copyright, fumsToken: p.fumsToken, fetchedAt: new Date(), expiresAt: new Date(Date.now() + days * 86_400_000) } });
      refreshed++;
    } catch {
      // content past 30 days must not be served: delete instead of keeping stale text
      if (r.fetchedAt < new Date(Date.now() - 30 * 86_400_000)) await db().biblePassageCache.delete({ where: { id: r.id } });
    }
  }
  return { refreshed };
});

registerProcessor('otp-session-cleanup', async () => {
  const day = new Date(Date.now() - 86_400_000);
  const month = new Date(Date.now() - 30 * 86_400_000);
  const [otps, sessions, adminSessions, metrics] = await Promise.all([
    db().emailOtp.deleteMany({ where: { createdAt: { lt: day } } }),
    db().session.deleteMany({ where: { OR: [{ refreshExpiresAt: { lt: new Date() } }, { revokedAt: { lt: month } }] } }),
    db().adminSession.deleteMany({ where: { OR: [{ expiresAt: { lt: month } }, { revokedAt: { lt: month } }] } }),
    db().systemMetric.deleteMany({ where: { at: { lt: new Date(Date.now() - 90 * 86_400_000) } } }),
  ]);
  return { otps: otps.count, sessions: sessions.count, adminSessions: adminSessions.count, metrics: metrics.count };
});

registerProcessor('obs-cleanup', async () => {
  const now = Date.now();
  const [codes, tokens, connections, events] = await Promise.all([
    db().obsDeviceAuthorization.deleteMany({ where: { expiresAt: { lt: new Date(now - 86_400_000) } } }),
    // used tokens are kept until they expire, so presenting one again is still detected
    db().obsRefreshToken.deleteMany({ where: { expiresAt: { lt: new Date() } } }),
    db().obsConnection.deleteMany({ where: { status: 'REVOKED', revokedAt: { lt: new Date(now - 90 * 86_400_000) } } }),
    db().obsAuditEvent.deleteMany({ where: { at: { lt: new Date(now - 90 * 86_400_000) } } }),
  ]);
  return { codes: codes.count, tokens: tokens.count, connections: connections.count, events: events.count };
});

registerProcessor('export-cleanup', async () => {
  const expired = await db().dataExport.findMany({ where: { status: 'READY', expiresAt: { lte: new Date() } } });
  for (const e of expired) {
    if (e.storageKey) await storage().delete(e.storageKey).catch(() => undefined);
    await db().dataExport.update({ where: { id: e.id }, data: { status: 'EXPIRED', storageKey: null } });
    await audit({ ...SYSTEM, action: 'storage.deleted', targetType: 'DataExport', targetId: e.id });
  }
  return { deleted: expired.length };
});

export const MAINTENANCE_SCHEDULE: Array<{ name: Parameters<typeof registerProcessor>[0]; every: number }> = [
  { name: 'trial-expiry', every: 15 * 60_000 },
  { name: 'renewals', every: 60 * 60_000 },
  { name: 'grace-expiry', every: 15 * 60_000 },
  { name: 'renewal-reminders', every: 24 * 60 * 60_000 },
  { name: 'usage-reset', every: 24 * 60 * 60_000 },
  { name: 'paystack-reconciliation', every: 15 * 60_000 },
  { name: 'health-checks', every: 5 * 60_000 },
  { name: 'bible-cache-refresh', every: 24 * 60 * 60_000 },
  { name: 'otp-session-cleanup', every: 24 * 60 * 60_000 },
  { name: 'export-cleanup', every: 60 * 60_000 },
  { name: 'obs-cleanup', every: 60 * 60_000 },
];
