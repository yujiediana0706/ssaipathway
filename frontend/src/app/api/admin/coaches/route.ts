import { NextResponse } from "next/server";
import { getAuthedUser } from "@/lib/firebaseAdmin";
import { resolveAdmin } from "@/lib/admins";
import { ERR, toErrorResponse } from "@/lib/roles";
import * as mp from "@/lib/marketplaceFirestore";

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

const ACTIONS: mp.CoachAdminAction[] = [
  "hide",
  "show",
  "recommend",
  "unrecommend",
  "move_up",
  "move_down",
];

/** 后台教练管理列表（含未认证与被隐藏的教练） */
export async function GET(request: Request) {
  const { res } = await requireAdmin(request);
  if (res) return res;

  try {
    const coaches = await mp.listCoachesForAdmin();
    return NextResponse.json({ coaches });
  } catch (err) {
    const { body, status } = toErrorResponse(err);
    return NextResponse.json(body, { status });
  }
}

/** 手动运营：隐藏 / 取消隐藏 / 加入推荐 / 取消推荐 / 推荐位上移下移 */
export async function POST(request: Request) {
  const { res } = await requireAdmin(request);
  if (res) return res;

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const coachId = String(body.coachId ?? "");
  const action = String(body.action ?? "") as mp.CoachAdminAction;

  if (!coachId) {
    return NextResponse.json({ error: "缺少 coachId", code: "E_BAD_REQUEST" }, { status: 400 });
  }
  if (!ACTIONS.includes(action)) {
    return NextResponse.json({ error: "未知操作", code: "E_BAD_REQUEST" }, { status: 400 });
  }

  try {
    await mp.applyCoachAdminAction(coachId, action);
    const coaches = await mp.listCoachesForAdmin();
    return NextResponse.json({ coaches });
  } catch (err) {
    if (err instanceof mp.MarketplaceError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    const { body: errBody, status } = toErrorResponse(err);
    return NextResponse.json(errBody, { status });
  }
}
