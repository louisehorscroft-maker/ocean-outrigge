import type { APIRoute } from 'astro';
import { safeRedirect } from '../../lib/auth';
import { inBackground, notifyNewPosts } from '../../lib/notifications';
import { setFlash } from '../../lib/flash';
import {
  approveMember,
  banMember,
  getMemberRole,
  isAdmin,
  moveForum,
  rejectMember,
  setForumArchived,
  setPostHidden,
  setThreadHidden,
  setThreadLocked,
  setThreadPinned,
  unbanMember,
} from '../../lib/moderation';

export const prerender = false;

/**
 * All moderation buttons post here. Admin only (also enforced by the
 * middleware). Redirects back to the page the button was on.
 */
export const POST: APIRoute = async ({ request, locals, cookies, redirect }) => {
  if (!isAdmin(locals.user)) return new Response(null, { status: 404 });

  const form = await request.formData();
  const action = String(form.get('action') ?? '');
  const idValue = String(form.get('id') ?? '');
  const returnTo = safeRedirect(String(form.get('return') ?? ''), '/admin/');
  if (!/^\d+$/.test(idValue)) return new Response('Missing id', { status: 400 });
  const id = Number(idValue);

  const memberActions = ['approve-member', 'reject-member', 'ban-member', 'unban-member'];
  if (memberActions.includes(action)) {
    const member = await getMemberRole(id);
    if (!member) return new Response('Member not found', { status: 404 });
    if (member.role === 'admin' && action !== 'approve-member') {
      setFlash(cookies, 'Admins cannot be banned.');
      return redirect(returnTo, 303);
    }
  }

  let message: string;
  switch (action) {
    case 'approve-member': {
      const published = await approveMember(id);
      // Tell followers about everything that has just been published
      inBackground(locals, notifyNewPosts(published.map((post) => post.id)));
      message =
        published.length > 0
          ? `Member approved and ${published.length === 1 ? '1 post' : `${published.length} posts`} published.`
          : 'Member approved.';
      break;
    }
    case 'reject-member':
      await rejectMember(id);
      message = 'Member rejected and banned. Their waiting posts have been hidden.';
      break;
    case 'ban-member':
      await banMember(id);
      message = 'Member banned and signed out.';
      break;
    case 'unban-member':
      await unbanMember(id);
      message = 'Ban lifted. The member can sign in and post again.';
      break;
    case 'hide-post':
    case 'unhide-post':
      await setPostHidden(id, action === 'hide-post');
      message = action === 'hide-post' ? 'Post hidden.' : 'Post is visible again.';
      break;
    case 'hide-thread':
    case 'unhide-thread':
      await setThreadHidden(id, action === 'hide-thread');
      message = action === 'hide-thread' ? 'Thread hidden.' : 'Thread is visible again.';
      break;
    case 'lock-thread':
    case 'unlock-thread':
      await setThreadLocked(id, action === 'lock-thread');
      message = action === 'lock-thread' ? 'Thread locked.' : 'Thread unlocked.';
      break;
    case 'pin-thread':
    case 'unpin-thread':
      await setThreadPinned(id, action === 'pin-thread');
      message = action === 'pin-thread' ? 'Thread pinned.' : 'Thread unpinned.';
      break;
    case 'archive-forum':
    case 'unarchive-forum':
      await setForumArchived(id, action === 'archive-forum');
      message = action === 'archive-forum' ? 'Forum archived.' : 'Forum restored.';
      break;
    case 'move-forum-up':
    case 'move-forum-down':
      await moveForum(id, action === 'move-forum-up' ? 'up' : 'down');
      message = 'Forum order updated.';
      break;
    default:
      return new Response('Unknown action', { status: 400 });
  }

  setFlash(cookies, message);
  return redirect(returnTo, 303);
};
