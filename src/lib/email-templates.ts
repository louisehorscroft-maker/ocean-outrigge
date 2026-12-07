import { escapeHtml } from './format';

const SITE_NAME = 'Ocean Outrigger';

/** One line, at most `length` characters, for email previews. */
export function excerpt(body: string, length = 200): string {
  const flat = body.replace(/\s+/g, ' ').trim();
  return flat.length > length ? `${flat.slice(0, length - 1).trimEnd()}…` : flat;
}

interface Footer {
  reason: string;
  manageUrl: string;
  unsubscribeUrl: string;
}

function textFooter({ reason, manageUrl, unsubscribeUrl }: Footer): string {
  return ['--', reason, `Manage notifications: ${manageUrl}`, `Unsubscribe: ${unsubscribeUrl}`].join('\n');
}

function htmlLayout(content: string, { reason, manageUrl, unsubscribeUrl }: Footer): string {
  return `<!doctype html>
<html lang="en-GB">
<body style="margin:0;padding:24px;background:#ffffff;color:#1b2a33;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;font-size:16px;line-height:1.5;">
<div style="max-width:560px;margin:0 auto;">
<p style="margin:0 0 24px;font-size:18px;font-weight:700;">${SITE_NAME}</p>
${content}
<hr style="margin:32px 0 16px;border:0;border-top:1px solid #d7e1e6;">
<p style="margin:0 0 8px;font-size:14px;color:#546874;">${escapeHtml(reason)}</p>
<p style="margin:0;font-size:14px;color:#546874;"><a href="${escapeHtml(manageUrl)}" style="color:#0b5c7a;">Manage notifications</a> · <a href="${escapeHtml(unsubscribeUrl)}" style="color:#0b5c7a;">Unsubscribe</a></p>
</div>
</body>
</html>`;
}

export interface PostNotification {
  kind: 'thread' | 'reply';
  threadTitle: string;
  forumName: string;
  authorName: string;
  body: string;
  postUrl: string;
  manageUrl: string;
  unsubscribeUrl: string;
}

export function postNotificationEmail(n: PostNotification): { subject: string; text: string; html: string } {
  const subject = n.kind === 'thread' ? `New thread in ${n.forumName}: ${n.threadTitle}` : `New reply: ${n.threadTitle}`;
  const intro =
    n.kind === 'thread'
      ? `${n.authorName} started a new thread in ${n.forumName}.`
      : `${n.authorName} replied to "${n.threadTitle}" in ${n.forumName}.`;
  const reason =
    n.kind === 'thread'
      ? `You are getting this because you follow ${n.forumName}.`
      : `You are getting this because you follow this thread.`;
  const footer = { reason, manageUrl: n.manageUrl, unsubscribeUrl: n.unsubscribeUrl };
  const quote = excerpt(n.body);

  const text = [SITE_NAME, '', intro, '', n.threadTitle, `"${quote}"`, '', `Read it: ${n.postUrl}`, '', textFooter(footer)].join('\n');
  const html = htmlLayout(
    `<p style="margin:0 0 16px;">${escapeHtml(intro)}</p>
<p style="margin:0 0 8px;font-weight:700;">${escapeHtml(n.threadTitle)}</p>
<p style="margin:0 0 24px;padding:12px 16px;background:#f3f7f9;border-left:4px solid #0b5c7a;">${escapeHtml(quote)}</p>
<p style="margin:0;"><a href="${escapeHtml(n.postUrl)}" style="display:inline-block;padding:10px 18px;background:#0b5c7a;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:600;">Read the post</a></p>`,
    footer,
  );
  return { subject, text, html };
}

export interface DigestItem {
  threadTitle: string;
  forumName: string;
  authorName: string;
  body: string;
  postUrl: string;
  isNewThread: boolean;
}

export function digestEmail(
  items: DigestItem[],
  links: { manageUrl: string; unsubscribeUrl: string },
): { subject: string; text: string; html: string } {
  const count = items.length;
  const subject = `Your daily forum digest: ${count} new ${count === 1 ? 'post' : 'posts'}`;
  const footer = {
    reason: 'You are getting this daily digest because of the forums and threads you follow.',
    ...links,
  };

  // Group by thread, keeping the order items arrived in
  const groups = new Map<string, DigestItem[]>();
  for (const item of items) {
    const key = `${item.forumName}\u0000${item.threadTitle}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }

  const textGroups = [...groups.values()].map((group) => {
    const first = group[0]!;
    const lines = group.map(
      (item) => `- ${item.isNewThread ? 'New thread by' : 'Reply from'} ${item.authorName}: "${excerpt(item.body, 140)}"\n  ${item.postUrl}`,
    );
    return [`${first.threadTitle} (${first.forumName})`, ...lines].join('\n');
  });
  const text = [SITE_NAME, '', `Here is what is new in the forum since your last digest.`, '', textGroups.join('\n\n'), '', textFooter(footer)].join('\n');

  const htmlGroups = [...groups.values()]
    .map((group) => {
      const first = group[0]!;
      const rows = group
        .map(
          (item) => `<li style="margin:0 0 12px;"><span style="color:#546874;">${item.isNewThread ? 'New thread by' : 'Reply from'} ${escapeHtml(item.authorName)}</span><br>
${escapeHtml(excerpt(item.body, 140))}<br>
<a href="${escapeHtml(item.postUrl)}" style="color:#0b5c7a;">Read the post</a></li>`,
        )
        .join('\n');
      return `<h2 style="margin:24px 0 8px;font-size:17px;">${escapeHtml(first.threadTitle)} <span style="font-weight:400;color:#546874;">(${escapeHtml(first.forumName)})</span></h2>
<ul style="margin:0;padding:0 0 0 18px;">${rows}</ul>`;
    })
    .join('\n');
  const html = htmlLayout(`<p style="margin:0;">Here is what is new in the forum since your last digest.</p>\n${htmlGroups}`, footer);
  return { subject, text, html };
}
