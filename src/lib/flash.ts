import type { AstroCookies } from 'astro';

const FLASH_COOKIE = 'oo_flash';

/** A one-off message shown on the next page, such as "Post hidden." */
export function setFlash(cookies: AstroCookies, message: string): void {
  cookies.set(FLASH_COOKIE, message, { path: '/', httpOnly: true, sameSite: 'lax', maxAge: 60 });
}

export function takeFlash(cookies: AstroCookies): string | null {
  const message = cookies.get(FLASH_COOKIE)?.value ?? null;
  if (message) cookies.delete(FLASH_COOKIE, { path: '/' });
  return message;
}
