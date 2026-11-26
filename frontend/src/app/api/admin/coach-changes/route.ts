import { NextResponse } from "next/server";
import { getAuthedUser } from "@/lib/firebaseAdmin";
import { resolveAdmin } from "@/lib/admins";
import { ERR, RoleError, toErrorResponse } from "@/lib/roles";
import {
  decideCoachChangeRequest,
  decideCoachEntry,
  listCoachChangeRequests,
} from "@/lib/coachProfileEdits";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function requireAdmin(request: Request) {
  const user = await getAuthedUser(request);
  if (!user) {
    return { user: null, res: NextResponse.json({ error: "未登录", code: "E_UNAUTHORIZED" }, { status: 401 }) };
  }
  const ok = await resolveAdmin(user);
  if (!ok) {
    return { user: null, res: NextResponse.json({ error: "无管理员权限", code: ERR.NOT_ADMIN }, { status: 403 }) };
  }
  return { user, res: null };
}

/** 教练资料变更申请列表（含已处理记录，前端按状态分组） */
export async function GET(request: Request) {
  const { res } = await requireAdmin(request);
  if (res) return res;
  try {
    const requests = await listCoachChangeRequests();
    return NextResponse.json({
      requests,
      stats: { pending: requests.filter((r) => r.status === "pending").length },
    });
  } catch (err) {
    const { body, status } = toErrorResponse(err);
    return NextResponse.json(body, { status });
  }
}

/** approve | reject（必填原因） */
export async function POST(request: Request) {
  const { user, res } = await requireAdmin(request);
  if (res) return res;
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const requestId = String(body.requestId ?? "");
  const action = String(body.action ?? "");
  const reason = String(body.reason ?? "").trim();

  try {
    if (!requestId) throw new RoleError("E_BAD_REQUEST", "缺少 requestId", 400);

    // 逐条审核学历 / 工作经历
    if (action === "approve_entry" || action === "reject_entry") {
      const entryId = String(body.entryId ?? "");
      if (!entryId) throw new RoleError("E_BAD_REQUEST", "缺少 entryId", 400);
      if (action === "reject_entry" && !reason) {
        throw new RoleError(ERR.REASON_REQUIRED, "驳回条目必须填写理由", 400);
      }
      const changeRequest = await decideCoachEntry({
        actor: user,
        requestId,
        entryId,
        action: action === "approve_entry" ? "approve" : "reject",
        reason,
      });
      return NextResponse.json({ changeRequest });
    }

    if (action !== "approve" && action !== "reject") {
      throw new RoleError("E_BAD_REQUEST", "未知的变更审核动作", 400);
    }
    if (!reason) throw new RoleError(ERR.REASON_REQUIRED, "请填写审核原因", 400);
    const changeRequest = await decideCoachChangeRequest({
      actor: user,
      requestId,
      action,
      reason,
    });
    return NextResponse.json({ changeRequest });
  } catch (err) {
    const { body: errBody, status } = toErrorResponse(err);
    return NextResponse.json(errBody, { status });
  }
}
