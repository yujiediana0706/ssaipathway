// ============================================================
// 角色申请：二选一（peer / coach）+ 状态机 + 事务抢占 + 审计
// 集合：role_applications / users（角色状态）/ audit_logs
// 身份（role / verified）只能由管理员审核动作写入。
// ============================================================
import { getAdminAuth, getAdminDb } from "./firebaseAdmin";
import { checkInviteEligibility, commitInviteClaimsForUser } from "./inviteCodes";
import { isEmailVerificationRequired } from "./emailVerification";
import {
  APP_STATUS_LABEL,
  ERR,
  OVERDUE_HOURS,
  REVIEW_LEASE_HOURS,
  RoleError,
  WITHDRAW_COOLDOWN_DAYS,
  addDaysIso,
  assertApplicationTransition,
  assertRoleTransition,
  hoursBetween,
  isoNow,
  writeAudit,
  type AppRole,
  type ApplicationStatus,
  type AuditActor,
  type Role,
  type RoleStatus,
} from "./roles";
import { createNotification } from "./notifications";

const APP_COLLECTION = "role_applications";
const USER_COLLECTION = "users";
const COACH_COLLECTION = "coach_profiles";

export interface DocRef {
  path: string;
  name: string;
  uploaded_at?: string;
}

/** 个人网站 / 社交媒体链接（选填，可多条） */
export interface SocialLink {
  platform: string;
  url: string;
}

export interface ApplicationProfile {
  display_name: string;
  avatar_url?: string | null;
  headline?: string | null;
  bio?: string | null;
  location_city?: string | null;
  location_country?: string | null;
  companies?: string[];
  schools?: string[];
  topic_tags?: string[];
  focus_areas?: string[];
  price_single?: number | null;
  price_package_5?: number | null;
  session_duration_min?: number;
  meeting_link?: string | null;
  social_links?: SocialLink[];
}

export interface ApplicationMaterials {
  education_docs: DocRef[];
  work_docs: DocRef[];
  other_docs: DocRef[];
  verification_docs: DocRef[];
}

export interface StatusHistoryEntry {
  from: ApplicationStatus;
  to: ApplicationStatus;
  at: string;
  actor_id: string;
  actor_email: string;
  reason?: string | null;
}

/** AI 首审维度评分 */
export interface AIReviewDimension {
  key: string;
  label: string;
  label_en: string;
  score: number;
  note: string;
}

export type AIVerdict = "pass" | "needs_human" | "reject";

/**
 * AI 首审结论：只做建议与风险标注，永远不改变申请状态。
 * status=failed 表示 AI 不可用（降级），管理员可直接人工审核。
 */
export interface ApplicationAIReview {
  status: "pending" | "done" | "failed";
  score: number;
  verdict: AIVerdict;
  summary: string;
  dimensions: AIReviewDimension[];
  risks: string[];
  reasons: string[];
  model: string;
  reviewed_at: string;
  error?: string | null;
}

export function pendingAIReview(): ApplicationAIReview {
  return {
    status: "pending",
    score: 0,
    verdict: "needs_human",
    summary: "AI 首审已排队，正在生成结论",
    dimensions: [],
    risks: [],
    reasons: [],
    model: "pending",
    reviewed_at: "",
  };
}

export interface RoleApplication {
  id: string;
  user_id: string;
  user_email: string;
  user_name: string;
  requested_role: AppRole;
  status: ApplicationStatus;
  profile: ApplicationProfile;
  materials: ApplicationMaterials;
  reason: string | null;
  submitted_at: string | null;
  reviewer_id: string | null;
  reviewer_email: string | null;
  review_started_at: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
  reviewed_by_email: string | null;
  cooldown_until: string | null;
  ai_review: ApplicationAIReview | null;
  supplement_reason: string | null;
  supplement_requested_at: string | null;
  supplement_requested_by_email: string | null;
  status_history: StatusHistoryEntry[];
  created_at: string;
  updated_at: string;
  /** 草稿：最近一次保存时间（用于 24h / 72h 提醒） */
  draft_last_activity_at?: string | null;
  /** 草稿：首次保存时间 */
  draft_saved_at?: string | null;
  draft_reminder_24h_sent_at?: string | null;
  draft_reminder_72h_sent_at?: string | null;
  // 只读派生字段
  waiting_hours?: number | null;
  handle_minutes?: number | null;
  overdue?: boolean;
  /** 当前认领租约剩余分钟；未认领或已过期时为 null */
  lease_remaining_minutes?: number | null;
}

export const FORBIDDEN_FIELDS = [
  "role",
  "role_status",
  "roles",
  "verified",
  "verification_status",
  "interview_status",
  "status",
  "is_admin",
  "is_coach",
  "reviewed_by",
  "reviewer_id",
  "admin",
];

export function detectForbiddenFields(body: Record<string, unknown>): string[] {
  return FORBIDDEN_FIELDS.filter((k) =>
    Object.prototype.hasOwnProperty.call(body ?? {}, k),
  );
}

function db() {
  const d = getAdminDb();
  if (!d) throw new RoleError("E_DB_UNAVAILABLE", "数据库未配置", 503);
  return d;
}

function parseApp(id: string, row: Record<string, unknown>): RoleApplication {
  const app = {
    id,
    user_id: (row.user_id as string) ?? "",
    user_email: (row.user_email as string) ?? "",
    user_name: (row.user_name as string) ?? "",
    requested_role: (row.requested_role === "coach" ? "coach" : "peer") as AppRole,
    status: (row.status as ApplicationStatus) ?? "draft",
    profile: (row.profile as ApplicationProfile) ?? { display_name: "" },
    materials: (row.materials as ApplicationMaterials) ?? {
      education_docs: [],
      work_docs: [],
      other_docs: [],
      verification_docs: [],
    },
    reason: (row.reason as string) ?? null,
    submitted_at: (row.submitted_at as string) ?? null,
    reviewer_id: (row.reviewer_id as string) ?? null,
    reviewer_email: (row.reviewer_email as string) ?? null,
    review_started_at: (row.review_started_at as string) ?? null,
    reviewed_at: (row.reviewed_at as string) ?? null,
    reviewed_by: (row.reviewed_by as string) ?? null,
    reviewed_by_email: (row.reviewed_by_email as string) ?? null,
    cooldown_until: (row.cooldown_until as string) ?? null,
    ai_review: (row.ai_review as ApplicationAIReview) ?? null,
    supplement_reason: (row.supplement_reason as string) ?? null,
    supplement_requested_at: (row.supplement_requested_at as string) ?? null,
    supplement_requested_by_email: (row.supplement_requested_by_email as string) ?? null,
    status_history: (row.status_history as StatusHistoryEntry[]) ?? [],
    created_at: (row.created_at as string) ?? "",
    updated_at: (row.updated_at as string) ?? "",
    draft_last_activity_at: (row.draft_last_activity_at as string) ?? null,
    draft_saved_at: (row.draft_saved_at as string) ?? null,
    draft_reminder_24h_sent_at: (row.draft_reminder_24h_sent_at as string) ?? null,
    draft_reminder_72h_sent_at: (row.draft_reminder_72h_sent_at as string) ?? null,
  } as RoleApplication;
  return decorate(app);
}

function decorate(app: RoleApplication): RoleApplication {
  const waiting = hoursBetween(app.submitted_at, app.reviewed_at);
  const handleMinutes =
    app.review_started_at && app.reviewed_at
      ? Math.max(0, Math.round((new Date(app.reviewed_at).getTime() - new Date(app.review_started_at).getTime()) / 60000))
      : null;
  const leaseRemaining =
    app.status === "under_review" && app.review_started_at
      ? Math.max(
          0,
          Math.round(
            REVIEW_LEASE_HOURS * 60 - (Date.now() - new Date(app.review_started_at).getTime()) / 60000,
          ),
        )
      : null;
  return {
    ...app,
    waiting_hours: waiting,
    handle_minutes: handleMinutes,
    lease_remaining_minutes: leaseRemaining && leaseRemaining > 0 ? leaseRemaining : null,
    overdue:
      !app.reviewed_at &&
      ["submitted", "under_review", "needs_info"].includes(app.status) &&
      (waiting ?? 0) > OVERDUE_HOURS,
  };
}

// ─── 用户角色 ──────────────────────────────────────────────────
export interface UserRoleState {
  role: Role;
  roleStatus: RoleStatus;
  suspendReason: string | null;
}

export async function getUserRoleState(userId: string): Promise<UserRoleState> {
  const snap = await db().collection(USER_COLLECTION).doc(userId).get();
  if (!snap.exists) return { role: "none", roleStatus: "none", suspendReason: null };
  const d = snap.data()!;
  const role = (["peer", "coach", "admin"].includes(d.role) ? d.role : "none") as Role;
  const roleStatus = (["active", "suspended"].includes(d.role_status) ? d.role_status : "none") as RoleStatus;
  return { role, roleStatus, suspendReason: (d.suspend_reason as string) ?? null };
}

/**
 * M6：接单类接口（档案保存 / 档期 / 教练视角预约）必须校验真实身份，
 * 而不是只看 coach_profiles 是否存在。peer 与 coach 均可被预约（peer 是付费伙伴）。
 */
export async function assertActiveServiceRole(userId: string): Promise<UserRoleState> {
  const state = await getUserRoleState(userId);
  const ok =
    (state.role === "peer" || state.role === "coach") && state.roleStatus === "active";
  if (!ok) {
    throw new RoleError("E_ROLE_INACTIVE", "当前账号没有有效的接单身份", 403);
  }
  return state;
}

export async function listUserRoleStates(): Promise<(UserRoleState & { id: string })[]> {
  const snap = await db().collection(USER_COLLECTION).get();
  return snap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      role: (["peer", "coach", "admin"].includes(data.role) ? data.role : "none") as Role,
      roleStatus: (["active", "suspended"].includes(data.role_status) ? data.role_status : "none") as RoleStatus,
      suspendReason: (data.suspend_reason as string) ?? null,
    };
  });
}

const ROLE_LABEL: Record<Role, string> = { none: "普通用户", peer: "Peer", coach: "Coach", admin: "管理员" };

// ─── 申请读取 ──────────────────────────────────────────────────
export async function getLatestApplication(userId: string): Promise<RoleApplication | null> {
  const snap = await db()
    .collection(APP_COLLECTION)
    .where("user_id", "==", userId)
    .get();
  if (snap.empty) return null;
  const rows = snap.docs
    .map((d) => parseApp(d.id, d.data()))
    .sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""));
  return rows[0] ?? null;
}

export interface MyRoleState {
  role: Role;
  roleLabel: string;
  roleStatus: RoleStatus;
  suspendReason: string | null;
  application: RoleApplication | null;
  cooldownUntil: string | null;
  cooldownActive: boolean;
  canApply: boolean;
  canWithdraw: boolean;
  pendingRole: AppRole | null;
  message: string;
}

export async function getMyRoleState(userId: string): Promise<MyRoleState> {
  const [userRole, application] = await Promise.all([
    getUserRoleState(userId),
    getLatestApplication(userId),
  ]);

  const pending = application && ["submitted", "under_review", "needs_info"].includes(application.status)
    ? application.requested_role
    : null;
  const cooldownUntil = application?.cooldown_until ?? null;
  const cooldownActive = !!cooldownUntil && new Date(cooldownUntil).getTime() > Date.now();

  const hasRole = userRole.role !== "none" && userRole.roleStatus === "active";
  const canApply = !hasRole && !pending && !cooldownActive && application?.status !== "approved";
  const canWithdraw = !!pending;

  let message = "你还没有身份，可以申请成为 Peer 或 Coach";
  if (hasRole) message = `你当前是${ROLE_LABEL[userRole.role]}${userRole.roleStatus === "suspended" ? "（已暂停）" : ""}`;
  else if (pending) {
    message =
      application!.status === "needs_info"
        ? `你的${ROLE_LABEL[pending]}申请需要补充材料，修改后可直接重新提交`
        : `你的${ROLE_LABEL[pending]}申请正在${APP_STATUS_LABEL[application!.status]}`;
  }
  else if (application?.status === "rejected") message = "申请被驳回，可查看原因后重新提交";
  else if (application?.status === "approved") message = `你的${ROLE_LABEL[application.requested_role]}申请已通过`;
  else if (cooldownActive) message = `已撤回申请，${new Date(cooldownUntil!).toLocaleDateString("zh-CN")} 后可重新申请`;

  return {
    role: userRole.role,
    roleLabel: ROLE_LABEL[userRole.role],
    roleStatus: userRole.roleStatus,
    suspendReason: userRole.suspendReason,
    application,
    cooldownUntil,
    cooldownActive,
    canApply,
    canWithdraw,
    pendingRole: pending,
    message,
  };
}

// ─── 校验 ──────────────────────────────────────────────────────
function ownedDoc(doc: unknown, userId: string): boolean {
  if (!doc || typeof doc !== "object") return false;
  const path = (doc as DocRef).path;
  if (typeof path !== "string") return false;
  const segments = path.split("/");
  return segments.length >= 2 && segments[1] === userId;
}

function normalizeMaterials(input: unknown, userId: string): ApplicationMaterials {
  const src = (input ?? {}) as Record<string, unknown>;
  const pick = (key: keyof ApplicationMaterials): DocRef[] => {
    const arr = Array.isArray(src[key]) ? (src[key] as DocRef[]) : [];
    return arr.filter((d) => ownedDoc(d, userId)).map((d) => ({
      path: d.path,
      name: String(d.name ?? "").slice(0, 200),
      uploaded_at: d.uploaded_at ?? isoNow(),
    }));
  };
  return {
    education_docs: pick("education_docs"),
    work_docs: pick("work_docs"),
    other_docs: pick("other_docs"),
    verification_docs: pick("verification_docs"),
  };
}

function normalizeSocialLinks(input: unknown): SocialLink[] {
  if (!Array.isArray(input)) return [];
  const out: SocialLink[] = [];
  for (const item of input.slice(0, 10)) {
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

function normalizeProfile(input: unknown): ApplicationProfile {
  const src = (input ?? {}) as Record<string, unknown>;
  const strArr = (v: unknown): string[] =>
    Array.isArray(v) ? [...new Set(v.map((x) => String(x).trim()).filter(Boolean))] : [];
  const num = (v: unknown): number | null => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };
  return {
    display_name: String(src.display_name ?? "").trim().slice(0, 60),
    avatar_url: (src.avatar_url as string) || null,
    headline: String(src.headline ?? "").trim().slice(0, 120) || null,
    bio: String(src.bio ?? "").trim().slice(0, 2000) || null,
    location_city: String(src.location_city ?? "").trim().slice(0, 60) || null,
    location_country: String(src.location_country ?? "").trim().slice(0, 60) || null,
    companies: strArr(src.companies),
    schools: strArr(src.schools),
    topic_tags: strArr(src.topic_tags),
    focus_areas: strArr(src.focus_areas),
    price_single: num(src.price_single),
    price_package_5: num(src.price_package_5),
    session_duration_min: Number(src.session_duration_min) === 30 ? 30 : 60,
    meeting_link: String(src.meeting_link ?? "").trim() || null,
    social_links: normalizeSocialLinks(src.social_links),
  };
}

function assertSubmittable(role: AppRole, profile: ApplicationProfile, materials: ApplicationMaterials): void {
  // 核心字段全部必填；社交链接（social_links）保持选填。
  // 一次性列出所有未完成项，申请人不用来回试错。
  const missing: string[] = [];
  if (!profile.display_name) missing.push("教练昵称");
  if (!profile.headline) missing.push("一句话标题");
  if (!profile.bio) missing.push("个人介绍");
  if (!profile.location_country) missing.push("现居国家/地区");
  if (!profile.location_city) missing.push("现居城市");
  if (!(profile.schools ?? []).length) missing.push("毕业院校");
  if (!(profile.companies ?? []).length) missing.push("过往公司");
  if (!(profile.topic_tags ?? []).length) missing.push("擅长方向标签");
  if (!(profile.focus_areas ?? []).length) missing.push("可以帮用户解决的问题");
  if (materials.education_docs.length === 0) missing.push("学历证明");
  if (materials.work_docs.length === 0) missing.push("工作证明");
  if (role === "coach" && materials.verification_docs.length === 0) missing.push("职业资格证书");
  if (profile.price_single == null && profile.price_package_5 == null) missing.push("单次价或 5 次套餐价");
  if (missing.length > 0) {
    throw new RoleError(
      ERR.MATERIALS_REQUIRED,
      `以下必填项尚未完成：${missing.join("、")}`,
      400,
    );
  }
}

// ─── 申请写入 ──────────────────────────────────────────────────
export interface SaveApplicationInput {
  user: AuditActor & { name?: string; emailVerified?: boolean };
  requestedRole: AppRole;
  profile: unknown;
  materials: unknown;
  submit: boolean;
}

/** 邀请码资格失败 → 统一可读错误 */
function inviteEligibilityError(reason: string | undefined): RoleError {
  switch (reason) {
    case "role_mismatch":
      return new RoleError(
        "E_INVITE_ROLE_MISMATCH",
        "该邀请码与你申请的身份类型不匹配，请使用对应的邀请链接。",
        403,
      );
    case "used":
      return new RoleError("E_INVITE_USED", "该邀请码已被其他邮箱使用。", 409);
    case "exhausted":
      return new RoleError("E_INVITE_EXHAUSTED", "该邀请码使用次数已满。", 409);
    case "expired":
      return new RoleError("E_INVITE_EXPIRED", "该邀请码已过期，请重新扫码领取。", 409);
    case "email_mismatch":
      return new RoleError(
        "E_INVITE_EMAIL_MISMATCH",
        "该邀请码绑定的邮箱与当前账号不一致。",
        403,
      );
    case "revoked":
      return new RoleError("E_INVITE_REVOKED", "该邀请码已被释放，请重新扫码领取。", 409);
    case "db_unavailable":
      return new RoleError("E_INVITE_UNAVAILABLE", "邀请码服务暂不可用，请稍后重试。", 503);
    default:
      return new RoleError(
        "E_INVITE_REQUIRED",
        "当前注册需要有效的内测邀请码，请使用邀请链接重新扫码领取。",
        403,
      );
  }
}

/** 申请前校验：邮箱必须验证；正式提交还必须有匹配且未被占用的邀请码 */
async function assertApplicantEligibility(input: {
  user: AuditActor;
  emailVerified?: boolean;
  requestedRole: AppRole;
  submit: boolean;
  existing: RoleApplication | null;
}): Promise<void> {
  if (isEmailVerificationRequired() && input.emailVerified !== true) {
    throw new RoleError("E_EMAIL_UNVERIFIED", "请先完成邮箱验证后再提交申请。", 403);
  }
  if (!input.submit) return;
  // 已经在审核中的申请不因邀请码状态变化被卡住（兼容历史申请）
  if (
    input.existing &&
    ["submitted", "under_review", "needs_info"].includes(input.existing.status)
  ) {
    return;
  }

  if (input.emailVerified === true) {
    // 邮箱已验证但邀请码还停留在 pending：先转成正式占用
    await commitInviteClaimsForUser(input.user.id, input.user.email).catch(() => null);
  }
  const eligibility = await checkInviteEligibility({
    userId: input.user.id,
    email: input.user.email,
    requestedRole: input.requestedRole,
  });
  if (!eligibility.ok) throw inviteEligibilityError(eligibility.reason);
}

export async function saveApplication(input: SaveApplicationInput): Promise<RoleApplication> {
  const { user, submit } = input;
  const requestedRole: AppRole = input.requestedRole === "coach" ? "coach" : "peer";

  const userRole = await getUserRoleState(user.id);
  if (userRole.role !== "none" && userRole.roleStatus !== "none") {
    throw new RoleError(
      ERR.ROLE_EXISTS,
      `你当前的${ROLE_LABEL[userRole.role]}身份仍然有效，不能重复申请；如需切换请先在管理后台处理`,
      409,
    );
  }

  const existing = await getLatestApplication(user.id);
  if (existing) {
    // 审核中的申请允许申请人修改材料后重新提交（会重置认领与 AI 首审），
    // 但必须先撤回才能更换申请身份类型。
    if (
      ["submitted", "under_review", "needs_info"].includes(existing.status) &&
      existing.requested_role !== requestedRole
    ) {
      throw new RoleError(
        ERR.APPLICATION_EXISTS,
        `你已有一份${ROLE_LABEL[existing.requested_role]}申请正在审核中，如需更换身份请先撤回`,
        409,
      );
    }
    if (existing.status === "approved") {
      throw new RoleError(ERR.ROLE_EXISTS, "你已有通过的申请，无需重复提交", 409);
    }
    if (existing.status === "withdrawn" && existing.cooldown_until) {
      const until = new Date(existing.cooldown_until).getTime();
      if (until > Date.now()) {
        throw new RoleError(
          ERR.COOLDOWN,
          `撤回后需冷却 7 天，${new Date(existing.cooldown_until).toLocaleDateString("zh-CN")} 后才能重新申请`,
          429,
        );
      }
    }
  }

  await assertApplicantEligibility({
    user,
    emailVerified: user.emailVerified,
    requestedRole,
    submit,
    existing: existing ?? null,
  });

  const profile = normalizeProfile(input.profile);
  const materials = normalizeMaterials(input.materials, user.id);
  if (submit) assertSubmittable(requestedRole, profile, materials);

  const now = isoNow();
  const ref = existing
    ? db().collection(APP_COLLECTION).doc(existing.id)
    : db().collection(APP_COLLECTION).doc();

  const fromStatus: ApplicationStatus = existing?.status ?? "draft";
  // 保存草稿时不能把「审核中 / 待补充」的申请降级成 draft
  const pendingStatuses: ApplicationStatus[] = ["submitted", "under_review", "needs_info"];
  const toStatus: ApplicationStatus = submit
    ? "submitted"
    : existing && pendingStatuses.includes(fromStatus)
      ? fromStatus
      : "draft";
  if (existing && submit && fromStatus !== toStatus) {
    assertApplicationTransition(fromStatus, "submitted");
  }
  const statusChanged = fromStatus !== toStatus;

  const resubmitReason =
    fromStatus === "needs_info"
      ? "补充材料后重新提交"
      : fromStatus === "rejected"
        ? "重新提交"
        : ["submitted", "under_review"].includes(fromStatus)
          ? "修改材料后重新提交"
          : null;
  const historyEntry: StatusHistoryEntry = {
    from: fromStatus,
    to: toStatus,
    at: now,
    actor_id: user.id,
    actor_email: user.email,
    reason: resubmitReason,
  };

  const payload: Record<string, unknown> = {
    user_id: user.id,
    user_email: user.email,
    user_name: user.name ?? existing?.user_name ?? "",
    requested_role: requestedRole,
    status: toStatus,
    profile,
    materials,
    updated_at: now,
    status_history: statusChanged
      ? [...(existing?.status_history ?? []), historyEntry]
      : (existing?.status_history ?? []),
  };
  if (toStatus === "draft") {
    // 草稿提醒：从最近一次保存起算 24h / 72h，各发一次
    payload.draft_last_activity_at = now;
    payload.draft_saved_at = existing?.draft_saved_at ?? now;
  }
  if (!existing) {
    payload.created_at = now;
    payload.reason = null;
    payload.cooldown_until = null;
    payload.submitted_at = null;
    payload.reviewer_id = null;
    payload.reviewer_email = null;
    payload.review_started_at = null;
    payload.reviewed_at = null;
    payload.reviewed_by = null;
    payload.reviewed_by_email = null;
  }
  if (submit) {
    payload.submitted_at = now;
    payload.reviewer_id = null;
    payload.reviewer_email = null;
    payload.review_started_at = null;
    payload.reviewed_at = null;
    payload.reviewed_by = null;
    payload.reviewed_by_email = null;
    payload.cooldown_until = null;
    payload.supplement_reason = null;
    payload.supplement_requested_at = null;
    payload.supplement_requested_by_email = null;
    // 已提交，草稿提醒不再触发
    payload.draft_last_activity_at = null;
    payload.draft_saved_at = null;
    payload.draft_reminder_24h_sent_at = null;
    payload.draft_reminder_72h_sent_at = null;
    // 每轮提交都重新跑 AI 首审；先落 pending，后台完成后覆盖
    payload.ai_review = pendingAIReview();
    // 保留上一轮驳回原因供学员查看，重新提交后仍在历史里
  }

  await ref.set(payload, { merge: true });

  await writeAudit({
    actor: user,
    action: submit
      ? existing?.status === "rejected"
        ? "role_application_resubmitted"
        : "role_application_submitted"
      : "role_application_started",
    entity: "role_application",
    entityId: ref.id,
    targetUserId: user.id,
    targetEmail: user.email,
    fromStatus,
    toStatus,
    reason: historyEntry.reason,
    meta: { requested_role: requestedRole },
  });

  const saved = await ref.get();
  return parseApp(ref.id, saved.data()!);
}

export async function withdrawApplication(input: {
  user: AuditActor;
  applicationId?: string;
  reason?: string;
}): Promise<RoleApplication> {
  const app = input.applicationId
    ? await getApplicationById(input.applicationId)
    : await getLatestApplication(input.user.id);
  if (!app) throw new RoleError(ERR.NOT_FOUND, "没有可撤回的申请", 404);
  if (app.user_id !== input.user.id) throw new RoleError(ERR.NOT_ADMIN, "无权操作该申请", 403);
  if (!["submitted", "under_review", "needs_info", "draft"].includes(app.status)) {
    throw new RoleError(
      ERR.INVALID_TRANSITION,
      `当前状态（${APP_STATUS_LABEL[app.status]}）不可撤回`,
      409,
    );
  }

  const now = isoNow();
  const cooldownUntil = addDaysIso(WITHDRAW_COOLDOWN_DAYS);
  const reason = (input.reason || "").trim() || "用户主动撤回";
  const historyEntry: StatusHistoryEntry = {
    from: app.status,
    to: "withdrawn",
    at: now,
    actor_id: input.user.id,
    actor_email: input.user.email,
    reason,
  };
  await db().collection(APP_COLLECTION).doc(app.id).set(
    {
      status: "withdrawn",
      cooldown_until: cooldownUntil,
      reviewer_id: null,
      reviewer_email: null,
      review_started_at: null,
      updated_at: now,
      status_history: [...app.status_history, historyEntry],
    },
    { merge: true },
  );

  await writeAudit({
    actor: input.user,
    action: "role_application_withdrawn",
    entity: "role_application",
    entityId: app.id,
    targetUserId: app.user_id,
    targetEmail: app.user_email,
    fromStatus: app.status,
    toStatus: "withdrawn",
    reason,
    meta: { cooldown_until: cooldownUntil, requested_role: app.requested_role },
  });

  return (await getApplicationById(app.id))!;
}

export async function getApplicationById(id: string): Promise<RoleApplication | null> {
  const snap = await db().collection(APP_COLLECTION).doc(id).get();
  if (!snap.exists) return null;
  return parseApp(snap.id, snap.data()!);
}

/** 重新排队 AI 首审（只重置 ai_review，不触碰状态机） */
export async function resetApplicationAIReview(applicationId: string): Promise<void> {
  await db().collection(APP_COLLECTION).doc(applicationId).set(
    { ai_review: pendingAIReview(), ai_review_updated_at: isoNow() },
    { merge: true },
  );
}

/** AI 首审结果落库（只写 ai_review，不触碰状态机） */
export async function saveApplicationAIReview(
  applicationId: string,
  review: ApplicationAIReview,
): Promise<void> {
  const now = isoNow();
  await db().collection(APP_COLLECTION).doc(applicationId).set(
    { ai_review: review, ai_review_updated_at: now, updated_at: now },
    { merge: true },
  );
  await writeAudit({
    actor: { id: "system", email: "ai-review@system" },
    action: "role_application_ai_reviewed",
    entity: "role_application",
    entityId: applicationId,
    toStatus: review.status,
    reason: review.summary,
    meta: { score: review.score, verdict: review.verdict, model: review.model },
  });
}

// ─── 管理员：列表 / 抢占 / 决策 ────────────────────────────────
export interface ListApplicationsFilter {
  status?: "pending" | "reviewed" | "all" | ApplicationStatus;
  overdueOnly?: boolean;
  reviewerId?: string;
}

export async function listApplications(filter: ListApplicationsFilter = {}): Promise<RoleApplication[]> {
  const snap = await db().collection(APP_COLLECTION).limit(500).get();
  let rows = snap.docs.map((d) => parseApp(d.id, d.data()));
  const status = filter.status ?? "pending";
  if (status === "pending") {
    rows = rows.filter((r) => ["submitted", "under_review", "needs_info"].includes(r.status));
  } else if (status === "reviewed") rows = rows.filter((r) => ["approved", "rejected"].includes(r.status));
  else if (status !== "all") rows = rows.filter((r) => r.status === status);
  if (filter.overdueOnly) rows = rows.filter((r) => r.overdue);
  if (filter.reviewerId) rows = rows.filter((r) => r.reviewer_id === filter.reviewerId);
  rows.sort((a, b) => (a.submitted_at || "").localeCompare(b.submitted_at || ""));
  return rows;
}

function leaseActive(app: RoleApplication): boolean {
  if (app.status !== "under_review" || !app.review_started_at) return false;
  const started = new Date(app.review_started_at).getTime();
  if (!Number.isFinite(started)) return false;
  return Date.now() - started < REVIEW_LEASE_HOURS * 3600 * 1000;
}

export async function beginReview(input: {
  actor: AuditActor;
  applicationId: string;
}): Promise<RoleApplication> {
  const ref = db().collection(APP_COLLECTION).doc(input.applicationId);

  await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new RoleError(ERR.NOT_FOUND, "申请不存在", 404);
    const app = parseApp(snap.id, snap.data()!);
    if (app.user_id === input.actor.id) {
      throw new RoleError(ERR.SELF_REVIEW, "不能审核自己提交的申请", 403);
    }
    if (["approved", "rejected"].includes(app.status)) {
      throw new RoleError(ERR.ALREADY_DECIDED, "该申请已有审核结果", 409);
    }
    assertApplicationTransition(app.status, "under_review");
    if (leaseActive(app) && app.reviewer_id !== input.actor.id) {
      throw new RoleError(
        ERR.ALREADY_CLAIMED,
        `该申请已被 ${app.reviewer_email || "其他管理员"} 抢占审核，请稍后再试`,
        409,
      );
    }
    const now = isoNow();
    tx.set(
      ref,
      {
        status: "under_review",
        reviewer_id: input.actor.id,
        reviewer_email: input.actor.email,
        review_started_at: now,
        updated_at: now,
        status_history: [
          ...app.status_history,
          {
            from: app.status,
            to: "under_review",
            at: now,
            actor_id: input.actor.id,
            actor_email: input.actor.email,
            reason: "开始审核",
          },
        ],
      },
      { merge: true },
    );
  });

  await writeAudit({
    actor: input.actor,
    action: "role_application_review_started",
    entity: "role_application",
    entityId: input.applicationId,
    fromStatus: "submitted",
    toStatus: "under_review",
    reason: "开始审核",
  });

  return (await getApplicationById(input.applicationId))!;
}

/** 释放认领：申请回到待审核，其他管理员可接手（仅认领人或管理员可释放） */
export async function releaseReview(input: {
  actor: AuditActor;
  applicationId: string;
  reason?: string;
}): Promise<RoleApplication> {
  const ref = db().collection(APP_COLLECTION).doc(input.applicationId);
  const reason = (input.reason || "").trim() || "释放认领，退回待审核";

  await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new RoleError(ERR.NOT_FOUND, "申请不存在", 404);
    const app = parseApp(snap.id, snap.data()!);
    if (app.status !== "under_review") {
      throw new RoleError(
        ERR.INVALID_TRANSITION,
        `当前状态（${APP_STATUS_LABEL[app.status]}）不可释放认领`,
        409,
      );
    }
    const leaseActive =
      !!app.review_started_at &&
      Date.now() - new Date(app.review_started_at).getTime() < REVIEW_LEASE_HOURS * 3600 * 1000;
    if (app.reviewer_id && app.reviewer_id !== input.actor.id && leaseActive) {
      throw new RoleError(
        ERR.NOT_ADMIN,
        "当前认领租约仍在有效期内，只有认领人可释放；租约到期后管理员可强制释放",
        403,
      );
    }
    assertApplicationTransition(app.status, "submitted");
    const now = isoNow();
    tx.set(
      ref,
      {
        status: "submitted",
        reviewer_id: null,
        reviewer_email: null,
        review_started_at: null,
        updated_at: now,
        status_history: [
          ...app.status_history,
          {
            from: "under_review",
            to: "submitted",
            at: now,
            actor_id: input.actor.id,
            actor_email: input.actor.email,
            reason,
          },
        ],
      },
      { merge: true },
    );
  });

  await writeAudit({
    actor: input.actor,
    action: "role_application_review_released",
    entity: "role_application",
    entityId: input.applicationId,
    fromStatus: "under_review",
    toStatus: "submitted",
    reason,
  });

  return (await getApplicationById(input.applicationId))!;
}

/** 退回补充材料：申请人修改后可重新提交（会重新跑 AI 首审） */
export async function returnForInfo(input: {
  actor: AuditActor;
  applicationId: string;
  reason: string;
}): Promise<RoleApplication> {
  const reason = (input.reason || "").trim();
  if (!reason) throw new RoleError(ERR.REASON_REQUIRED, "退回补充材料必须填写需要补充的内容", 400);
  const ref = db().collection(APP_COLLECTION).doc(input.applicationId);

  await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new RoleError(ERR.NOT_FOUND, "申请不存在", 404);
    const app = parseApp(snap.id, snap.data()!);
    if (app.user_id === input.actor.id) {
      throw new RoleError(ERR.SELF_REVIEW, "不能审核自己提交的申请", 403);
    }
    if (!["submitted", "under_review"].includes(app.status)) {
      throw new RoleError(
        ERR.INVALID_TRANSITION,
        `当前状态（${APP_STATUS_LABEL[app.status]}）不可退回补充材料`,
        409,
      );
    }
    assertApplicationTransition(app.status, "needs_info");
    const now = isoNow();
    tx.set(
      ref,
      {
        status: "needs_info",
        reviewer_id: null,
        reviewer_email: null,
        review_started_at: null,
        supplement_reason: reason,
        supplement_requested_at: now,
        supplement_requested_by_email: input.actor.email,
        updated_at: now,
        status_history: [
          ...app.status_history,
          {
            from: app.status,
            to: "needs_info",
            at: now,
            actor_id: input.actor.id,
            actor_email: input.actor.email,
            reason,
          },
        ],
      },
      { merge: true },
    );
  });

  await writeAudit({
    actor: input.actor,
    action: "role_application_returned_for_info",
    entity: "role_application",
    entityId: input.applicationId,
    toStatus: "needs_info",
    reason,
  });

  const updated = (await getApplicationById(input.applicationId))!;
  if (updated) {
    const roleName = updated.requested_role === "coach" ? "Coach" : "Peer";
    await createNotification({
      userId: updated.user_id,
      type: "role_needs_info",
      titleZh: `${roleName} 申请需要补充材料`,
      titleEn: `${roleName} application needs more information`,
      bodyZh: `管理员需要你补充材料：${reason}。修改后可直接重新提交。`,
      bodyEn: `An admin needs more information: ${reason}. Update your application and resubmit directly.`,
      link: "/become-coach",
      actorEmail: input.actor.email,
      meta: { application_id: input.applicationId },
    }).catch((err) => console.error("[notify] needs_info failed:", err));
  }

  return updated;
}

export type DecisionAction = "approve" | "reject" | "suspend" | "restore";

type MarketplaceVerificationStatus = "none" | "pending" | "approved" | "rejected";

export interface DecisionInput {
  actor: AuditActor;
  applicationId: string;
  action: DecisionAction;
  reason: string;
}

function coachSearchText(app: RoleApplication): string {
  const p = app.profile;
  return [
    p.display_name,
    p.headline,
    p.bio,
    p.location_city,
    p.location_country,
    p.companies?.join(" | "),
    p.schools?.join(" | "),
    p.topic_tags?.join(" | "),
    p.focus_areas?.join(" | "),
  ]
    .filter(Boolean)
    .join("\n");
}

export async function decideApplication(input: DecisionInput): Promise<RoleApplication> {
  const reason = (input.reason || "").trim();
  if (!reason) throw new RoleError(ERR.REASON_REQUIRED, "审核动作必须填写原因", 400);

  const ref = db().collection(APP_COLLECTION).doc(input.applicationId);

  // 事务外只做定位（不写任何数据）；档案同步全部并入事务（M3）
  const preSnap = await ref.get();
  if (!preSnap.exists) throw new RoleError(ERR.NOT_FOUND, "申请不存在", 404);
  const preUserId = String((preSnap.data()!.user_id as string) ?? "");
  const preEmail = String((preSnap.data()!.user_email as string) ?? "");
  const preRole: AppRole = preSnap.data()!.requested_role === "coach" ? "coach" : "peer";

  // 通过前的硬门槛：申请邮箱必须已验证，且邀请码必须已正式占用。
  if (input.action === "approve" && preUserId) {
    if (isEmailVerificationRequired()) {
      const auth = getAdminAuth();
      const authUser = auth ? await auth.getUser(preUserId).catch(() => null) : null;
      if (!authUser || !authUser.emailVerified) {
        throw new RoleError(
          "E_EMAIL_UNVERIFIED",
          "申请人邮箱尚未验证，不能通过审核。请让申请人先完成邮箱验证。",
          409,
        );
      }
    }
    // 已验证邮箱的申请人在审核前懒提交邀请码占用
    await commitInviteClaimsForUser(preUserId, preEmail).catch(() => null);
    const eligibility = await checkInviteEligibility({
      userId: preUserId,
      email: preEmail,
      requestedRole: preRole,
    });
    // no_invite 仅兼容邀请制上线前的历史申请；其余异常（已用/过期/被释放/类型不符）一律阻止
    if (!eligibility.ok && eligibility.reason !== "no_invite") {
      throw inviteEligibilityError(eligibility.reason);
    }
  }

  const userRef = db().collection(USER_COLLECTION).doc(preUserId || "__missing__");
  const existingCoach = preUserId
    ? await db().collection(COACH_COLLECTION).where("user_id", "==", preUserId).limit(1).get()
    : null;
  const coachRef =
    existingCoach && !existingCoach.empty
      ? existingCoach.docs[0].ref
      : db().collection(COACH_COLLECTION).doc();

  let targetUserId = "";
  let targetEmail = "";
  let targetRole: AppRole = "peer";
  let fromStatus = "";
  let toStatus = "";

  await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new RoleError(ERR.NOT_FOUND, "申请不存在", 404);
    const app = parseApp(snap.id, snap.data()!);
    targetUserId = app.user_id;
    targetEmail = app.user_email;
    targetRole = app.requested_role;

    if (app.user_id === input.actor.id) {
      throw new RoleError(ERR.SELF_REVIEW, "不能审核自己提交的申请", 403);
    }
    if (input.action === "approve" || input.action === "reject") {
      if (["approved", "rejected"].includes(app.status)) {
        throw new RoleError(ERR.ALREADY_DECIDED, "该申请已有审核结果，不能重复决策", 409);
      }
      if (leaseActive(app) && app.reviewer_id && app.reviewer_id !== input.actor.id) {
        throw new RoleError(
          ERR.ALREADY_CLAIMED,
          `该申请已被 ${app.reviewer_email || "其他管理员"} 抢占审核，请稍后再试`,
          409,
        );
      }
    } else if (app.status !== "approved") {
      // 封禁 / 恢复只作用于已通过、正在生效的身份
      throw new RoleError(ERR.INVALID_TRANSITION, "只有审核已通过的身份才能封禁或恢复", 409);
    }

    const now = isoNow();
    const userSnap = await tx.get(userRef);
    // 事务要求「先读后写」：教练档案也必须在任何 set 之前读取
    const coachSnap = await tx.get(coachRef);
    const userData = userSnap.exists ? userSnap.data()! : {};
    const currentRole = (["peer", "coach", "admin"].includes(userData.role) ? userData.role : "none") as Role;
    const currentStatus = (["active", "suspended"].includes(userData.role_status)
      ? userData.role_status
      : "none") as RoleStatus;

    // Coach 通过前的资格门槛：必须有至少 1 份职业资格证书。
    // 产品决定不做 1v1 面试，故以「证书材料」等价替代 interview_status==='passed' 的门槛，
    // 并在通过时将 interview_status 标记为 passed 保持数据一致。
    if (input.action === "approve" && app.requested_role === "coach") {
      if (!Array.isArray(app.materials.verification_docs) || app.materials.verification_docs.length === 0) {
        throw new RoleError(ERR.MATERIALS_REQUIRED, "Coach 通过前必须已提交职业资格证书", 409);
      }
    }

    if (input.action === "approve" || input.action === "reject") {
      assertApplicationTransition(app.status, input.action === "approve" ? "approved" : "rejected");
      fromStatus = app.status;
      toStatus = input.action === "approve" ? "approved" : "rejected";

      tx.set(
        ref,
        {
          status: toStatus,
          reason,
          reviewer_id: input.actor.id,
          reviewer_email: input.actor.email,
          review_started_at: app.review_started_at ?? now,
          reviewed_at: now,
          reviewed_by: input.actor.id,
          reviewed_by_email: input.actor.email,
          cooldown_until: null,
          updated_at: now,
          status_history: [
            ...app.status_history,
            {
              from: app.status,
              to: toStatus,
              at: now,
              actor_id: input.actor.id,
              actor_email: input.actor.email,
              reason,
            },
          ],
        },
        { merge: true },
      );

      if (input.action === "approve") {
        assertRoleTransition(currentStatus === "none" ? "none" : currentStatus, "active");
        // 先写角色，再写申请（事务内原子）
        tx.set(
          userRef,
          {
            role: app.requested_role,
            role_status: "active",
            role_updated_at: now,
            role_updated_by: input.actor.id,
            role_updated_by_email: input.actor.email,
            suspend_reason: null,
          },
          { merge: true },
        );
      }
    } else {
      // suspend / restore：作用在该申请对应的用户角色上
      if (currentRole === "none") {
        throw new RoleError(ERR.INVALID_TRANSITION, "该用户还没有有效身份，无法封禁", 409);
      }
      const to: RoleStatus = input.action === "suspend" ? "suspended" : "active";
      assertRoleTransition(currentStatus, to);
      fromStatus = currentStatus;
      toStatus = to;
      tx.set(
        userRef,
        {
          role_status: to,
          role_updated_at: now,
          role_updated_by: input.actor.id,
          role_updated_by_email: input.actor.email,
          suspend_reason: to === "suspended" ? reason : null,
        },
        { merge: true },
      );
    }

    // —— 教练档案同步：与角色/申请写入同一事务，失败即整体回滚（M3）——
    const coachData = coachSnap.exists ? coachSnap.data()! : {};
    const p = app.profile;

    let verified: boolean;
    let verificationStatus: MarketplaceVerificationStatus;
    if (input.action === "approve" || input.action === "restore") {
      verified = true;
      verificationStatus = "approved";
    } else if (input.action === "reject") {
      // 重新申请时档案保留可见性由 verified 控制；驳回即下架
      verified = false;
      verificationStatus = "rejected";
    } else {
      // suspend：下架但保留原有审核结论，便于恢复
      verified = false;
      verificationStatus = (coachData.verification_status as MarketplaceVerificationStatus) ?? "approved";
    }

    const profilePayload: Record<string, unknown> = {
      user_id: app.user_id,
      display_name: p.display_name,
      avatar_url: p.avatar_url ?? null,
      headline: p.headline ?? null,
      bio: p.bio ?? null,
      location_city: p.location_city ?? null,
      location_country: p.location_country ?? null,
      companies: p.companies ?? [],
      schools: p.schools ?? [],
      topic_tags: p.topic_tags ?? [],
      focus_areas: p.focus_areas ?? [],
      price_single: p.price_single ?? null,
      price_package_5: p.price_package_5 ?? null,
      session_duration_min: p.session_duration_min === 30 ? 30 : 60,
      meeting_link: p.meeting_link ?? null,
      social_links: p.social_links ?? [],
      education_docs: app.materials.education_docs,
      work_docs: app.materials.work_docs,
      other_docs: app.materials.other_docs,
      verification_docs: app.materials.verification_docs,
      search_text: coachSearchText(app),
      tier: app.requested_role === "coach" ? "mentor" : "peer",
      verified,
      verification_status: verificationStatus,
      verification_reason: input.action === "reject" ? reason : null,
      reviewed_at: now,
      updated_at: now,
    };
    if (verified && app.requested_role === "coach") {
      profilePayload.interview_status = "passed";
    } else if (verified && app.requested_role === "peer") {
      profilePayload.interview_status = "none";
    }
    if (!coachSnap.exists) {
      profilePayload.created_at = now;
      profilePayload.sessions_count = 0;
      if (profilePayload.interview_status == null) profilePayload.interview_status = "none";
    }
    tx.set(coachRef, profilePayload, { merge: true });
  });

  const updated = (await getApplicationById(input.applicationId))!;

  await writeAudit({
    actor: input.actor,
    action:
      input.action === "approve"
        ? "role_application_approved"
        : input.action === "reject"
          ? "role_application_rejected"
          : input.action === "suspend"
            ? "user_role_suspended"
            : "user_role_restored",
    entity: input.action === "approve" || input.action === "reject" ? "role_application" : "user_role",
    entityId: input.applicationId,
    targetUserId,
    targetEmail,
    fromStatus,
    toStatus,
    reason,
    meta: { requested_role: targetRole },
  });

  // 站内系统消息：审核结果 / 封禁恢复都通知本人
  const roleName = updated.requested_role === "coach" ? "Coach" : "Peer";
  if (input.action === "approve" || input.action === "reject") {
    const approved = input.action === "approve";
    await createNotification({
      userId: updated.user_id,
      type: approved ? "role_approved" : "role_rejected",
      titleZh: approved ? `${roleName} 申请已通过` : `${roleName} 申请未通过`,
      titleEn: approved ? `${roleName} application approved` : `${roleName} application rejected`,
      bodyZh: approved
        ? `恭喜，你的 ${roleName} 申请已通过审核，身份已生效。${reason ? `审核备注：${reason}` : ""}`
        : `很遗憾，你的 ${roleName} 申请未通过。原因：${reason}。你可以根据原因修改后重新提交。`,
      bodyEn: approved
        ? `Congratulations — your ${roleName} application has been approved and your role is now active.${reason ? ` Note: ${reason}` : ""}`
        : `Your ${roleName} application was not approved. Reason: ${reason}. You can update your materials and resubmit.`,
      link: approved ? "/coach/workspace" : "/become-coach",
      actorEmail: input.actor.email,
      meta: { application_id: input.applicationId },
    }).catch((err) => console.error("[notify] role decision failed:", err));
  } else if (input.action === "suspend" || input.action === "restore") {
    const suspended = input.action === "suspend";
    await createNotification({
      userId: updated.user_id,
      type: suspended ? "role_suspended" : "role_restored",
      titleZh: suspended ? "身份已被暂停" : "身份已恢复",
      titleEn: suspended ? "Your role has been suspended" : "Your role has been restored",
      bodyZh: suspended ? `你的身份已被暂停。原因：${reason}` : "你的身份已恢复，可以继续使用教练专区。",
      bodyEn: suspended
        ? `Your role has been suspended. Reason: ${reason}`
        : "Your role has been restored. You can use the coach zone again.",
      link: "/coach/workspace",
      actorEmail: input.actor.email,
      meta: { application_id: input.applicationId },
    }).catch((err) => console.error("[notify] role status failed:", err));
  }

  return updated;
}

/** 注册时使用的邀请码类型（coach / peer），用于登录后的落地分流 */
export async function getUserInviteType(userId: string): Promise<"peer" | "coach" | null> {
  const snap = await db().collection(USER_COLLECTION).doc(userId).get();
  const t = snap.data()?.invite_type;
  return t === "coach" || t === "peer" ? t : null;
}
