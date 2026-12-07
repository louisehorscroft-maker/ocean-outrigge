import type { AstroCookies } from 'astro';
import { db, now } from './db';
import { randomToken, sha256Hex } from './crypto';

export interface CurrentUser {
  id: number;
  email: string;
  display_name: string | null;
  club: string | null;
  role: 'member' | 'admin';
  status: 'pending' | 'approved' | 'banned';
  email_frequency: 'instant' | 'daily' | 'off';
  last_seen_at: number | null;
}

export const SESSION_COOKIE = 'oo_session';
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const LOGIN_TOKEN_SECONDS = 15 * 60;
export const LOGIN_EMAIL_LIMIT = 3;
const LOGIN_EMAIL_WINDOW_SECONDS = 15 * 60;
const LAST_SEEN_INTERVAL_SECONDS = 5 * 60;

const USER_COLUMNS = 'u.id, u.email, u.display_name, u.club, u.role, u.status, u.email_frequency, u.last_seen_at';

export function normaliseEmail(value: FormDataEntryValue | null): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export function isValidEmail(email: string): boolean {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/** Only allow redirects to paths on this site, never to another origin. */
export function safeRedirect(value: string | null | undefined, fallback = '/forum/'): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return fallback;
  return value;
}

/** Login emails requested for this address in the last 15 minutes. */
export async function countRecentLoginEmails(email: string): Promise<number> {
  const row = await db()
    .prepare('SELECT COUNT(*) AS n FROM login_tokens WHERE email = ? AND created_at > ?')
    .bind(email, now() - LOGIN_EMAIL_WINDOW_SECONDS)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** Create a single-use login token. Only its hash is stored. Returns the raw token. */
export async function createLoginToken(email: string, redirectTo: string | null): Promise<string> {
  const token = randomToken(32);
  const time = now();
  await db().batch([
    // Tidy up old tokens. Recent ones are kept for rate limiting.
    db().prepare('DELETE FROM login_tokens WHERE expires_at < ?').bind(time - 24 * 60 * 60),
    db()
      .prepare('INSERT INTO login_tokens (email, token_hash, redirect_to, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
      .bind(email, await sha256Hex(token), redirectTo, time, time + LOGIN_TOKEN_SECONDS),
  ]);
  return token;
}

/** Check a login token is valid without using it up. */
export async function isLoginTokenValid(token: string): Promise<boolean> {
  if (!token) return false;
  const row = await db()
    .prepare('SELECT id FROM login_tokens WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?')
    .bind(await sha256Hex(token), now())
    .first();
  return row !== null;
}

/** Mark a login token as used, if it is valid. Atomic, so a token can only be used once. */
export async function consumeLoginToken(token: string): Promise<{ email: string; redirect_to: string | null } | null> {
  if (!token) return null;
  const time = now();
  return db()
    .prepare(
      `UPDATE login_tokens SET used_at = ?
       WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?
       RETURNING email, redirect_to`,
    )
    .bind(time, await sha256Hex(token), time)
    .first<{ email: string; redirect_to: string | null }>();
}

export async function getUserByEmail(email: string): Promise<CurrentUser | null> {
  return db().prepare(`SELECT ${USER_COLUMNS} FROM users u WHERE u.email = ?`).bind(email).first<CurrentUser>();
}

/** Find the member with this email, creating a new pending member if needed. */
export async function findOrCreateUser(email: string): Promise<{ user: CurrentUser; isNew: boolean }> {
  const existing = await getUserByEmail(email);
  if (existing) return { user: existing, isNew: false };
  await db().prepare('INSERT INTO users (email) VALUES (?) ON CONFLICT (email) DO NOTHING').bind(email).run();
  const user = await getUserByEmail(email);
  if (!user) throw new Error('Could not create user');
  return { user, isNew: true };
}

/** Create a 30-day session. Returns the raw value for the cookie. Only its hash is stored. */
export async function createSession(userId: number): Promise<string> {
  const token = randomToken(32);
  const time = now();
  await db().batch([
    db().prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at < ?').bind(userId, time),
    db()
      .prepare('INSERT INTO sessions (user_id, session_hash, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .bind(userId, await sha256Hex(token), time, time + SESSION_SECONDS),
  ]);
  return token;
}

/** The member for a session cookie value, or null if the session is missing or expired. */
export async function getSessionUser(token: string): Promise<CurrentUser | null> {
  return db()
    .prepare(
      `SELECT ${USER_COLUMNS}
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.session_hash = ? AND s.expires_at > ? AND u.deleted_at IS NULL`,
    )
    .bind(await sha256Hex(token), now())
    .first<CurrentUser>();
}

/** Record activity, at most every few minutes to avoid a write on every request. */
export async function touchLastSeen(user: CurrentUser): Promise<void> {
  const time = now();
  if (user.last_seen_at && time - user.last_seen_at < LAST_SEEN_INTERVAL_SECONDS) return;
  await db().prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').bind(time, user.id).run();
}

export async function deleteSession(token: string): Promise<void> {
  await db().prepare('DELETE FROM sessions WHERE session_hash = ?').bind(await sha256Hex(token)).run();
}

export async function deleteAllSessions(userId: number): Promise<void> {
  await db().prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId).run();
}

export function setSessionCookie(cookies: AstroCookies, token: string, url: URL): void {
  cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    // Always Secure on the live site (HTTPS). Plain-HTTP localhost is allowed
    // so sign-in works in every browser during development.
    secure: url.protocol === 'https:',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_SECONDS,
  });
}

export function clearSessionCookie(cookies: AstroCookies): void {
  cookies.delete(SESSION_COOKIE, { path: '/' });
}

/** Path to the login page that returns the member to `returnTo` afterwards. */
export function loginPath(returnTo: string): string {
  return `/login/?next=${encodeURIComponent(returnTo)}`;
}
