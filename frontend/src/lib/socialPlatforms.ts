/** 个人网站 / 社交媒体平台预设（选填字段） */
export const SOCIAL_PLATFORMS = [
  { value: "linkedin", zh: "LinkedIn", en: "LinkedIn" },
  { value: "x", zh: "X（Twitter）", en: "X (Twitter)" },
  { value: "website", zh: "个人网站", en: "Personal website" },
  { value: "xiaohongshu", zh: "小红书", en: "Xiaohongshu (RED)" },
  { value: "weibo", zh: "微博", en: "Weibo" },
  { value: "instagram", zh: "Instagram", en: "Instagram" },
  { value: "github", zh: "GitHub", en: "GitHub" },
  { value: "other", zh: "其他", en: "Other" },
] as const;

export function socialPlatformLabel(value: string, locale: string): string {
  const hit = SOCIAL_PLATFORMS.find((p) => p.value === value);
  if (!hit) return value;
  return locale === "en" ? hit.en : hit.zh;
}
