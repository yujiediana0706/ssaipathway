// ============================================================
// 教练资料自助维护
// - 即时生效：昵称/头像/简介/标签/经历/价格/会议链接（直接写展示字段）
// - 需重新审核：学历/工作/资质材料、Role 类型（写入变更申请，管理员复核）
// - 服务端字段（role / verified / verification_status / status 等）一律拒绝
// ============================================================
import { getAdminDb } from "./firebaseAdmin";
import * as mp from "./marketplaceFirestore";
import { FORBIDDEN_FIELDS, detectForbiddenFields } from "./roleApplications";
import {
  ERR,
  RoleError,
  isoNow,
  writeAudit,
  type AuditActor,
  type Role,
} from "./roles";

const CHANGE_COLLECTION = "coach_change_requests";
const LOG_COLLECTION = "profile_change_logs";

export interface ChangedField {
  field: string;
  label: string;
  from: string;
  to: string;
}

export interface ProfileChangeLog {
  id: string;
  user_id: string;
  coach_id: string;
  mode: "instant" | "review_requested" | "review_approved" | "review_rejected";
  changes: ChangedField[];
  summary: string;
  at: string;
  actor_email: string;
  reason?: string | null;
}

export interface CoachChangeRequest {
  id: string;
  coach_id: string;
  user_id: string;
  user_email: string;
  user_name: string;
  status: "pending" | "approved" | "rejected";
  current_tier: "peer" | "mentor";
  requested_tier: "peer" | "mentor";
  education_docs: mp.CoachDoc[];
  work_docs: mp.CoachDoc[];
  other_docs: mp.CoachDoc[];
  verification_docs: mp.CoachDoc[];
  changes: ChangedField[];
  requested_at: string;
  reviewed_at: string | null;
  reviewed_by_email: string | null;
  reason: string | null;
}

export const INSTANT_FIELD_LABELS: Record<string, string> = {
  display_name: "展示名称",
  avatar_url: "头像",
  headline: "一句话介绍",
  bio: "个人简介",
  companies: "过往公司",
  schools: "毕业院校",
  topic_tags: "擅长标签",
  focus_areas: "可解决的问题",
  price_single: "单次价格",
  price_package_5: "5 次套餐价",
  session_duration_min: "单次时长",
  buffer_min: "预约缓冲",
  meeting_link: "会议链接",
};

const REVIEW_FIELD_LABELS: Record<string, string> = {
  tier: "身份类型",
  education_docs: "学历证明",
  work_docs: "工作证明",
  other_docs: "其他材料",
  verification_docs: "职业资格证书",
};

function db() {
  const d = getAdminDb();
  if (!d) throw new RoleError("E_DB_UNAVAILABLE", "数据库未配置", 503);
  return d;
}

function strArr(v: unknown): string[] {
  return Array.isArray(v) ? [...new Set(v.map((x) => String(x).trim()).filter(Boolean))] : [];
}

function docArr(v: unknown, userId: string): mp.CoachDoc[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((d) => d && typeof (d as mp.CoachDoc).path === "string")
    .filter((d) => {
      const segments = String((d as mp.CoachDoc).path).split("/");
      return segments.length >= 2 && segments[1] === userId;
    })
    .map((d) => ({
      path: String((d as mp.CoachDoc).path),
      name: String((d as mp.CoachDoc).name ?? "").slice(0, 200),
      uploaded_at: String((d as mp.CoachDoc).uploaded_at ?? isoNow()),
    }));
}

function price(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function summarizeDocs(docs: mp.CoachDoc[]): string {
  return docs.length ? docs.map((d) => d.name).join("、") : "（无）";
}

function diffInstant(
  before: mp.MarketplaceCoach,
  after: {
    display_name: string;
    avatar_url: string | null;
    headline: string | null;
    bio: string | null;
    companies: string[];
    schools: string[];
    topic_tags: string[];
    focus_areas: string[];
    price_single: number | null;
    price_package_5: number | null;
    session_duration_min: number;
    buffer_min: number;
    meeting_link: string | null;
  },
): ChangedField[] {
  const changes: ChangedField[] = [];
  const push = (field: keyof typeof after) => {
    const b = before[field];
    const a = after[field];
    const bs = Array.isArray(b) ? b.join("、") : b == null ? "" : String(b);
    const as = Array.isArray(a) ? a.join("、") : a == null ? "" : String(a);
    if (bs !== as) {
      changes.push({ field: String(field), label: INSTANT_FIELD_LABELS[String(field)] ?? String(field), from: bs, to: as });
    }
  };
  (Object.keys(after) as (keyof typeof after)[]).forEach(push);
  return changes;
}

async function ensureNoForbidden(body: Record<string, unknown>) {
  const forbidden = detectForbiddenFields(body);
  if (forbidden.length > 0) {
    throw new RoleError(
      ERR.FORBIDDEN_FIELD,
      `不允许修改服务端字段：${forbidden.join(", ")}`,
      400,
    );
  }
}

async function writeLog(input: {
  userId: string;
  coachId: string;
  mode: ProfileChangeLog["mode"];
  changes: ChangedField[];
  actorEmail: string;
  reason?: string | null;
}) {
  const at = isoNow();
  const summary = input.changes.length
    ? input.changes.map((c) => `${c.label}：${c.from || "（空）"} → ${c.to || "（空）"}`).join("；")
    : input.reason ?? "";
  await db().collection(LOG_COLLECTION).doc().set({
    user_id: input.userId,
    coach_id: input.coachId,
    mode: input.mode,
    changes: input.changes,
    summary,
    at,
    actor_email: input.actorEmail,
    reason: input.reason ?? null,
  });
}

// ─── 即时生效字段 ──────────────────────────────────────────────
export async function applyInstantProfileUpdate(
  user: AuditActor,
  body: Record<string, unknown>,
): Promise<{ coach: mp.MarketplaceCoach; changes: ChangedField[] }> {
  await ensureNoForbidden(body);
  const coach = await mp.getCoachByUserId(user.id);
  if (!coach) throw new RoleError(ERR.NOT_FOUND, "接单档案不存在", 404);

  const patch = {
    display_name: String(body.display_name ?? coach.display_name).trim().slice(0, 60),
    avatar_url: (body.avatar_url === undefined ? coach.avatar_url : (body.avatar_url as string | null)) || null,
    headline: (body.headline === undefined ? coach.headline : String(body.headline ?? "").trim()) || null,
    bio: (body.bio === undefined ? coach.bio : String(body.bio ?? "").trim()) || null,
    companies: body.companies === undefined ? coach.companies : strArr(body.companies),
    schools: body.schools === undefined ? coach.schools : strArr(body.schools),
    topic_tags: body.topic_tags === undefined ? coach.topic_tags : strArr(body.topic_tags),
    focus_areas: body.focus_areas === undefined ? coach.focus_areas : strArr(body.focus_areas),
    price_single: body.price_single === undefined ? coach.price_single : price(body.price_single),
    price_package_5: body.price_package_5 === undefined ? coach.price_package_5 : price(body.price_package_5),
    session_duration_min: body.session_duration_min === undefined
      ? coach.session_duration_min
      : Number(body.session_duration_min) === 30 ? 30 : 60,
    buffer_min: body.buffer_min === undefined
      ? mp.normalizeBuffer(coach.buffer_min)
      : mp.normalizeBuffer(body.buffer_min),
    meeting_link: body.meeting_link === undefined ? coach.meeting_link : String(body.meeting_link ?? "").trim() || null,
  };

  if (!patch.display_name) throw new RoleError(ERR.MATERIALS_REQUIRED, "请填写展示名称", 400);
  if (patch.price_single == null && patch.price_package_5 == null) {
    throw new RoleError(ERR.MATERIALS_REQUIRED, "单次价和 5 次套餐价至少填写一项", 400);
  }
  if (patch.meeting_link) {
    try {
      const u = new URL(patch.meeting_link);
      if (!["http:", "https:"].includes(u.protocol)) throw new Error();
    } catch {
      throw new RoleError("E_BAD_REQUEST", "会议链接需为合法的 http(s) 网址", 400);
    }
  }

  const changes = diffInstant(coach, patch);
  const updated = await mp.upsertCoachProfile(user.id, {
    ...patch,
    education_docs: coach.education_docs,
    work_docs: coach.work_docs,
    other_docs: coach.other_docs,
    verification_docs: coach.verification_docs,
    tier: coach.tier,
  });

  if (changes.length > 0) {
    await writeLog({
      userId: user.id,
      coachId: coach.id,
      mode: "instant",
      changes,
      actorEmail: user.email,
    });
    await writeAudit({
      actor: user,
      action: "coach_profile_updated",
      entity: "coach_profile",
      entityId: coach.id,
      targetUserId: user.id,
      targetEmail: user.email,
      reason: "即时生效字段更新",
      meta: { fields: changes.map((c) => c.field) },
    });
  }
  return { coach: updated, changes };
}

// ─── 变更申请（需重新审核） ────────────────────────────────────
export async function createCoachChangeRequest(
  user: AuditActor & { name?: string },
  body: Record<string, unknown>,
): Promise<CoachChangeRequest> {
  await ensureNoForbidden(body);
  const coach = await mp.getCoachByUserId(user.id);
  if (!coach) throw new RoleError(ERR.NOT_FOUND, "接单档案不存在", 404);

  const requestedTier: "peer" | "mentor" = body.tier === "mentor" || body.tier === "coach" ? "mentor" : "peer";
  const education = docArr(body.education_docs, user.id);
  const work = docArr(body.work_docs, user.id);
  const other = docArr(body.other_docs, user.id);
  const verification = docArr(body.verification_docs, user.id);

  if (education.length === 0) throw new RoleError(ERR.MATERIALS_REQUIRED, "请上传至少 1 份学历证明", 400);
  if (work.length === 0) throw new RoleError(ERR.MATERIALS_REQUIRED, "请上传至少 1 份工作证明", 400);
  if (requestedTier === "mentor" && verification.length === 0) {
    throw new RoleError(ERR.MATERIALS_REQUIRED, "切换为 Coach 需至少 1 份职业资格证书", 400);
  }

  const changes: ChangedField[] = [];
  const cmpDocs = (field: string, label: string, from: mp.CoachDoc[], to: mp.CoachDoc[]) => {
    const a = summarizeDocs(from);
    const b = summarizeDocs(to);
    if (a !== b) changes.push({ field, label, from: a, to: b });
  };
  if (coach.tier !== requestedTier) {
    changes.push({
      field: "tier",
      label: REVIEW_FIELD_LABELS.tier,
      from: coach.tier,
      to: requestedTier,
    });
  }
  cmpDocs("education_docs", REVIEW_FIELD_LABELS.education_docs, coach.education_docs, education);
  cmpDocs("work_docs", REVIEW_FIELD_LABELS.work_docs, coach.work_docs, work);
  cmpDocs("other_docs", REVIEW_FIELD_LABELS.other_docs, coach.other_docs, other);
  cmpDocs("verification_docs", REVIEW_FIELD_LABELS.verification_docs, coach.verification_docs, verification);

  if (changes.length === 0) {
    throw new RoleError("E_NO_CHANGES", "资料没有任何变更，无需提交审核", 400);
  }

  const now = isoNow();
  const existing = await db()
    .collection(CHANGE_COLLECTION)
    .where("user_id", "==", user.id)
    .limit(50)
    .get();
  const pendingDoc = existing.docs.find((d) => d.data().status === "pending");

  const payload = {
    coach_id: coach.id,
    user_id: user.id,
    user_email: user.email,
    user_name: user.name ?? coach.display_name,
    status: "pending",
    current_tier: coach.tier,
    requested_tier: requestedTier,
    education_docs: education,
    work_docs: work,
    other_docs: other,
    verification_docs: verification,
    changes,
    requested_at: now,
    reviewed_at: null,
    reviewed_by_email: null,
    reason: null,
  };

  const ref = pendingDoc
    ? pendingDoc.ref
    : db().collection(CHANGE_COLLECTION).doc();
  await ref.set(payload, { merge: true });

  await db().collection("coach_profiles").doc(coach.id).set(
    { change_review_status: "pending", change_review_requested_at: now, updated_at: now },
    { merge: true },
  );

  await writeLog({
    userId: user.id,
    coachId: coach.id,
    mode: "review_requested",
    changes,
    actorEmail: user.email,
  });
  await writeAudit({
    actor: user,
    action: "coach_profile_change_requested",
    entity: "coach_profile",
    entityId: coach.id,
    targetUserId: user.id,
    targetEmail: user.email,
    reason: `提交需复核变更：${changes.map((c) => c.label).join("、")}`,
    meta: { request_id: ref.id, changes },
  });

  return { id: ref.id, ...payload } as CoachChangeRequest;
}

export async function getMyProfileChanges(userId: string): Promise<{
  pendingRequest: CoachChangeRequest | null;
  history: ProfileChangeLog[];
}> {
  const [reqSnap, logSnap] = await Promise.all([
    db().collection(CHANGE_COLLECTION).where("user_id", "==", userId).limit(20).get(),
    db().collection(LOG_COLLECTION).where("user_id", "==", userId).limit(100).get(),
  ]);
  const requests = reqSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }) as CoachChangeRequest)
    .sort((a, b) => String(b.requested_at).localeCompare(String(a.requested_at)));
  const history = logSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }) as ProfileChangeLog)
    .sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return {
    pendingRequest: requests.find((r) => r.status === "pending") ?? null,
    history,
  };
}

// ─── 管理员：变更申请审核 ──────────────────────────────────────
export async function listCoachChangeRequests(): Promise<CoachChangeRequest[]> {
  const snap = await db().collection(CHANGE_COLLECTION).limit(300).get();
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }) as CoachChangeRequest)
    .sort((a, b) => String(b.requested_at).localeCompare(String(a.requested_at)));
}

export async function decideCoachChangeRequest(input: {
  actor: AuditActor;
  requestId: string;
  action: "approve" | "reject";
  reason: string;
}): Promise<CoachChangeRequest> {
  const reason = input.reason.trim();
  if (!reason) throw new RoleError(ERR.REASON_REQUIRED, "审核变更必须填写原因", 400);

  const ref = db().collection(CHANGE_COLLECTION).doc(input.requestId);
  const snap = await ref.get();
  if (!snap.exists) throw new RoleError(ERR.NOT_FOUND, "变更申请不存在", 404);
  const req = { id: snap.id, ...snap.data()! } as CoachChangeRequest;
  if (req.status !== "pending") throw new RoleError(ERR.ALREADY_DECIDED, "该变更申请已处理", 409);

  const now = isoNow();
  const coachRef = db().collection("coach_profiles").doc(req.coach_id);
  const userRef = db().collection("users").doc(req.user_id);

  await db().runTransaction(async (tx) => {
    const coachSnap = await tx.get(coachRef);
    const userSnap = await tx.get(userRef);
    if (!coachSnap.exists) throw new RoleError(ERR.NOT_FOUND, "教练档案不存在", 404);

    if (input.action === "approve") {
      tx.set(
        coachRef,
        {
          education_docs: req.education_docs,
          work_docs: req.work_docs,
          other_docs: req.other_docs,
          verification_docs: req.verification_docs,
          tier: req.requested_tier,
          change_review_status: "approved",
          change_review_reason: null,
          updated_at: now,
        },
        { merge: true },
      );
      if (req.current_tier !== req.requested_tier && userSnap.exists) {
        const currentRole = String(userSnap.data()!.role ?? "none") as Role;
        // 只调整 peer/coach，管理员身份不受影响
        if (currentRole === "peer" || currentRole === "coach") {
          tx.set(
            userRef,
            {
              role: req.requested_tier === "mentor" ? "coach" : "peer",
              role_updated_at: now,
              role_updated_by: input.actor.id,
              role_updated_by_email: input.actor.email,
            },
            { merge: true },
          );
        }
      }
    } else {
      tx.set(
        coachRef,
        { change_review_status: "rejected", change_review_reason: reason, updated_at: now },
        { merge: true },
      );
    }

    tx.set(
      ref,
      {
        status: input.action === "approve" ? "approved" : "rejected",
        reviewed_at: now,
        reviewed_by_email: input.actor.email,
        reason,
      },
      { merge: true },
    );
  });

  await writeLog({
    userId: req.user_id,
    coachId: req.coach_id,
    mode: input.action === "approve" ? "review_approved" : "review_rejected",
    changes: req.changes,
    actorEmail: input.actor.email,
    reason,
  });
  await writeAudit({
    actor: input.actor,
    action: input.action === "approve" ? "coach_profile_change_approved" : "coach_profile_change_rejected",
    entity: "coach_profile",
    entityId: req.coach_id,
    targetUserId: req.user_id,
    targetEmail: req.user_email,
    reason,
    meta: { request_id: req.id, changes: req.changes },
  });

  return { ...req, status: input.action === "approve" ? "approved" : "rejected", reviewed_at: now, reviewed_by_email: input.actor.email, reason };
}

export { FORBIDDEN_FIELDS };
