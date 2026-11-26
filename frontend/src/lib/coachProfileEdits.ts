// ============================================================
// 教练资料自助维护
// - 即时生效：昵称/头像/简介/话题标签/价格时长/可预约时间/会议链接
// - 需重新审核：学历、工作经历（逐条审核）、资质材料、Role 类型
// - 服务端字段（role / verified / verification_status / status 等）一律拒绝
// ============================================================
import { getAdminDb } from "./firebaseAdmin";
import * as mp from "./marketplaceFirestore";
import { FORBIDDEN_FIELDS, detectForbiddenFields } from "./roleApplications";
import { createNotification } from "./notifications";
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

export interface EntryChange {
  id: string;
  kind: "education" | "work";
  action: "create" | "update" | "delete";
  entry: mp.CoachEntry;
  previous: mp.CoachEntry | null;
}

export interface EntryDecision {
  action: "approve" | "reject";
  reason: string | null;
  at: string;
  by_email: string;
}

export interface CoachChangeRequest {
  id: string;
  coach_id: string;
  user_id: string;
  user_email: string;
  user_name: string;
  status: "pending" | "approved" | "rejected" | "partial";
  current_tier: "peer" | "mentor";
  requested_tier: "peer" | "mentor";
  education_docs: mp.CoachDoc[];
  work_docs: mp.CoachDoc[];
  other_docs: mp.CoachDoc[];
  verification_docs: mp.CoachDoc[];
  changes: ChangedField[];
  /** 逐条提交的学历 / 工作经历变更 */
  entry_changes: EntryChange[];
  /** 逐条审核结果，key 为 EntryChange.id */
  entry_decisions: Record<string, EntryDecision>;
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
  location_city: "现居城市",
  location_country: "现居国家",
  topic_tags: "擅长标签",
  focus_areas: "可解决的问题",
  price_single: "单次价格",
  price_package_5: "5 次套餐价",
  session_duration_min: "单次时长",
  buffer_min: "预约缓冲",
  meeting_link: "会议链接",
  social_links: "社交链接",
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

/** 社交链接：选填，最多 10 条；只接受 http(s) 地址 */
function socialLinks(v: unknown): mp.CoachSocialLink[] {
  if (!Array.isArray(v)) return [];
  const out: mp.CoachSocialLink[] = [];
  for (const item of v.slice(0, 10)) {
    if (!item || typeof item !== "object") continue;
    const src = item as Record<string, unknown>;
    const platform = String(src.platform ?? "").trim().slice(0, 40);
    let url = String(src.url ?? "").trim().slice(0, 500);
    if (!platform || !url) continue;
    if (!/^https?:\/\//i.test(url)) url = `https://${url.replace(/^\/+/, "")}`;
    if (!/^https?:\/\/[^\s.]+\.[^\s]+/i.test(url)) continue;
    out.push({ platform, url });
  }
  return out;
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
    location_city: string | null;
    location_country: string | null;
    topic_tags: string[];
    focus_areas: string[];
    price_single: number | null;
    price_package_5: number | null;
    session_duration_min: number;
    buffer_min: number;
    meeting_link: string | null;
    social_links: mp.CoachSocialLink[];
  },
): ChangedField[] {
  const changes: ChangedField[] = [];
  const toText = (v: unknown): string => {
    if (Array.isArray(v)) {
      return v
        .map((x) => (typeof x === "string" ? x : String((x as { url?: string })?.url ?? "")))
        .filter(Boolean)
        .join("、");
    }
    return v == null ? "" : String(v);
  };
  const push = (field: keyof typeof after) => {
    const b = before[field];
    const a = after[field];
    const bs = toText(b);
    const as = toText(a);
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

  // 学历 / 工作经历不能即时写入，必须走审核（服务端强制拦截）
  const reviewOnlyKeys = ["schools", "companies", "education_entries", "work_entries"];
  const blocked = reviewOnlyKeys.filter((k) => body[k] !== undefined);
  if (blocked.length > 0) {
    throw new RoleError(
      "E_REVIEW_REQUIRED",
      "学历与工作经历需要提交审核，不能在即时保存中修改",
      400,
    );
  }

  const patch = {
    display_name: String(body.display_name ?? coach.display_name).trim().slice(0, 60),
    avatar_url: (body.avatar_url === undefined ? coach.avatar_url : (body.avatar_url as string | null)) || null,
    headline: (body.headline === undefined ? coach.headline : String(body.headline ?? "").trim()) || null,
    bio: (body.bio === undefined ? coach.bio : String(body.bio ?? "").trim()) || null,
    location_city: (body.location_city === undefined ? coach.location_city : String(body.location_city ?? "").trim()) || null,
    location_country: (body.location_country === undefined ? coach.location_country : String(body.location_country ?? "").trim()) || null,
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
    social_links: body.social_links === undefined ? (coach.social_links ?? []) : socialLinks(body.social_links),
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
    // 旧的毕业院校 / 公司字段只读保留，避免历史展示丢失
    companies: coach.companies,
    schools: coach.schools,
    education_docs: coach.education_docs,
    work_docs: coach.work_docs,
    education_entries: coach.education_entries,
    work_entries: coach.work_entries,
    review_rejections: coach.review_rejections,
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
function summarizeEntry(e: mp.CoachEntry | null | undefined): string {
  if (!e) return "";
  const head = e.kind === "education"
    ? [e.school, e.major].filter(Boolean).join(" · ")
    : [e.company, e.role].filter(Boolean).join(" · ");
  const period = [e.start, e.end || "至今"].filter(Boolean).join(" – ");
  return [head, period].filter(Boolean).join("，");
}

/** 校验并规范化逐条提交的学历 / 工作经历变更 */
function parseEntryChanges(raw: unknown, coach: mp.MarketplaceCoach): EntryChange[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const out: EntryChange[] = [];
  const allowedKinds = new Set(["education", "work"]);
  for (const item of raw.slice(0, 30)) {
    if (!item || typeof item !== "object") continue;
    const v = item as Record<string, unknown>;
    const kind = String(v.kind ?? "");
    if (!allowedKinds.has(kind)) {
      throw new RoleError("E_BAD_REQUEST", "经历类型不合法", 400);
    }
    const action = ["create", "update", "delete"].includes(String(v.action))
      ? (String(v.action) as EntryChange["action"])
      : "create";
    const rawEntry = (v.entry ?? {}) as Record<string, unknown>;
    const entryId = String(rawEntry.id ?? v.entry_id ?? v.id ?? "");
    if (!entryId) throw new RoleError("E_BAD_REQUEST", "经历条目缺少 id", 400);
    const isEdu = kind === "education";
    const entry: mp.CoachEntry = {
      id: entryId,
      kind: kind as "education" | "work",
      school: isEdu ? String(rawEntry.school ?? "").trim().slice(0, 80) || undefined : undefined,
      major: isEdu ? String(rawEntry.major ?? "").trim().slice(0, 80) || undefined : undefined,
      company: !isEdu ? String(rawEntry.company ?? "").trim().slice(0, 80) || undefined : undefined,
      role: !isEdu ? String(rawEntry.role ?? "").trim().slice(0, 80) || undefined : undefined,
      start: /^\d{4}-\d{2}$/.test(String(rawEntry.start ?? "")) ? String(rawEntry.start) : undefined,
      end: /^\d{4}-\d{2}$/.test(String(rawEntry.end ?? "")) ? String(rawEntry.end) : undefined,
      note: String(rawEntry.note ?? "").trim().slice(0, 300) || undefined,
    };
    if (action !== "delete") {
      if (isEdu && !entry.school) throw new RoleError(ERR.MATERIALS_REQUIRED, "请填写学校名称", 400);
      if (!isEdu && !entry.company) throw new RoleError(ERR.MATERIALS_REQUIRED, "请填写公司名称", 400);
      if (!entry.start) throw new RoleError(ERR.MATERIALS_REQUIRED, "请填写开始时间（YYYY-MM）", 400);
    }
    const pool = isEdu ? coach.education_entries : coach.work_entries;
    const previous = pool.find((e) => e.id === entryId) ?? null;
    if (action !== "create" && !previous) {
      throw new RoleError(ERR.NOT_FOUND, "要修改的经历不存在", 404);
    }
    // Firestore 不接受 undefined：清掉不适用的字段
    const cleanEntry = { ...entry } as Record<string, unknown>;
    for (const key of Object.keys(cleanEntry)) {
      if (cleanEntry[key] === undefined) delete cleanEntry[key];
    }
    out.push({
      id: entryId,
      kind: kind as "education" | "work",
      action,
      entry: cleanEntry as unknown as mp.CoachEntry,
      previous,
    });
  }
  return out;
}

export async function createCoachChangeRequest(
  user: AuditActor & { name?: string },
  body: Record<string, unknown>,
): Promise<CoachChangeRequest> {
  await ensureNoForbidden(body);
  const coach = await mp.getCoachByUserId(user.id);
  if (!coach) throw new RoleError(ERR.NOT_FOUND, "接单档案不存在", 404);

  const requestedTier: "peer" | "mentor" = body.tier === "mentor" || body.tier === "coach" ? "mentor" : "peer";
  // 未提交材料时沿用已有材料，避免把「没传」误判为「删除」
  const education = body.education_docs === undefined ? coach.education_docs : docArr(body.education_docs, user.id);
  const work = body.work_docs === undefined ? coach.work_docs : docArr(body.work_docs, user.id);
  const other = body.other_docs === undefined ? coach.other_docs : docArr(body.other_docs, user.id);
  const verification = body.verification_docs === undefined ? coach.verification_docs : docArr(body.verification_docs, user.id);
  const entryChanges = parseEntryChanges(body.entry_changes, coach);

  // 材料：已有材料可沿用；首次提交（档案里没有）仍需至少 1 份
  if (coach.education_docs.length === 0 && education.length === 0) {
    throw new RoleError(ERR.MATERIALS_REQUIRED, "请上传至少 1 份学历证明", 400);
  }
  if (coach.work_docs.length === 0 && work.length === 0) {
    throw new RoleError(ERR.MATERIALS_REQUIRED, "请上传至少 1 份工作证明", 400);
  }
  if (requestedTier === "mentor" && coach.tier !== "mentor" && verification.length === 0) {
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

  // 学历 / 工作经历逐条进入审核
  for (const item of entryChanges) {
    const label = `${item.kind === "education" ? "学历" : "工作"}经历`;
    const actionText = item.action === "create" ? "新增" : item.action === "update" ? "修改" : "删除";
    const summary = item.kind === "education"
      ? `${item.entry.school ?? ""} ${item.entry.major ?? ""}`.trim()
      : `${item.entry.company ?? ""} ${item.entry.role ?? ""}`.trim();
    changes.push({
      field: `${item.kind}_entry_${item.id}`,
      label: `${label}（${actionText}）`,
      from: item.action === "create" ? "" : summarizeEntry(item.previous),
      to: item.action === "delete" ? "" : summary,
    });
  }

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
  const pendingData = (pendingDoc?.data() ?? null) as Partial<CoachChangeRequest> | null;

  // 与待审申请合并：逐条条目按 id 去重，后提交的覆盖先提交的
  const entryMap = new Map<string, EntryChange>();
  for (const item of pendingData?.entry_changes ?? []) entryMap.set(item.id, item);
  for (const item of entryChanges) entryMap.set(item.id, item);
  const mergedEntryChanges = [...entryMap.values()];
  const changeMap = new Map<string, ChangedField>();
  for (const c of pendingData?.changes ?? []) changeMap.set(`${c.field}|${c.to}`, c);
  for (const c of changes) changeMap.set(`${c.field}|${c.to}`, c);
  const mergedChanges = [...changeMap.values()];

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
    changes: mergedChanges,
    entry_changes: mergedEntryChanges,
    entry_decisions: pendingData?.entry_decisions ?? {},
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
  const pendingEntries = (req.entry_changes ?? []).filter((e) => !req.entry_decisions?.[e.id]);
  if (pendingEntries.length > 0) {
    throw new RoleError("E_ENTRY_PENDING", "该申请包含学历 / 工作经历，请逐条审核", 400);
  }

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

  const approved = input.action === "approve";
  await createNotification({
    userId: req.user_id,
    type: approved ? "coach_changes_approved" : "coach_changes_rejected",
    titleZh: approved ? "资料变更已通过" : "资料变更被驳回",
    titleEn: approved ? "Profile changes approved" : "Profile changes rejected",
    bodyZh: approved
      ? `你的资料变更已通过审核，公开主页已更新。${reason ? `审核备注：${reason}` : ""}`
      : `你的资料变更未通过：${reason}。可以查看后修改并重新提交。`,
    bodyEn: approved
      ? `Your profile changes have been approved and your public profile is updated.${reason ? ` Note: ${reason}` : ""}`
      : `Your profile changes were rejected: ${reason}. You can review, update and resubmit.`,
    link: "/coach/profile",
    actorEmail: input.actor.email,
    meta: { request_id: req.id },
  }).catch((err) => console.error("[notify] coach change failed:", err));

  return { ...req, status: input.action === "approve" ? "approved" : "rejected", reviewed_at: now, reviewed_by_email: input.actor.email, reason };
}

/**
 * 管理员逐条审核学历 / 工作经历。
 * - 通过：写入 coach_profiles 的 education_entries / work_entries（个人主页立即展示）
 * - 驳回：不改变已通过的旧条目，记录驳回条目与原因，申请人可修改后重提
 */
export async function decideCoachEntry(input: {
  actor: AuditActor;
  requestId: string;
  entryId: string;
  action: "approve" | "reject";
  reason: string;
}): Promise<CoachChangeRequest> {
  const reason = input.reason.trim();
  if (input.action === "reject" && !reason) {
    throw new RoleError(ERR.REASON_REQUIRED, "驳回必须填写理由", 400);
  }

  const ref = db().collection(CHANGE_COLLECTION).doc(input.requestId);
  const snap = await ref.get();
  if (!snap.exists) throw new RoleError(ERR.NOT_FOUND, "变更申请不存在", 404);
  const req = { id: snap.id, ...snap.data()! } as CoachChangeRequest;
  if (req.status !== "pending") throw new RoleError(ERR.ALREADY_DECIDED, "该变更申请已处理", 409);
  const item = (req.entry_changes ?? []).find((e) => e.id === input.entryId);
  if (!item) throw new RoleError(ERR.NOT_FOUND, "该条目不存在", 404);
  if (req.entry_decisions?.[item.id]) {
    throw new RoleError(ERR.ALREADY_DECIDED, "该条目已审核", 409);
  }

  const now = isoNow();
  const coachRef = db().collection("coach_profiles").doc(req.coach_id);
  const decisions = {
    ...(req.entry_decisions ?? {}),
    [item.id]: {
      action: input.action,
      reason: input.action === "reject" ? reason : null,
      at: now,
      by_email: input.actor.email,
    } as EntryDecision,
  };

  await db().runTransaction(async (tx) => {
    const coachSnap = await tx.get(coachRef);
    if (!coachSnap.exists) throw new RoleError(ERR.NOT_FOUND, "教练档案不存在", 404);
    const data = coachSnap.data()!;
    const edu: mp.CoachEntry[] = (data.education_entries as mp.CoachEntry[]) ?? [];
    const work: mp.CoachEntry[] = (data.work_entries as mp.CoachEntry[]) ?? [];
    const rejections: mp.CoachEntryRejection[] =
      (data.review_rejections as mp.CoachEntryRejection[]) ?? [];

    const patch: Record<string, unknown> = { updated_at: now };

    if (input.action === "approve") {
      const list = item.kind === "education" ? [...edu] : [...work];
      const idx = list.findIndex((e) => e.id === item.entry.id);
      if (item.action === "delete") {
        if (idx >= 0) list.splice(idx, 1);
      } else if (idx >= 0) {
        list[idx] = item.entry;
      } else {
        list.push(item.entry);
      }
      if (item.kind === "education") patch.education_entries = list;
      else patch.work_entries = list;
      // 通过后清掉同一条目的历史驳回记录
      patch.review_rejections = rejections.filter(
        (r) => !(r.kind === item.kind && r.entry.id === item.entry.id),
      );
    } else {
      const nextRejections = rejections.filter(
        (r) => !(r.kind === item.kind && r.entry.id === item.entry.id),
      );
      nextRejections.push({
        id: item.id,
        kind: item.kind,
        entry: item.entry,
        reason,
        at: now,
      });
      patch.review_rejections = nextRejections;
    }

    const allIds = (req.entry_changes ?? []).map((e) => e.id);
    const allDecided = allIds.every((id) => decisions[id]);
    // 同一申请里是否还有材料 / 身份类型变更需要管理员整体处理
    const hasDocChanges = (req.changes ?? []).some((c) => !/_entry_/.test(c.field));
    if (allDecided) {
      const anyRejected = allIds.some((id) => decisions[id]?.action === "reject");
      patch.change_review_status = hasDocChanges
        ? "pending"
        : anyRejected ? "rejected" : "approved";
      patch.change_review_reason = anyRejected ? "部分条目被驳回" : null;
    }
    tx.set(coachRef, patch, { merge: true });

    const requestPatch: Record<string, unknown> = { entry_decisions: decisions };
    if (allDecided && !hasDocChanges) {
      const anyRejected = allIds.some((id) => decisions[id]?.action === "reject");
      requestPatch.status = anyRejected ? "partial" : "approved";
      requestPatch.reviewed_at = now;
      requestPatch.reviewed_by_email = input.actor.email;
      requestPatch.reason = anyRejected ? "部分条目被驳回，其他已生效" : "全部条目已通过";
    }
    tx.set(ref, requestPatch, { merge: true });
  });

  const entryLabel = item.kind === "education" ? "学历" : "工作";
  const entryLabelEn = item.kind === "education" ? "Education" : "Work";
  const summary = summarizeEntry(item.entry);
  await writeLog({
    userId: req.user_id,
    coachId: req.coach_id,
    mode: input.action === "approve" ? "review_approved" : "review_rejected",
    changes: [
      {
        field: `${item.kind}_entry_${item.id}`,
        label: `${entryLabel}经历`,
        from: input.action === "approve" ? "" : summary,
        to: input.action === "approve" ? summary : "",
      },
    ],
    actorEmail: input.actor.email,
    reason: input.action === "approve" ? "条目审核通过" : reason,
  });
  await writeAudit({
    actor: input.actor,
    action: input.action === "approve" ? "coach_entry_approved" : "coach_entry_rejected",
    entity: "coach_profile",
    entityId: req.coach_id,
    targetUserId: req.user_id,
    targetEmail: req.user_email,
    reason: input.action === "approve" ? "学历/工作经历条目通过" : reason,
    meta: { request_id: req.id, entry_id: item.id, kind: item.kind },
  });

  const entryApproved = input.action === "approve";
  await createNotification({
    userId: req.user_id,
    type: entryApproved ? "coach_entry_approved" : "coach_entry_rejected",
    titleZh: entryApproved ? `${entryLabel}经历已通过` : `${entryLabel}经历被驳回`,
    titleEn: entryApproved ? `${entryLabelEn} entry approved` : `${entryLabelEn} entry rejected`,
    bodyZh: entryApproved
      ? `${summary} 已通过审核，已展示在你的个人主页。`
      : `${summary} 被驳回：${reason}。修改后可以重新提交。`,
    bodyEn: entryApproved
      ? `${summary} has been approved and is now shown on your public profile.`
      : `${summary} was rejected: ${reason}. You can update it and resubmit.`,
    link: "/coach/profile",
    actorEmail: input.actor.email,
    meta: { request_id: req.id, entry_id: item.id },
  }).catch((err) => console.error("[notify] coach entry failed:", err));

  const latest = await ref.get();
  return { id: latest.id, ...latest.data()! } as CoachChangeRequest;
}

export { FORBIDDEN_FIELDS };
