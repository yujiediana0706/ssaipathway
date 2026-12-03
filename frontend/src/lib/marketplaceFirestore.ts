// ============================================================
// 真人教练市场 — Firestore 数据访问层（Admin SDK，仅服务端调用）
// Collections: coach_profiles / coach_slots / coach_orders / coach_bookings / coach_reviews
// ============================================================
import { getAdminDb } from "./firebaseAdmin";
import { getStripe } from "./stripe";
import { getEmbedding } from "./embeddings";
import { listAdmins as listAdminRecords } from "./admins";
import type { Query, Timestamp } from "firebase-admin/firestore";

/** 当前有效管理员邮箱列表（管理后台展示用） */
export async function listAdminEmails(): Promise<string[]> {
  const rows = await listAdminRecords();
  return rows.filter((a) => a.active).map((a) => a.email).sort();
}

/** 列出所有 concierge_bookings（预约列表），按创建时间倒序；不传则全部，传 coachId 过滤 */
export async function listBookings(filter?: { coachId?: string; limit?: number }): Promise<any[]> {
  let q: Query = db().collection("concierge_bookings");
  if (filter?.coachId) q = q.where("coach_id", "==", filter.coachId);
  q = q.orderBy("created_at", "desc");
  if (filter?.limit) q = q.limit(filter.limit);
  const snap = await q.get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

// ─── 类型 ──────────────────────────────────────────────────────
export interface CoachDoc {
  path: string;
  name: string;
  uploaded_at: string;
}

/** 个人网站 / 社交媒体链接（选填） */
export interface CoachSocialLink {
  platform: string;
  url: string;
}

/** 学历 / 工作经历条目（只有审核通过的才会进入 education_entries / work_entries） */
export interface CoachEntry {
  id: string;
  kind: "education" | "work";
  school?: string;
  major?: string;
  company?: string;
  role?: string;
  /** YYYY-MM */
  start?: string;
  /** YYYY-MM，空表示至今 */
  end?: string;
  note?: string;
}

export interface CoachEntryRejection {
  id: string;
  kind: "education" | "work";
  entry: CoachEntry;
  reason: string;
  at: string;
}

export type CoachTier = 'peer' | 'mentor';
export type InterviewStatus = 'none' | 'pending' | 'passed' | 'failed';

export interface CoachAIReview {
  score: number;
  verdict: 'pass' | 'needs_human' | 'reject';
  summary: string;
  checks: { item: string; status: 'pass' | 'warn' | 'fail'; note: string }[];
  flags: string[];
  model: string;
  reviewed_at: string;
}

export interface MarketplaceCoach {
  id: string;
  user_id: string;
  display_name: string;
  avatar_url: string | null;
  headline: string | null;
  bio: string | null;
  /** 现居地（用于按城市/国家搜索，例如“纽约”“新加坡”） */
  location_city: string | null;
  location_country: string | null;
  companies: string[];
  schools: string[];
  topic_tags: string[];
  /** 教练可以解决的问题（闲聊 / 模拟面试 / 职业转型…） */
  focus_areas: string[];
  price_single: number | null;
  price_package_5: number | null;
  /** 单次辅导时长（30 或 60 分钟），price_single 对应这个时长 */
  session_duration_min: number;
  /** 两节课之间的缓冲时间（分钟），生成/添加档期时会避让已预约时段 */
  buffer_min: number;
  meeting_link: string | null;
  /** 个人网站 / 社交媒体（LinkedIn / X / 小红书等），选填 */
  social_links: CoachSocialLink[];
  education_docs: CoachDoc[];
  work_docs: CoachDoc[];
  /** 审核通过的学历条目 */
  education_entries: CoachEntry[];
  /** 审核通过的工作经历条目 */
  work_entries: CoachEntry[];
  /** 被驳回的条目及原因，供申请人修改后重新提交 */
  review_rejections: CoachEntryRejection[];
  other_docs: CoachDoc[];
  verification_docs: CoachDoc[];
  verification_status: 'none' | 'pending' | 'approved' | 'rejected';
  verification_reason: string | null;
  /** AI 初审结果（新教练提交时自动生成，供管理员参考） */
  ai_review: CoachAIReview | null;
  verified: boolean;
  reviewed_at: string | null;
  sessions_count: number;
  created_at: string;
  updated_at: string;
  rating_avg?: number | null;
  review_count?: number;
  /** peer：仅需身份/学历/工作经历审核；mentor：另需职业资格证 + 20 分钟 1v1 面试 */
  tier: CoachTier;
  /** mentor 专属：材料审核通过后进入 pending，面试通过后才 verified */
  interview_status: InterviewStatus;
  /** 教练自助提交的资料变更（材料/身份类型）复核状态 */
  change_review_status?: 'pending' | 'approved' | 'rejected' | null;
  change_review_reason?: string | null;
  /** 后台手动隐藏：用户端列表、搜索与详情均不可见 */
  admin_hidden: boolean;
  /** 后台手动推荐：在列表与搜索结果中优先展示 */
  recommended: boolean;
  /** 推荐排序，数值越小越靠前 */
  recommend_rank: number;
}

export interface CoachSlot {
  id: string;
  coach_id: string;
  start_at: string;
  duration_min: number;
  status: 'available' | 'booked' | 'blocked';
}

export type OrderStatus = 'held' | 'confirmed' | 'completed' | 'released' | 'refunded'
  /** Concierge 预约（人工对接）状态 */
  | 'pending_wechat' | 'accepted' | 'rejected';
export type PaymentStatus = 'pending' | 'paid' | 'refunded';

export interface CoachOrder {
  id: string;
  coachee_id: string;
  coach_id: string;
  kind: 'single' | 'package_5';
  amount: number;
  remaining_redemptions: number;
  status: OrderStatus;
  cancel_reason: string | null;
  created_at: string;
  confirmed_at: string | null;
  completed_at: string | null;
  released_at: string | null;
  refunded_at: string | null;
  // ── 支付相关 ──
  payment_status?: PaymentStatus;
  amount_cents?: number;
  currency?: string;
  stripe_session_id?: string | null;
  stripe_payment_intent?: string | null;
  paid_at?: string | null;
  lock_expires_at?: string | null;
  payment_refund_id?: string | null;
}

export interface CoachBooking {
  id: string;
  order_id: string;
  coachee_id: string;
  coach_id: string;
  slot_id: string;
  status: OrderStatus;
  meeting_snapshot: string | null;
  created_at: string;
  confirmed_at: string | null;
  completed_at: string | null;
  released_at: string | null;
  refunded_at: string | null;
}

export interface CoachReview {
  id: string;
  booking_id: string;
  coach_id: string;
  reviewer_id: string;
  rating: number;
  comment: string;
  created_at: string;
  updated_at: string;
  reviewer_name?: string | null;
}

export interface ListCoachesFilter {
  q?: string;
  verifiedOnly?: boolean;
  /** 仅后台/审核场景使用：包含未认证教练 */
  includeUnverified?: boolean;
  /** 仅后台场景使用：包含被隐藏的教练 */
  includeHidden?: boolean;
  tag?: string;
  maxPrice?: number;
  /** 按现居地筛选（城市或国家，包含匹配） */
  location?: string;
  limit?: number;
  tier?: CoachTier;
}

function db() {
  const d = getAdminDb();
  if (!d) throw new Error('Firebase Admin not configured');
  return d;
}

function now() { return new Date().toISOString(); }

/** 预约缓冲只接受 0 / 5 / 10 / 15 分钟 */
export function normalizeBuffer(v: unknown): number {
  const n = Number(v);
  return [5, 10, 15].includes(n) ? n : 0;
}

function buildCoachSearchText(c: {
  display_name: string;
  headline?: string | null;
  bio?: string | null;
  location_city?: string | null;
  location_country?: string | null;
  companies?: string[];
  schools?: string[];
  topic_tags?: string[];
  focus_areas?: string[];
  education_entries?: CoachEntry[];
  work_entries?: CoachEntry[];
}): string {
  const parts: string[] = [];
  if (c.display_name) parts.push(c.display_name);
  if (c.headline) parts.push(c.headline);
  if (c.bio) parts.push(c.bio);
  if (c.location_city) parts.push(`现居 ${c.location_city}`);
  if (c.location_country) parts.push(c.location_country);
  if (c.companies?.length) parts.push(c.companies.join(" | "));
  if (c.schools?.length) parts.push(c.schools.join(" | "));
  if (c.topic_tags?.length) parts.push(c.topic_tags.join(" | "));
  if (c.focus_areas?.length) parts.push(c.focus_areas.join(" | "));
  for (const e of c.education_entries ?? []) {
    parts.push([e.school, e.major, e.note].filter(Boolean).join(" "));
  }
  for (const e of c.work_entries ?? []) {
    parts.push([e.company, e.role, e.note].filter(Boolean).join(" "));
  }
  return parts.filter(Boolean).join("\n").trim();
}

/** 学历/公司列表中的占位值（NA、暂无等）不应当作真实经历展示或打认证标 */
const ORG_PLACEHOLDER = /^(n\/?a|n\.a\.?|none|null|nil|na|无|暂无|没有|未填写|尚未填写|-+|—+|\/+)$/i;

function cleanOrgList(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim())
    .filter((v) => v && !ORG_PLACEHOLDER.test(v));
}

function toIso(v: Timestamp | string | undefined | null): string {
  if (!v) return now();
  if (typeof v === "string") return v;
  return v.toDate().toISOString();
}

function parseCoach(id: string, row: Record<string, unknown>): MarketplaceCoach {
  return {
    id,
    user_id: row.user_id as string,
    display_name: row.display_name as string,
    avatar_url: (row.avatar_url as string) ?? null,
    headline: (row.headline as string) ?? null,
    bio: (row.bio as string) ?? null,
    location_city: (row.location_city as string) ?? null,
    location_country: (row.location_country as string) ?? null,
    companies: cleanOrgList(row.companies),
    schools: cleanOrgList(row.schools),
    topic_tags: (row.topic_tags as string[]) ?? [],
    focus_areas: (row.focus_areas as string[]) ?? [],
    price_single: row.price_single != null ? Number(row.price_single) : null,
    price_package_5: row.price_package_5 != null ? Number(row.price_package_5) : null,
    session_duration_min: Number(row.session_duration_min) === 30 ? 30 : 60,
    buffer_min: normalizeBuffer(row.buffer_min),
    meeting_link: (row.meeting_link as string) ?? null,
    social_links: (row.social_links as CoachSocialLink[]) ?? [],
    education_docs: (row.education_docs as CoachDoc[]) ?? [],
    work_docs: (row.work_docs as CoachDoc[]) ?? [],
    education_entries: (row.education_entries as CoachEntry[]) ?? [],
    work_entries: (row.work_entries as CoachEntry[]) ?? [],
    review_rejections: (row.review_rejections as CoachEntryRejection[]) ?? [],
    other_docs: (row.other_docs as CoachDoc[]) ?? [],
    verification_docs: (row.verification_docs as CoachDoc[]) ?? [],
    verification_status: row.verification_status as MarketplaceCoach['verification_status'],
    verification_reason: (row.verification_reason as string) ?? null,
    ai_review: (row.ai_review as CoachAIReview) ?? null,
    verified: !!row.verified,
    reviewed_at: (row.reviewed_at as string) ?? null,
    sessions_count: Number(row.sessions_count ?? 0),
    created_at: toIso(row.created_at as any),
    updated_at: toIso(row.updated_at as any),
    tier: row.tier === 'mentor' ? 'mentor' : 'peer',
    interview_status: (['pending', 'passed', 'failed'] as string[]).includes(row.interview_status as string)
      ? (row.interview_status as InterviewStatus)
      : 'none',
    change_review_status: (['pending', 'approved', 'rejected'] as string[]).includes(row.change_review_status as string)
      ? (row.change_review_status as 'pending' | 'approved' | 'rejected')
      : null,
    change_review_reason: (row.change_review_reason as string) ?? null,
    admin_hidden: !!row.admin_hidden,
    recommended: !!row.recommended,
    recommend_rank: Number(row.recommend_rank ?? 0),
  };
}

// ─── Coach profiles ────────────────────────────────────────────
export async function getCoachByUserId(userId: string): Promise<MarketplaceCoach | null> {
  const snap = await db().collection('coach_profiles').where('user_id', '==', userId).limit(1).get();
  if (snap.empty) return null;
  return parseCoach(snap.docs[0].id, snap.docs[0].data());
}

/** 保存 AI 初审结果（供管理后台展示，不改变认证状态） */
export async function saveCoachAIReview(coachId: string, review: CoachAIReview): Promise<void> {
  await db().collection('coach_profiles').doc(coachId).update({
    ai_review: review,
    updated_at: now(),
  });
}

async function getCoachById(id: string): Promise<MarketplaceCoach | null> {
  const snap = await db().collection('coach_profiles').doc(id).get();
  if (!snap.exists) return null;
  return parseCoach(snap.id, snap.data()!);
}

/** 公开视角：不含 meeting_link 与证明材料 */
function toPublic(c: MarketplaceCoach): MarketplaceCoach {
  const { meeting_link: _m, education_docs: _e, work_docs: _w,
    other_docs: _o, verification_docs: _v, ...pub } = c;
  return { ...pub, meeting_link: null, education_docs: [], work_docs: [], other_docs: [], verification_docs: [] };
}

export async function getCoachProfileById(
  id: string,
  viewer?: { userId?: string | null; includePrivate?: boolean },
): Promise<MarketplaceCoach | null> {
  let coach = await getCoachById(id);
  if (!coach) return null;

  const stats = await ratingStats(id);
  coach.rating_avg = stats.avg;
  coach.review_count = stats.count;

  const isOwner = viewer?.userId && viewer.userId === coach.user_id;
  const isAdmin = viewer?.includePrivate === true;
  let hasConfirmedBooking = false;
  if (viewer?.userId && !isOwner && !isAdmin) {
    const snap = await db().collection('coach_bookings')
      .where('coach_id', '==', id)
      .where('coachee_id', '==', viewer.userId)
      .where('status', 'in', ['confirmed', 'completed', 'released'])
      .limit(1).get();
    hasConfirmedBooking = !snap.empty;
  }
  if (!isOwner && !isAdmin && !hasConfirmedBooking) coach = toPublic(coach);
  return coach;
}

export async function listCoaches(filter: ListCoachesFilter = {}): Promise<MarketplaceCoach[]> {
  let query: Query = db().collection('coach_profiles');
  // 默认只展示已认证教练；未通过 AI + 人工审核的档案不出现在教练平台
  if (!filter.includeUnverified) query = query.where('verified', '==', true);
  const snap = await query.limit(200).get();
  let coaches = snap.docs.map((d) => parseCoach(d.id, d.data()));

  // 后台手动隐藏的教练不出现在用户端任何列表 / 搜索中
  if (!filter.includeHidden) coaches = coaches.filter((c) => !c.admin_hidden);

  const q = filter.q?.trim().toLowerCase();
  if (q) {
    coaches = coaches.filter((c) =>
      c.display_name.toLowerCase().includes(q) ||
      c.headline?.toLowerCase().includes(q) ||
      c.bio?.toLowerCase().includes(q) ||
      c.companies.some((x) => x.toLowerCase().includes(q)) ||
      c.schools.some((x) => x.toLowerCase().includes(q)) ||
      c.location_city?.toLowerCase().includes(q) ||
      c.location_country?.toLowerCase().includes(q) ||
      c.topic_tags.some((x) => x.toLowerCase().includes(q)),
    );
  }
  if (filter.location) {
    const loc = filter.location.trim().toLowerCase();
    coaches = coaches.filter((c) =>
      (c.location_city ?? "").toLowerCase().includes(loc) ||
      (c.location_country ?? "").toLowerCase().includes(loc),
    );
  }
  if (filter.tag) {
    coaches = coaches.filter((c) =>
      c.topic_tags.some((x) => x.toLowerCase() === filter.tag!.toLowerCase()),
    );
  }
  if (filter.maxPrice != null) {
    coaches = coaches.filter((c) => {
      const min = Math.min(c.price_single ?? Infinity, c.price_package_5 != null ? c.price_package_5 / 5 : Infinity);
      return Number.isFinite(min) && min <= filter.maxPrice!;
    });
  }
  if (filter.tier) {
    coaches = coaches.filter((c) => c.tier === filter.tier);
  }

  await Promise.all(coaches.slice(0, 40).map(async (c) => {
    const s = await ratingStats(c.id);
    c.rating_avg = s.avg;
    c.review_count = s.count;
  }));
  coaches.sort((a, b) => {
    // 后台推荐的教练优先展示，并按推荐排序值升序
    const aRecommended = a.recommended ? 0 : 1;
    const bRecommended = b.recommended ? 0 : 1;
    if (aRecommended !== bRecommended) return aRecommended - bRecommended;
    if (a.recommended && b.recommended && a.recommend_rank !== b.recommend_rank) {
      return a.recommend_rank - b.recommend_rank;
    }
    return (b.rating_avg ?? 0) - (a.rating_avg ?? 0) || b.sessions_count - a.sessions_count;
  });
  coaches = coaches.map(toPublic);
  return coaches.slice(0, filter.limit ?? 20);
}

export interface CoachProfileInput {
  display_name: string;
  avatar_url?: string | null;
  headline?: string | null;
  bio?: string | null;
  /** 现居地：城市 / 国家（可选） */
  location_city?: string | null;
  location_country?: string | null;
  companies?: string[];
  schools?: string[];
  topic_tags?: string[];
  /** 教练可以解决的问题（闲聊 / 模拟面试 / 职业转型…） */
  focus_areas?: string[];
  price_single?: number | null;
  price_package_5?: number | null;
  /** 30 或 60；price_single 与 price_package_5 均按该时长计 */
  session_duration_min?: number;
  /** 预约缓冲（0/5/10/15 分钟） */
  buffer_min?: number;
  meeting_link?: string | null;
  social_links?: CoachSocialLink[];
  education_docs?: CoachDoc[];
  work_docs?: CoachDoc[];
  education_entries?: CoachEntry[];
  work_entries?: CoachEntry[];
  review_rejections?: CoachEntryRejection[];
  other_docs?: CoachDoc[];
  /** mentor 职业资格证书；传入时写回档案 */
  verification_docs?: CoachDoc[];
  /** peer（默认）或 mentor；mentor 需职业资格证 + 面试 */
  tier?: CoachTier;
}

export async function upsertCoachProfile(userId: string, input: CoachProfileInput): Promise<MarketplaceCoach> {
  const existing = await getCoachByUserId(userId);
  const tier: CoachTier = input.tier === 'mentor' ? 'mentor' : 'peer';
  const search_text = buildCoachSearchText(input);
  const payload: Record<string, unknown> = {
    display_name: input.display_name,
    avatar_url: input.avatar_url ?? null,
    headline: input.headline ?? null,
    bio: input.bio ?? null,
    location_city: input.location_city ?? null,
    location_country: input.location_country ?? null,
    companies: cleanOrgList(input.companies),
    schools: cleanOrgList(input.schools),
    topic_tags: input.topic_tags ?? [],
    focus_areas: input.focus_areas ?? [],
    price_single: input.price_single ?? null,
    price_package_5: input.price_package_5 ?? null,
    session_duration_min: input.session_duration_min === 30 ? 30 : 60,
    buffer_min: normalizeBuffer(input.buffer_min ?? existing?.buffer_min),
    meeting_link: input.meeting_link ?? null,
    social_links: input.social_links ?? existing?.social_links ?? [],
    education_docs: input.education_docs ?? existing?.education_docs ?? [],
    work_docs: input.work_docs ?? existing?.work_docs ?? [],
    education_entries: input.education_entries ?? existing?.education_entries ?? [],
    work_entries: input.work_entries ?? existing?.work_entries ?? [],
    review_rejections: input.review_rejections ?? existing?.review_rejections ?? [],
    other_docs: input.other_docs ?? [],
    search_text,
    updated_at: now(),
  };
  if (input.verification_docs) {
    payload.verification_docs = input.verification_docs;
  }
  // 注意：档案保存只写展示资料与申请材料，绝不写 verified / verification_status。
  // 身份与认证只能由管理员审核动作（role_applications）写入。
  if (!existing) {
    payload.tier = tier;
    payload.verification_status = 'none';
  }
  let ref;
  if (existing) {
    ref = db().collection('coach_profiles').doc(existing.id);
    await ref.update(payload);
  } else {
    ref = db().collection('coach_profiles').doc();
    await ref.set({
      user_id: userId,
      ...payload,
      created_at: now(),
      verification_status: payload.verification_status ?? 'none',
      verified: false,
      sessions_count: 0,
      interview_status: 'none',
    });
  }
  // 异步算 embedding，失败不阻断主流程
  getEmbedding(search_text).then((vec) => {
    if (vec && ref) {
      ref.update({ embedding: vec, embedding_updated_at: now() }).catch(() => {});
    }
  }).catch(() => {});

  const snap = await ref.get();
  return parseCoach(ref.id, snap.data()!);
}

// ─── Slots ─────────────────────────────────────────────────────
export async function listSlotsByCoach(
  coachId: string,
  opts: { onlyAvailable?: boolean; fromIso?: string } = {},
): Promise<CoachSlot[]> {
  let q: Query = db().collection('coach_slots').where('coach_id', '==', coachId);
  if (opts.onlyAvailable) q = q.where('status', '==', 'available');
  if (opts.fromIso) q = q.where('start_at', '>=', opts.fromIso);
  const snap = await q.orderBy('start_at', 'asc').get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() })) as CoachSlot[];
}

export async function addSlots(
  coachId: string,
  startAts: string[],
  durationMin = 60,
  bufferMin = 0,
): Promise<{ added: number; duplicates: number; conflicts: number }> {
  const duration = durationMin === 30 ? 30 : 60;
  const buffer = normalizeBuffer(bufferMin);
  let added = 0, duplicates = 0, conflicts = 0;
  // 有缓冲时，新档期需避让已预约时段（含缓冲）
  let bookedTimes: number[] = [];
  if (buffer > 0) {
    const booked = await db().collection('coach_slots')
      .where('coach_id', '==', coachId).where('status', '==', 'booked').get();
    bookedTimes = booked.docs
      .map((d) => new Date(String(d.data().start_at)).getTime())
      .filter((t) => Number.isFinite(t));
  }
  for (const start_at of startAts) {
    const t = new Date(start_at).getTime();
    if (!Number.isFinite(t)) continue;
    if (bookedTimes.some((b) => Math.abs(b - t) < (duration + buffer) * 60000)) {
      conflicts += 1;
      continue;
    }
    // Firestore 唯一约束需手动检查
    const exist = await db().collection('coach_slots')
      .where('coach_id', '==', coachId).where('start_at', '==', start_at).limit(1).get();
    if (!exist.empty) { duplicates += 1; continue; }
    await db().collection('coach_slots').add({ coach_id: coachId, start_at, duration_min: duration, status: 'available', created_at: now() });
    added += 1;
  }
  return { added, duplicates, conflicts };
}

/** 临时关闭某天：删除该天所有「可预约」档期，已预约的保留 */
export async function closeSlotsForDay(coachId: string, dayIso: string): Promise<number> {
  const day = String(dayIso || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return 0;
  const snap = await db().collection('coach_slots')
    .where('coach_id', '==', coachId).where('status', '==', 'available').get();
  const targets = snap.docs.filter((d) => String(d.data().start_at).slice(0, 10) === day);
  await Promise.all(targets.map((d) => d.ref.delete()));
  return targets.length;
}

export async function deleteSlot(coachId: string, slotId: string): Promise<void> {
  const ref = db().collection('coach_slots').doc(slotId);
  const snap = await ref.get();
  if (!snap.exists) return;
  const d = snap.data()!;
  if (d.coach_id !== coachId || d.status !== 'available') throw new Error('无权删除');
  await ref.delete();
}

async function lockSlot(slotId: string): Promise<CoachSlot | null> {
  const ref = db().collection('coach_slots').doc(slotId);
  return db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const d = snap.data()!;
    if (d.status !== 'available') return null;
    tx.update(ref, { status: 'booked' });
    return { id: snap.id, ...d, status: 'booked' } as CoachSlot;
  });
}

async function releaseSlot(slotId: string) {
  await db().collection('coach_slots').doc(slotId).update({ status: 'available' });
}

// ─── Orders & Bookings ─────────────────────────────────────────
export class MarketplaceError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// ─── 后台教练运营（隐藏 / 推荐排序） ───────────────────────────
export type CoachAdminAction = 'hide' | 'show' | 'recommend' | 'unrecommend' | 'move_up' | 'move_down';

/** 后台教练管理列表：包含未认证与被隐藏的教练 */
export async function listCoachesForAdmin(): Promise<MarketplaceCoach[]> {
  return listCoaches({ includeUnverified: true, includeHidden: true, limit: 500 });
}

export async function applyCoachAdminAction(coachId: string, action: CoachAdminAction): Promise<void> {
  const ref = db().collection('coach_profiles').doc(coachId);
  const snap = await ref.get();
  if (!snap.exists) throw new MarketplaceError(404, '教练不存在');
  const ts = now();

  if (action === 'hide') {
    await ref.update({ admin_hidden: true, updated_at: ts });
    return;
  }
  if (action === 'show') {
    await ref.update({ admin_hidden: false, updated_at: ts });
    return;
  }
  if (action === 'unrecommend') {
    await ref.update({ recommended: false, recommend_rank: 0, updated_at: ts });
    return;
  }

  const recommendedSnap = await db().collection('coach_profiles')
    .where('recommended', '==', true).get();
  const rows = recommendedSnap.docs
    .map((d) => ({ id: d.id, rank: Number(d.data().recommend_rank ?? 0) }))
    .sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id));

  if (action === 'recommend') {
    if (rows.some((r) => r.id === coachId)) return;
    const maxRank = rows.reduce((m, r) => Math.max(m, r.rank), 0);
    await ref.update({ recommended: true, recommend_rank: maxRank + 1, updated_at: ts });
    return;
  }

  // move_up / move_down：在推荐列表内交换位置后重新编号，保持排序稳定
  const idx = rows.findIndex((r) => r.id === coachId);
  if (idx < 0) throw new MarketplaceError(400, '该教练不在推荐列表中');
  const target = action === 'move_up' ? idx - 1 : idx + 1;
  if (target < 0 || target >= rows.length) return;

  [rows[idx], rows[target]] = [rows[target], rows[idx]];
  const batch = db().batch();
  rows.forEach((r, i) => {
    batch.update(db().collection('coach_profiles').doc(r.id), { recommend_rank: i + 1 });
  });
  await batch.commit();
}

async function getCoachOrThrow(coachId: string) {
  const coach = await getCoachById(coachId);
  if (!coach) throw new MarketplaceError(404, '教练不存在');
  return coach;
}

export async function createBookingSession(args: {
  coacheeId: string;
  coachId: string;
  slotId: string;
  kind: 'single' | 'package_5';
}): Promise<{ order: CoachOrder; booking: CoachBooking }> {
  const { coacheeId, coachId, slotId, kind } = args;
  const coach = await getCoachOrThrow(coachId);
  if (coach.user_id === coacheeId) throw new MarketplaceError(400, '不能预约自己');
  const price = kind === 'single' ? coach.price_single : coach.price_package_5;
  if (price == null) throw new MarketplaceError(400, '该教练未开放此定价类型');

  const slotSnap = await db().collection('coach_slots').doc(slotId).get();
  const slot = slotSnap.exists ? ({ id: slotSnap.id, ...slotSnap.data() } as CoachSlot) : null;
  if (!slot) throw new MarketplaceError(404, '档期不存在');
  if (slot.coach_id !== coachId) throw new MarketplaceError(400, '档期不属于该教练');
  if (slot.status !== 'available') throw new MarketplaceError(409, '该档期已被预约');
  if (new Date(slot.start_at).getTime() < Date.now()) throw new MarketplaceError(400, '不能预约过去的时间');

  const locked = await lockSlot(slotId);
  if (!locked) throw new MarketplaceError(409, '该档期刚被他人预约，请换一个时间');

  try {
    const orderRef = db().collection('coach_orders').doc();
    const lockExpiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    const order: Omit<CoachOrder, 'id'> = {
      coachee_id: coacheeId, coach_id: coachId, kind, amount: price,
      remaining_redemptions: kind === 'package_5' ? 4 : 0,
      status: 'held', cancel_reason: null,
      created_at: now(), confirmed_at: null, completed_at: null, released_at: null, refunded_at: null,
      payment_status: 'pending',
      amount_cents: Math.round(price * 100),
      currency: (process.env.STRIPE_CURRENCY || 'cny').toLowerCase(),
      stripe_session_id: null, stripe_payment_intent: null, paid_at: null,
      lock_expires_at: lockExpiresAt,
      payment_refund_id: null,
    };
    await orderRef.set(order);

    const bookingRef = db().collection('coach_bookings').doc();
    const booking: Omit<CoachBooking, 'id'> = {
      order_id: orderRef.id, coachee_id: coacheeId, coach_id: coachId, slot_id: slotId,
      status: 'held', meeting_snapshot: null,
      created_at: now(), confirmed_at: null, completed_at: null, released_at: null, refunded_at: null,
    };
    await bookingRef.set(booking);

    return { order: { id: orderRef.id, ...order }, booking: { id: bookingRef.id, ...booking } };
  } catch (e) {
    await releaseSlot(slotId);
    throw e;
  }
}

// ─── 支付相关 ──────────────────────────────────────────────────
export async function getOrder(orderId: string): Promise<CoachOrder | null> {
  const snap = await db().collection('coach_orders').doc(orderId).get();
  return snap.exists ? ({ id: snap.id, ...snap.data() } as CoachOrder) : null;
}

/** 记录 Stripe Checkout Session，供 webhook 反查订单 */
export async function attachStripeSession(orderId: string, sessionId: string): Promise<void> {
  await db().collection('coach_orders').doc(orderId).update({ stripe_session_id: sessionId });
}

/** 支付成功：订单转为已支付（幂等） */
export async function markOrderPaid(orderId: string, paymentIntentId: string | null): Promise<CoachOrder | null> {
  const order = await getOrder(orderId);
  if (!order) return null;
  if (order.payment_status === 'paid') return order;
  const paidAt = now();
  await db().collection('coach_orders').doc(orderId).update({
    payment_status: 'paid',
    paid_at: paidAt,
    stripe_payment_intent: paymentIntentId,
  });
  return { ...order, payment_status: 'paid', paid_at: paidAt, stripe_payment_intent: paymentIntentId };
}

/** 支付超时/放弃：释放档期并把订单与预约置为已取消（无资金流动） */
export async function expireUnpaidOrder(orderId: string, reason = '支付超时'): Promise<void> {
  const order = await getOrder(orderId);
  if (!order || order.payment_status === 'paid') return;

  const bookingSnap = await db().collection('coach_bookings')
    .where('order_id', '==', orderId)
    .get();
  const nowStr = now();
  for (const doc of bookingSnap.docs) {
    const b = doc.data() as CoachBooking;
    if (b.status === 'held') {
      await doc.ref.update({ status: 'refunded', refunded_at: nowStr });
      await releaseSlot(b.slot_id);
    }
  }
  await db().collection('coach_orders').doc(orderId).update({
    status: 'refunded',
    payment_status: 'refunded',
    refunded_at: nowStr,
    cancel_reason: reason,
  });
}

/** webhook：按 PaymentIntent 标记订单已退款 */
export async function markOrderRefundedByPaymentIntent(paymentIntentId: string): Promise<boolean> {
  const snap = await db().collection('coach_orders')
    .where('stripe_payment_intent', '==', paymentIntentId).limit(1).get();
  if (snap.empty) return false;
  await snap.docs[0].ref.update({ payment_status: 'refunded', refunded_at: now() });
  return true;
}

/** 扫描并清理过期未支付订单（供定时任务调用） */
export async function expireStaleUnpaidOrders(limit = 100): Promise<number> {
  const snap = await db().collection('coach_orders')
    .where('payment_status', '==', 'pending')
    .limit(limit)
    .get();
  let cleaned = 0;
  const cutoff = Date.now();
  for (const doc of snap.docs) {
    const o = doc.data() as CoachOrder;
    const expiresAt = o.lock_expires_at ? new Date(o.lock_expires_at).getTime() : 0;
    if (expiresAt && expiresAt > cutoff) continue;
    await expireUnpaidOrder(doc.id, '支付超时');
    cleaned += 1;
  }
  return cleaned;
}

/** 套餐内预约剩余会话（0 元，复用担保订单） */
export async function redeemPackageSlot(args: {
  coacheeId: string;
  orderId: string;
  slotId: string;
}): Promise<CoachBooking> {
  const { coacheeId, orderId, slotId } = args;
  const orderSnap = await db().collection('coach_orders').doc(orderId).get();
  const order = orderSnap.exists ? ({ id: orderSnap.id, ...orderSnap.data() } as CoachOrder) : null;
  if (!order || order.coachee_id !== coacheeId) throw new MarketplaceError(404, '订单不存在');
  if (order.status === 'refunded') throw new MarketplaceError(400, '订单已退款');
  if (order.payment_status && order.payment_status !== 'paid') throw new MarketplaceError(400, '订单未支付完成');
  if (order.remaining_redemptions <= 0) throw new MarketplaceError(400, '套餐次数已用完');

  const slotSnap = await db().collection('coach_slots').doc(slotId).get();
  const slot = slotSnap.exists ? ({ id: slotSnap.id, ...slotSnap.data() } as CoachSlot) : null;
  if (!slot || slot.status !== 'available') throw new MarketplaceError(409, '该档期不可预约');

  const locked = await lockSlot(slotId);
  if (!locked) throw new MarketplaceError(409, '该档期刚被他人预约');

  try {
    const bookingRef = db().collection('coach_bookings').doc();
    const booking: Omit<CoachBooking, 'id'> = {
      order_id: orderId, coachee_id: coacheeId, coach_id: order.coach_id, slot_id: slotId,
      status: 'held', meeting_snapshot: null,
      created_at: now(), confirmed_at: null, completed_at: null, released_at: null, refunded_at: null,
    };
    await bookingRef.set(booking);
    await db().collection('coach_orders').doc(orderId).update({ remaining_redemptions: order.remaining_redemptions - 1 });
    return { id: bookingRef.id, ...booking };
  } catch (e) {
    await releaseSlot(slotId);
    throw e;
  }
}

async function fetchBooking(bookingId: string): Promise<CoachBooking | null> {
  const snap = await db().collection('coach_bookings').doc(bookingId).get();
  return snap.exists ? ({ id: snap.id, ...snap.data() } as CoachBooking) : null;
}

async function bookingSlot(booking: CoachBooking): Promise<CoachSlot | null> {
  const snap = await db().collection('coach_slots').doc(booking.slot_id).get();
  return snap.exists ? ({ id: snap.id, ...snap.data() } as CoachSlot) : null;
}

async function refundBooking(booking: CoachBooking, opts: { restoreRedemption?: boolean }) {
  const nowStr = now();
  await db().collection('coach_bookings').doc(booking.id).update({ status: 'refunded', refunded_at: nowStr });
  await releaseSlot(booking.slot_id);

  const orderSnap = await db().collection('coach_orders').doc(booking.order_id).get();
  const order = orderSnap.exists ? ({ id: orderSnap.id, ...orderSnap.data() } as CoachOrder) : null;
  if (!order) return;
  const activeSnap = await db().collection('coach_bookings')
    .where('order_id', '==', order.id)
    .where('status', 'in', ['held', 'confirmed', 'completed', 'released'])
    .limit(1).get();
  if (opts.restoreRedemption) {
    await db().collection('coach_orders').doc(order.id).update({ remaining_redemptions: order.remaining_redemptions + 1 });
  }
  if (activeSnap.empty) {
    await db().collection('coach_orders').doc(order.id).update({ status: 'refunded', refunded_at: nowStr });
  }
}

async function refundStripePayment(orderId: string, paymentIntentId: string): Promise<void> {
  const stripe = getStripe();
  if (!stripe) {
    console.warn("[Refund] Stripe not configured, skip refund for order", orderId);
    return;
  }
  try {
    const refund = await stripe.refunds.create({ payment_intent: paymentIntentId });
    await db().collection('coach_orders').doc(orderId).update({
      payment_status: 'refunded',
      payment_refund_id: refund.id,
      refunded_at: now(),
    });
  } catch (err) {
    // 退款失败不阻断业务流转，记录以便人工处理
    console.error("[Refund] Stripe refund failed", { orderId, paymentIntentId, err });
    await db().collection('coach_orders').doc(orderId).update({
      cancel_reason: '退款处理中（Stripe 退款失败，需人工介入）',
    });
  }
}

/** 教练确认预约 */
export async function coachConfirmBooking(coachUserId: string, bookingId: string): Promise<CoachBooking> {
  const booking = await fetchBooking(bookingId);
  if (!booking) throw new MarketplaceError(404, '预约不存在');
  const coach = await getCoachOrThrow(booking.coach_id);
  if (coach.user_id !== coachUserId) throw new MarketplaceError(403, '无权操作');
  if (booking.status !== 'held') throw new MarketplaceError(400, '当前状态不可确认');
  const orderBefore = await getOrder(booking.order_id);
  if (orderBefore && orderBefore.payment_status && orderBefore.payment_status !== 'paid') {
    throw new MarketplaceError(400, '学员尚未完成支付，暂不能确认');
  }

  const nowStr = now();
  await db().collection('coach_bookings').doc(bookingId).update({
    status: 'confirmed', confirmed_at: nowStr, meeting_snapshot: coach.meeting_link,
  });
  await db().collection('coach_orders').doc(booking.order_id).update({ status: 'confirmed', confirmed_at: nowStr });
  return { ...booking, status: 'confirmed', confirmed_at: nowStr, meeting_snapshot: coach.meeting_link };
}

/** 教练拒绝预约（全额模拟退款 + 释放档期） */
export async function coachRejectBooking(coachUserId: string, bookingId: string, reason?: string): Promise<void> {
  const booking = await fetchBooking(bookingId);
  if (!booking) throw new MarketplaceError(404, '预约不存在');
  const coach = await getCoachOrThrow(booking.coach_id);
  if (coach.user_id !== coachUserId) throw new MarketplaceError(403, '无权操作');
  if (booking.status !== 'held') throw new MarketplaceError(400, '仅待确认预约可拒绝');
  const orderSnap = await db().collection('coach_orders').doc(booking.order_id).get();
  const order = orderSnap.exists ? ({ id: orderSnap.id, ...orderSnap.data() } as CoachOrder) : null;
  await refundBooking(booking, { restoreRedemption: !!(order && order.kind === 'package_5' && order.remaining_redemptions < 4) });
  if (order && order.payment_status === 'paid' && order.stripe_payment_intent) {
    await refundStripePayment(order.id, order.stripe_payment_intent);
  }
  if (reason) {
    await db().collection('coach_orders').doc(booking.order_id).update({ cancel_reason: `教练拒绝：${reason}` });
  }
}

/** 用户取消（held 随时可取消；confirmed 需距开始 >24h） */
export async function coacheeCancelBooking(coacheeId: string, bookingId: string): Promise<void> {
  const booking = await fetchBooking(bookingId);
  if (!booking || booking.coachee_id !== coacheeId) throw new MarketplaceError(404, '预约不存在');
  if (!['held', 'confirmed'].includes(booking.status)) throw new MarketplaceError(400, '当前状态不可取消');
  if (booking.status === 'confirmed') {
    const slot = await bookingSlot(booking);
    if (!slot || new Date(slot.start_at).getTime() - Date.now() < 24 * 3600 * 1000) {
      throw new MarketplaceError(400, '会话开始前 24 小时内不可取消');
    }
  }
  const orderSnap = await db().collection('coach_orders').doc(booking.order_id).get();
  const order = orderSnap.exists ? ({ id: orderSnap.id, ...orderSnap.data() } as CoachOrder) : null;
  const isRedemption = !!(order && order.kind === 'package_5' &&
    !(order.remaining_redemptions === 4 && booking.status === 'held'));
  await refundBooking(booking, { restoreRedemption: isRedemption });
  if (order && order.payment_status === 'paid' && order.stripe_payment_intent) {
    await refundStripePayment(order.id, order.stripe_payment_intent);
  }
}

/** 用户确认完成 → completed → released，教练会话数 +1 */
export async function coacheeCompleteBooking(coacheeId: string, bookingId: string): Promise<void> {
  const booking = await fetchBooking(bookingId);
  if (!booking || booking.coachee_id !== coacheeId) throw new MarketplaceError(404, '预约不存在');
  if (booking.status !== 'confirmed') throw new MarketplaceError(400, '仅教练已确认的预约可完成');
  const nowStr = now();
  await db().collection('coach_bookings').doc(bookingId).update({ status: 'completed', completed_at: nowStr });
  await db().collection('coach_bookings').doc(bookingId).update({ status: 'released', released_at: nowStr });

  const coachSnap = await db().collection('coach_profiles').doc(booking.coach_id).get();
  const nextCount = Number(coachSnap.data()?.sessions_count ?? 0) + 1;
  await db().collection('coach_profiles').doc(booking.coach_id).update({ sessions_count: nextCount });

  const orderSnap = await db().collection('coach_orders').doc(booking.order_id).get();
  const order = orderSnap.exists ? ({ id: orderSnap.id, ...orderSnap.data() } as CoachOrder) : null;
  if (order) {
    const activeSnap = await db().collection('coach_bookings')
      .where('order_id', '==', order.id)
      .where('status', 'in', ['held', 'confirmed', 'completed']).limit(1).get();
    const releasedSnap = await db().collection('coach_bookings')
      .where('order_id', '==', order.id).where('status', '==', 'released').get();
    if (activeSnap.empty) {
      const totalSessions = order.kind === 'package_5' ? 5 : 1;
      await db().collection('coach_orders').doc(order.id).update({
        status: 'completed', completed_at: nowStr,
        released_at: releasedSnap.size >= totalSessions ? nowStr : order.released_at,
      });
      if (releasedSnap.size >= totalSessions) {
        await db().collection('coach_orders').doc(order.id).update({ status: 'released', released_at: nowStr });
      }
    }
  }
}

// ─── 列表聚合 ──────────────────────────────────────────────────
export interface BookingWithRelations extends CoachBooking {
  coach?: MarketplaceCoach | null;
  slot?: CoachSlot | null;
  order?: CoachOrder | null;
  review?: CoachReview | null;
  coachee_name?: string | null;
  /** 区分常规支付预约与 Concierge（人工对接）预约 */
  source?: 'coach' | 'concierge';
  question?: string | null;
  expected_time?: string | null;
  /** Concierge 预约：学员留下的联系方式（仅教练本人 / 平台可见） */
  contact?: string | null;
  /** 教练拒绝时选择的预设理由文案 */
  reject_reason?: string | null;
}

async function attachRelations(
  rows: CoachBooking[],
  viewer: 'coachee' | 'coach',
): Promise<BookingWithRelations[]> {
  if (rows.length === 0) return [];
  const coachIds = [...new Set(rows.map((r) => r.coach_id))];
  const slotIds = [...new Set(rows.map((r) => r.slot_id))];
  const orderIds = [...new Set(rows.map((r) => r.order_id))];
  const coacheeIds = [...new Set(rows.map((r) => r.coachee_id))];

  const [coachSnaps, slotSnaps, orderSnaps, reviewSnaps, profileSnaps] = await Promise.all([
    Promise.all(coachIds.map((id) => db().collection('coach_profiles').doc(id).get())),
    Promise.all(slotIds.map((id) => db().collection('coach_slots').doc(id).get())),
    Promise.all(orderIds.map((id) => db().collection('coach_orders').doc(id).get())),
    db().collection('coach_reviews').where('booking_id', 'in', rows.map((r) => r.id)).get(),
    viewer === 'coach'
      ? Promise.all(coacheeIds.map((id) => db().collection('profiles').doc(id).get()))
      : Promise.resolve([]),
  ]);

  const coaches = new Map(coachSnaps.filter((s) => s.exists).map((s) => [s.id, parseCoach(s.id, s.data()!)]));
  const slots = new Map(slotSnaps.filter((s) => s.exists).map((s) => [s.id, { id: s.id, ...s.data() } as CoachSlot]));
  const orders = new Map(orderSnaps.filter((s) => s.exists).map((s) => [s.id, { id: s.id, ...s.data() } as CoachOrder]));
  const reviews = new Map(reviewSnaps.docs.map((d) => [d.data().booking_id, { id: d.id, ...d.data() } as CoachReview]));
  const profiles = new Map(profileSnaps.filter((s) => s.exists).map((s) => [s.id, s.data()])) as Map<string, { name?: string }>;

  return rows.map((r) => {
    const c = coaches.get(r.coach_id);
    return {
      ...r,
      coach: c ? toPublicLite(c) : null,
      slot: slots.get(r.slot_id) ?? null,
      order: orders.get(r.order_id) ?? null,
      review: reviews.get(r.id) ?? null,
      coachee_name: profiles.get(r.coachee_id)?.name ?? null,
    };
  });
}

function toPublicLite(c: MarketplaceCoach): MarketplaceCoach {
  return { ...c, meeting_link: null, education_docs: [], work_docs: [], other_docs: [], verification_docs: [] };
}

export async function listBookingsAsCoachee(userId: string): Promise<BookingWithRelations[]> {
  const snap = await db().collection('coach_bookings')
    .where('coachee_id', '==', userId).orderBy('created_at', 'desc').get();
  const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() })) as CoachBooking[];
  const withRelations = await attachRelations(rows, 'coachee');
  // 未完成支付的预约属于临时锁档，不在列表中展示
  return withRelations.filter((b) => !b.order || b.order.payment_status !== 'pending');
}

/**
 * Concierge MVP 预约（collection: concierge_bookings）。
 * 与 coach_bookings 分开存储，这里映射为统一 BookingWithRelations 供「我的预约」读取，
 * 避免两边集合口径不一致导致用户提交后看不到自己的预约。
 */
export async function listConciergeBookingsAsCoachee(userId: string): Promise<BookingWithRelations[]> {
  // 不在这里做 orderBy：where + orderBy 需要复合索引，新增索引前线上会直接 500。
  // 统一在内存里按创建时间倒序，调用方也会再合并排序一次。
  const snap = await db().collection('concierge_bookings')
    .where('user_id', '==', userId).get();
  if (snap.empty) return [];

  const rows = (snap.docs.map((d) => ({ id: d.id, ...d.data() })) as Array<Record<string, any>>)
    .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
  const coachIds = [...new Set(rows.map((r) => r.coach_id).filter(Boolean))] as string[];
  const coachSnaps = await Promise.all(coachIds.map((id) => db().collection('coach_profiles').doc(id).get()));
  const coaches = new Map(
    coachSnaps.filter((s) => s.exists).map((s) => [s.id, toPublicLite(parseCoach(s.id, s.data()!))]),
  );

  return rows.map((r) => ({
    id: r.id,
    order_id: '',
    coachee_id: r.user_id,
    coach_id: r.coach_id || '',
    slot_id: '',
    status: (r.status ?? 'pending_wechat') as OrderStatus,
    meeting_snapshot: null,
    created_at: r.created_at,
    confirmed_at: null,
    completed_at: null,
    released_at: null,
    refunded_at: null,
    coach: coaches.get(r.coach_id) ?? null,
    slot: null,
    order: null,
    review: null,
    coachee_name: null,
    source: 'concierge',
    question: r.question ?? '',
    expected_time: r.expected_time ?? '',
    reject_reason: r.reject_reason ?? null,
  }));
}

/** 教练视角：发给我的 Concierge 预约（含学员联系方式，仅本人可见） */
export async function listConciergeBookingsAsCoach(coachUserId: string): Promise<BookingWithRelations[]> {
  const coach = await getCoachByUserId(coachUserId);
  if (!coach) return [];
  const snap = await db().collection('concierge_bookings')
    .where('coach_id', '==', coach.id).get();
  if (snap.empty) return [];
  const rows = (snap.docs.map((d) => ({ id: d.id, ...d.data() })) as Array<Record<string, any>>)
    .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
  const self = toPublicLite(coach);
  return rows.map((r) => ({
    id: r.id,
    order_id: '',
    coachee_id: r.user_id,
    coach_id: r.coach_id || '',
    slot_id: '',
    status: (r.status ?? 'pending_wechat') as OrderStatus,
    meeting_snapshot: null,
    created_at: r.created_at,
    confirmed_at: null,
    completed_at: null,
    released_at: null,
    refunded_at: null,
    coach: self,
    slot: null,
    order: null,
    review: null,
    coachee_name: r.user_name || r.user_email || null,
    source: 'concierge',
    question: r.question ?? '',
    expected_time: r.expected_time ?? '',
    contact: r.contact ?? null,
    reject_reason: r.reject_reason ?? null,
  }));
}

/** 教练接受 / 拒绝 Concierge 预约（只能操作发给自己的那条） */
export async function coachDecideConciergeBooking(
  coachUserId: string,
  bookingId: string,
  action: 'accept' | 'reject',
  rejectReason: string | null,
): Promise<void> {
  const coach = await getCoachByUserId(coachUserId);
  if (!coach) throw new MarketplaceError(404, '接单档案不存在');
  const ref = db().collection('concierge_bookings').doc(bookingId);
  const snap = await ref.get();
  if (!snap.exists) throw new MarketplaceError(404, '预约不存在');
  const data = snap.data()!;
  if (data.coach_id !== coach.id) throw new MarketplaceError(403, '无权操作');
  if (data.status !== 'pending_wechat') throw new MarketplaceError(400, '该预约已处理，无需重复操作');
  await ref.update({
    status: action === 'accept' ? 'accepted' : 'rejected',
    reject_reason: action === 'reject' ? rejectReason : null,
    decided_at: now(),
    updated_at: now(),
  });
}

export async function listBookingsAsCoach(coachUserId: string): Promise<BookingWithRelations[]> {
  const coach = await getCoachByUserId(coachUserId);
  if (!coach) return [];
  const snap = await db().collection('coach_bookings')
    .where('coach_id', '==', coach.id).orderBy('created_at', 'desc').get();
  const rows = (snap.docs.map((d) => ({ id: d.id, ...d.data() })) as CoachBooking[]);
  const withRelations = await attachRelations(rows, 'coach');
  // 未完成支付的预约不展示给教练
  return withRelations.filter((b) => !b.order || b.order.payment_status !== 'pending');
}

/** 教练收入记录 */
export async function listEarningsAsCoach(coachUserId: string) {
  const coach = await getCoachByUserId(coachUserId);
  if (!coach) return { total: 0, sessions: 0, items: [] as { id: string; amount: number; released_at: string }[] };
  const snap = await db().collection('coach_bookings')
    .where('coach_id', '==', coach.id).where('status', '==', 'released').get();
  const bookings = snap.docs.map((d) => ({ id: d.id, ...d.data() })) as CoachBooking[];
  const orderIds = [...new Set(bookings.map((b) => b.order_id))];
  const orderSnaps = await Promise.all(orderIds.map((id) => db().collection('coach_orders').doc(id).get()));
  const ordersMap = new Map(orderSnaps.filter((s) => s.exists).map((s) => [s.id, { id: s.id, ...s.data() } as CoachOrder]));
  const items = bookings.map((b) => {
    const o = ordersMap.get(b.order_id);
    const amount = o ? (o.kind === 'package_5' ? Math.round(o.amount / 5) : o.amount) : 0;
    return { id: b.id, amount, released_at: b.released_at! };
  });
  return { total: items.reduce((s, i) => s + i.amount, 0), sessions: items.length, items };
}

// ─── Reviews ───────────────────────────────────────────────────
export async function ratingStats(coachId: string): Promise<{ avg: number | null; count: number }> {
  const snap = await db().collection('coach_reviews').where('coach_id', '==', coachId).get();
  const rows = snap.docs.map((d) => d.data().rating as number);
  if (rows.length === 0) return { avg: null, count: 0 };
  const avg = rows.reduce((s, r) => s + r, 0) / rows.length;
  return { avg: Math.round(avg * 10) / 10, count: rows.length };
}

export async function listReviewsByCoach(coachId: string): Promise<CoachReview[]> {
  const snap = await db().collection('coach_reviews')
    .where('coach_id', '==', coachId).orderBy('created_at', 'desc').get();
  const reviews = snap.docs.map((d) => ({ id: d.id, ...d.data() })) as CoachReview[];
  if (reviews.length) {
    const reviewerIds = [...new Set(reviews.map((r) => r.reviewer_id))];
    const profileSnaps = await Promise.all(reviewerIds.map((id) => db().collection('profiles').doc(id).get()));
    const nameMap = new Map(profileSnaps.filter((s) => s.exists).map((s) => [s.id, (s.data()?.name as string) ?? '用户']));
    reviews.forEach((r) => { r.reviewer_name = nameMap.get(r.reviewer_id) ?? '用户'; });
  }
  return reviews;
}

export async function createReview(args: {
  bookingId: string; reviewerId: string; rating: number; comment: string;
}): Promise<CoachReview> {
  const { bookingId, reviewerId, rating, comment } = args;
  const bookingSnap = await db().collection('coach_bookings').doc(bookingId).get();
  const booking = bookingSnap.exists ? ({ id: bookingSnap.id, ...bookingSnap.data() } as CoachBooking) : null;
  if (!booking || booking.coachee_id !== reviewerId) throw new MarketplaceError(403, '只能评价自己的预约');
  if (booking.status !== 'released') throw new MarketplaceError(403, '会话完成后才能评价');

  const exist = await db().collection('coach_reviews').where('booking_id', '==', bookingId).limit(1).get();
  if (!exist.empty) throw new MarketplaceError(409, '该会话已评价，请直接修改');

  const ref = db().collection('coach_reviews').doc();
  const review: Omit<CoachReview, 'id'> = {
    booking_id: bookingId, coach_id: booking.coach_id, reviewer_id: reviewerId,
    rating, comment, created_at: now(), updated_at: now(),
  };
  await ref.set(review);
  return { id: ref.id, ...review };
}

export async function updateReview(args: {
  reviewId: string; reviewerId: string; rating: number; comment: string;
}): Promise<CoachReview> {
  const ref = db().collection('coach_reviews').doc(args.reviewId);
  const snap = await ref.get();
  if (!snap.exists) throw new MarketplaceError(404, '评价不存在');
  const d = snap.data()!;
  if (d.reviewer_id !== args.reviewerId) throw new MarketplaceError(403, '无权修改该评价');
  await ref.update({ rating: args.rating, comment: args.comment, updated_at: now() });
  return { id: ref.id, ...d, rating: args.rating, comment: args.comment, updated_at: now() } as CoachReview;
}
