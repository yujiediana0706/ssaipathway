"use client";

import { useLocale } from "next-intl";
import BrandLogo from "./BrandLogo";

/**
 * Pathway 知途 — 品牌标志
 * 按当前语言选择横版组合标志或纯符号；资源与渲传统一收口在 BrandLogo。
 */
export default function Logo({
  className,
  withText = false,
}: {
  className?: string;
  withText?: boolean;
}) {
  const locale = useLocale();
  return (
    <BrandLogo
      locale={locale === "en" ? "en" : "zh"}
      variant={withText ? "horizontal" : "symbol"}
      className={className ?? (withText ? "h-9" : "h-8")}
      priority
    />
  );
}
