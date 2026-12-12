"use client";

import React, { createContext, useContext, useState, useEffect, ReactNode } from "react";
import { signOut, useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import LoginSessionWarning from "@/components/LoginSessionWarning";
import { authFetch, getRefreshToken, refreshAccessTokenShared, subscribeAuthTokens } from "@/lib/authFetch";
import { clearAuthStorage, releaseLoginSession } from "@/lib/logoutTransition";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL || "http://127.0.0.1:8000";

export interface User {
  name: string;
  email: string;
  role: "user" | "staff" | "admin";
  image?: string;
  provider?: "local" | "google";
}

export type AuthResult =
  | { ok: true }
  | { ok: false; error: string; code?: string; email?: string };

export type RegisterResult =
  | {
      ok: true;
      requiresVerification: true;
      email: string;
      message?: string;
      demoCode?: string;
    }
  | { ok: false; error: string };

export type ResendCodeResult =
  | { ok: true; message?: string; demoCode?: string }
  | { ok: false; error: string };

interface AuthContextType {
  user: User | null;
  accessToken: string | null;
  refreshToken: string | null;
  isLoggedIn: boolean;
  isAuthLoading: boolean;
  isAdmin: boolean;
  isStaff: boolean;
  login: (email: string, password: string) => Promise<AuthResult>;
  register: (name: string, email: string, password: string) => Promise<RegisterResult>;
  verifyEmailCode: (email: string, code: string, password?: string) => Promise<AuthResult>;
  resendVerificationCode: (email: string) => Promise<ResendCodeResult>;
  logout: () => void;
  updateUser: (updates: Partial<Pick<User, "name" | "image">>) => void;
  changePassword: (currentPassword: string, newPassword: string) => boolean;
  refreshAccessToken: () => Promise<boolean>;
  apiFetch: (url: string, options?: RequestInit) => Promise<Response>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  accessToken: null,
  refreshToken: null,
  isLoggedIn: false,
  isAuthLoading: true,
  isAdmin: false,
  isStaff: false,
  login: async () => ({ ok: false, error: "Not ready." }),
  register: async () => ({ ok: false, error: "Not ready." }),
  verifyEmailCode: async () => ({ ok: false, error: "Not ready." }),
  resendVerificationCode: async () => ({ ok: false, error: "Not ready." }),
  logout: () => {},
  updateUser: () => {},
  changePassword: () => false,
  refreshAccessToken: async () => false,
  apiFetch: async () => new Response(),
});

export const useAuth = () => useContext(AuthContext);

let googleExchange: Promise<Response> | null = null;

function exchangeGoogleSession() {
  if (!googleExchange) {
    googleExchange = fetch("/api/auth/django-jwt", { method: "POST" }).finally(() => {
      googleExchange = null;
    });
  }
  return googleExchange.then((response) => response.clone());
}

function rememberLocalUser(entry: {
  name: string;
  email: string;
  password?: string;
  role?: string;
  provider?: string;
}) {
  const usersRaw = localStorage.getItem("spylt_users") || "[]";
  const users = JSON.parse(usersRaw) as Array<Record<string, string>>;
  const idx = users.findIndex((u) => u.email === entry.email);
  const next = {
    name: entry.name,
    email: entry.email,
    password: entry.password ?? "",
    role: entry.role ?? "user",
    provider: entry.provider ?? "local",
  };
  if (idx === -1) users.push(next);
  else users[idx] = { ...users[idx], ...next };
  localStorage.setItem("spylt_users", JSON.stringify(users));
}

function findLegacyLocalAccount(email: string, password: string) {
  try {
    const usersRaw = localStorage.getItem("spylt_users") || "[]";
    const users = JSON.parse(usersRaw) as Array<{
      email?: string;
      password?: string;
      name?: string;
      provider?: string;
    }>;
    return (
      users.find(
        (u) =>
          u.email?.toLowerCase() === email.toLowerCase() &&
          u.password === password &&
          u.provider !== "google"
      ) || null
    );
  } catch {
    return null;
  }
}

async function parseErrorMessage(res: Response, fallback: string) {
  try {
    const data = await res.json();
    if (typeof data?.error === "string") return data.error;
    if (typeof data?.detail === "string") return data.detail;
    if (data?.email?.[0]) return String(data.email[0]);
    if (data?.password?.[0]) return String(data.password[0]);
    if (data?.name?.[0]) return String(data.name[0]);
  } catch {
    /* ignore */
  }
  if (res.status === 429) {
    return "Too many login attempts. Please wait a minute and try again.";
  }
  return fallback;
}

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState<string | null>(null);
  const [showSessionWarning, setShowSessionWarning] = useState(false);
  const [googleExchangeFinished, setGoogleExchangeFinished] = useState(false);
  const { data: session, status } = useSession();
  const [localResolved, setLocalResolved] = useState(false);
  const router = useRouter();
  const googleEmail = session?.user?.email;
  const googleName = session?.user?.name;
  const googleImage = session?.user?.image;
  const needsGoogleExchange = status === "authenticated" && !!googleEmail && !accessToken && !googleExchangeFinished;
  const isAuthLoading = !localResolved || (!accessToken && (status === "loading" || needsGoogleExchange));

  useEffect(() => {
    let cancelled = false;

    const restoreStoredSession = async () => {
      try {
        const storedUser = localStorage.getItem("spylt_user");
        if (!storedUser || !getRefreshToken()) return;

        const response = await authFetch(`${API_BASE_URL}/api/auth/me/`, { cache: "no-store" });
        if (cancelled) return;
        if (response.status === 401) {
          if (getRefreshToken()) return;
          clearAuthStorage();
          await signOut({ redirect: false }).catch(() => {});
          return;
        }
        if (!response.ok) return;

        setAccessToken(localStorage.getItem("spylt_access_token"));
        setRefreshToken(getRefreshToken());
        setUser(JSON.parse(storedUser));
      } catch {
        // Keep the browser signed out until its session can be validated.
      } finally {
        if (!cancelled) setLocalResolved(true);
      }
    };

    void restoreStoredSession();
    return () => {
      cancelled = true;
    };
  }, []);

  // Keep React token state aligned when authFetch silently refreshes JWTs.
  useEffect(() => {
    return subscribeAuthTokens((access, refresh) => {
      setAccessToken(access);
      setRefreshToken(refresh);
      if (!access && !refresh && localStorage.getItem("spylt_user")) {
        clearAuthStorage();
        setUser(null);
        setGoogleExchangeFinished(true);
        void signOut({ redirect: false }).catch(() => {});
      }
    });
  }, []);

  // A Google identity becomes an app session only after Django grants the slot.
  useEffect(() => {
    if (!localResolved || !needsGoogleExchange) return;
    let cancelled = false;

    const exchangeGoogleJwt = async () => {
      let conflict = false;
      try {
        const res = await exchangeGoogleSession();
        const data = await res.json();
        if (cancelled) return;
        if (res.ok && data.access && data.refresh) {
          const userData: User = {
            name: data.user?.name || googleName || "Google User",
            email: data.user?.email || googleEmail || "",
            role: data.user?.role || "user",
            image: googleImage || undefined,
            provider: "google",
          };
          localStorage.setItem("spylt_access_token", data.access);
          localStorage.setItem("spylt_refresh_token", data.refresh);
          localStorage.setItem("spylt_user", JSON.stringify(userData));
          setAccessToken(data.access);
          setRefreshToken(data.refresh);
          setUser(userData);
          return;
        }
        conflict = res.status === 409 && data.code === "ACCOUNT_ALREADY_SIGNED_IN";
      } catch {
        // Return to sign-in when the session exchange cannot finish.
      }
      if (cancelled) return;
      setGoogleExchangeFinished(true);
      if (conflict) setShowSessionWarning(true);
      router.replace(conflict ? "/login" : "/login?error=GoogleSession");
      await signOut({ redirect: false }).catch(() => {});
    };

    void exchangeGoogleJwt();
    return () => {
      cancelled = true;
    };
  }, [localResolved, needsGoogleExchange, googleEmail, googleName, googleImage, router]);

  const applyJwtSession = (data: {
    access: string;
    refresh: string;
    user: { name: string; email: string; role: string };
  }) => {
    setAccessToken(data.access);
    setRefreshToken(data.refresh);

    const userData: User = {
      name: data.user.name,
      email: data.user.email,
      role: data.user.role as User["role"],
      provider: "local",
    };
    setUser(userData);

    localStorage.setItem("spylt_access_token", data.access);
    localStorage.setItem("spylt_refresh_token", data.refresh);
    localStorage.setItem("spylt_user", JSON.stringify(userData));
    setShowSessionWarning(false);
  };

  const jwtLoginRequest = async (email: string, password: string) => {
    const res = await fetch(`${API_BASE_URL}/api/auth/jwt/login/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    if (res.status === 409) setShowSessionWarning(true);
    return res;
  };

  const migrateLegacyAccount = async (email: string, password: string, name: string) => {
    const reg = await fetch(`${API_BASE_URL}/api/auth/register/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, email, password }),
    });

    if (reg.status === 201) {
      const data = await reg.json().catch(() => ({}));
      if (data.demo_code) {
        await fetch(`${API_BASE_URL}/api/auth/verify-email/`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, code: data.demo_code }),
        });
      }
      return true;
    }

    // Account already on server — cannot reclaim with a different password.
    return false;
  };

  const register = async (name: string, email: string, password: string): Promise<RegisterResult> => {
    try {
      if (password.length < 10) {
        return { ok: false, error: "Password must be at least 10 characters." };
      }

      const normalizedEmail = email.trim().toLowerCase();
      const res = await fetch(`${API_BASE_URL}/api/auth/register/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), email: normalizedEmail, password }),
      });

      if (!res.ok) {
        return {
          ok: false,
          error: await parseErrorMessage(res, "Could not create account."),
        };
      }

      const data = await res.json().catch(() => ({}));
      return {
        ok: true,
        requiresVerification: true,
        email: data.email || normalizedEmail,
        message: data.message,
        demoCode: data.demo_code,
      };
    } catch {
      return {
        ok: false,
        error:
          "Unable to reach the server. Check your connection, wait a few seconds if the API is waking up, then try again.",
      };
    }
  };

  const verifyEmailCode = async (
    email: string,
    code: string,
    password?: string
  ): Promise<AuthResult> => {
    try {
      const normalizedEmail = email.trim().toLowerCase();
      const res = await fetch(`${API_BASE_URL}/api/auth/verify-email/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: normalizedEmail, code: code.trim() }),
      });

      if (!res.ok) {
        return {
          ok: false,
          error: await parseErrorMessage(res, "Invalid or expired verification code."),
        };
      }

      if (password) {
        const loginRes = await jwtLoginRequest(normalizedEmail, password);
        if (!loginRes.ok) {
          return {
            ok: false,
            error: await parseErrorMessage(
              loginRes,
              "Email verified! Please sign in with your password."
            ),
          };
        }
        const loginData = await loginRes.json();
        applyJwtSession(loginData);
        rememberLocalUser({
          name: loginData.user?.name || normalizedEmail.split("@")[0] || "Customer",
          email: normalizedEmail,
          password,
          role: loginData.user?.role,
          provider: "local",
        });
      }

      return { ok: true };
    } catch {
      return {
        ok: false,
        error:
          "Unable to reach the server. Check your connection, wait a few seconds if the API is waking up, then try again.",
      };
    }
  };

  const resendVerificationCode = async (email: string): Promise<ResendCodeResult> => {
    try {
      const normalizedEmail = email.trim().toLowerCase();
      const res = await fetch(`${API_BASE_URL}/api/auth/resend-code/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: normalizedEmail }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          error: data.error || "Could not resend verification code.",
        };
      }

      return {
        ok: true,
        message: data.message,
        demoCode: data.demo_code,
      };
    } catch {
      return {
        ok: false,
        error: "Unable to reach the server. Please try again.",
      };
    }
  };

  const login = async (email: string, password: string): Promise<AuthResult> => {
    try {
      let res = await jwtLoginRequest(email, password);

      if (res.ok) {
        const data = await res.json();
        applyJwtSession(data);
        rememberLocalUser({
          name: data.user.name,
          email: data.user.email,
          password,
          role: data.user.role,
          provider: "local",
        });
        return { ok: true };
      }

      if (res.status === 403) {
        const errData = await res.json().catch(() => ({}));
        if (errData?.code === "EMAIL_NOT_VERIFIED") {
          return {
            ok: false,
            error:
              errData.error ||
              "Please verify your email with the 6-digit code before signing in.",
            code: "EMAIL_NOT_VERIFIED",
            email: errData.email || email,
          };
        }
      }

      if (res.status === 429) {
        return {
          ok: false,
          error: await parseErrorMessage(
            res,
            "Too many login attempts. Please wait a minute and try again."
          ),
        };
      }

      if (res.status === 409) {
        return {
          ok: false,
          error: await parseErrorMessage(res, "Your account is already signed in on another device or browser."),
          code: "ACCOUNT_ALREADY_SIGNED_IN",
        };
      }

      // Migrate accounts that were previously saved only in localStorage.
      const legacy = findLegacyLocalAccount(email, password);
      if (legacy) {
        const migrated = await migrateLegacyAccount(
          email,
          password,
          legacy.name || email.split("@")[0] || "Customer"
        );
        if (migrated) {
          res = await jwtLoginRequest(email, password);
          if (res.ok) {
            const data = await res.json();
            applyJwtSession(data);
            return { ok: true };
          }
        }
      }

      return {
        ok: false,
        error: await parseErrorMessage(res, "Invalid email or password."),
      };
    } catch {
      return {
        ok: false,
        error:
          "Unable to reach the server. Check your connection, wait a few seconds if the API is waking up, then try again.",
      };
    }
  };

  const updateUser = (updates: Partial<Pick<User, "name" | "image">>) => {
    if (!user) return;
    const updatedUser = { ...user, ...updates };
    setUser(updatedUser);
    localStorage.setItem("spylt_user", JSON.stringify(updatedUser));

    const usersRaw = localStorage.getItem("spylt_users") || "[]";
    const users = JSON.parse(usersRaw);
    const idx = users.findIndex((u: { email: string }) => u.email === user.email);
    if (idx !== -1) {
      if (updates.name) users[idx].name = updates.name;
      if (updates.image) users[idx].image = updates.image;
      localStorage.setItem("spylt_users", JSON.stringify(users));
    }
  };

  const changePassword = (currentPassword: string, newPassword: string): boolean => {
    if (!user) return false;
    const usersRaw = localStorage.getItem("spylt_users") || "[]";
    const users = JSON.parse(usersRaw);
    const idx = users.findIndex(
      (u: { email: string; password: string }) =>
        u.email === user.email && u.password === currentPassword
    );
    if (idx === -1) return false;
    users[idx].password = newPassword;
    localStorage.setItem("spylt_users", JSON.stringify(users));
    return true;
  };

  const logout = async () => {
    if ((await releaseLoginSession()) === false) return;
    clearAuthStorage();
    setUser(null);
    setAccessToken(null);
    setRefreshToken(null);
    setShowSessionWarning(false);
    setGoogleExchangeFinished(true);
    await signOut({ redirect: false }).catch(() => {});
  };

  const refreshAccessToken = async (): Promise<boolean> => {
    // Shared single-flight refresh keeps React state aligned with localStorage.
    return refreshAccessTokenShared((access, refresh) => {
      setAccessToken(access);
      setRefreshToken(refresh);
    });
  };

  const apiFetch = async (url: string, options: RequestInit = {}): Promise<Response> => {
    // Central auth: always attach Bearer, FormData-safe, auto-refresh on 401.
    return authFetch(url, options);
  };

  if (!localResolved) {
    return (
      <AuthContext.Provider
        value={{
          user: null,
          accessToken: null,
          refreshToken: null,
          isLoggedIn: false,
          isAuthLoading: true,
          isAdmin: false,
          isStaff: false,
          login: async () => ({ ok: false, error: "Not ready." }),
          register: async () => ({ ok: false, error: "Not ready." }),
          verifyEmailCode: async () => ({ ok: false, error: "Not ready." }),
          resendVerificationCode: async () => ({ ok: false, error: "Not ready." }),
          logout: () => {},
          updateUser: () => {},
          changePassword: () => false,
          refreshAccessToken: async () => false,
          apiFetch: async () => new Response(null, { status: 503 }),
        }}
      >
        {children}
      </AuthContext.Provider>
    );
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        accessToken,
        refreshToken,
        isLoggedIn: !!user && !!accessToken,
        isAuthLoading,
        isAdmin: user?.role === "admin",
        isStaff: user?.role === "staff" || user?.role === "admin",
        login,
        register,
        verifyEmailCode,
        resendVerificationCode,
        logout,
        updateUser,
        changePassword,
        refreshAccessToken,
        apiFetch,
      }}
    >
      {children}
      {showSessionWarning && <LoginSessionWarning onClose={() => setShowSessionWarning(false)} />}
    </AuthContext.Provider>
  );
};
