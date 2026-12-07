import { env } from 'cloudflare:workers';

/** Cloudflare's documented test secret keys and the result each always gives. */
const TEST_SECRETS: Record<string, boolean> = {
  '1x0000000000000000000000000000000AA': true,
  '2x0000000000000000000000000000000AA': false,
};

/** Field name the Turnstile widget adds to the form. */
export const TURNSTILE_FIELD = 'cf-turnstile-response';

/** Verify a Turnstile token server side. */
export async function verifyTurnstile(token: FormDataEntryValue | null, ip: string | null): Promise<boolean> {
  const secret = env.TURNSTILE_SECRET_KEY;

  // In local development with a test secret, the outcome is fixed, so skip the
  // network call. This also lets the forum work offline.
  if (import.meta.env.DEV && secret in TEST_SECRETS) {
    return TEST_SECRETS[secret] ?? false;
  }

  if (typeof token !== 'string' || token.length === 0 || token.length > 2048) return false;

  const body = new FormData();
  body.append('secret', secret);
  body.append('response', token);
  if (ip) body.append('remoteip', ip);

  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body,
    });
    const result = (await response.json()) as { success?: boolean };
    return result.success === true;
  } catch (error) {
    console.error('Turnstile verification failed', error);
    return false;
  }
}
