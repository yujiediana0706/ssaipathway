"use client";

import { Suspense, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { useRouter } from "@/i18n/routing";
import { useLocale } from "next-intl";
import Logo from "@/components/Logo";
import { getStoredUser } from "@/lib/userStore";
import { storeEntrySource } from "@/lib/entrySource";
import { track } from "@/lib/analyticsClient";
import { EVENTS } from "@/lib/analytics";

/**
 * 学员入口落地页（二维码指向这里）
 *   https://yourpathwayai.com/zh/start?src=qr&ref=合作方
 *
 * 只做两件事：记渠道来源、把人送进已跑通的测评链路。
 * - 没填过基本信息 → /onboarding（4 步基本信息）
 * - 填过 → /explore 直接续做情境题
 * 报告生成后再引导注册，注册完成后回到报告页。
 */
export default function StartPage() {
  const isEn = useLocale() === "en";
  return (
    <Suspense fallback={<StartLoading isEn={isEn} />}>
      <StartInner />
    </Suspense>
  );
}

function StartInner() {
  const router = useRouter();
  const locale = useLocale();
  const searchParams = useSearchParams();
  const src = (searchParams.get("src") || searchParams.get("channel") || "qr").slice(0, 40);
  const ref = (searchParams.get("ref") || "").slice(0, 60);

  useEffect(() => {
    storeEntrySource(src, ref);
    track(EVENTS.entryLand, { src, ref, locale });

    const stored = getStoredUser();
    router.replace(stored?.currentRole ? "/explore?onboarded=1" : "/onboarding");
  }, [src, ref, locale, router]);

  return <StartLoading isEn={locale === "en"} />;
}

function StartLoading({ isEn }: { isEn: boolean }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#f6f6f7] px-6">
      <Logo withText className="h-9" />
      <div className="mt-8 flex flex-col items-center gap-4">
        <div className="flex gap-1.5">
          <span className="h-2.5 w-2.5 animate-bounce rounded-full bg-brand [animation-delay:-0.3s]" />
          <span className="h-2.5 w-2.5 animate-bounce rounded-full bg-brand [animation-delay:-0.15s]" />
          <span className="h-2.5 w-2.5 animate-bounce rounded-full bg-brand" />
        </div>
        <p className="text-sm font-medium text-brand">
          {isEn ? "Taking you to the 4-minute assessment…" : "正在带你进入 4 分钟职业测评…"}
        </p>
        <p className="text-xs text-muted-foreground">
          {isEn
            ? "No sign-up needed. Answers stay on this device until you register."
            : "无需注册即可开始，作答先保存在本机，注册后才同步到账号。"}
        </p>
      </div>
    </div>
  );
}
