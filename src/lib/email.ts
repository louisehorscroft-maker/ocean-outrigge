import { env } from 'cloudflare:workers';

export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
  headers?: Record<string, string>;
}

/**
 * Send an email with Resend's HTTP API. If RESEND_API_KEY is not set (local
 * development), the email is logged to the terminal instead, links included.
 */
export async function sendEmail(email: Email): Promise<void> {
  if (!env.RESEND_API_KEY) {
    if (!import.meta.env.DEV) {
      console.error('RESEND_API_KEY is not set, so this email was logged and not sent.');
    }
    console.log(
      [
        '',
        '========== EMAIL (not sent, RESEND_API_KEY is not set) ==========',
        `To: ${email.to}`,
        `From: ${env.EMAIL_FROM}`,
        `Subject: ${email.subject}`,
        ...Object.entries(email.headers ?? {}).map(([name, value]) => `${name}: ${value}`),
        '',
        email.text,
        '==================================================================',
        '',
      ].join('\n'),
    );
    return;
  }

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: [email.to],
      subject: email.subject,
      text: email.text,
      html: email.html,
      headers: email.headers,
    }),
  });

  if (!response.ok) {
    throw new Error(`Resend returned ${response.status}: ${await response.text()}`);
  }
}

/** Absolute URL on the site, for links in emails. */
export function siteUrl(path: string): string {
  return new URL(path, env.SITE_URL).toString();
}
