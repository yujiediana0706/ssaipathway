"use client";

import { useTranslations } from "next-intl";
import { SOCIAL_PLATFORMS } from "@/lib/socialPlatforms";

export interface SocialLinkValue {
  platform: string;
  url: string;
}

/**
 * 个人网站 / 社交媒体：选填，可增删多条。
 * 移动端纵向排列，避免 390px 溢出。
 */
export default function SocialLinksEditor({
  value,
  onChange,
}: {
  value: SocialLinkValue[];
  onChange: (v: SocialLinkValue[]) => void;
}) {
  const t = useTranslations("becomeCoach");

  const setAt = (i: number, patch: Partial<SocialLinkValue>) =>
    onChange(value.map((x, idx) => (idx === i ? { ...x, ...patch } : x)));
  const remove = (i: number) => onChange(value.filter((_, idx) => idx !== i));

  return (
    <div>
      <label className="mb-1.5 block text-sm font-medium">
        {t("social.title")}
        <span className="ml-1.5 text-xs font-normal text-muted-foreground">{t("social.optional")}</span>
      </label>
      <div className="space-y-2">
        {value.map((link, i) => (
          <div key={i} className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <select
              value={link.platform}
              onChange={(e) => setAt(i, { platform: e.target.value })}
              aria-label={t("social.platform")}
              className="w-full shrink-0 rounded-xl border border-border bg-white px-3 py-2 text-sm outline-none focus:border-brand sm:w-[150px]"
            >
              {SOCIAL_PLATFORMS.map((p) => (
                <option key={p.value} value={p.value}>
                  {t(`social.platforms.${p.value}`)}
                </option>
              ))}
            </select>
            <input
              value={link.url}
              onChange={(e) => setAt(i, { url: e.target.value })}
              placeholder={t("social.urlPlaceholder")}
              inputMode="url"
              className="min-w-0 flex-1 rounded-xl border border-border px-3.5 py-2 text-sm outline-none focus:border-brand"
            />
            <button
              type="button"
              onClick={() => remove(i)}
              aria-label={t("social.remove")}
              className="self-end rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground hover:border-rose-300 hover:text-rose-600 sm:self-auto"
            >
              {t("social.remove")}
            </button>
          </div>
        ))}
      </div>
      <button
        type="button"
        onClick={() => onChange([...value, { platform: "linkedin", url: "" }])}
        className="mt-2 rounded-full border border-border px-3 py-1 text-xs text-muted-foreground hover:border-brand hover:text-brand"
      >
        + {t("social.add")}
      </button>
      <p className="mt-1.5 text-xs text-muted-foreground">{t("social.hint")}</p>
    </div>
  );
}
