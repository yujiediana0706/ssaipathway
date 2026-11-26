import { NextResponse } from "next/server";
import { getAuthedUser } from "@/lib/firebaseAdmin";
import { listNotifications, markNotificationsRead } from "@/lib/notifications";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 我的系统消息 + 未读数 */
export async function GET(request: Request) {
  const user = await getAuthedUser(request);
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });
  try {
    const data = await listNotifications(user.id);
    return NextResponse.json(data);
  } catch (err) {
    console.error("[api/notifications] list failed:", err);
    return NextResponse.json({ notifications: [], unread: 0 }, { status: 200 });
  }
}

/** 标记已读：{ id } 单条；{ all: true } 全部 */
export async function POST(request: Request) {
  const user = await getAuthedUser(request);
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  await markNotificationsRead(user.id, {
    id: typeof body.id === "string" ? body.id : undefined,
    all: body.all === true,
  });
  return NextResponse.json({ ok: true });
}
