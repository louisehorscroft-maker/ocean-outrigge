import { db, now } from './db';
import type { CurrentUser } from './auth';
import type { Forum, Thread } from './forum';

export const TITLE_MIN = 5;
export const TITLE_MAX = 120;
export const BODY_MAX = 10_000;
export const POSTS_PER_HOUR = 10;
export const EDIT_WINDOW_SECONDS = 30 * 60;

export type PostStatus = 'visible' | 'pending' | 'hidden';

/** Members who may post: signed in, set up, and not banned. */
export function canPost(user: CurrentUser | null): user is CurrentUser & { display_name: string } {
  return !!user && !!user.display_name && (user.status === 'approved' || user.status === 'pending');
}

export function canStartThread(user: CurrentUser | null, forum: Forum): boolean {
  return canPost(user) && forum.archived === 0;
}

export function canReply(user: CurrentUser | null, forum: Forum, thread: Thread): boolean {
  return canPost(user) && forum.archived === 0 && thread.locked === 0 && thread.status !== 'hidden';
}

/** New members' posts wait for approval. Everyone else's go straight up. */
export function statusForNewPost(user: CurrentUser): PostStatus {
  return user.status === 'approved' ? 'visible' : 'pending';
}

export function validateTitle(title: string): string | null {
  if (title.length < TITLE_MIN || title.length > TITLE_MAX) {
    return `The title must be between ${TITLE_MIN} and ${TITLE_MAX} characters.`;
  }
  return null;
}

/** Normalise line endings and trim. Line breaks inside are kept. */
export function cleanBody(value: FormDataEntryValue | null): string {
  return typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim() : '';
}

export function validateBody(body: string): string | null {
  if (body.length === 0) return 'Please write a message.';
  if (body.length > BODY_MAX) {
    return `Your message is ${body.length.toLocaleString('en-GB')} characters. The limit is ${BODY_MAX.toLocaleString('en-GB')}.`;
  }
  return null;
}

export const RATE_LIMIT_MESSAGE = `You have posted ${POSTS_PER_HOUR} times in the last hour, which is the limit. Please take a break and try again a little later.`;

export async function isOverPostLimit(userId: number): Promise<boolean> {
  const row = await db()
    .prepare('SELECT COUNT(*) AS n FROM posts WHERE user_id = ? AND created_at > ?')
    .bind(userId, now() - 60 * 60)
    .first<{ n: number }>();
  return (row?.n ?? 0) >= POSTS_PER_HOUR;
}

/** Create a thread and its first post together. Returns the new thread and post ids. */
export async function createThread(
  user: CurrentUser,
  forumId: number,
  title: string,
  body: string,
): Promise<{ threadId: number; postId: number; status: PostStatus }> {
  const status = statusForNewPost(user);
  const time = now();
  // D1 runs a batch as one transaction, in order, so last_insert_rowid()
  // in the second statement is the new thread
  const [threadResult, postResult] = await db().batch<{ id: number }>([
    db()
      .prepare(
        `INSERT INTO threads (forum_id, user_id, title, status, created_at, last_post_at)
         VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
      )
      .bind(forumId, user.id, title, status, time, time),
    db()
      .prepare(
        `INSERT INTO posts (thread_id, user_id, body, status, created_at)
         VALUES (last_insert_rowid(), ?, ?, ?, ?) RETURNING id`,
      )
      .bind(user.id, body, status, time),
    // Members follow threads they start
    db()
      .prepare('INSERT OR IGNORE INTO thread_follows (user_id, thread_id) SELECT ?, thread_id FROM posts WHERE id = last_insert_rowid()')
      .bind(user.id),
  ]);
  const threadId = threadResult?.results[0]?.id;
  const postId = postResult?.results[0]?.id;
  if (!threadId || !postId) throw new Error('Could not create thread');
  return { threadId, postId, status };
}

/** Add a reply. Visible replies move the thread up the list. */
export async function createReply(
  user: CurrentUser,
  threadId: number,
  body: string,
): Promise<{ postId: number; status: PostStatus }> {
  const status = statusForNewPost(user);
  const time = now();
  const statements = [
    db()
      .prepare('INSERT INTO posts (thread_id, user_id, body, status, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id')
      .bind(threadId, user.id, body, status, time),
    // Members follow threads they reply to
    db().prepare('INSERT OR IGNORE INTO thread_follows (user_id, thread_id) VALUES (?, ?)').bind(user.id, threadId),
  ];
  if (status === 'visible') {
    statements.push(db().prepare('UPDATE threads SET last_post_at = ? WHERE id = ?').bind(time, threadId));
  }
  const [postResult] = await db().batch<{ id: number }>(statements);
  const postId = postResult?.results[0]?.id;
  if (!postId) throw new Error('Could not create reply');
  return { postId, status };
}

export interface EditablePost {
  id: number;
  thread_id: number;
  user_id: number;
  body: string;
  status: PostStatus;
  created_at: number;
  thread_title: string;
  thread_user_id: number;
  thread_status: PostStatus;
  forum_slug: string;
  forum_name: string;
  is_first_post: number;
}

export async function getPostForEdit(postId: number): Promise<EditablePost | null> {
  return db()
    .prepare(
      `SELECT p.id, p.thread_id, p.user_id, p.body, p.status, p.created_at,
         t.title AS thread_title, t.user_id AS thread_user_id, t.status AS thread_status,
         f.slug AS forum_slug, f.name AS forum_name,
         (p.id = (SELECT MIN(p2.id) FROM posts p2 WHERE p2.thread_id = p.thread_id)) AS is_first_post
       FROM posts p
       JOIN threads t ON t.id = p.thread_id
       JOIN forums f ON f.id = t.forum_id
       WHERE p.id = ?`,
    )
    .bind(postId)
    .first<EditablePost>();
}

/** Members can edit their own posts for 30 minutes, unless the post or thread has been hidden. */
export function canEditPost(
  user: CurrentUser | null,
  post: { user_id: number; created_at: number; status: PostStatus },
  threadStatus?: PostStatus,
): boolean {
  return (
    canPost(user) &&
    post.user_id === user.id &&
    post.status !== 'hidden' &&
    threadStatus !== 'hidden' &&
    now() - post.created_at <= EDIT_WINDOW_SECONDS
  );
}

/** Save an edit. edited_at is only set if something changed. */
export async function updatePost(post: EditablePost, body: string, title: string | null): Promise<void> {
  const time = now();
  const statements = [];
  if (body !== post.body) {
    statements.push(db().prepare('UPDATE posts SET body = ?, edited_at = ? WHERE id = ?').bind(body, time, post.id));
  }
  if (title !== null && title !== post.thread_title) {
    statements.push(db().prepare('UPDATE threads SET title = ? WHERE id = ?').bind(title, post.thread_id));
    if (body === post.body) {
      statements.push(db().prepare('UPDATE posts SET edited_at = ? WHERE id = ?').bind(time, post.id));
    }
  }
  if (statements.length > 0) await db().batch(statements);
}
