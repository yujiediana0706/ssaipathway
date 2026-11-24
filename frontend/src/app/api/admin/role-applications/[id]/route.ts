import { NextResponse, after } from "next/server";
import { getAuthedUser } from "@/lib/firebaseAdmin";
import { resolveAdmin } from "@/lib/admins";
import { ERR, RoleError, listAuditForEntity, toErrorResponse } from "@/lib/roles";
import {
  beginReview,
  decideApplication,
  getApplicationById,
  releaseReview,
  returnForInfo,
  type DecisionAction,
} from "@/lib/roleApplications";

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

/** 审批详情：申请 + 材料 + AI 结论 + 审计流水 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { user, res } = await requireAdmin(request);
  if (res) return res;
  const { id } = await params;
  try {
    const application = await getApplicationById(id);
    if (!application) {
      return NextResponse.json({ error: "申请不存在", code: ERR.NOT_FOUND }, { status: 404 });
    }
    const audit = await listAuditForEntity(id);
    return NextResponse.json({ application, audit, me: user });
  } catch (err) {
    const { body, status } = toErrorResponse(err);
    return NextResponse.json(body, { status });
  }
}

const DECISION_ACTIONS: DecisionAction[] = ["approve", "reject", "suspend", "restore"];

/** 审批动作：begin_review | release_review | return_for_info | approve | reject | rerun_ai_review */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { user, res } = await requireAdmin(request);
  if (res) return res;
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });

  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action ?? "");
  const reason = String(body.reason ?? "").trim();

  try {
    if (action === "begin_review") {
      const application = await beginReview({ actor: user, applicationId: id });
      return NextResponse.json({ application });
    }
    if (action === "release_review") {
      const application = await releaseReview({ actor: user, applicationId: id, reason });
      return NextResponse.json({ application });
    }
    if (action === "return_for_info") {
      const application = await returnForInfo({ actor: user, applicationId: id, reason });
      return NextResponse.json({ application });
    }
    if (action === "rerun_ai_review") {
      const app = await getApplicationById(id);
      if (!app) throw new RoleError(ERR.NOT_FOUND, "申请不存在", 404);
      const { resetApplicationAIReview } = await import("@/lib/roleApplications");
      await resetApplicationAIReview(id);
      // 后台执行，前端通过轮询拿到结果，避免长时间占用请求
      after(async () => {
        try {
          const { runAndStoreApplicationAIReview } = await import("@/lib/roleApplicationAI");
          await runAndStoreApplicationAIReview(id);
        } catch (err) {
          console.error("[admin] rerun AI review failed:", err);
        }
      });
      return NextResponse.json({ application: await getApplicationById(id) });
    }
    if (!DECISION_ACTIONS.includes(action as DecisionAction)) {
      throw new RoleError("E_BAD_REQUEST", "未知的审核动作", 400);
    }
    if (!reason) {
      throw new RoleError(ERR.REASON_REQUIRED, "该审核动作必须填写原因", 400);
    }
    const application = await decideApplication({
      actor: user,
      applicationId: id,
      action: action as DecisionAction,
      reason,
    });
    return NextResponse.json({ application });
  } catch (err) {
    const { body: errBody, status } = toErrorResponse(err);
    return NextResponse.json(errBody, { status });
  }
}
