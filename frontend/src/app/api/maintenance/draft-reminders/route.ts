import { NextResponse } from "next/server";
import { processDraftReminders } from "@/lib/draftReminders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 申请草稿提醒定时任务（服务器 cron 每 30 分钟触发）：
 *   curl -X POST "https://yourpathwayai.com/api/maintenance/draft-reminders" \
 *        -H "x-cron-secret: $CRON_SECRET"
 * 支持 ?dryRun=1 只列出候选、不发信。
 */
async function handle(request: Request) {
  const expected = process.env.CRON_SECRET;
  if (!expected) {
    return NextResponse.json({ error: "CRON_SECRET not configured" }, { status: 503 });
  }
  const url = new URL(request.url);
  const token =
    request.headers.get("x-cron-secret") ||
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ||
    url.searchParams.get("secret") ||
    "";
  if (token !== expected) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const dryRun = url.searchParams.get("dryRun") === "1";
  try {
    const result = await processDraftReminders({ dryRun });
    return NextResponse.json({ ok: true, dryRun, ...result });
  } catch (err) {
    console.error("[draft-reminders] failed:", err);
    return NextResponse.json({ error: "任务执行失败" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  return handle(request);
}

export async function GET(request: Request) {
  return handle(request);
}
