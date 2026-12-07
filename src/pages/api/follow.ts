import type { APIRoute } from 'astro';
import { safeRedirect } from '../../lib/auth';
import { setFlash } from '../../lib/flash';
import { getForumById } from '../../lib/moderation';
import { setForumFollow, setThreadFollow } from '../../lib/notifications';
import { db } from '../../lib/db';

export const prerender = false;

/** Follow or unfollow a forum or thread. Signed-in members only. */
export const POST: APIRoute = async ({ request, locals, cookies, redirect }) => {
  const form = await request.formData();
  const returnTo = safeRedirect(String(form.get('return') ?? ''), '/forum/');
  const user = locals.user;
  if (!user?.display_name) return redirect(`/login/?next=${encodeURIComponent(returnTo)}`, 303);

  const type = form.get('type');
  const idValue = String(form.get('id') ?? '');
  const follow = form.get('follow') === '1';
  if (!/^\d+$/.test(idValue) || (type !== 'forum' && type !== 'thread')) {
    return new Response('Bad request', { status: 400 });
  }
  const id = Number(idValue);

  if (type === 'forum') {
    const forum = await getForumById(id);
    if (!forum || (forum.archived && follow)) return new Response(null, { status: 404 });
    await setForumFollow(user.id, id, follow);
    const noun = forum.type === 'race' ? 'this race' : 'this forum';
    setFlash(cookies, follow ? `You are following ${noun}. We will email you about new threads.` : `You have unfollowed ${noun}.`);
  } else {
    // Only threads the member can see
    const thread = await db()
      .prepare(`SELECT id FROM threads WHERE id = ? AND (status = 'visible' OR (status = 'pending' AND user_id = ?))`)
      .bind(id, user.id)
      .first();
    if (!thread && follow) return new Response(null, { status: 404 });
    await setThreadFollow(user.id, id, follow);
    setFlash(cookies, follow ? 'You are following this thread. We will email you about new replies.' : 'You have unfollowed this thread.');
  }

  return redirect(returnTo, 303);
};
