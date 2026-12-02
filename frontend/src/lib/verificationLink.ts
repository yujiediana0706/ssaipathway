import { getAdminAuth } from "./firebaseAdmin";

/**
 * 生成邮箱验证链接，直接指向我们自己的验证页。
 * Firebase 生成的动作链接默认落在 firebaseapp.com 的英文页，
 * 这里只取其中的 oobCode，重新拼成自有域名链接。
 */
export async function buildVerificationUrl(email: string, locale?: string): Promise<string> {
  const adminAuth = getAdminAuth();
  if (!adminAuth) throw new Error("auth-unavailable");

  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "https://yourpathwayai.com").replace(/\/$/, "");
  const lang = locale === "en" ? "en" : "zh";
  const rawLink = await adminAuth.generateEmailVerificationLink(email, { url: `${appUrl}/${lang}/login` });
  const oobCode = new URL(rawLink).searchParams.get("oobCode");
  if (!oobCode) throw new Error("missing-oob-code");
  // 带上 email，验证成功后前端可据此提交邀请码占用
  return `${appUrl}/${lang}/auth/verify-email?oobCode=${encodeURIComponent(oobCode)}&email=${encodeURIComponent(email)}`;
}
