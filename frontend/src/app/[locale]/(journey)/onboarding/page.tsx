"use client";

import { useEffect } from "react";
import { useRouter } from "@/i18n/routing";

/**
 * 建档已合并进 /explore 的同一张问卷卡片。
 * 保留此路由兼容旧入口，统一跳转到连续测评流程。
 */
export default function OnboardingPage() {
  const router = useRouter();

  useEffect(() => {
    const query = typeof window !== "undefined" ? window.location.search : "";
    router.replace(`/explore${query}`);
  }, [router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#f6f6f7] text-sm text-muted-foreground">
      正在进入测评…
    </div>
  );
}
