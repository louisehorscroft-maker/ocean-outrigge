/// <reference types="astro/client" />
/// <reference types="@astrojs/cloudflare/types.d.ts" />

declare namespace App {
  interface Locals {
    /** The signed-in member, or null. Set by src/middleware.ts on server-rendered routes. */
    user: import('./lib/auth').CurrentUser | null;
  }
}
