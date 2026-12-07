import { db } from './db';

export type ForumType = 'general' | 'race' | 'hire';

export interface Forum {
  id: number;
  slug: string;
  name: string;
  description: string;
  type: ForumType;
  race_date: string | null;
  archived: number;
  sort_order: number;
}

export interface ForumWithStats extends Forum {
  thread_count: number;
  last_activity: number | null;
  latest_thread_id: number | null;
  latest_thread_title: string | null;
}

export interface ThreadSummary {
  id: number;
  title: string;
  status: 'visible' | 'pending' | 'hidden';
  pinned: number;
  locked: number;
  created_at: number;
  last_post_at: number;
  reply_count: number;
  author_name: string | null;
  author_club: string | null;
  author_deleted_at: number | null;
}

export interface Thread {
  id: number;
  forum_id: number;
  user_id: number;
  title: string;
  status: 'visible' | 'pending' | 'hidden';
  locked: number;
  pinned: number;
  created_at: number;
  last_post_at: number;
}

export interface Post {
  id: number;
  thread_id: number;
  user_id: number;
  body: string;
  status: 'visible' | 'pending' | 'hidden';
  created_at: number;
  edited_at: number | null;
  author_name: string | null;
  author_club: string | null;
  author_deleted_at: number | null;
  author_role: 'member' | 'admin';
  author_status: 'pending' | 'approved' | 'banned';
}

export const THREADS_PER_PAGE = 30;
export const POSTS_PER_PAGE = 50;

/** Slugs used by fixed routes under /forum, which a forum must not use. */
export const RESERVED_SLUGS = ['past-races', 'new', 'edit'];

/** Who is looking. Authors see their own pending posts, admins see everything. */
export interface Viewer {
  id: number;
  isAdmin: boolean;
}

export function viewerOf(user: { id: number; role: string } | null): Viewer {
  return user ? { id: user.id, isAdmin: user.role === 'admin' } : { id: 0, isAdmin: false };
}

// Fixed SQL fragments. The viewer's id and admin flag are always bound as parameters.
const THREAD_VISIBLE_TO_VIEWER = `(t.status = 'visible' OR (t.status = 'pending' AND t.user_id = ?) OR ? = 1)`;
const POST_VISIBLE_TO_VIEWER = `(p.status = 'visible' OR (p.status = 'pending' AND p.user_id = ?) OR ? = 1)`;
const viewerParams = (viewer: Viewer) => [viewer.id, viewer.isAdmin ? 1 : 0];

const FORUM_STATS_SELECT = `
  SELECT f.id, f.slug, f.name, f.description, f.type, f.race_date, f.archived, f.sort_order,
    (SELECT COUNT(*) FROM threads t WHERE t.forum_id = f.id AND t.status = 'visible') AS thread_count,
    (SELECT MAX(t.last_post_at) FROM threads t WHERE t.forum_id = f.id AND t.status = 'visible') AS last_activity,
    (SELECT t.id FROM threads t WHERE t.forum_id = f.id AND t.status = 'visible'
      ORDER BY t.last_post_at DESC, t.id DESC LIMIT 1) AS latest_thread_id,
    (SELECT t.title FROM threads t WHERE t.forum_id = f.id AND t.status = 'visible'
      ORDER BY t.last_post_at DESC, t.id DESC LIMIT 1) AS latest_thread_title
  FROM forums f`;

/** Active (not archived) forums with thread counts and latest activity. */
export async function listActiveForums(): Promise<ForumWithStats[]> {
  const { results } = await db()
    .prepare(
      `${FORUM_STATS_SELECT}
       WHERE f.archived = ?
       ORDER BY f.sort_order, f.race_date, f.name`,
    )
    .bind(0)
    .all<ForumWithStats>();
  return results;
}

/** Archived race forums, most recent race first. */
export async function listPastRaces(): Promise<ForumWithStats[]> {
  const { results } = await db()
    .prepare(
      `${FORUM_STATS_SELECT}
       WHERE f.archived = ? AND f.type = ?
       ORDER BY f.race_date DESC, f.name`,
    )
    .bind(1, 'race')
    .all<ForumWithStats>();
  return results;
}

export async function countPastRaces(): Promise<number> {
  const row = await db()
    .prepare('SELECT COUNT(*) AS n FROM forums WHERE archived = ? AND type = ?')
    .bind(1, 'race')
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/**
 * A forum that can be viewed. Archived race forums stay readable,
 * other archived forums are treated as not found.
 */
export async function getViewableForum(slug: string): Promise<Forum | null> {
  const forum = await db()
    .prepare(
      `SELECT id, slug, name, description, type, race_date, archived, sort_order
       FROM forums WHERE slug = ?`,
    )
    .bind(slug)
    .first<Forum>();
  if (!forum) return null;
  if (forum.archived && forum.type !== 'race') return null;
  return forum;
}

export async function countThreads(forumId: number, viewer: Viewer): Promise<number> {
  const row = await db()
    .prepare(`SELECT COUNT(*) AS n FROM threads t WHERE t.forum_id = ? AND ${THREAD_VISIBLE_TO_VIEWER}`)
    .bind(forumId, ...viewerParams(viewer))
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** Threads in a forum the viewer can see, pinned first, then most recent activity. */
export async function listThreads(forumId: number, page: number, viewer: Viewer): Promise<ThreadSummary[]> {
  const { results } = await db()
    .prepare(
      `SELECT t.id, t.title, t.status, t.pinned, t.locked, t.created_at, t.last_post_at,
         MAX((SELECT COUNT(*) FROM posts p WHERE p.thread_id = t.id AND p.status = 'visible') - 1, 0) AS reply_count,
         u.display_name AS author_name, u.club AS author_club, u.deleted_at AS author_deleted_at
       FROM threads t
       JOIN users u ON u.id = t.user_id
       WHERE t.forum_id = ? AND ${THREAD_VISIBLE_TO_VIEWER}
       ORDER BY t.pinned DESC, t.last_post_at DESC, t.id DESC
       LIMIT ? OFFSET ?`,
    )
    .bind(forumId, ...viewerParams(viewer), THREADS_PER_PAGE, (page - 1) * THREADS_PER_PAGE)
    .all<ThreadSummary>();
  return results;
}

/** A thread in the given forum that the viewer can see. */
export async function getThread(forumId: number, threadId: number, viewer: Viewer): Promise<Thread | null> {
  return db()
    .prepare(
      `SELECT t.id, t.forum_id, t.user_id, t.title, t.status, t.locked, t.pinned, t.created_at, t.last_post_at
       FROM threads t WHERE t.id = ? AND t.forum_id = ? AND ${THREAD_VISIBLE_TO_VIEWER}`,
    )
    .bind(threadId, forumId, ...viewerParams(viewer))
    .first<Thread>();
}

export async function countPosts(threadId: number, viewer: Viewer): Promise<number> {
  const row = await db()
    .prepare(`SELECT COUNT(*) AS n FROM posts p WHERE p.thread_id = ? AND ${POST_VISIBLE_TO_VIEWER}`)
    .bind(threadId, ...viewerParams(viewer))
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** The page of a thread a post appears on, for the viewer. */
export async function pageOfPost(threadId: number, postId: number, viewer: Viewer): Promise<number> {
  const row = await db()
    .prepare(
      `SELECT COUNT(*) AS n FROM posts p
       WHERE p.thread_id = ? AND ${POST_VISIBLE_TO_VIEWER}
         AND (p.created_at < (SELECT created_at FROM posts WHERE id = ?)
           OR (p.created_at = (SELECT created_at FROM posts WHERE id = ?) AND p.id <= ?))`,
    )
    .bind(threadId, ...viewerParams(viewer), postId, postId, postId)
    .first<{ n: number }>();
  return Math.max(1, Math.ceil((row?.n ?? 1) / POSTS_PER_PAGE));
}

/** Posts in a thread the viewer can see, oldest first. */
export async function listPosts(threadId: number, page: number, viewer: Viewer): Promise<Post[]> {
  const { results } = await db()
    .prepare(
      `SELECT p.id, p.thread_id, p.user_id, p.body, p.status, p.created_at, p.edited_at,
         u.display_name AS author_name, u.club AS author_club, u.deleted_at AS author_deleted_at,
         u.role AS author_role, u.status AS author_status
       FROM posts p
       JOIN users u ON u.id = p.user_id
       WHERE p.thread_id = ? AND ${POST_VISIBLE_TO_VIEWER}
       ORDER BY p.created_at, p.id
       LIMIT ? OFFSET ?`,
    )
    .bind(threadId, ...viewerParams(viewer), POSTS_PER_PAGE, (page - 1) * POSTS_PER_PAGE)
    .all<Post>();
  return results;
}
