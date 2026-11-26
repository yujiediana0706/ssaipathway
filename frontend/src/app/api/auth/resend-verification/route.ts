/**
 * POST /api/auth/resend-verification
 *
 * 公开接口：验证链接过期 / 被使用 / 换设备打开时，用户可以在验证页直接重发。
 * 为防枚举，无论邮箱是否存在都返回成功。
 */

import { NextResponse } from "next/server";
import { getAdminAuth } from "@/lib/firebaseAdmin";
import { sendVerificationEmail } from "@/lib/email";
import { buildVerificationUrl } from "@/lib/verificationLink";

export const runtime = "nodejs";

const lastSentByEmail = new Map<string, number>();
const sentByIp = new Map<string, number[]>();
const EMAIL_COOLDOWN_MS = 60_000;
const IP_WINDOW_MS = 60 * 60_000;
const IP_LIMIT = 10;

function ipOf(request: Request): string {
  const fwd = request.headers.get("x-forwarded-for") || "";
  return fwd.split(",")[0].trim() || request.headers.get("x-real-ip") || "unknown";
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { email?: string; locale?: string };
  const email = (body.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ success: false, error: "请输入正确的邮箱地址" }, { status: 400 });
  }

  const now = Date.now();
  const last = lastSentByEmail.get(email) ?? 0;
  if (now - last < EMAIL_COOLDOWN_MS) {
    return NextResponse.json({ success: false, error: "发送太频繁，请稍后再试" }, { status: 429 });
  }

  const ip = ipOf(request);
  const hits = (sentByIp.get(ip) ?? []).filter((t) => now - t < IP_WINDOW_MS);
  if (hits.length >= IP_LIMIT) {
    return NextResponse.json({ success: false, error: "请求过于频繁，请稍后再试" }, { status: 429 });
  }
  hits.push(now);
  sentByIp.set(ip, hits);
  lastSentByEmail.set(email, now);

  const adminAuth = getAdminAuth();
  if (!adminAuth) {
    return NextResponse.json({ success: false, error: "服务暂不可用，请稍后重试" }, { status: 503 });
  }

  try {
    const user = await adminAuth.getUserByEmail(email).catch(() => null);
    if (user && !user.emailVerified) {
      const verifyUrl = await buildVerificationUrl(email, body.locale);
      await sendVerificationEmail({
        to: email,
        displayName: user.displayName || email.split("@")[0],
        verifyUrl,
      });
    }
  } catch (err) {
    // 供应商/内部错误只写日志，前端仍返回统一提示，避免泄露账号状态
    console.warn("[resend-verification] failed:", err);
  }

  return NextResponse.json({ success: true });
}
