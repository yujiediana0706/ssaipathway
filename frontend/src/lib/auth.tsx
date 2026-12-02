"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useRef,
  type ReactNode,
} from "react";
import {
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  updateProfile,
  sendPasswordResetEmail,
  type User,
} from "firebase/auth";
import { getFirebaseAuth, authHeaders } from "@/lib/firebase";
import { AUTH_SESSION_TTL_MS, isAuthSessionExpired } from "@/lib/authSession";
import {
  applyAuthSession,
  clearStoredUser,
  type StoredUser,
} from "@/lib/userStore";
import { reconcileUserScope } from "@/lib/userScope";

export interface AuthProfile {
  id: string;
  name: string;
  email?: string | null;
  current_role?: string | null;
  target_role?: string | null;
  experience?: string | null;
  skills?: string[] | null;
  interests?: string | null;
  user_type?: string | null;
  personality?: string | null;
  coach_note?: string | null;
}

interface AuthContextValue {
  user: User | null;
  profile: AuthProfile | null;
  storedUser: StoredUser | null;
  loading: boolean; // 初始会话恢复中
  authTimedOut: boolean; // SDK 首次回调超时（网络不可达等），避免界面永久转圈
  retryAuth: () => void; // 重新等待 SDK 回调
  signUp: (
    name: string,
    email: string,
    password: string
  ) => Promise<{ needsConfirmation: boolean; emailSent: boolean; error: string | null }>;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
  resendConfirmation: (email: string) => Promise<{ error: string | null }>;
  resetPassword: (email: string) => Promise<{ error: string | null }>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** SDK 首次回调最长等待时间；超时后展示可重试的提示，避免永久转圈 */
const AUTH_INIT_TIMEOUT_MS = 10_000;

/** 调自建 API 发送验证邮件（用 Resend，送达率远高于 Firebase 内置） */
async function sendVerificationEmailViaApi(email: string, displayName: string): Promise<boolean> {
  try {
    const headers = await authHeaders();
    const locale =
      typeof window !== "undefined" && window.location.pathname.startsWith("/en") ? "en" : "zh";
    const res = await fetch("/api/auth/send-verification", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ email, displayName, locale }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      console.warn("[auth] sendVerificationEmailViaApi failed:", data?.error);
      return false;
    }
    return true;
  } catch (err) {
    console.warn("[auth] sendVerificationEmailViaApi error:", err);
    return false;
  }
}

/**
 * 只走自建 Resend 邮件，不再回落到 Firebase 内置邮件。
 * Firebase 内置邮件的链接会先落到 firebaseapp.com 的英文验证页，体验不可控。
 */
async function sendVerificationEmailWithFallback(
  _user: User,
  email: string,
  displayName: string
): Promise<boolean> {
  return sendVerificationEmailViaApi(email, displayName);
}

/** Firebase Auth 错误码 → 中文友好提示 */
function mapFirebaseAuthError(err: unknown): string {
  const code = (err as { code?: string } | null)?.code || "";
  switch (code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "邮箱或密码不正确";
    case "auth/invalid-email":
      return "邮箱格式不正确";
    case "auth/email-already-in-use":
      return "这个邮箱已经注册过了，请直接登录";
    case "auth/weak-password":
      return "密码至少 6 位";
    case "auth/too-many-requests":
      return "尝试次数过多，请稍后再试";
    case "auth/user-disabled":
      return "账号已被禁用，请联系支持";
    case "auth/network-request-failed":
      return "网络异常，请检查网络后重试";
    default:
      return (err as Error | null)?.message || "操作失败，请稍后重试";
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<AuthProfile | null>(null);
  const [storedUser, setStoredUser] = useState<StoredUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [authTimedOut, setAuthTimedOut] = useState(false);
  const [authAttempt, setAuthAttempt] = useState(0);
  const expiryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadProfile = useCallback(async (authUser: User) => {
    // 先做账号隔离：发现切换账号立即清掉上一位用户的本地档案/报告，
    // 必须在任何本地读取（回填、合并）之前执行
    reconcileUserScope(authUser.uid, authUser.email || "");
    try {
      const res = await fetch("/api/db/profile", {
        headers: await authHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        const p = (data?.profile as AuthProfile) ?? null;

        // 如果 profile 里缺少关键字段（老用户数据在 localStorage 里），补写回数据库
        // 注册时只建 id/name/email 空壳，current_role/target_role/skills 等全是空
        const needsBackfill = !p?.current_role && (p?.email || p?.name);
        if (needsBackfill && typeof window !== "undefined") {
          try {
            const raw = localStorage.getItem("pathway:user");
            if (raw) {
              const local = JSON.parse(raw) as any;
              // 本地数据若属于其他账号（id 或邮箱不一致），绝不能回填进当前账号
              const sameEmail =
                !local?.email ||
                !authUser.email ||
                String(local.email).toLowerCase() === authUser.email.toLowerCase();
              const ownedLocally =
                (!local?.id || local.id === authUser.uid) && sameEmail;
              if (ownedLocally && (local?.currentRole || local?.current_role)) {
                const backfill: Record<string, unknown> = {
                  name: local.name || authUser.displayName || local?.name,
                  email: authUser.email || "",
                };
                if (local.currentRole) backfill.current_role = local.currentRole;
                if (local.years) backfill.experience = local.years;
                if (local.skills) backfill.skills = local.skills.split(/[、,，\s]+/).filter(Boolean);
                if (local.interests) backfill.interests = local.interests;
                if (local.target) backfill.target_role = local.target;
                if (local.type) backfill.user_type = local.type;
                if (local.personality) backfill.personality = local.personality;
                if (local.coachNote) backfill.coach_note = local.coachNote;

                await fetch("/api/db/profile", {
                  method: "POST",
                  headers: await authHeaders(),
                  body: JSON.stringify({ action: "update", updates: backfill }),
                });
              }
            }
          } catch {
            /* ignore — backfill 失败不阻塞 */
          }
        }

        // 只有属于当前账号（或无归属的匿名数据）的本地字段才允许合并进档案
        let localSnapshot: Record<string, unknown> = {};
        try {
          const raw = localStorage.getItem("pathway:user");
          const local = raw
            ? (JSON.parse(raw) as { id?: string; email?: string } & Record<string, unknown>)
            : null;
          const sameEmail =
            !local?.email ||
            !authUser.email ||
            String(local.email).toLowerCase() === authUser.email.toLowerCase();
          if (local && sameEmail && (!local.id || local.id === authUser.uid)) {
            localSnapshot = local;
          }
        } catch {
          /* ignore */
        }
        const finalProfile = needsBackfill
          ? ({ ...p, ...localSnapshot } as AuthProfile)
          : p;

        setProfile(finalProfile);
        const merged = applyAuthSession(
          { id: authUser.uid, email: authUser.email ?? "", name: authUser.displayName || "" },
          finalProfile
        );
        setStoredUser(merged);
        return finalProfile;
      }
    } catch (err) {
      console.warn("[auth] loadProfile failed:", err);
    }
    // 档案还没建，至少把登录身份落到本地
    const merged = applyAuthSession(
      { id: authUser.uid, email: authUser.email ?? "", name: authUser.displayName || "" },
      null
    );
    setStoredUser(merged);
    return null;
  }, []);

  useEffect(() => {
    const auth = getFirebaseAuth();
    if (!auth) {
      setLoading(false);
      return;
    }

    let active = true;
    setLoading(true);
    setAuthTimedOut(false);

    // 兜底：SDK 迟迟不回调（网络不通、请求被挂起）时不能让界面一直转圈
    const timeoutId = setTimeout(() => {
      if (!active) return;
      setAuthTimedOut(true);
      setLoading(false);
    }, AUTH_INIT_TIMEOUT_MS);

    // onAuthStateChanged 首次回调即完成初始会话恢复，之后持续监听登录态变化
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!active) return;
      clearTimeout(timeoutId);
      setAuthTimedOut(false);
      if (firebaseUser) {
        // 登录起点以 Firebase 签发的 auth_time 为准：刷新 token 不会改变它，
        // 前端本地存储也无法延长，和服务端使用同一份 24 小时规则
        let authTimeMs = 0;
        try {
          const tokenResult = await firebaseUser.getIdTokenResult();
          authTimeMs = new Date(tokenResult.authTime).getTime();
        } catch {
          /* ignore：退回 metadata */
        }
        if (!authTimeMs && firebaseUser.metadata.lastSignInTime) {
          authTimeMs = new Date(firebaseUser.metadata.lastSignInTime).getTime();
        }
        if (!authTimeMs) authTimeMs = Date.now();

        if (isAuthSessionExpired(Math.floor(authTimeMs / 1000))) {
          await firebaseSignOut(auth);
          setUser(null);
          setProfile(null);
          setStoredUser(null);
          setLoading(false);
          return;
        }
        // 页面一直开着时，到点自动退出，避免超过 24 小时仍可用
        if (expiryTimerRef.current) clearTimeout(expiryTimerRef.current);
        expiryTimerRef.current = setTimeout(
          () => {
            if (!active) return;
            void firebaseSignOut(auth);
          },
          Math.max(authTimeMs + AUTH_SESSION_TTL_MS - Date.now(), 0)
        );
        setUser(firebaseUser);
        // 登录态一确定就先清理其他账号的本地缓存，避免任何组件先读到旧数据
        reconcileUserScope(firebaseUser.uid, firebaseUser.email || "");
        await loadProfile(firebaseUser);
      } else {
        if (expiryTimerRef.current) {
          clearTimeout(expiryTimerRef.current);
          expiryTimerRef.current = null;
        }
        setUser(null);
        setProfile(null);
        // 登出时不主动清 localStorage 的 pathway 数据，
        // 但要保证 AuthProvider 状态干净
        setStoredUser(null);
      }
      setLoading(false);
    });

    return () => {
      active = false;
      clearTimeout(timeoutId);
      if (expiryTimerRef.current) {
        clearTimeout(expiryTimerRef.current);
        expiryTimerRef.current = null;
      }
      unsubscribe();
    };
  }, [loadProfile, authAttempt]);

  // mounted 后二次检查：如果 profile 有 email/name 但没 current_role
  // （注册时建的空壳），从 localStorage 补写
  useEffect(() => {
    if (loading || !user) return;
    if (profile?.current_role) return; // 已有数据，跳过
    // 如果有 email 或 name，说明已建空壳 → 触发 backfill
    if (profile?.email || profile?.name) {
      // 直接调用 loadProfile 重新跑（里面有 backfill 逻辑）
      loadProfile(user).catch(() => undefined);
    }
  }, [loading, user, profile, loadProfile]);

  const signUp = useCallback(
    async (name: string, email: string, password: string) => {
      const auth = getFirebaseAuth();
      if (!auth) return { needsConfirmation: false, emailSent: false, error: "Firebase 未配置" };
      try {
        const cred = await createUserWithEmailAndPassword(
          auth,
          email.trim(),
          password
        );
        await updateProfile(cred.user, { displayName: name.trim() });

        // 优先走 Resend；测试域限制或服务异常时自动用 Firebase 邮件兜底
        const emailSent = await sendVerificationEmailWithFallback(
          cred.user,
          email.trim(),
          name.trim()
        );

        return { needsConfirmation: true, emailSent, error: null };
      } catch (err) {
        return { needsConfirmation: false, emailSent: false, error: mapFirebaseAuthError(err) };
      }
    },
    []
  );

  const signIn = useCallback(async (email: string, password: string) => {
    const auth = getFirebaseAuth();
    if (!auth) return { error: "Firebase 未配置" };
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
      return { error: null };
    } catch (err) {
      return { error: mapFirebaseAuthError(err) };
    }
  }, []);

  const signOut = useCallback(async () => {
    try {
      const auth = getFirebaseAuth();
      if (auth) await firebaseSignOut(auth);
    } catch { /* ignore */ }
    // 注意：这里**不清** localStorage 的 pathway 业务数据（pathway:user 等），
    // 这样下次登录时 login 跳转逻辑能读到老数据，知道用户不是新用户
    clearStoredUser();
    setUser(null);
    setProfile(null);
    setStoredUser(null);
  }, []);

  const resendConfirmation = useCallback(async (email: string) => {
    const auth = getFirebaseAuth();
    if (!auth) return { error: "Firebase 未配置" };
    const current = auth.currentUser;
    if (!current) return { error: "请先登录后再重发验证邮件" };
    if (
      email.trim() &&
      current.email &&
      current.email.toLowerCase() !== email.trim().toLowerCase()
    ) {
      return { error: "当前登录账号与该邮箱不一致" };
    }
    try {
      const ok = await sendVerificationEmailWithFallback(
        current,
        current.email || "",
        current.displayName || current.email?.split("@")[0] || "用户"
      );
      if (!ok) return { error: "邮件发送失败，请稍后重试" };
      return { error: null };
    } catch (err) {
      return { error: mapFirebaseAuthError(err) };
    }
  }, []);

  const resetPassword = useCallback(async (email: string) => {
    const auth = getFirebaseAuth();
    if (!auth) return { error: "Firebase 未配置" };
    try {
      await sendPasswordResetEmail(auth, email.trim());
      return { error: null };
    } catch (err) {
      return { error: mapFirebaseAuthError(err) };
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    if (user) await loadProfile(user);
  }, [user, loadProfile]);

  // 超时后由用户主动重试：重新订阅 SDK 首次回调，重新计时
  const retryAuth = useCallback(() => {
    setAuthTimedOut(false);
    setLoading(true);
    setAuthAttempt((n) => n + 1);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        storedUser,
        loading,
        authTimedOut,
        retryAuth,
        signUp,
        signIn,
        signOut,
        resendConfirmation,
        resetPassword,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth 必须在 <AuthProvider> 内使用");
  return ctx;
}
