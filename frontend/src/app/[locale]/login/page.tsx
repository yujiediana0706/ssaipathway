"use client";

import { useEffect, useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { Link, useRouter } from "@/i18n/routing";
import { useTranslations } from "next-intl";
import { useAuth } from "@/lib/auth";
import { authHeaders, getFirebaseAuth } from "@/lib/firebase";
import { getStoredUser, syncUserToSupabase } from "@/lib/userStore";
import { readEntrySource } from "@/lib/entrySource";
import { track } from "@/lib/analyticsClient";
import { EVENTS } from "@/lib/analytics";
import SiteFooter from "@/components/SiteFooter";
import Logo from "@/components/Logo";
import LocaleSwitcher from "@/components/LocaleSwitcher";

type Mode = "signin" | "signup";

// 「注册/登录完成后回到哪里」：邮箱验证会把用户推出当前页面，
// 所以 next 必须落本地，验证完重新登录时还能回到原来的报告页。
const NEXT_KEY = "pathway:next";
const NEXT_TTL_MS = 2 * 60 * 60 * 1000;

/** 只接受站内相对路径，挡掉 //evil.com 这类开放跳转 */
function safeNext(raw?: string | null): string {
  const value = (raw || "").trim();
  if (!value.startsWith("/") || value.startsWith("//")) return "";
  return value;
}

function rememberNext(path: string): void {
  try {
    localStorage.setItem(NEXT_KEY, JSON.stringify({ path, at: Date.now() }));
  } catch {
    // ignore
  }
}

function readPendingNext(): string {
  try {
    const raw = localStorage.getItem(NEXT_KEY);
    if (!raw) return "";
    const parsed = JSON.parse(raw) as { path?: string; at?: number };
    if (!parsed?.path || !parsed?.at) return "";
    if (Date.now() - parsed.at > NEXT_TTL_MS) return "";
    return safeNext(parsed.path);
  } catch {
    return "";
  }
}

function clearPendingNext(): void {
  try {
    localStorage.removeItem(NEXT_KEY);
  } catch {
    // ignore
  }
}

function LoginInner() {
  const t = useTranslations("login");
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, profile, loading, signIn, signUp, resendConfirmation, resetPassword, signOut } = useAuth();

  const displayName = profile?.name || user?.displayName || user?.email?.split("@")[0] || "";
  const inviteParam = (searchParams.get("invite") || "").trim();
  const next = safeNext(searchParams.get("next"));
  const justVerified = searchParams.get("verified") === "1";
  const unverified = searchParams.get("unverified") === "1";
  const modeParam = searchParams.get("mode");

  const [mode, setMode] = useState<Mode>(modeParam === "signup" ? "signup" : "signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [agree, setAgree] = useState(false); // 注册前必须勾选条款与隐私政策
  const [consentCrossBorder, setConsentCrossBorder] = useState(false); // 个人信息出境处理，独立勾选
  const [consentOpen, setConsentOpen] = useState(false); // 展开完整出境告知
  const [ageConfirmed, setAgeConfirmed] = useState(false); // 年满 18 周岁声明
  const [inviteCode, setInviteCode] = useState(inviteParam);
  const [inviteRequired, setInviteRequired] = useState(false);
  const [inviteType, setInviteType] = useState<"peer" | "coach" | null>(null);
  const [inviteProblem, setInviteProblem] = useState("");
  // 邀请码校验三态：校验中 / 校验失败（超时或网络异常）/ 已得出结果
  const [inviteChecking, setInviteChecking] = useState(true);
  const [inviteCheckFailed, setInviteCheckFailed] = useState(false);
  const [inviteRetry, setInviteRetry] = useState(0);
  const [sentTo, setSentTo] = useState(""); // 注册后进入"去邮箱验证"页
  const [signupInProgress, setSignupInProgress] = useState(false); // 注册中禁止自动跳转
  const [emailSent, setEmailSent] = useState(true);
  const [resendHint, setResendHint] = useState("");
  const [resetSent, setResetSent] = useState(false);
  const [inviteClaimWarning, setInviteClaimWarning] = useState("");
  const [lastInviteParam, setLastInviteParam] = useState(inviteParam);
  const [lastModeParam, setLastModeParam] = useState(modeParam);

  // 静态预渲染时 useSearchParams 首次为空，水合后才拿到 ?invite=；
  // useState 只初始化一次，这里在渲染期同步回填（条件更新，React 官方推荐模式）。
  if (inviteParam !== lastInviteParam) {
    setLastInviteParam(inviteParam);
    if (inviteParam) setInviteCode(inviteParam);
  }
  if (modeParam !== lastModeParam) {
    setLastModeParam(modeParam);
    if (modeParam === "signup") setMode("signup");
    else if (modeParam === "signin") setMode("signin");
  }

  // peer 码和 coach 码都是“来当教练”的邀请，只是预选角色不同
  const inviteLandingPath = (type: "peer" | "coach") => `/become-coach?role=${type}`;
  const APPLY_STATUSES = ["draft", "submitted", "under_review", "needs_info"];

  // 网络抖动/服务端 5xx 时带超时重试；4xx 视为明确结果，不重试
  const fetchWithRetry = async (
    input: string,
    init?: RequestInit,
    attempts = 3,
    timeoutMs = 6000
  ): Promise<Response | null> => {
    for (let i = 0; i < attempts; i++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const res = await fetch(input, { ...init, signal: ctrl.signal });
        clearTimeout(timer);
        if (res.ok || (res.status >= 400 && res.status < 500)) return res;
      } catch {
        clearTimeout(timer);
      }
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, 400 * Math.pow(3, i)));
    }
    return null;
  };

  const inviteErrorMessage = (reason?: string): string => {
    if (reason === "used") return t("invite.used");
    if (reason === "exhausted") return t("invite.exhausted");
    if (reason === "expired") return t("invite.expired");
    if (reason === "revoked") return t("invite.revoked");
    if (reason === "email_mismatch") return t("invite.emailMismatch");
    return t("invite.invalid");
  };

  // 邀请码：服务端返回开关状态；带 ?invite=CODE 时校验并区分 peer / coach 落地文案
  useEffect(() => {
    let active = true;
    (async () => {
      setInviteChecking(true);
      setInviteCheckFailed(false);
      try {
        const qs = inviteParam ? `?code=${encodeURIComponent(inviteParam)}` : "";
        // 单次网络抖动不应让用户看到“校验失败”：3 次尝试、每次 6 秒超时
        const r = await fetchWithRetry(`/api/auth/invite${qs}`, { cache: "no-store" }, 3, 6000);
        if (!active) return;
        if (!r || !r.ok) {
          setInviteCheckFailed(true);
          return;
        }
        const d = await r.json().catch(() => null);
        if (!active) return;
        if (!d) {
          setInviteCheckFailed(true);
          return;
        }
        setInviteRequired(Boolean(d.required));
        if (inviteParam) {
          setMode("signup");
          if (d.valid && (d.type === "peer" || d.type === "coach")) {
            setInviteType(d.type);
            setInviteProblem("");
          } else {
            setInviteProblem(d.reason || "not_found");
            // 开关关闭时仍允许公开注册：清掉失效链接里的旧码，避免误提交
            if (!d.required) setInviteCode("");
          }
        }
      } catch {
        // 网络异常 / 超时：明确提示并允许重试，不把"未校验"当成"无效"
        if (active) setInviteCheckFailed(true);
      } finally {
        if (active) setInviteChecking(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [inviteParam, inviteRetry]);

  // 带 next 进来时先记到本地：注册会先跳到邮箱验证页并退出登录，
  // 回来重新登录时仍能回到原页面（例如刚生成的那份报告）。
  useEffect(() => {
    if (next) rememberNext(next);
  }, [next]);

  // 已登录但有 next 参数（如邮箱验证后回来、protected 页面被拦下来的）→ 直接跳
  // 否则停留在 login 页给用户看到登录/注册界面
  // 注册过程中禁止跳转，避免闪现 dashboard
  useEffect(() => {
    if (loading || signupInProgress) return;
    if (user && next && !sentTo) {
      router.replace(next);
    }
  }, [user, loading, next, sentTo, signupInProgress, router]);

  // 已登录用户再点邀请链接：补记邀请类型，并按“当前角色 / 在审申请 / 码类型”落地
  useEffect(() => {
    if (loading || signupInProgress || sentTo || next) return;
    if (!user || !inviteParam || !inviteType) return;
    let active = true;
    (async () => {
      try {
        await fetch("/api/auth/invite/claim", {
          method: "POST",
          headers: { ...(await authHeaders()), "Content-Type": "application/json" },
          body: JSON.stringify({ code: inviteParam }),
        });
      } catch {
        /* 已使用或失效都不影响落地 */
      }
      let me: {
        role?: string;
        roleStatus?: string;
        applicationStatus?: string | null;
        requestedRole?: "peer" | "coach" | null;
      } | null = null;
      try {
        const r = await fetch("/api/me", { headers: await authHeaders(), cache: "no-store" });
        if (r.ok) me = await r.json();
      } catch {
        /* 忽略：退回按码类型落地 */
      }
      if (!active) return;
      if (me?.role && me.role !== "none" && me?.roleStatus === "active") {
        router.replace("/coach");
        return;
      }
      if (me?.applicationStatus && APPLY_STATUSES.includes(me.applicationStatus)) {
        router.replace(`/become-coach?role=${me.requestedRole || inviteType}`);
        return;
      }
      router.replace(inviteLandingPath(inviteType));
    })();
    return () => {
      active = false;
    };
    // inviteLandingPath / APPLY_STATUSES 是纯常量，无需加入依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, loading, inviteParam, inviteType, next, sentTo, signupInProgress, router]);

  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  const handleSubmit = async () => {
    setError("");
    setResendHint("");
    setInviteClaimWarning("");

    if (mode === "signup") {
      if (!name.trim()) return setError(t("errors.nameRequired"));
      if (!emailValid) return setError(t("errors.emailInvalid"));
      if (password.length < 8) return setError(t("errors.passwordTooShort"));
      if (password !== confirm) return setError(t("errors.passwordMismatch"));
      if (!agree) return setError(t("errors.agreeRequired"));
      if (!consentCrossBorder) return setError(t("errors.crossBorderRequired"));
      if (!ageConfirmed) return setError(t("errors.ageRequired"));
      if (inviteRequired && !inviteCode.trim()) return setError(t("errors.inviteRequired"));
      if (inviteRequired && inviteCode.trim() && inviteProblem) {
        return setError(inviteErrorMessage(inviteProblem));
      }
    } else {
      if (!emailValid) return setError(t("errors.emailInvalid"));
      if (!password) return setError(t("errors.passwordRequired"));
    }

    setBusy(true);
    try {
      if (mode === "signup") {
        const code = inviteCode.trim();
        let resolvedType = inviteType;
        if (code) {
          const res = await fetchWithRetry(
            "/api/auth/invite",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ code, email: email.trim() }),
            },
            3,
            8000
          );
          if (res) {
            const data = await res.json().catch(() => ({}));
            // 只有拿到明确的否定结果才阻断；网络/5xx 失败交给注册后的 claim 判定
            if (!res.ok || data.ok === false) {
              setError(inviteErrorMessage(data.reason));
              return;
            }
            if (data.type === "peer" || data.type === "coach") {
              resolvedType = data.type;
              setInviteType(data.type);
            }
            setInviteProblem("");
          }
        }
        setSignupInProgress(true);
        const { needsConfirmation, emailSent: sent, error: err } = await signUp(name, email, password);

        // 注册成功后登记邀请码。此时邮箱通常还没验证，服务端只记 pending，
        // 不占用名额；邀请码失败也不能阻断用户去验证邮箱。
        if (!err && code && resolvedType) {
          try {
            const claim = await fetchWithRetry(
              "/api/auth/invite/claim",
              {
                method: "POST",
                headers: { ...(await authHeaders()), "Content-Type": "application/json" },
                body: JSON.stringify({ code }),
              },
              3,
              8000
            );
            const claimData = claim ? await claim.json().catch(() => ({})) : null;
            if (claim?.ok) {
              localStorage.setItem("pathway:invite-type", resolvedType);
              if (claimData?.pending) setInviteClaimWarning(t("invite.pendingVerification"));
            } else if (claim) {
              setInviteClaimWarning(
                inviteErrorMessage(claimData?.reason) || t("invite.claimWillRetry")
              );
            } else {
              setInviteClaimWarning(t("invite.claimWillRetry"));
            }
          } catch {
            setInviteClaimWarning(t("invite.claimWillRetry"));
          }
        }

        // 扫码进来的学员：注册完回到原来的报告页，而不是被丢回 onboarding
        const pendingNext = next || readPendingNext();

        if (err) {
          setError(friendlyAuthError(err));
          setSignupInProgress(false);
        } else if (needsConfirmation) {
          setEmailSent(sent);
          setSentTo(email.trim());
          // sentTo 设置后，重定向 effect 会被 !sentTo 条件拦截，这里再释放标记
          setSignupInProgress(false);
        } else {
          // 无需验证，直接跳转；顺带把游客阶段存在本地的档案补同步到云端
          const stored = getStoredUser();
          const authUser = getFirebaseAuth()?.currentUser;
          const ownedStored =
            !!stored &&
            (!stored.id || stored.id === authUser?.uid) &&
            (!stored.email ||
              !authUser?.email ||
              stored.email.toLowerCase() === authUser.email.toLowerCase());
          // 只同步匿名旅程数据或当前账号自己的数据，避免把上一位用户的档案写进新账号
          if (ownedStored) {
            void syncUserToSupabase(stored);
          }
          setSignupInProgress(false);
          if (pendingNext) {
            clearPendingNext();
            setTimeout(() => router.replace(pendingNext), 300);
          } else if (resolvedType) {
            setTimeout(() => router.replace(inviteLandingPath(resolvedType)), 300);
          }
        }
        if (!err) {
          const entry = readEntrySource();
          track(EVENTS.signupComplete, {
            invite_type: resolvedType || "none",
            src: entry?.src || "",
            ref: entry?.ref || "",
            has_next: pendingNext ? "1" : "0",
          });
        }
        // 若无需验证（session 直接返回），useEffect 会自动跳转
      } else {
        const { error: err } = await signIn(email, password);
        if (err) {
          setError(friendlyAuthError(err));
        } else {
          // 登录成功 → 只把匿名旅程数据（或当前账号自己的数据）补同步到云端
          const stored = getStoredUser();
          const authUser = getFirebaseAuth()?.currentUser;
          const currentUid = authUser?.uid || "";
          const currentEmail = (authUser?.email || "").toLowerCase();
          const ownedStored =
            !!stored &&
            (!stored.id || stored.id === currentUid) &&
            (!stored.email ||
              !currentEmail ||
              stored.email.toLowerCase() === currentEmail);
          if (ownedStored) {
            void syncUserToSupabase(stored);
          }
          // 手动跳转
          setTimeout(async () => {
            // 当前链接的 next 优先；其次是注册前记下的（邮箱验证会中断上一次会话）
            const pending = next || readPendingNext();
            if (pending) {
              clearPendingNext();
              router.replace(pending);
              return;
            }
            // 邀请类型：当前链接上的码 > 本地缓存 > 服务端档案
            const storedType = localStorage.getItem("pathway:invite-type");
            const localInvite =
              storedType === "peer" || storedType === "coach" ? storedType : null;
            let resolvedInvite: "peer" | "coach" | null = inviteType || localInvite;
            let me: {
              role?: string;
              roleStatus?: string;
              inviteType?: "peer" | "coach" | null;
              applicationStatus?: string | null;
              requestedRole?: "peer" | "coach" | null;
            } | null = null;
            try {
              const r = await fetch("/api/me", {
                headers: await authHeaders(),
                cache: "no-store",
              });
              if (r.ok) me = await r.json();
            } catch {
              /* 网络异常时退回本地判断 */
            }
            if (!resolvedInvite && (me?.inviteType === "peer" || me?.inviteType === "coach")) {
              resolvedInvite = me.inviteType;
            }
            // 已有角色：直接回自己的工作台，不被邀请链接反复拽回申请表单
            if (me?.role && me.role !== "none" && me?.roleStatus === "active") {
              router.replace("/coach");
              return;
            }
            // 已有申请在审 / 待补充：回到申请进度页（沿用原角色）
            if (me?.applicationStatus && APPLY_STATUSES.includes(me.applicationStatus)) {
              const p = me.requestedRole || me.inviteType || resolvedInvite || "peer";
              router.replace(`/become-coach?role=${p}`);
              return;
            }
            // 只认当前账号的本地档案，判断学员是否已经完成过引导
            const storedRaw = localStorage.getItem("pathway:user");
            const storedHasData = storedRaw
              ? (() => {
                  try {
                    const parsed = JSON.parse(storedRaw);
                    const sameEmail =
                      !parsed?.email ||
                      !currentEmail ||
                      String(parsed.email).toLowerCase() === currentEmail;
                    const owned =
                      sameEmail &&
                      (!parsed?.id || !currentUid || parsed.id === currentUid);
                    return owned && !!parsed?.currentRole;
                  } catch { return false; }
                })()
              : false;
            if (resolvedInvite) {
              localStorage.removeItem("pathway:invite-type");
              router.replace(inviteLandingPath(resolvedInvite));
              return;
            }
            if (profile?.current_role || storedHasData) {
              router.replace("/coach");
            } else {
              router.replace("/onboarding");
            }
          }, 300); // 等 loadProfile 跑完
        }
      }
    } finally {
      setBusy(false);
      setSignupInProgress(false);
    }
  };

  const handleForgot = async () => {
    setError("");
    if (!emailValid) return setError(t("errors.emailInvalid"));
    setBusy(true);
    try {
      const { error: err } = await resetPassword(email);
      if (err) {
        setError(friendlyAuthError(err));
      } else {
        setResetSent(true);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleResend = async () => {
    setResendHint("");
    const { error: err } = await resendConfirmation(sentTo || email || user?.email || "");
    setResendHint(
      err
        ? t("step.resendFailed", { error: friendlyAuthError(err) })
        : t("step.resendSent")
    );
  };

  const friendlyAuthError = (msg: string): string => {
    if (/already registered|user already|already exists/i.test(msg))
      return t("errors.alreadyRegistered");
    if (/invalid login credentials/i.test(msg)) return t("errors.invalidCredentials");
    if (/email not confirmed/i.test(msg)) return t("errors.emailNotConfirmed");
    return msg;
  };

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void handleSubmit();
  };

  // —— 注册后：去邮箱验证 ——
  if (sentTo) {
    return (
      <div className="flex min-h-screen flex-col bg-background">
        <Header />
        <main className="flex flex-1 items-center justify-center px-6 pb-16">
          <div className="w-full max-w-md text-center">
            <div className="mb-6 inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-brand text-2xl">
              📧
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-brand">
              {t("step.title")}
            </h1>
            <p className="mt-3 text-sm leading-6 text-muted-foreground">
              {t("step.sentPrefix")} <span className="font-medium text-foreground">{sentTo}</span>{" "}
              {t("step.sentSuffix")}
              <br />
              {t("step.instruction")}
            </p>
            {!emailSent && (
              <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-left text-sm text-amber-800">
                {t("step.sendFailed")}
              </p>
            )}
            {inviteClaimWarning && (
              <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-left text-sm text-amber-800">
                {inviteClaimWarning}
              </p>
            )}
            <div className="mt-6 rounded-2xl border border-border bg-white p-5 text-left text-sm text-muted-foreground">
              <p className="mb-2 font-medium text-foreground">{t("step.notReceived")}</p>
              <ul className="list-disc space-y-1 pl-5">
                <li>{t("step.tip1")}</li>
                <li>{t("step.tip2")}</li>
                <li>{t("step.tip3")}</li>
              </ul>
            </div>
            <button
              onClick={handleResend}
              className="mt-5 w-full rounded-xl border border-brand bg-white py-3 text-sm font-medium text-brand transition-colors hover:bg-brand-light"
            >
              {t("step.resend")}
            </button>
            {resendHint && <p className="mt-3 text-xs text-muted-foreground">{resendHint}</p>}
            <button
              onClick={() => {
                // 扫码学员：优先回到注册前的报告页（数据仍在本机，稍后验证邮箱即同步）
                const pending = next || readPendingNext();
                if (pending) {
                  clearPendingNext();
                  router.replace(pending);
                  return;
                }
                const storedType = localStorage.getItem("pathway:invite-type");
                const target =
                  inviteType || (storedType === "peer" || storedType === "coach" ? storedType : null);
                router.replace(target ? inviteLandingPath(target) : "/onboarding");
              }}
              className="mt-4 w-full rounded-xl bg-brand py-3 text-sm font-medium text-white transition-colors hover:bg-brand-hover"
            >
              {t("step.continueAnyway")}
            </button>
            <button
              onClick={() => {
                setSentTo("");
                setMode("signin");
              }}
              className="mt-4 text-sm text-muted-foreground hover:text-brand"
            >
              {t("step.backToSignIn")}
            </button>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <Header />

      <main className="flex flex-1 items-center justify-center px-6 pb-16">
        <div className="w-full max-w-md">
          {/* 已登录但想切换账号的提示（只在 signin tab 显示，signup tab 下不显示，避免误导） */}
          {user && !loading && mode === "signin" && (
            <div className="mb-6 rounded-2xl border border-brand-light bg-brand-light/40 px-4 py-3">
              <p className="text-sm text-brand">
                {t("signedInAsPrefix")} <b>{displayName || user.email}</b>
              </p>
              <div className="mt-2 flex gap-2">
                <button
                  onClick={() => router.replace("/coach")}
                  className="flex-1 rounded-lg bg-brand px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-hover"
                >
                  {t("goWorkspace")}
                </button>
                <button
                  onClick={async () => {
                    await signOut();
                    router.refresh();
                  }}
                  className="flex-1 rounded-lg border border-brand px-3 py-1.5 text-xs font-medium text-brand hover:bg-white"
                >
                  {t("switchAccount")}
                </button>
              </div>
              {unverified && (
                <div className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  <p>{t("errors.emailNotConfirmed")}</p>
                  <button
                    onClick={handleResend}
                    className="mt-2 font-medium underline"
                  >
                    {t("step.resend")}
                  </button>
                  {resendHint && <p className="mt-1">{resendHint}</p>}
                </div>
              )}
            </div>
          )}

          <div className="mb-8 text-center">
            <div className="mb-4 inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-brand text-2xl">
              🔑
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-brand">
              {mode === "signin" ? t("titleSignIn") : t("titleSignUp")}
            </h1>
            <p className="mt-2 text-sm text-muted-foreground">
              {mode === "signin" ? t("subtitleSignIn") : t("subtitleSignUp")}
            </p>
          </div>

          {justVerified && mode === "signin" && (
            <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
              {t("verified")}
            </div>
          )}

          {inviteParam && (
            <div
              className={`mb-5 rounded-2xl border px-4 py-3 text-sm leading-6 ${
                inviteType && !inviteChecking && !inviteCheckFailed
                  ? "border-brand-light bg-brand-light/40 text-brand"
                  : inviteChecking
                    ? "border-border bg-muted text-muted-foreground"
                    : "border-amber-200 bg-amber-50 text-amber-800"
              }`}
            >
              <p className="font-medium">
                {inviteChecking
                  ? t("invite.checking")
                  : inviteCheckFailed
                    ? t("invite.checkFailed")
                    : inviteType
                      ? t("invite.title")
                      : inviteErrorMessage(inviteProblem)}
              </p>
              {!inviteChecking && !inviteCheckFailed && inviteType && (
                <p className="mt-1 text-xs leading-5">
                  {inviteType === "coach" ? t("invite.coach") : t("invite.peer")}
                </p>
              )}
              {inviteCheckFailed && (
                <button
                  type="button"
                  onClick={() => setInviteRetry((n) => n + 1)}
                  className="mt-2 rounded-full border border-amber-300 px-3 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100"
                >
                  {t("invite.retry")}
                </button>
              )}
            </div>
          )}

          <div className="mb-5 rounded-2xl border border-border bg-white px-4 py-3 text-xs leading-6 text-muted-foreground">
            <p>
              <b className="text-foreground">{t("roles.studentTitle")}</b>
              <span className="ml-1">{t("roles.studentDesc")}</span>
            </p>
            <p className="mt-1.5">
              <b className="text-foreground">{t("roles.coachTitle")}</b>
              <span className="ml-1">{t("roles.coachDesc")}</span>
              <Link href="/become-coach" className="ml-1 whitespace-nowrap text-brand underline underline-offset-2">
                {t("roles.coachLink")}
              </Link>
            </p>
          </div>

          <div className="mb-5 grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">
            {(["signin", "signup"] as Mode[]).map((m) => (
              <button
                key={m}
                onClick={() => {
                  setMode(m);
                  setError("");
                }}
                className={`rounded-lg py-2 text-sm font-medium transition-colors ${
                  mode === m ? "bg-white text-brand shadow-sm" : "text-muted-foreground hover:text-brand"
                }`}
              >
                {m === "signin" ? t("tabs.signin") : t("tabs.signup")}
              </button>
            ))}
          </div>

          <form
            onSubmit={onSubmit}
            noValidate
            className="space-y-4 rounded-2xl border border-border bg-white p-6 shadow-sm"
          >
            {mode === "signup" && (
              <Field label={t("fields.name")} htmlFor="login-name">
                <input
                  id="login-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t("fields.namePlaceholder")}
                  autoComplete="nickname"
                  className="input-primary"
                />
                <p className="mt-2 text-xs text-muted-foreground">
                  {t("fields.nameHint")}
                </p>
              </Field>
            )}

            <Field label={t("fields.email")} htmlFor="login-email">
              <input
                id="login-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                autoComplete="email"
                className="input-primary"
              />
            </Field>

            <Field label={t("fields.password")} htmlFor="login-password">
              <div className="relative">
                <input
                  id="login-password"
                  type={showPw ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === "signup" ? t("fields.passwordPlaceholderSignUp") : t("fields.passwordPlaceholderSignIn")}
                  autoComplete={mode === "signup" ? "new-password" : "current-password"}
                  className="input-primary pr-16"
                />
                <button
                  type="button"
                  onClick={() => setShowPw((v) => !v)}
                  aria-label={showPw ? t("fields.hidePassword") : t("fields.showPassword")}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-muted-foreground hover:text-brand"
                >
                  {showPw ? t("fields.hidePassword") : t("fields.showPassword")}
                </button>
              </div>
            </Field>

            {mode === "signup" && (
              <Field label={t("fields.confirm")} htmlFor="login-confirm">
                <input
                  id="login-confirm"
                  type={showPw ? "text" : "password"}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder={t("fields.confirmPlaceholder")}
                  autoComplete="new-password"
                  className="input-primary"
                />
                {confirm.length > 0 && confirm !== password && (
                  <p className="mt-2 text-xs text-rose-600">{t("errors.passwordMismatch")}</p>
                )}
              </Field>
            )}

            {mode === "signin" && (
              <button
                type="button"
                onClick={handleForgot}
                disabled={busy || resetSent}
                className="ml-auto block text-xs text-muted-foreground underline hover:text-brand disabled:opacity-60"
              >
                {resetSent ? t("forgot.sent") : t("forgot.link")}
              </button>
            )}

            {mode === "signup" && (inviteRequired || inviteCheckFailed) && (
              <Field label={t("consent.inviteLabel")} htmlFor="login-invite">
                <input
                  id="login-invite"
                  type="text"
                  value={inviteCode}
                  onChange={(e) => {
                    setInviteCode(e.target.value);
                    setInviteProblem("");
                  }}
                  placeholder={t("consent.invitePlaceholder")}
                  autoComplete="off"
                  className="input-primary"
                />
                {inviteCheckFailed && (
                  <p className="mt-2 text-xs text-amber-700">{t("invite.checkFailed")}</p>
                )}
              </Field>
            )}

            {mode === "signup" && (
              <div className="space-y-3">
                <label className="flex items-start gap-2.5 text-xs leading-5 text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={agree}
                    onChange={(e) => setAgree(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-brand)]"
                  />
                  <span>
                    {t("agree.prefix")}
                    <Link
                      href="/terms"
                      target="_blank"
                      className="mx-0.5 text-brand underline underline-offset-2"
                    >
                      {t("agree.terms")}
                    </Link>
                    {t("agree.and")}
                    <Link
                      href="/privacy"
                      target="_blank"
                      className="mx-0.5 text-brand underline underline-offset-2"
                    >
                      {t("agree.privacy")}
                    </Link>
                  </span>
                </label>

                <div className="rounded-xl border border-border bg-muted/50 px-3 py-2.5 text-xs leading-5 text-muted-foreground">
                  <label className="flex items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={consentCrossBorder}
                      onChange={(e) => setConsentCrossBorder(e.target.checked)}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-brand)]"
                    />
                    <span>
                      {t("consent.crossBorderShort")}{" "}
                      <button
                        type="button"
                        onClick={() => setConsentOpen((v) => !v)}
                        aria-expanded={consentOpen}
                        className="text-brand underline underline-offset-2"
                      >
                        {consentOpen ? t("consent.hideDetail") : t("consent.showDetail")}
                      </button>
                    </span>
                  </label>
                  {consentOpen && (
                    <div className="mt-2 max-h-44 overflow-y-auto whitespace-pre-wrap rounded-lg bg-white/70 p-3 text-[11px] leading-5 text-muted-foreground">
                      {t("consent.crossBorderDetail")}
                    </div>
                  )}
                </div>

                <label className="flex items-start gap-2.5 text-xs leading-5 text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={ageConfirmed}
                    onChange={(e) => setAgeConfirmed(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-brand)]"
                  />
                  <span>{t("consent.age")}</span>
                </label>
              </div>
            )}

            {error && <p className="text-sm text-rose-600">{error}</p>}

            <button
              type="submit"
              disabled={
                busy ||
                (mode === "signup" &&
                  (!agree ||
                    !consentCrossBorder ||
                    !ageConfirmed ||
                    (inviteRequired && !inviteCode.trim())))
              }
              className="w-full rounded-xl bg-brand py-3 text-sm font-medium text-white transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy
                ? t("submit.busy")
                : mode === "signin"
                ? t("submit.signin")
                : t("submit.signup")}
            </button>
          </form>

          <p className="mt-6 text-center text-xs text-muted-foreground">
            {t("footnote")}
          </p>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}

function Header() {
  return (
    <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-6 py-6">
      <Link href="/" className="flex items-center">
        <Logo withText className="h-8" />
      </Link>
      <LocaleSwitcher />
    </header>
  );
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-2 block text-sm font-medium text-foreground">
        {label}
      </label>
      {children}
    </div>
  );
}

export default function LoginPage() {
  const t = useTranslations("login");
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center text-sm text-muted-foreground">{t("loading")}</div>}>
      <LoginInner />
    </Suspense>
  );
}
