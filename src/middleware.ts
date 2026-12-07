import { defineMiddleware } from 'astro:middleware';
import { SESSION_COOKIE, clearSessionCookie, deleteAllSessions, getSessionUser, touchLastSeen } from './lib/auth';

/**
 * Loads the signed-in member from the session cookie on every server-rendered
 * route and makes it available as Astro.locals.user. Banned members are signed
 * out everywhere.
 *
 * Cross-site request forgery protection: any request that changes something
 * (not GET or HEAD) must come from a page on this site, so its Origin header
 * must match. Browsers always send Origin on form posts. This backs up Astro's
 * built-in check (security.checkOrigin), which lets requests with no Origin
 * through. Exempt: the cron endpoint (called by a scheduled job, protected by
 * a secret header) and unsubscribe links (signed, and email providers send
 * one-click unsubscribe requests without an Origin header).
 */
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const ORIGIN_EXEMPT_PREFIXES = ['/api/cron/', '/unsubscribe'];

export const onRequest = defineMiddleware(async (context, next) => {
  context.locals.user = null;
  if (context.isPrerendered) return next();

  const { request, url } = context;
  if (
    !SAFE_METHODS.has(request.method) &&
    !ORIGIN_EXEMPT_PREFIXES.some((prefix) => url.pathname.startsWith(prefix)) &&
    request.headers.get('Origin') !== url.origin
  ) {
    return new Response('This form could not be sent. Please go back, refresh the page and try again.', {
      status: 403,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }

  const token = context.cookies.get(SESSION_COOKIE)?.value;
  if (token) {
    const user = await getSessionUser(token);
    if (!user) {
      clearSessionCookie(context.cookies);
    } else if (user.status === 'banned') {
      await deleteAllSessions(user.id);
      clearSessionCookie(context.cookies);
    } else {
      context.locals.user = user;
      await touchLastSeen(user);
    }
  }

  // Admin pages do not exist as far as anyone else is concerned
  if ((url.pathname === '/admin' || url.pathname.startsWith('/admin/')) && context.locals.user?.role !== 'admin') {
    return new Response(null, { status: 404 });
  }

  const response = await next();
  // Pages that depend on who is signed in must never be cached
  if (context.cookies.has(SESSION_COOKIE) || context.locals.user) {
    try {
      response.headers.set('Cache-Control', 'private, no-store');
    } catch {
      // Some responses (such as Response.redirect) have immutable headers
    }
  }
  return response;
});
