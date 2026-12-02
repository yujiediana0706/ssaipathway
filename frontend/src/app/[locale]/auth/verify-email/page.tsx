"use client";

import { useEffect, useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useLocale } from "next-intl";
import { applyActionCode, signOut } from "firebase/auth";
import { getFirebaseAuth } from "@/lib/firebase";
import { Link } from "@/i18n/routing";
import Logo from "@/components/Logo";
import LocaleSwitcher from "@/components/LocaleSwitcher";

type Status = "loading" | "success" | "expired" | "missing" | "error";

const COPY = {
  zh: {
    loadingTitle: "正在验证邮箱",
    loadingDesc: "请稍候，正在处理你的验证链接…",
    successTitle: "邮箱已验证",
    successDesc: "请回到网站重新登录。为了账号安全，验证完成后不会自动登录。",
    expiredTitle: "链接已失效",
    expiredDesc: "这个验证链接可能已过期，或已经在其他设备上使用过。你可以重新发送验证邮件，或直接回登录页。",
    missingTitle: "请回到网站重新登录",
    missingDesc: "如果刚才已完成验证，直接去登录即可；如果邮箱仍未验证，可以在这里重新发送验证邮件。",
    errorTitle: "验证失败",
    errorDesc: "暂时无法完成验证，请稍后重试，或重新发送验证邮件。",
    goLogin: "回登录页",
    resendTitle: "重新发送验证邮件",
    resendPlaceholder: "输入注册邮箱",
    resendBtn: "重新发送",
    resending: "发送中…",
    resendOk: "如果该邮箱已注册且未验证，验证邮件已重新发出，请查收（含垃圾邮件）。",
    resendErr: "发送失败，请稍后再试。",
    tooOften: "发送太频繁，请稍后再试。",
  },
  en: {
    loadingTitle: "Verifying your email",
    loadingDesc: "Hang on while we process your verification link…",
    successTitle: "Email verified",
    successDesc: "Please come back to the site and sign in again. For security, we don't sign you in automatically.",
    expiredTitle: "This link has expired",
    expiredDesc: "The verification link may have expired or was already used on another device. You can resend the email or go back to sign in.",
    missingTitle: "Please come back and sign in",
    missingDesc: "If you just verified your email, simply sign in. If it's still unverified, you can resend the verification email here.",
    errorTitle: "Verification failed",
    errorDesc: "We couldn't verify your email right now. Please try again later or resend the email.",
    goLogin: "Back to sign in",
    resendTitle: "Resend verification email",
    resendPlaceholder: "Your registered email",
    resendBtn: "Resend",
    resending: "Sending…",
    resendOk: "If this email is registered and unverified, a new verification email is on its way (check spam too).",
    resendErr: "Failed to send. Please try again later.",
    tooOften: "Too many requests. Please try again later.",
  },
} as const;

function VerifyEmailInner() {
  const locale = useLocale();
  const t = COPY[locale === "en" ? "en" : "zh"];
  const searchParams = useSearchParams();
  const oobCode = searchParams.get("oobCode");
  const emailParam = (searchParams.get("email") || "").trim();
  const [status, setStatus] = useState<Status>("loading");
  const [email, setEmail] = useState(emailParam);
  const [resending, setResending] = useState(false);
  const [resendMsg, setResendMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function verify() {
      if (!oobCode) {
        if (!active) return;
        setStatus("missing");
        return;
      }

      const auth = getFirebaseAuth();
      if (!auth) {
        if (!active) return;
        setStatus("error");
        return;
      }

      try {
        await applyActionCode(auth, oobCode);
        if (!active) return;
        // 邮箱验证成功后再正式占用邀请码；未验证成功不会消耗名额
        if (emailParam) {
          await fetch("/api/auth/invite/confirm", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: emailParam }),
          }).catch(() => undefined);
        }
        // 不自动登录：若当前浏览器恰好有登录态，先退出，让用户重新登录
        await signOut(auth).catch(() => undefined);
        setStatus("success");
      } catch (err: unknown) {
        if (!active) return;
        const code = (err as { code?: string } | null)?.code || "";
        if (code.includes("expired") || code.includes("invalid")) {
          setStatus("expired");
        } else if (code.includes("user-disabled") || code.includes("user-not-found")) {
          setStatus("error");
        } else {
          setStatus("error");
        }
      }
    }

    void verify();
    return () => {
      active = false;
    };
  }, [oobCode, emailParam]);

  const resend = async () => {
    if (!email.trim()) {
      setResendMsg(t.resendErr);
      return;
    }
    setResending(true);
    setResendMsg(null);
    try {
      const res = await fetch("/api/auth/resend-verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), locale }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 429) setResendMsg(t.tooOften);
      else if (res.ok && data.success) setResendMsg(t.resendOk);
      else setResendMsg(t.resendErr);
    } catch {
      setResendMsg(t.resendErr);
    } finally {
      setResending(false);
    }
  };

  const tone =
    status === "success"
      ? "from-emerald-500 to-teal-600"
      : status === "loading"
      ? "from-indigo-500 to-violet-600"
      : "from-amber-500 to-orange-600";

  const title =
    status === "loading"
      ? t.loadingTitle
      : status === "success"
      ? t.successTitle
      : status === "expired"
      ? t.expiredTitle
      : status === "missing"
      ? t.missingTitle
      : t.errorTitle;

  const desc =
    status === "loading"
      ? t.loadingDesc
      : status === "success"
      ? t.successDesc
      : status === "expired"
      ? t.expiredDesc
      : status === "missing"
      ? t.missingDesc
      : t.errorDesc;

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-5 py-5 sm:px-6">
        <Link href="/" className="flex items-center">
          <Logo withText className="h-8" />
        </Link>
        <LocaleSwitcher />
      </header>
      <div className="flex flex-1 items-center justify-center px-5 pb-10 sm:px-6">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className={`bg-gradient-to-br ${tone} px-6 py-10 text-center text-white`}>
          <div className="mb-3 text-4xl">
            {status === "success" ? "✅" : status === "loading" ? "⏳" : "ℹ️"}
          </div>
          <h1 className="text-xl font-semibold">{title}</h1>
        </div>
        <div className="space-y-4 px-6 py-7 text-center">
          <p className="text-sm leading-relaxed text-slate-500">{desc}</p>

          {status === "loading" && (
            <div className="mx-auto h-2 w-full max-w-[200px] overflow-hidden rounded-full bg-slate-100">
              <div className="h-full w-1/3 animate-pulse rounded-full bg-indigo-500" />
            </div>
          )}

          {status === "success" ? (
            <Link
              href="/login"
              className="inline-block w-full rounded-xl bg-indigo-500 px-6 py-2.5 text-sm font-medium text-white hover:bg-indigo-600"
            >
              {t.goLogin}
            </Link>
          ) : status !== "loading" ? (
            <>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-left">
                <p className="text-xs font-medium text-slate-700">{t.resendTitle}</p>
                <div className="mt-2 flex gap-2">
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t.resendPlaceholder}
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-400"
                  />
                  <button
                    type="button"
                    disabled={resending}
                    onClick={() => void resend()}
                    className="shrink-0 rounded-lg bg-indigo-500 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-600 disabled:opacity-50"
                  >
                    {resending ? t.resending : t.resendBtn}
                  </button>
                </div>
                {resendMsg && <p className="mt-2 text-[11px] leading-relaxed text-slate-500">{resendMsg}</p>}
              </div>
              <Link
                href="/login"
                className="inline-block w-full rounded-xl border border-slate-200 px-6 py-2.5 text-sm font-medium text-slate-600 hover:border-indigo-300 hover:text-indigo-500"
              >
                {t.goLogin}
              </Link>
            </>
          ) : null}
        </div>
      </div>
      </div>
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense
      fallback={<div className="flex min-h-screen items-center justify-center text-slate-400">…</div>}
    >
      <VerifyEmailInner />
    </Suspense>
  );
}
