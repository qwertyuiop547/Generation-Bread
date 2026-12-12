import { getRefreshToken } from "@/lib/authFetch";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL || "http://127.0.0.1:8000";

export const LOGOUT_GOODBYE_KEY = "gb_logout_goodbye";

export function markLogoutGoodbye() {
  try {
    sessionStorage.setItem(LOGOUT_GOODBYE_KEY, "1");
  } catch {
    /* ignore */
  }
}

/** Read-and-clear flag set right before logout redirect. */
export function consumeLogoutGoodbye(): boolean {
  try {
    if (sessionStorage.getItem(LOGOUT_GOODBYE_KEY) === "1") {
      sessionStorage.removeItem(LOGOUT_GOODBYE_KEY);
      return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}

export function clearAuthStorage() {
  localStorage.removeItem("spylt_user");
  localStorage.removeItem("spylt_access_token");
  localStorage.removeItem("spylt_refresh_token");
}

export async function releaseLoginSession() {
  const refresh = getRefreshToken();
  if (!refresh) return;

  try {
    const response = await fetch(`${API_BASE_URL}/api/auth/logout/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh }),
      keepalive: true,
      signal: AbortSignal.timeout(5000),
    });
    if (response.ok || response.status === 400) return true;
  } catch {
    // Keep the refresh token so the user can retry signing out.
  }
  window.alert("Could not sign out. Check your connection and try again.");
  return false;
}

export async function performLogout(
  // next-auth signOut has overloaded signatures; keep this loose on purpose
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  signOut: (options?: any) => Promise<any>
) {
  if ((await releaseLoginSession()) === false) return;
  markLogoutGoodbye();
  clearAuthStorage();
  await signOut({ redirect: false });
  window.location.href = "/";
}
