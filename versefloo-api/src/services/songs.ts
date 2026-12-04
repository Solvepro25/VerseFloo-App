/** Song set and search shared by the web app and the OBS dock. */
import { Prisma } from '@prisma/client';
import { db } from '../lib/db.js';

/** Add a song to the church's set and count it once, even if two clients add it at the same moment. */
export async function addSongToSet(userId: string, songId: string): Promise<void> {
  try {
    await db().$transaction([db().userSong.create({ data: { userId, songId } }), db().song.update({ where: { id: songId }, data: { usageCount: { increment: 1 } } })]);
  } catch (e) {
    const alreadyInSet = e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
    if (!alreadyInSet) throw e;
  }
}

/** Approved songs by title, author, credits or lyrics; the church's own set comes first. Never returns lyrics. */
export async function searchApprovedSongs(userId: string, q: string, limit = 20) {
  const contains = { contains: q, mode: 'insensitive' as const };
  const match: Prisma.SongWhereInput = q ? { OR: [{ title: contains }, { author: contains }, { credits: contains }, { stanzas: { some: { text: contains } } }] } : {};
  const select = { id: true, title: true, author: true, credits: true, _count: { select: { stanzas: true } } } as const;
  const find = (inSet: boolean, take: number) =>
    db().song.findMany({ where: { status: 'APPROVED', ...match, inSets: inSet ? { some: { userId } } : { none: { userId } } }, select, orderBy: [{ usageCount: 'desc' }, { title: 'asc' }], take });
  const mine = await find(true, limit);
  const others = mine.length < limit ? await find(false, limit - mine.length) : [];
  return [...mine.map((s) => ({ s, inSet: true })), ...others.map((s) => ({ s, inSet: false }))].map(({ s, inSet }) => ({ id: s.id, title: s.title, author: s.author, credits: s.credits, stanzas: s._count.stanzas, inSet }));
}
