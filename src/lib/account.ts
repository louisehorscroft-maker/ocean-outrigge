import { db, now } from './db';

export const DISPLAY_NAME_MIN = 3;
export const DISPLAY_NAME_MAX = 30;
export const CLUB_MAX = 60;

const RESERVED_NAMES = ['deleted member', 'admin', 'administrator', 'moderator', 'ocean outrigger'];

/** Returns an error message, or null if the display name is acceptable. */
export function validateDisplayName(name: string): string | null {
  if (name.length < DISPLAY_NAME_MIN || name.length > DISPLAY_NAME_MAX) {
    return `Your display name must be between ${DISPLAY_NAME_MIN} and ${DISPLAY_NAME_MAX} characters.`;
  }
  if (!/^[\p{L}\p{N}][\p{L}\p{N} .'_-]*$/u.test(name)) {
    return 'Your display name can only use letters, numbers, spaces, hyphens, apostrophes, full stops and underscores, and must start with a letter or number.';
  }
  if (RESERVED_NAMES.includes(name.toLowerCase())) {
    return 'That display name is reserved. Please choose another.';
  }
  return null;
}

export function validateClub(club: string): string | null {
  if (club.length > CLUB_MAX) return `Your club name must be ${CLUB_MAX} characters or fewer.`;
  return null;
}

/** Collapse whitespace in a single-line form value. */
export function cleanLine(value: FormDataEntryValue | null): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

/** Case-insensitive check, ignoring the member's own current name. */
export async function isDisplayNameTaken(name: string, exceptUserId: number): Promise<boolean> {
  const row = await db()
    .prepare('SELECT id FROM users WHERE display_name = ? COLLATE NOCASE AND id != ?')
    .bind(name, exceptUserId)
    .first();
  return row !== null;
}

/** Update display name and club. Returns false if the name was taken in the meantime. */
export async function updateProfile(userId: number, displayName: string, club: string | null): Promise<boolean> {
  try {
    await db()
      .prepare('UPDATE users SET display_name = ?, club = ? WHERE id = ?')
      .bind(displayName, club, userId)
      .run();
    return true;
  } catch (error) {
    if (String(error).includes('UNIQUE')) return false;
    throw error;
  }
}

export type EmailFrequency = 'instant' | 'daily' | 'off';
export const EMAIL_FREQUENCIES: EmailFrequency[] = ['instant', 'daily', 'off'];

export async function updateEmailFrequency(userId: number, frequency: EmailFrequency): Promise<void> {
  await db().prepare('UPDATE users SET email_frequency = ? WHERE id = ?').bind(frequency, userId).run();
}

export interface FollowedForum {
  id: number;
  slug: string;
  name: string;
  type: string;
}

export interface FollowedThread {
  id: number;
  title: string;
  forum_slug: string;
  forum_name: string;
}

export async function listFollows(userId: number): Promise<{ forums: FollowedForum[]; threads: FollowedThread[] }> {
  const [forums, threads] = await db().batch([
    db()
      .prepare(
        `SELECT f.id, f.slug, f.name, f.type FROM forum_follows ff
         JOIN forums f ON f.id = ff.forum_id
         WHERE ff.user_id = ? ORDER BY f.sort_order, f.name`,
      )
      .bind(userId),
    db()
      .prepare(
        `SELECT t.id, t.title, f.slug AS forum_slug, f.name AS forum_name FROM thread_follows tf
         JOIN threads t ON t.id = tf.thread_id
         JOIN forums f ON f.id = t.forum_id
         WHERE tf.user_id = ? AND t.status != 'hidden'
         ORDER BY t.last_post_at DESC`,
      )
      .bind(userId),
  ]);
  return {
    forums: (forums?.results ?? []) as FollowedForum[],
    threads: (threads?.results ?? []) as FollowedThread[],
  };
}

export async function unfollowForum(userId: number, forumId: number): Promise<void> {
  await db().prepare('DELETE FROM forum_follows WHERE user_id = ? AND forum_id = ?').bind(userId, forumId).run();
}

export async function unfollowThread(userId: number, threadId: number): Promise<void> {
  await db().prepare('DELETE FROM thread_follows WHERE user_id = ? AND thread_id = ?').bind(userId, threadId).run();
}

/**
 * Delete an account. Personal data, sessions, login tokens, follows and queued
 * notifications are removed. Posts are kept and shown as by "Deleted member".
 */
export async function deleteAccount(userId: number, email: string): Promise<void> {
  await db().batch([
    db().prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId),
    db().prepare('DELETE FROM login_tokens WHERE email = ?').bind(email),
    db().prepare('DELETE FROM forum_follows WHERE user_id = ?').bind(userId),
    db().prepare('DELETE FROM thread_follows WHERE user_id = ?').bind(userId),
    db().prepare('DELETE FROM notification_queue WHERE user_id = ?').bind(userId),
    db()
      .prepare(
        `UPDATE users SET email = NULL, display_name = NULL, club = NULL,
           email_frequency = 'off', deleted_at = ? WHERE id = ?`,
      )
      .bind(now(), userId),
  ]);
}
