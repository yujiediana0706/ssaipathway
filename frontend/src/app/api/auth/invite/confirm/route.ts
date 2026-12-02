import { NextResponse } from "next/server";
import { confirmInviteClaimsByEmail } from "@/lib/inviteCodes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 邮箱验证完成后调用：以 Firebase Auth 的 emailVerified 为准，
 * 把该邮箱 pending 的邀请码领取记录转成正式占用。
 * 未验证邮箱调用不会产生占用。
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { email?: string };
  const email = (body.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ ok: false, reason: "invalid_email" }, { status: 400 });
  }

  try {
    const result = await confirmInviteClaimsByEmail(email);
    return NextResponse.json({
      ok: result.ok === true,
      reason: result.ok ? undefined : result.reason,
      pending: result.pending === true,
      type: result.type,
    });
  } catch {
    return NextResponse.json({ ok: false, reason: "db_unavailable" }, { status: 503 });
  }
}
