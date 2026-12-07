const dateTimeFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/London',
});

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'Europe/London',
});

/** Format a Unix timestamp (seconds) as a UK date and time. */
export function formatDateTime(seconds: number): string {
  return dateTimeFormat.format(new Date(seconds * 1000));
}

/** ISO string for a <time datetime> attribute. */
export function isoDateTime(seconds: number): string {
  return new Date(seconds * 1000).toISOString();
}

/** Format an ISO date (YYYY-MM-DD), such as a race date, as "12 June 2027". */
export function formatDate(isoDate: string): string {
  return dateFormat.format(new Date(`${isoDate}T12:00:00Z`));
}

interface Author {
  author_name: string | null;
  author_club: string | null;
  author_deleted_at: number | null;
}

/** Display name and club for an author, handling deleted accounts. */
export function authorDisplay(author: Author): { name: string; club: string | null; deleted: boolean } {
  if (author.author_deleted_at || !author.author_name) {
    return { name: 'Deleted member', club: null, deleted: true };
  }
  return { name: author.author_name, club: author.author_club || null, deleted: false };
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>"']+/gi;
const TRAILING_PUNCTUATION = /[.,;:!?'")\]]+$/;

/** Escape a run of text and turn any URLs in it into nofollow links. */
function linkify(text: string): string {
  let html = '';
  let lastIndex = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    let url = match[0];
    // Leave trailing punctuation out of the link, but keep a closing bracket
    // that balances an opening one inside the URL
    const trailing = url.match(TRAILING_PUNCTUATION)?.[0] ?? '';
    url = url.slice(0, url.length - trailing.length);
    let rest = trailing;
    if (rest.startsWith(')') && url.includes('(')) {
      url += ')';
      rest = rest.slice(1);
    }
    const start = match.index ?? 0;
    const href = url.toLowerCase().startsWith('www.') ? `https://${url}` : url;
    html += escapeHtml(text.slice(lastIndex, start));
    html += `<a href="${escapeHtml(href)}" rel="nofollow ugc noopener">${escapeHtml(url)}</a>`;
    html += escapeHtml(rest);
    lastIndex = start + match[0].length;
  }
  return html + escapeHtml(text.slice(lastIndex));
}

/**
 * Render a plain-text post body as safe HTML. Everything is escaped,
 * blank lines start a new paragraph, single line breaks are kept and URLs
 * become links. No HTML or Markdown is interpreted.
 */
export function renderPostBody(body: string): string {
  return body
    .replace(/\r\n?/g, '\n')
    .trim()
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${paragraph.split('\n').map(linkify).join('<br />')}</p>`)
    .join('');
}

/** Parse a ?page= value. Returns null if it is not a positive whole number. */
export function parsePage(value: string | null): number | null {
  if (value === null) return 1;
  if (!/^[1-9]\d*$/.test(value)) return null;
  return Number(value);
}

export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);

/**
 * Title case for meta titles (house style), such as "Boat Hire and Seats".
 * Words that already contain capitals (OC6, McDonald) are left alone.
 */
export function titleCase(text: string): string {
  return text
    .split(' ')
    .map((word, index) => {
      if (/[A-Z]/.test(word.slice(1))) return word;
      if (index > 0 && SMALL_WORDS.has(word.toLowerCase())) return word.toLowerCase();
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
}
