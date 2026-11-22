import { NextResponse } from "next/server";
import { isInviteRequired, validateInviteCode, type ValidateResult } from "@/lib/inviteCodes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 服务端兜底：单次 Firestore 查询上限 2.2 秒，失败重试一次；
// 成功结果在进程内缓存 15 秒，避免并发请求反复打到 Firestore（claim 仍以事务为准）。
const LOOKUP_TIMEOUT_MS = 2200;
const CACHE_TTL_MS = 15_000;
const cache = new Map<string, { at: number; value: ValidateResult }>();

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      }
    );
  });
}

async function lookupInvite(code: string, email: string): Promise<ValidateResult> {
  const key = `${code.trim().toUpperCase()}|${(email || "").trim().toLowerCase()}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.value;

  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const value = await withTimeout(validateInviteCode(code, email), LOOKUP_TIMEOUT_MS);
      cache.set(key, { at: Date.now(), value });
      return value;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr ?? new Error("db_unavailable");
}

/**
 * 公开校验邀请码（不消耗）。
 * GET  /api/auth/invite            -> 邀请码开关状态
 * GET  /api/auth/invite?code=XXX   -> 校验并返回类型
 * POST { code, email? }            -> 注册前校验（含邮箱绑定校验）
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code") || "";
  const email = url.searchParams.get("email") || "";
  const required = isInviteRequired();
  if (!code) return NextResponse.json({ required });

  try {
    const result = await lookupInvite(code, email);
    return NextResponse.json({ required, valid: result.ok, type: result.type, reason: result.reason });
  } catch {
    return NextResponse.json({ required, valid: false, reason: "db_unavailable" }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const code = typeof body?.code === "string" ? body.code : "";
  const email = typeof body?.email === "string" ? body.email : "";
  const required = isInviteRequired();

  if (!code) {
    if (required) return NextResponse.json({ ok: false, reason: "required" }, { status: 400 });
    return NextResponse.json({ ok: true, required, type: null });
  }

  try {
    const result = await lookupInvite(code, email);
    if (!result.ok) {
      return NextResponse.json({ ok: false, required, reason: result.reason }, { status: 400 });
    }
    return NextResponse.json({ ok: true, required, type: result.type });
  } catch {
    return NextResponse.json({ ok: false, required, reason: "db_unavailable" }, { status: 503 });
  }
}
