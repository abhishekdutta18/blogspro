/**
 * Account link for the site header. Given the JSON from GET /auth/me (the VPS API on this
 * origin), returns where a signed-in visitor's header link should go, or null to keep "Sign in".
 *
 * This only picks a link. It grants nothing: /admin.html checks the session again, nginx puts it
 * behind Authentik, and the API rejects admin calls from non-admins.
 *
 * The ?v=vps1 matches login.astro's redirects, so a copy of the page cached before the VPS move
 * is never reused.
 */

const ADMIN_LINK = Object.freeze({ href: '/admin.html?v=vps1', label: 'Admin' });
const ACCOUNT_LINK = Object.freeze({ href: '/account.html?v=vps1', label: 'Account' });

/**
 * @param {unknown} me Parsed /auth/me response; anything malformed counts as signed out.
 * @returns {{ href: string, label: string } | null}
 */
export function accountLinkFor(me) {
  if (!me || typeof me !== 'object' || me.authenticated !== true) return null;
  const user = me.user;
  if (!user || typeof user !== 'object') return null;
  return { ...(user.role === 'admin' ? ADMIN_LINK : ACCOUNT_LINK) };
}
