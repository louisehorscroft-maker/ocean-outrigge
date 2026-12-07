import { env } from 'cloudflare:workers';
import { db, now } from './db';
import { hmacSign, timingSafeEqual } from './crypto';
import { type Email, sendEmails, siteUrl } from './email';
import { type DigestItem, digestEmail, postNotificationEmail } from './email-templates';
import { POSTS_PER_PAGE } from './forum';

// Following

export async function isFollowingForum(userId: number, forumId: number): Promise<boolean> {
  const row = await db()
    .prepare('SELECT 1 AS yes FROM forum_follows WHERE user_id = ? AND forum_id = ?')
    .bind(userId, forumId)
    .first();
  return row !== null;
}

export async function isFollowingThread(userId: number, threadId: number): Promise<boolean> {
  const row = await db()
    .prepare('SELECT 1 AS yes FROM thread_follows WHERE user_id = ? AND thread_id = ?')
    .bind(userId, threadId)
    .first();
  return row !== null;
}

export async function setForumFollow(userId: number, forumId: number, follow: boolean): Promise<void> {
  const statement = follow
    ? 'INSERT OR IGNORE INTO forum_follows (user_id, forum_id) VALUES (?, ?)'
    : 'DELETE FROM forum_follows WHERE user_id = ? AND forum_id = ?';
  await db().prepare(statement).bind(userId, forumId).run();
}

export async function setThreadFollow(userId: number, threadId: number, follow: boolean): Promise<void> {
  const statement = follow
    ? 'INSERT OR IGNORE INTO thread_follows (user_id, thread_id) VALUES (?, ?)'
    : 'DELETE FROM thread_follows WHERE user_id = ? AND thread_id = ?';
  await db().prepare(statement).bind(userId, threadId).run();
}

// Signed unsubscribe links

/** "all" stops every notification email. "thread:12" or "forum:3" unfollows one thing. */
export type UnsubscribeScope = 'all' | `thread:${number}` | `forum:${number}`;

function signingSecret(): string {
  if (!env.SIGNING_SECRET) throw new Error('SIGNING_SECRET is not set');
  return env.SIGNING_SECRET;
}

async function unsubscribeSignature(userId: number, scope: string): Promise<string> {
  return hmacSign(signingSecret(), `unsubscribe:${userId}:${scope}`);
}

export async function unsubscribeUrl(userId: number, scope: UnsubscribeScope): Promise<string> {
  const params = new URLSearchParams({ u: String(userId), s: scope, sig: await unsubscribeSignature(userId, scope) });
  return siteUrl(`/unsubscribe/?${params}`);
}

export function parseScope(value: string | null): UnsubscribeScope | null {
  if (value === 'all') return 'all';
  if (value && /^(thread|forum):\d+$/.test(value)) return value as UnsubscribeScope;
  return null;
}

export async function verifyUnsubscribe(userId: string | null, scope: string | null, signature: string | null) {
  const parsedScope = parseScope(scope);
  if (!userId || !/^\d+$/.test(userId) || !parsedScope || !signature) return null;
  const expected = await unsubscribeSignature(Number(userId), parsedScope);
  return timingSafeEqual(expected, signature) ? { userId: Number(userId), scope: parsedScope } : null;
}

/** Carry out an unsubscribe. Returns what was unsubscribed from, for the confirmation message. */
export async function applyUnsubscribe(userId: number, scope: UnsubscribeScope): Promise<void> {
  if (scope === 'all') {
    await db().prepare(`UPDATE users SET email_frequency = 'off' WHERE id = ?`).bind(userId).run();
    return;
  }
  const [type, id] = scope.split(':') as ['thread' | 'forum', string];
  if (type === 'thread') await setThreadFollow(userId, Number(id), false);
  else await setForumFollow(userId, Number(id), false);
}

// Sending notifications

interface NotifiablePost {
  id: number;
  body: string;
  user_id: number;
  created_at: number;
  status: string;
  thread_id: number;
  thread_title: string;
  thread_status: string;
  forum_id: number;
  forum_slug: string;
  forum_name: string;
  author_name: string | null;
  is_first_post: number;
  /** Position among the thread's visible posts, for the link to the right page */
  position: number;
}

interface Recipient {
  id: number;
  email: string;
  email_frequency: 'instant' | 'daily';
}

// Who to tell. Never the author, never banned or deleted members, never anyone
// who has turned emails off.
const RECIPIENT_FILTER = `u.id != ? AND u.status != 'banned' AND u.deleted_at IS NULL
  AND u.email IS NOT NULL AND u.email_frequency IN ('instant', 'daily')`;

function postUrl(post: { forum_slug: string; thread_id: number; id: number; position: number }): string {
  const page = Math.max(1, Math.ceil(post.position / POSTS_PER_PAGE));
  return siteUrl(`/forum/${post.forum_slug}/${post.thread_id}/${page > 1 ? `?page=${page}` : ''}#post-${post.id}`);
}

/**
 * Tell followers about a post that has just become visible. A new thread goes
 * to the forum's followers, a reply to the thread's followers. Instant members
 * get an email now, daily members get a row in the digest queue.
 * Designed to run in the background with waitUntil.
 */
export async function notifyNewPost(postId: number): Promise<void> {
  const post = await db()
    .prepare(
      `SELECT p.id, p.body, p.user_id, p.created_at, p.status,
         t.id AS thread_id, t.title AS thread_title, t.status AS thread_status,
         f.id AS forum_id, f.slug AS forum_slug, f.name AS forum_name,
         a.display_name AS author_name,
         (p.id = (SELECT MIN(p2.id) FROM posts p2 WHERE p2.thread_id = p.thread_id)) AS is_first_post,
         (SELECT COUNT(*) FROM posts p3 WHERE p3.thread_id = p.thread_id AND p3.status = 'visible'
           AND (p3.created_at < p.created_at OR (p3.created_at = p.created_at AND p3.id <= p.id))) AS position
       FROM posts p
       JOIN threads t ON t.id = p.thread_id
       JOIN forums f ON f.id = t.forum_id
       JOIN users a ON a.id = p.user_id
       WHERE p.id = ?`,
    )
    .bind(postId)
    .first<NotifiablePost>();
  if (!post || post.status !== 'visible' || post.thread_status !== 'visible') return;

  const isNewThread = post.is_first_post === 1;
  const { results: recipients } = await db()
    .prepare(
      isNewThread
        ? `SELECT u.id, u.email, u.email_frequency FROM forum_follows ff JOIN users u ON u.id = ff.user_id
           WHERE ff.forum_id = ? AND ${RECIPIENT_FILTER}`
        : `SELECT u.id, u.email, u.email_frequency FROM thread_follows tf JOIN users u ON u.id = tf.user_id
           WHERE tf.thread_id = ? AND ${RECIPIENT_FILTER}`,
    )
    .bind(isNewThread ? post.forum_id : post.thread_id, post.user_id)
    .all<Recipient>();
  if (recipients.length === 0) return;

  const daily = recipients.filter((r) => r.email_frequency === 'daily');
  if (daily.length > 0) {
    await db().batch(
      daily.map((r) =>
        db().prepare('INSERT INTO notification_queue (user_id, post_id, created_at) VALUES (?, ?, ?)').bind(r.id, post.id, now()),
      ),
    );
  }

  const link = postUrl(post);
  const manageUrl = siteUrl('/account/#notifications');
  const scope: UnsubscribeScope = isNewThread ? `forum:${post.forum_id}` : `thread:${post.thread_id}`;
  const emails: Email[] = await Promise.all(
    recipients
      .filter((r) => r.email_frequency === 'instant')
      .map(async (r) => {
        const oneClick = await unsubscribeUrl(r.id, 'all');
        const content = postNotificationEmail({
          kind: isNewThread ? 'thread' : 'reply',
          threadTitle: post.thread_title,
          forumName: post.forum_name,
          authorName: post.author_name ?? 'Deleted member',
          body: post.body,
          postUrl: link,
          manageUrl,
          unsubscribeUrl: await unsubscribeUrl(r.id, scope),
        });
        return {
          to: r.email,
          ...content,
          headers: { 'List-Unsubscribe': `<${oneClick}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
        };
      }),
  );
  await sendEmails(emails);
}

/** Run work after the response has been sent, so posting is not slowed down. */
export function inBackground(locals: App.Locals, work: Promise<unknown>): void {
  const task = work.catch((error) => console.error('Background task failed', error));
  if (locals.cfContext) locals.cfContext.waitUntil(task);
}

/** Notify followers about several posts in order, such as when a member is approved. */
export async function notifyNewPosts(postIds: number[]): Promise<void> {
  for (const id of postIds) await notifyNewPost(id);
}

// Daily digest

interface QueueRow {
  queue_id: number;
  user_id: number;
  email: string | null;
  email_frequency: string;
  user_status: string;
  user_deleted_at: number | null;
  post_id: number;
  body: string;
  post_status: string;
  created_at: number;
  thread_id: number;
  thread_title: string;
  thread_status: string;
  forum_slug: string;
  forum_name: string;
  author_name: string | null;
  is_first_post: number;
  position: number;
}

const DIGEST_ROW_LIMIT = 2000;

/**
 * Send one digest email per member for everything waiting in the queue, then
 * mark it sent. Items for posts that have since been hidden, or for members
 * who have since turned emails off or been banned, are dropped.
 */
export async function sendDailyDigests(): Promise<{ members: number; emails: number; items: number; skipped: number; more: boolean }> {
  const time = now();
  const { results: rows } = await db()
    .prepare(
      `SELECT q.id AS queue_id, q.user_id, u.email, u.email_frequency, u.status AS user_status, u.deleted_at AS user_deleted_at,
         p.id AS post_id, p.body, p.status AS post_status, p.created_at,
         t.id AS thread_id, t.title AS thread_title, t.status AS thread_status,
         f.slug AS forum_slug, f.name AS forum_name, a.display_name AS author_name,
         (p.id = (SELECT MIN(p2.id) FROM posts p2 WHERE p2.thread_id = p.thread_id)) AS is_first_post,
         (SELECT COUNT(*) FROM posts p3 WHERE p3.thread_id = p.thread_id AND p3.status = 'visible'
           AND (p3.created_at < p.created_at OR (p3.created_at = p.created_at AND p3.id <= p.id))) AS position
       FROM notification_queue q
       JOIN users u ON u.id = q.user_id
       JOIN posts p ON p.id = q.post_id
       JOIN threads t ON t.id = p.thread_id
       JOIN forums f ON f.id = t.forum_id
       JOIN users a ON a.id = p.user_id
       WHERE q.sent_at IS NULL
       ORDER BY q.user_id, p.created_at, p.id
       LIMIT ?`,
    )
    .bind(DIGEST_ROW_LIMIT)
    .all<QueueRow>();

  const byUser = new Map<number, QueueRow[]>();
  for (const row of rows) byUser.set(row.user_id, [...(byUser.get(row.user_id) ?? []), row]);
  // If the limit cut a member's items in half, leave that member for the next run
  const more = rows.length === DIGEST_ROW_LIMIT;
  if (more && byUser.size > 1) byUser.delete(rows[rows.length - 1]!.user_id);

  const manageUrl = siteUrl('/account/#notifications');
  const emails: Email[] = [];
  let items = 0;
  let skipped = 0;
  for (const [userId, userRows] of byUser) {
    const reachable =
      userRows[0]!.email && userRows[0]!.user_status !== 'banned' && !userRows[0]!.user_deleted_at && userRows[0]!.email_frequency !== 'off';
    const visible = userRows.filter((row) => row.post_status === 'visible' && row.thread_status === 'visible');
    skipped += userRows.length - (reachable ? visible.length : 0);
    if (!reachable || visible.length === 0) continue;
    items += visible.length;

    const digestItems: DigestItem[] = visible.map((row) => ({
      threadTitle: row.thread_title,
      forumName: row.forum_name,
      authorName: row.author_name ?? 'Deleted member',
      body: row.body,
      postUrl: postUrl({ forum_slug: row.forum_slug, thread_id: row.thread_id, id: row.post_id, position: row.position }),
      isNewThread: row.is_first_post === 1,
    }));
    const unsubscribe = await unsubscribeUrl(userId, 'all');
    emails.push({
      to: userRows[0]!.email!,
      ...digestEmail(digestItems, { manageUrl, unsubscribeUrl: unsubscribe }),
      headers: { 'List-Unsubscribe': `<${unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    });
  }

  await sendEmails(emails);

  const handledIds = [...byUser.values()].flat().map((row) => row.queue_id);
  await db().batch([
    db().prepare('UPDATE notification_queue SET sent_at = ? WHERE id IN (SELECT value FROM json_each(?))').bind(time, JSON.stringify(handledIds)),
    // Keep the queue small
    db().prepare('DELETE FROM notification_queue WHERE sent_at IS NOT NULL AND sent_at < ?').bind(time - 30 * 24 * 60 * 60),
  ]);

  return { members: byUser.size, emails: emails.length, items, skipped, more };
}
