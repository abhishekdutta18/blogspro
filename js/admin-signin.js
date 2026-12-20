/**
 * admin-signin.js — where the admin page sends a visitor who has no site session.
 * nginx has already put them through Authentik, so one silent trip through the Authentik
 * sign-in route creates the session. If that did not stick, fall back to the login page.
 */
const ATTEMPT_KEY = 'bp_admin_signin_at';
const RETRY_WINDOW_MS = 30_000;

export function redirectToAdminSignIn() {
  const last = Number(sessionStorage.getItem(ATTEMPT_KEY) || 0);
  if (Date.now() - last < RETRY_WINDOW_MS) {
    window.location.replace('login.html?error=unauthorized&reason=logged_out');
    return;
  }
  sessionStorage.setItem(ATTEMPT_KEY, String(Date.now()));
  window.location.replace('/auth/login/authentik?next=/admin.html');
}
