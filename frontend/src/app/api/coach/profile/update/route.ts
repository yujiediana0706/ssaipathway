import { NextResponse } from "next/server";
import { getAuthedUser } from "@/lib/firebaseAdmin";
import * as mp from "@/lib/marketplaceFirestore";
import { assertActiveServiceRole, detectForbiddenFields } from "@/lib/roleApplications";
import { ERR, toErrorResponse, writeAudit } from "@/lib/roles";
import {
  applyInstantProfileUpdate,
  createCoachChangeRequest,
  getMyProfileChanges,
} from "@/lib/coachProfileEdits";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 我的资料：当前档案 + 待复核变更 + 变更记录 */
export async function GET(request: Request) {
  const user = await getAuthedUser(request);
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });
  try {
    await assertActiveServiceRole(user.id);
  } catch (err) {
    const { body, status } = toErrorResponse(err);
    return NextResponse.json(body, { status });
  }
  const [coach, changes] = await Promise.all([
    mp.getCoachByUserId(user.id),
    getMyProfileChanges(user.id),
  ]);
  return NextResponse.json({ coach, ...changes });
}

/**
 * mode=instant：即时生效字段，直接写展示资料
 * mode=review：材料 / 身份类型变更，进入管理员复核队列
 */
export async function POST(request: Request) {
  const user = await getAuthedUser(request);
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });

  try {
    await assertActiveServiceRole(user.id);
  } catch (err) {
    const { body, status } = toErrorResponse(err);
    return NextResponse.json(body, { status });
  }

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const forbidden = detectForbiddenFields(body);
  if (forbidden.length > 0) {
    await writeAudit({
      actor: user,
      action: "security_forbidden_field",
      entity: "security",
      targetUserId: user.id,
      targetEmail: user.email,
      reason: `资料维护接口收到受保护字段：${forbidden.join(", ")}`,
      meta: { fields: forbidden },
    });
    return NextResponse.json(
      { error: `不允许修改服务端字段：${forbidden.join(", ")}`, code: ERR.FORBIDDEN_FIELD },
      { status: 400 },
    );
  }

  try {
    if (body.mode === "review") {
      const changeRequest = await createCoachChangeRequest(user, body);
      return NextResponse.json({ changeRequest });
    }
    const result = await applyInstantProfileUpdate(user, body);
    return NextResponse.json(result);
  } catch (err) {
    const { body: errBody, status } = toErrorResponse(err);
    return NextResponse.json(errBody, { status });
  }
}
