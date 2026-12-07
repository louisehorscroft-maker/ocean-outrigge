import { db, now } from './db';
import type { CurrentUser } from './auth';
import type { Forum, ForumType } from './forum';
import { RESERVED_SLUGS } from './forum';

export function isAdmin(user: CurrentUser | null): boolean {
  return user?.role === 'admin';
}

/** Recalculate a thread's last activity from its visible posts. */
function refreshLastPostAt(threadIdsJson: string) {
  return db()
    .prepare(
      `UPDATE threads SET last_post_at = COALESCE(
         (SELECT MAX(p.created_at) FROM posts p WHERE p.thread_id = threads.id AND p.status = 'visible'),
         created_at)
       WHERE id IN (SELECT value FROM json_each(?))`,
    )
    .bind(threadIdsJson);
}

/** Posts and threads waiting for approval. Shown to admins in the header. */
export async function countPendingPosts(): Promise<number> {
  const row = await db()
    .prepare(
      `SELECT COUNT(*) AS n FROM posts p JOIN users u ON u.id = p.user_id
       WHERE p.status = 'pending' AND u.status = 'pending' AND u.deleted_at IS NULL`,
    )
    .first<{ n: number }>();
  return row?.n ?? 0;
}

export interface PendingPost {
  id: number;
  user_id: number;
  body: string;
  created_at: number;
  thread_id: number;
  thread_title: string;
  thread_status: string;
  is_first_post: number;
  forum_slug: string;
  forum_name: string;
}

export interface PendingMember {
  id: number;
  email: string;
  display_name: string;
  club: string | null;
  created_at: number;
  posts: PendingPost[];
}

/** Pending members who have posted something, with their pending posts. */
export async function listApprovalQueue(): Promise<{ members: PendingMember[]; withoutPosts: number }> {
  const [membersResult, postsResult, countResult] = await db().batch([
    db().prepare(
      `SELECT u.id, u.email, u.display_name, u.club, u.created_at FROM users u
       WHERE u.status = 'pending' AND u.deleted_at IS NULL
         AND EXISTS (SELECT 1 FROM posts p WHERE p.user_id = u.id AND p.status = 'pending')
       ORDER BY (SELECT MIN(p.created_at) FROM posts p WHERE p.user_id = u.id AND p.status = 'pending')`,
    ),
    db().prepare(
      `SELECT p.id, p.user_id, p.body, p.created_at, p.thread_id, t.title AS thread_title, t.status AS thread_status,
         (p.id = (SELECT MIN(p2.id) FROM posts p2 WHERE p2.thread_id = p.thread_id)) AS is_first_post,
         f.slug AS forum_slug, f.name AS forum_name
       FROM posts p
       JOIN users u ON u.id = p.user_id
       JOIN threads t ON t.id = p.thread_id
       JOIN forums f ON f.id = t.forum_id
       WHERE p.status = 'pending' AND u.status = 'pending' AND u.deleted_at IS NULL
       ORDER BY p.created_at, p.id`,
    ),
    db().prepare(
      `SELECT COUNT(*) AS n FROM users u
       WHERE u.status = 'pending' AND u.deleted_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM posts p WHERE p.user_id = u.id AND p.status = 'pending')`,
    ),
  ]);
  const posts = (postsResult?.results ?? []) as PendingPost[];
  const members = ((membersResult?.results ?? []) as Omit<PendingMember, 'posts'>[]).map((member) => ({
    ...member,
    posts: posts.filter((post) => post.user_id === member.id),
  }));
  const withoutPosts = ((countResult?.results ?? []) as { n: number }[])[0]?.n ?? 0;
  return { members, withoutPosts };
}

export interface PublishedPost {
  id: number;
  thread_id: number;
  /** True when this post started a new thread */
  is_first_post: number;
}

/**
 * Approve a member. Their pending threads and posts become visible and future
 * posts go straight up. Returns the posts that were published, so followers
 * can be notified.
 */
export async function approveMember(userId: number): Promise<PublishedPost[]> {
  const { results: published } = await db()
    .prepare(
      `SELECT p.id, p.thread_id,
         (p.id = (SELECT MIN(p2.id) FROM posts p2 WHERE p2.thread_id = p.thread_id)) AS is_first_post
       FROM posts p WHERE p.user_id = ? AND p.status = 'pending' ORDER BY p.created_at, p.id`,
    )
    .bind(userId)
    .all<PublishedPost>();
  const threadIds = JSON.stringify([...new Set(published.map((post) => post.thread_id))]);

  await db().batch([
    db().prepare(`UPDATE users SET status = 'approved' WHERE id = ? AND status = 'pending'`).bind(userId),
    db().prepare(`UPDATE threads SET status = 'visible' WHERE user_id = ? AND status = 'pending'`).bind(userId),
    db().prepare(`UPDATE posts SET status = 'visible' WHERE user_id = ? AND status = 'pending'`).bind(userId),
    refreshLastPostAt(threadIds),
  ]);
  return published;
}

/** Reject a pending member: hide their pending posts and ban them. */
export async function rejectMember(userId: number): Promise<void> {
  await db().batch([
    db().prepare(`UPDATE threads SET status = 'hidden' WHERE user_id = ? AND status = 'pending'`).bind(userId),
    db().prepare(`UPDATE posts SET status = 'hidden' WHERE user_id = ? AND status = 'pending'`).bind(userId),
    ...banStatements(userId),
  ]);
}

function banStatements(userId: number) {
  return [
    db().prepare(`UPDATE users SET status = 'banned' WHERE id = ? AND role != 'admin'`).bind(userId),
    db().prepare('DELETE FROM sessions WHERE user_id = ? AND user_id NOT IN (SELECT id FROM users WHERE role = ?)').bind(userId, 'admin'),
  ];
}

/** Ban a member. They are signed out everywhere. Pending posts are hidden, visible posts stay. */
export async function banMember(userId: number): Promise<void> {
  await db().batch([
    db().prepare(`UPDATE threads SET status = 'hidden' WHERE user_id = ? AND status = 'pending'`).bind(userId),
    db().prepare(`UPDATE posts SET status = 'hidden' WHERE user_id = ? AND status = 'pending'`).bind(userId),
    ...banStatements(userId),
  ]);
}

/** Lift a ban. The member can sign in again and posts go straight up. */
export async function unbanMember(userId: number): Promise<void> {
  await db().prepare(`UPDATE users SET status = 'approved' WHERE id = ? AND status = 'banned'`).bind(userId).run();
}

export async function setPostHidden(postId: number, hidden: boolean): Promise<void> {
  const post = await db().prepare('SELECT thread_id FROM posts WHERE id = ?').bind(postId).first<{ thread_id: number }>();
  if (!post) return;
  await db().batch([
    db()
      .prepare('UPDATE posts SET status = ? WHERE id = ?')
      .bind(hidden ? 'hidden' : 'visible', postId),
    refreshLastPostAt(JSON.stringify([post.thread_id])),
  ]);
}

export async function setThreadHidden(threadId: number, hidden: boolean): Promise<void> {
  await db()
    .prepare('UPDATE threads SET status = ? WHERE id = ?')
    .bind(hidden ? 'hidden' : 'visible', threadId)
    .run();
}

export async function setThreadLocked(threadId: number, locked: boolean): Promise<void> {
  await db().prepare('UPDATE threads SET locked = ? WHERE id = ?').bind(locked ? 1 : 0, threadId).run();
}

export async function setThreadPinned(threadId: number, pinned: boolean): Promise<void> {
  await db().prepare('UPDATE threads SET pinned = ? WHERE id = ?').bind(pinned ? 1 : 0, threadId).run();
}

// Members

export interface MemberRow {
  id: number;
  email: string | null;
  display_name: string | null;
  club: string | null;
  role: string;
  status: 'pending' | 'approved' | 'banned';
  created_at: number;
  last_seen_at: number | null;
  post_count: number;
}

export const MEMBERS_PER_PAGE = 50;
export const MEMBER_STATUSES = ['pending', 'approved', 'banned'] as const;

/** Escape LIKE wildcards so a search is literal. */
function likePattern(query: string): string {
  return `%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export async function searchMembers(
  query: string,
  status: string | null,
  page: number,
): Promise<{ members: MemberRow[]; total: number }> {
  const pattern = likePattern(query);
  const statusFilter = status && (MEMBER_STATUSES as readonly string[]).includes(status) ? status : null;
  const where = `u.deleted_at IS NULL
    AND (? = '' OR u.display_name LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\')
    AND (? IS NULL OR u.status = ?)`;
  const params = [query, pattern, pattern, statusFilter, statusFilter];
  const [rows, count] = await db().batch([
    db()
      .prepare(
        `SELECT u.id, u.email, u.display_name, u.club, u.role, u.status, u.created_at, u.last_seen_at,
           (SELECT COUNT(*) FROM posts p WHERE p.user_id = u.id) AS post_count
         FROM users u WHERE ${where}
         ORDER BY u.created_at DESC, u.id DESC LIMIT ? OFFSET ?`,
      )
      .bind(...params, MEMBERS_PER_PAGE, (page - 1) * MEMBERS_PER_PAGE),
    db().prepare(`SELECT COUNT(*) AS n FROM users u WHERE ${where}`).bind(...params),
  ]);
  return {
    members: (rows?.results ?? []) as MemberRow[],
    total: ((count?.results ?? []) as { n: number }[])[0]?.n ?? 0,
  };
}

export async function getMemberRole(userId: number): Promise<{ role: string; status: string } | null> {
  return db().prepare('SELECT role, status FROM users WHERE id = ?').bind(userId).first();
}

// Forums

export const FORUM_TYPES: { value: ForumType; label: string }[] = [
  { value: 'general', label: 'General' },
  { value: 'hire', label: 'Boat hire and seats' },
  { value: 'race', label: 'Race' },
];

export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
}

export interface ForumInput {
  name: string;
  slug: string;
  description: string;
  type: ForumType;
  race_date: string | null;
}

export type ForumErrors = Partial<Record<keyof ForumInput, string>>;

export async function validateForum(input: ForumInput, exceptId: number | null): Promise<ForumErrors> {
  const errors: ForumErrors = {};
  if (input.name.length < 3 || input.name.length > 80) errors.name = 'The name must be between 3 and 80 characters.';
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(input.slug) || input.slug.length > 60) {
    errors.slug = 'Use lowercase letters, numbers and single hyphens only, up to 60 characters.';
  } else if (RESERVED_SLUGS.includes(input.slug)) {
    errors.slug = 'That web address is used by the forum itself. Please choose another.';
  } else {
    const clash = await db()
      .prepare('SELECT id FROM forums WHERE slug = ? AND id != ?')
      .bind(input.slug, exceptId ?? 0)
      .first();
    if (clash) errors.slug = 'Another forum already uses that web address.';
  }
  if (input.description.length > 300) errors.description = 'The description must be 300 characters or fewer.';
  if (!FORUM_TYPES.some((type) => type.value === input.type)) errors.type = 'Choose a forum type.';
  if (input.type === 'race') {
    if (!input.race_date || !/^\d{4}-\d{2}-\d{2}$/.test(input.race_date) || Number.isNaN(Date.parse(input.race_date))) {
      errors.race_date = 'Enter the race date.';
    }
  }
  return errors;
}

export interface AdminForum extends Forum {
  thread_count: number;
}

export async function listAllForums(): Promise<AdminForum[]> {
  const { results } = await db()
    .prepare(
      `SELECT f.id, f.slug, f.name, f.description, f.type, f.race_date, f.archived, f.sort_order,
         (SELECT COUNT(*) FROM threads t WHERE t.forum_id = f.id) AS thread_count
       FROM forums f ORDER BY f.archived, f.sort_order, f.name`,
    )
    .all<AdminForum>();
  return results;
}

export async function getForumById(id: number): Promise<Forum | null> {
  return db()
    .prepare('SELECT id, slug, name, description, type, race_date, archived, sort_order FROM forums WHERE id = ?')
    .bind(id)
    .first<Forum>();
}

export async function createForum(input: ForumInput): Promise<void> {
  await db()
    .prepare(
      `INSERT INTO forums (slug, name, description, type, race_date, sort_order)
       VALUES (?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 10 FROM forums))`,
    )
    .bind(input.slug, input.name, input.description, input.type, input.type === 'race' ? input.race_date : null)
    .run();
}

export async function updateForum(id: number, input: ForumInput): Promise<void> {
  await db()
    .prepare('UPDATE forums SET slug = ?, name = ?, description = ?, type = ?, race_date = ? WHERE id = ?')
    .bind(input.slug, input.name, input.description, input.type, input.type === 'race' ? input.race_date : null, id)
    .run();
}

export async function setForumArchived(id: number, archived: boolean): Promise<void> {
  await db().prepare('UPDATE forums SET archived = ? WHERE id = ?').bind(archived ? 1 : 0, id).run();
}

/** Move a forum up or down among active forums, renumbering sort_order in steps of 10. */
export async function moveForum(id: number, direction: 'up' | 'down'): Promise<void> {
  const { results } = await db()
    .prepare('SELECT id FROM forums WHERE archived = 0 ORDER BY sort_order, name')
    .all<{ id: number }>();
  const ids = results.map((row) => row.id);
  const index = ids.indexOf(id);
  const target = direction === 'up' ? index - 1 : index + 1;
  if (index < 0 || target < 0 || target >= ids.length) return;
  [ids[index], ids[target]] = [ids[target]!, ids[index]!];
  await db().batch(
    ids.map((forumId, position) =>
      db().prepare('UPDATE forums SET sort_order = ? WHERE id = ?').bind((position + 1) * 10, forumId),
    ),
  );
}

