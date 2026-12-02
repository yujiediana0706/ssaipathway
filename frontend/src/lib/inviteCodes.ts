// ============================================================
// 内测邀请码（PEER / COACH 两类）
// - 服务端唯一事实来源：Firestore collection `invite_codes`
// - 一次性码：只有邮箱验证通过后才真正 activated，未验证不占用
// - 共用码：只有邮箱验证通过后才累加 used_count；未验证时只记 pending
// - 领取记录：collection `invite_claims`，记录邮箱、领取时间、验证状态
// - 开关：INVITE_REQUIRED=1/true 时注册必须持码；关闭后回到公开注册
// ============================================================
import type { DocumentReference, DocumentSnapshot } from "firebase-admin/firestore";
import { getAdminAuth, getAdminDb } from "./firebaseAdmin";

export type InviteType = "peer" | "coach";
export type InviteStatus = "issued" | "activated";
export type InviteClaimStatus = "pending" | "verified" | "revoked";

export interface InviteCodeRow {
  code: string;
  type: InviteType;
  inviter: string;
  bound_email: string | null;
  status: InviteStatus;
  created_at: string;
  expires_at: string;
  activated_at: string | null;
  activated_by: string | null;
  activated_email: string | null;
  /** 共用码标记：历史一次性码没有该字段，按 false 处理 */
  multi_use: boolean;
  /** 可用次数上限（共用码有效，一次性码恒为 1） */
  max_uses: number;
  /** 已使用次数（只统计邮箱验证通过的使用） */
  used_count: number;
}

export interface InviteClaimRow {
  id: string;
  code: string;
  type: InviteType;
  uid: string;
  email: string;
  status: InviteClaimStatus;
  claimed_at: string;
  verified_at: string | null;
  revoked_at: string | null;
  revoked_reason: string | null;
  source: "signup" | "rescan" | "legacy";
}

export type InviteFailReason =
  | "not_found"
  | "used"
  | "exhausted"
  | "expired"
  | "email_mismatch"
  | "revoked"
  | "db_unavailable";

export type InviteEligibilityReason =
  | "no_invite"
  | "role_mismatch"
  | "used"
  | "exhausted"
  | "expired"
  | "email_mismatch"
  | "revoked"
  | "db_unavailable";

const COL = "invite_codes";
const CLAIMS = "invite_claims";
/** 历史遗留的共用码使用记录子集合，只读兼容 */
const LEGACY_ACTIVATIONS = "activations";
const USER_COL = "users";
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 8;
const DEFAULT_EXPIRES_DAYS = 30;
const DEFAULT_MAX_USES = 100;

export function isInviteRequired(): boolean {
  const v = (process.env.INVITE_REQUIRED || "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes" || v === "on";
}

function db() {
  const d = getAdminDb();
  if (!d) throw new Error("db_unavailable");
  return d;
}

function normalizeEmail(email?: string | null): string {
  return (email || "").trim().toLowerCase();
}

function randomCode(type: InviteType): string {
  let body = "";
  for (let i = 0; i < CODE_LENGTH; i++) {
    body += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  }
  return `${type === "coach" ? "C" : "P"}-${body}`;
}

function isoNow(): string {
  return new Date().toISOString();
}

function isExpired(row: Pick<InviteCodeRow, "expires_at">): boolean {
  return !!row.expires_at && Date.parse(row.expires_at) < Date.now();
}

function claimId(code: string, uid: string): string {
  return `${code}_${uid}`;
}

function toRow(code: string, data: Record<string, unknown>): InviteCodeRow {
  return {
    code,
    type: data.type === "coach" ? "coach" : "peer",
    inviter: String(data.inviter || ""),
    bound_email: data.bound_email ? normalizeEmail(String(data.bound_email)) : null,
    status: data.status === "activated" ? "activated" : "issued",
    created_at: String(data.created_at || ""),
    expires_at: String(data.expires_at || ""),
    activated_at: data.activated_at ? String(data.activated_at) : null,
    activated_by: data.activated_by ? String(data.activated_by) : null,
    activated_email: data.activated_email ? String(data.activated_email) : null,
    multi_use: data.multi_use === true,
    max_uses: data.multi_use === true ? Math.max(1, Number(data.max_uses) || DEFAULT_MAX_USES) : 1,
    used_count: Math.max(0, Number(data.used_count) || 0),
  };
}

function toClaim(id: string, data: Record<string, unknown>): InviteClaimRow {
  const status: InviteClaimStatus =
    data.status === "verified" ? "verified" : data.status === "revoked" ? "revoked" : "pending";
  return {
    id,
    code: String(data.code || ""),
    type: data.type === "coach" ? "coach" : "peer",
    uid: String(data.uid || data.user_id || ""),
    email: normalizeEmail(String(data.email || "")),
    status,
    claimed_at: String(data.claimed_at || data.activated_at || ""),
    verified_at: data.verified_at ? String(data.verified_at) : null,
    revoked_at: data.revoked_at ? String(data.revoked_at) : null,
    revoked_reason: data.revoked_reason ? String(data.revoked_reason) : null,
    source:
      data.source === "legacy" ? "legacy" : data.source === "rescan" ? "rescan" : "signup",
  };
}

/**
 * 查询 Firebase Auth 的邮箱验证状态。
 * false = 明确未验证（可以释放占用）；null = 查询失败/不可用（保守处理，不释放）。
 */
async function emailVerified(
  uid?: string | null,
  email?: string | null
): Promise<boolean | null> {
  const auth = getAdminAuth();
  if (!auth) return null;
  if (!uid && !email) return null;
  try {
    const user = uid
      ? await auth.getUser(uid)
      : await auth.getUserByEmail(normalizeEmail(email));
    return user.emailVerified === true;
  } catch (err) {
    if ((err as { code?: string } | null)?.code === "auth/user-not-found") return false;
    return null;
  }
}

export interface GenerateInput {
  type: InviteType;
  count: number;
  inviter: string;
  expiresDays?: number;
  boundEmail?: string | null;
  /** 生成共用码：一份码多人可用，此时 count 固定为 1 */
  multiUse?: boolean;
  /** 共用码可用次数上限，默认 100 */
  maxUses?: number;
}

export async function generateInviteCodes(input: GenerateInput): Promise<InviteCodeRow[]> {
  const type: InviteType = input.type === "coach" ? "coach" : "peer";
  const multiUse = input.multiUse === true;
  // 共用码只生成一份，由多人反复使用
  const count = multiUse ? 1 : Math.max(1, Math.min(200, Math.floor(input.count || 0)));
  const maxUses = Math.max(
    1,
    Math.min(1000, Math.floor(input.maxUses || DEFAULT_MAX_USES))
  );
  const expiresDays = Math.max(1, Math.min(365, Math.floor(input.expiresDays || DEFAULT_EXPIRES_DAYS)));
  const now = isoNow();
  const expiresAt = new Date(Date.now() + expiresDays * 24 * 60 * 60 * 1000).toISOString();
  const inviter = (input.inviter || "").trim();
  const boundEmail = input.boundEmail ? normalizeEmail(input.boundEmail) : null;

  const batch = db().batch();
  const rows: InviteCodeRow[] = [];
  for (let i = 0; i < count; i++) {
    const code = randomCode(type);
    const row: InviteCodeRow = {
      code,
      type,
      inviter,
      bound_email: boundEmail,
      status: "issued",
      created_at: now,
      expires_at: expiresAt,
      activated_at: null,
      activated_by: null,
      activated_email: null,
      multi_use: multiUse,
      max_uses: multiUse ? maxUses : 1,
      used_count: 0,
    };
    batch.set(db().collection(COL).doc(code), {
      type: row.type,
      inviter: row.inviter,
      bound_email: row.bound_email,
      status: row.status,
      created_at: row.created_at,
      expires_at: row.expires_at,
      activated_at: null,
      activated_by: null,
      activated_email: null,
      multi_use: row.multi_use,
      max_uses: row.max_uses,
      used_count: row.used_count,
    });
    rows.push(row);
  }
  await batch.commit();
  return rows;
}

export async function listInviteCodes(limit = 500): Promise<InviteCodeRow[]> {
  const snap = await db().collection(COL).orderBy("created_at", "desc").limit(limit).get();
  return snap.docs.map((d) => toRow(d.id, d.data() as Record<string, unknown>));
}

export interface ValidateResult {
  ok: boolean;
  type?: InviteType;
  reason?: InviteFailReason;
}

export async function validateInviteCode(
  code: string,
  email?: string | null
): Promise<ValidateResult> {
  const clean = (code || "").trim().toUpperCase();
  if (!clean) return { ok: false, reason: "not_found" };
  const snap = await db().collection(COL).doc(clean).get();
  if (!snap.exists) return { ok: false, reason: "not_found" };
  const row = toRow(snap.id, snap.data() as Record<string, unknown>);
  if (isExpired(row)) return { ok: false, reason: "expired" };

  const target = normalizeEmail(email);
  if (row.bound_email && target && row.bound_email !== target) {
    return { ok: false, reason: "email_mismatch" };
  }

  if (row.multi_use) {
    if (row.used_count >= row.max_uses) return { ok: false, reason: "exhausted" };
  } else if (row.status === "activated") {
    // 历史数据可能把「未验证邮箱」也算作已使用；这种情况视为仍可用，
    // 真正 claim 时会释放旧占用。
    const verified = await emailVerified(row.activated_by, row.activated_email);
    if (verified !== false) return { ok: false, reason: "used" };
  }
  return { ok: true, type: row.type };
}

export interface ClaimResult {
  ok: boolean;
  type?: InviteType;
  reason?: InviteFailReason;
  /** true = 已登记领取，但邮箱尚未验证，不占用名额 */
  pending?: boolean;
}

/** 把同一用户的其他 pending 领取记录作废，避免一个人同时占多个码 */
async function revokeOtherPendingClaims(uid: string, keepCode: string): Promise<void> {
  const snap = await db().collection(CLAIMS).where("uid", "==", uid).get();
  const batch = db().batch();
  let changed = false;
  for (const doc of snap.docs) {
    const data = doc.data();
    if (data.code === keepCode || data.status !== "pending") continue;
    batch.set(
      doc.ref,
      {
        status: "revoked",
        revoked_at: isoNow(),
        revoked_reason: "superseded",
        updated_at: isoNow(),
      },
      { merge: true }
    );
    changed = true;
  }
  if (changed) await batch.commit();
}

async function revokeClaim(claimRef: DocumentReference, reason: string): Promise<void> {
  await claimRef.set(
    {
      status: "revoked",
      revoked_at: isoNow(),
      revoked_reason: reason,
      updated_at: isoNow(),
    },
    { merge: true }
  );
}

/** 记录「已扫码领取、待邮箱验证」，不占用名额 */
export async function recordUserInviteType(
  userId: string,
  code: string,
  type: InviteType,
): Promise<void> {
  await db().collection(USER_COL).doc(userId).set(
    {
      invite_type: type,
      invite_code: code.trim().toUpperCase(),
      invite_claimed_at: isoNow(),
      invite_pending: true,
    },
    { merge: true },
  );
}

/**
 * 领取邀请码：邮箱未验证时只记 pending，不占用；验证后由 commit 真正占用。
 */
export async function claimInviteCode(
  code: string,
  actor: { id: string; email: string; emailVerified?: boolean }
): Promise<ClaimResult> {
  const clean = (code || "").trim().toUpperCase();
  if (!clean) return { ok: false, reason: "not_found" };
  const codeRef = db().collection(COL).doc(clean);
  const email = normalizeEmail(actor.email);

  // 一个用户最多占用一个邀请码：已有 verified 记录时不再领取新码
  const myClaims = await db().collection(CLAIMS).where("uid", "==", actor.id).get();
  const verifiedClaim = myClaims.docs
    .map((d) => toClaim(d.id, d.data() as Record<string, unknown>))
    .find((c) => c.status === "verified");
  if (verifiedClaim) {
    return { ok: true, type: verifiedClaim.type, pending: false };
  }

  const preSnap = await codeRef.get();
  if (!preSnap.exists) return { ok: false, reason: "not_found" };
  const preRow = toRow(preSnap.id, preSnap.data() as Record<string, unknown>);
  if (isExpired(preRow)) return { ok: false, reason: "expired" };
  if (preRow.bound_email && preRow.bound_email !== email) {
    return { ok: false, reason: "email_mismatch" };
  }

  // 一次性码：如果之前的占用者邮箱未验证，允许释放并让当前用户领取
  let releaseUnverified = false;
  if (!preRow.multi_use && preRow.status === "activated" && preRow.activated_by !== actor.id) {
    const verified = await emailVerified(preRow.activated_by, preRow.activated_email);
    if (verified === false) releaseUnverified = true;
    else return { ok: false, reason: "used" };
  }
  if (preRow.multi_use && preRow.used_count >= preRow.max_uses) {
    return { ok: false, reason: "exhausted" };
  }

  const claimRef = db().collection(CLAIMS).doc(claimId(clean, actor.id));
  const oldActivationUid = releaseUnverified ? preRow.activated_by : null;
  const oldClaimRef = oldActivationUid
    ? db().collection(CLAIMS).doc(claimId(clean, oldActivationUid))
    : null;

  const result = await db().runTransaction(async (tx) => {
    const snap = await tx.get(codeRef);
    if (!snap.exists) return { ok: false, reason: "not_found" as InviteFailReason };
    const row = toRow(snap.id, snap.data() as Record<string, unknown>);
    if (isExpired(row)) return { ok: false, reason: "expired" as InviteFailReason };
    if (row.bound_email && row.bound_email !== email) {
      return { ok: false, reason: "email_mismatch" as InviteFailReason };
    }

    const claimSnap = await tx.get(claimRef);
    const existing = claimSnap.exists ? toClaim(claimSnap.id, claimSnap.data()!) : null;
    if (existing?.status === "verified") {
      return { ok: true, type: row.type, pending: false };
    }

    if (!row.multi_use && row.status === "activated" && row.activated_by !== actor.id) {
      if (!releaseUnverified || row.activated_by !== oldActivationUid) {
        return { ok: false, reason: "used" as InviteFailReason };
      }
    }
    if (row.multi_use && row.used_count >= row.max_uses) {
      return { ok: false, reason: "exhausted" as InviteFailReason };
    }

    // 事务要求先读后写：先把旧占用者的 claim 读出来
    let oldClaimSnap: DocumentSnapshot | null = null;
    if (oldClaimRef) oldClaimSnap = await tx.get(oldClaimRef);

    if (!row.multi_use && row.status === "activated" && row.activated_by !== actor.id && releaseUnverified) {
      tx.set(
        codeRef,
        {
          status: "issued",
          activated_at: null,
          activated_by: null,
          activated_email: null,
          released_at: isoNow(),
          released_reason: "email_unverified",
        },
        { merge: true }
      );
      if (oldClaimRef && oldClaimSnap?.exists) {
        const old = oldClaimSnap.data()!;
        if (old.status !== "verified") {
          tx.set(
            oldClaimRef,
            {
              status: "revoked",
              revoked_at: isoNow(),
              revoked_reason: "email_unverified",
              updated_at: isoNow(),
            },
            { merge: true }
          );
        }
      }
    }

    const now = isoNow();
    tx.set(
      claimRef,
      {
        code: clean,
        type: row.type,
        uid: actor.id,
        email,
        status: "pending",
        claimed_at: existing?.claimed_at || now,
        verified_at: null,
        revoked_at: null,
        revoked_reason: null,
        updated_at: now,
        source: existing ? "rescan" : "signup",
      },
      { merge: true }
    );

    return { ok: true, type: row.type, pending: true };
  });

  if (result.ok) {
    await revokeOtherPendingClaims(actor.id, clean);
    if (result.pending) {
      await recordUserInviteType(actor.id, clean, result.type!);
    }
    if (actor.emailVerified) {
      const committed = await commitInviteClaimsForUser(actor.id, actor.email);
      if (committed.ok) return { ok: true, type: result.type, pending: false };
      const definitive = ["used", "exhausted", "expired", "email_mismatch", "revoked"];
      if (committed.reason && definitive.includes(committed.reason)) {
        return { ok: false, reason: committed.reason };
      }
    }
  }
  return result;
}

/**
 * 邮箱验证通过后，把该用户 pending 的邀请码领取记录转成正式占用。
 * 幂等；未验证邮箱不会占用。
 */
export async function commitInviteClaimsForUser(
  userId: string,
  email: string
): Promise<ClaimResult> {
  const normalized = normalizeEmail(email);
  const verified = await emailVerified(userId, normalized);
  if (verified !== true) return { ok: false, reason: "email_mismatch", pending: true };

  const userRef = db().collection(USER_COL).doc(userId);
  const userSnap = await userRef.get();
  const userData = (userSnap.exists ? userSnap.data() : {}) as Record<string, unknown>;
  const preferredCode =
    typeof userData.invite_code === "string" ? userData.invite_code.trim().toUpperCase() : "";

  let target: InviteClaimRow | null = null;
  if (preferredCode) {
    const snap = await db().collection(CLAIMS).doc(claimId(preferredCode, userId)).get();
    if (snap.exists) {
      const row = toClaim(snap.id, snap.data() as Record<string, unknown>);
      if (row.status === "pending") target = row;
      else if (row.status === "verified") return { ok: true, type: row.type, pending: false };
    }
  }
  if (!target) {
    const snap = await db().collection(CLAIMS).where("uid", "==", userId).get();
    const pending = snap.docs
      .map((d) => toClaim(d.id, d.data() as Record<string, unknown>))
      .filter((r) => r.status === "pending")
      .sort((a, b) => (b.claimed_at || "").localeCompare(a.claimed_at || ""));
    target = pending[0] ?? null;
  }
  if (!target) return { ok: false, reason: "not_found", pending: true };

  const code = target.code;
  const codeRef = db().collection(COL).doc(code);
  const claimRef = db().collection(CLAIMS).doc(target.id);
  const preSnap = await codeRef.get();
  if (!preSnap.exists) {
    await revokeClaim(claimRef, "code_not_found");
    return { ok: false, reason: "not_found" };
  }
  const preRow = toRow(preSnap.id, preSnap.data() as Record<string, unknown>);
  if (isExpired(preRow)) {
    await revokeClaim(claimRef, "expired");
    return { ok: false, reason: "expired" };
  }
  if (preRow.bound_email && preRow.bound_email !== normalized) {
    await revokeClaim(claimRef, "email_mismatch");
    return { ok: false, reason: "email_mismatch" };
  }

  let releaseUnverified = false;
  if (!preRow.multi_use && preRow.status === "activated" && preRow.activated_by !== userId) {
    const oldVerified = await emailVerified(preRow.activated_by, preRow.activated_email);
    if (oldVerified === false) releaseUnverified = true;
    else {
      await revokeClaim(claimRef, "used");
      return { ok: false, reason: "used" };
    }
  }
  if (preRow.multi_use && preRow.used_count >= preRow.max_uses) {
    await revokeClaim(claimRef, "exhausted");
    return { ok: false, reason: "exhausted" };
  }

  const oldActivationUid = releaseUnverified ? preRow.activated_by : null;
  const oldClaimRef = oldActivationUid
    ? db().collection(CLAIMS).doc(claimId(code, oldActivationUid))
    : null;

  const result = await db().runTransaction(async (tx) => {
    const snap = await tx.get(codeRef);
    if (!snap.exists) return { ok: false, reason: "not_found" as InviteFailReason };
    const row = toRow(snap.id, snap.data() as Record<string, unknown>);
    const claimSnap = await tx.get(claimRef);
    if (!claimSnap.exists) return { ok: false, reason: "not_found" as InviteFailReason };
    const current = toClaim(claimSnap.id, claimSnap.data()!);
    if (current.status === "verified") return { ok: true, type: row.type, pending: false };
    if (current.status !== "pending") return { ok: false, reason: "revoked" as InviteFailReason };

    const userTxSnap = await tx.get(userRef);
    let oldClaimSnap: DocumentSnapshot | null = null;
    if (oldClaimRef) oldClaimSnap = await tx.get(oldClaimRef);

    if (isExpired(row)) {
      tx.set(claimRef, { status: "revoked", revoked_at: isoNow(), revoked_reason: "expired", updated_at: isoNow() }, { merge: true });
      return { ok: false, reason: "expired" as InviteFailReason };
    }
    if (row.bound_email && row.bound_email !== normalized) {
      tx.set(claimRef, { status: "revoked", revoked_at: isoNow(), revoked_reason: "email_mismatch", updated_at: isoNow() }, { merge: true });
      return { ok: false, reason: "email_mismatch" as InviteFailReason };
    }

    const now = isoNow();
    if (!row.multi_use) {
      if (row.status === "activated" && row.activated_by !== userId) {
        if (!releaseUnverified || row.activated_by !== oldActivationUid) {
          tx.set(claimRef, { status: "revoked", revoked_at: now, revoked_reason: "used", updated_at: now }, { merge: true });
          return { ok: false, reason: "used" as InviteFailReason };
        }
        tx.set(
          codeRef,
          {
            status: "issued",
            activated_at: null,
            activated_by: null,
            activated_email: null,
            released_at: now,
            released_reason: "email_unverified",
          },
          { merge: true }
        );
        if (oldClaimRef && oldClaimSnap?.exists) {
          const old = oldClaimSnap.data()!;
          if (old.status !== "verified") {
            tx.set(
              oldClaimRef,
              { status: "revoked", revoked_at: now, revoked_reason: "email_unverified", updated_at: now },
              { merge: true }
            );
          }
        }
      }
      tx.set(
        codeRef,
        {
          status: "activated",
          activated_at: now,
          activated_by: userId,
          activated_email: normalized,
        },
        { merge: true }
      );
    } else {
      if (row.used_count >= row.max_uses) {
        tx.set(claimRef, { status: "revoked", revoked_at: now, revoked_reason: "exhausted", updated_at: now }, { merge: true });
        return { ok: false, reason: "exhausted" as InviteFailReason };
      }
      tx.set(
        codeRef,
        {
          used_count: row.used_count + 1,
          last_activated_at: now,
          last_activated_by: userId,
          last_activated_email: normalized,
        },
        { merge: true }
      );
    }

    tx.set(claimRef, { status: "verified", verified_at: now, updated_at: now }, { merge: true });
    const userDataTx = (userTxSnap.exists ? userTxSnap.data() : {}) as Record<string, unknown>;
    tx.set(
      userRef,
      {
        invite_type: row.type,
        invite_code: code,
        invite_claimed_at:
          userDataTx.invite_claimed_at || current.claimed_at || now,
        invite_pending: false,
        invite_verified_at: now,
      },
      { merge: true }
    );
    return { ok: true, type: row.type, pending: false };
  });

  if (result.ok) await revokeOtherPendingClaims(userId, code);
  return result;
}

/** 验证页在 applyActionCode 成功后调用；以 Firebase Auth 的 emailVerified 为准 */
export async function confirmInviteClaimsByEmail(email: string): Promise<ClaimResult> {
  const normalized = normalizeEmail(email);
  const auth = getAdminAuth();
  if (!auth) return { ok: false, reason: "db_unavailable" };
  const user = await auth.getUserByEmail(normalized).catch(() => null);
  if (!user || !user.emailVerified) return { ok: false, reason: "email_mismatch", pending: true };
  return commitInviteClaimsForUser(user.uid, user.email || normalized);
}

/** 当前用户的邀请码状态（用于登录后懒提交占用） */
export async function getUserInviteState(userId: string): Promise<{
  type: InviteType | null;
  code: string | null;
  pending: boolean;
  verifiedAt: string | null;
}> {
  const snap = await db().collection(USER_COL).doc(userId).get();
  const data = (snap.exists ? snap.data() : {}) as Record<string, unknown>;
  const type: InviteType | null =
    data.invite_type === "coach" ? "coach" : data.invite_type === "peer" ? "peer" : null;
  return {
    type,
    code: typeof data.invite_code === "string" ? data.invite_code : null,
    pending: data.invite_pending === true,
    verifiedAt: data.invite_verified_at ? String(data.invite_verified_at) : null,
  };
}

/** 邀请码使用明细（管理员） */
export async function getInviteDetail(code: string): Promise<{
  invite: InviteCodeRow;
  claims: InviteClaimRow[];
} | null> {
  const clean = (code || "").trim().toUpperCase();
  const codeSnap = await db().collection(COL).doc(clean).get();
  if (!codeSnap.exists) return null;
  const invite = toRow(codeSnap.id, codeSnap.data() as Record<string, unknown>);

  const map = new Map<string, InviteClaimRow>();
  const claimsSnap = await db().collection(CLAIMS).where("code", "==", clean).get();
  for (const d of claimsSnap.docs) {
    const row = toClaim(d.id, d.data() as Record<string, unknown>);
    if (row.uid) map.set(row.uid, row);
  }

  // 兼容历史 activations 子集合
  const legacySnap = await db().collection(COL).doc(clean).collection(LEGACY_ACTIVATIONS).get();
  for (const d of legacySnap.docs) {
    const data = d.data() as Record<string, unknown>;
    const uid = String(data.user_id || d.id || "");
    if (!uid || map.has(uid)) continue;
    const email = normalizeEmail(String(data.email || ""));
    const verified = await emailVerified(uid, email);
    map.set(uid, {
      id: claimId(clean, uid),
      code: clean,
      type: invite.type,
      uid,
      email,
      status: verified === true ? "verified" : "pending",
      claimed_at: String(data.activated_at || ""),
      verified_at: verified === true ? String(data.activated_at || "") : null,
      revoked_at: null,
      revoked_reason: null,
      source: "legacy",
    });
  }

  // 一次性码历史字段
  if (invite.activated_by && !map.has(invite.activated_by)) {
    const email = normalizeEmail(invite.activated_email);
    const verified = await emailVerified(invite.activated_by, email);
    map.set(invite.activated_by, {
      id: claimId(clean, invite.activated_by),
      code: clean,
      type: invite.type,
      uid: invite.activated_by,
      email,
      status: verified === true ? "verified" : "pending",
      claimed_at: invite.activated_at || "",
      verified_at: verified === true ? invite.activated_at : null,
      revoked_at: null,
      revoked_reason: null,
      source: "legacy",
    });
  }

  const claims = [...map.values()].sort((a, b) =>
    (b.claimed_at || "").localeCompare(a.claimed_at || "")
  );
  return { invite, claims };
}

/**
 * 角色申请前的资格校验：必须有邀请码、类型匹配、且码没有被别人占用。
 * 邮箱验证由调用方单独校验。
 */
export async function checkInviteEligibility(input: {
  userId: string;
  email: string;
  requestedRole: InviteType;
}): Promise<{ ok: boolean; reason?: InviteEligibilityReason; inviteType?: InviteType }> {
  if (!isInviteRequired()) return { ok: true };
  const { userId, requestedRole } = input;
  const email = normalizeEmail(input.email);

  const userSnap = await db().collection(USER_COL).doc(userId).get();
  const userData = (userSnap.exists ? userSnap.data() : {}) as Record<string, unknown>;
  const code =
    typeof userData.invite_code === "string" ? userData.invite_code.trim().toUpperCase() : "";
  const inviteType: InviteType | undefined =
    userData.invite_type === "coach" ? "coach" : userData.invite_type === "peer" ? "peer" : undefined;

  if (!code) return { ok: false, reason: "no_invite" };
  if (inviteType && inviteType !== requestedRole) {
    return { ok: false, reason: "role_mismatch", inviteType };
  }

  const codeSnap = await db().collection(COL).doc(code).get();
  if (!codeSnap.exists) return { ok: false, reason: "no_invite" };
  const row = toRow(codeSnap.id, codeSnap.data() as Record<string, unknown>);
  if (isExpired(row)) return { ok: false, reason: "expired", inviteType };
  if (row.bound_email && email && row.bound_email !== email) {
    return { ok: false, reason: "email_mismatch", inviteType };
  }
  if (row.type !== requestedRole) return { ok: false, reason: "role_mismatch", inviteType };

  const claimSnap = await db().collection(CLAIMS).doc(claimId(code, userId)).get();
  const claim = claimSnap.exists
    ? toClaim(claimSnap.id, claimSnap.data() as Record<string, unknown>)
    : null;
  if (claim?.status === "revoked") return { ok: false, reason: "revoked", inviteType };

  if (!row.multi_use) {
    if (row.status === "activated" && row.activated_by && row.activated_by !== userId) {
      const verified = await emailVerified(row.activated_by, row.activated_email);
      if (verified !== false) return { ok: false, reason: "used", inviteType };
    }
  } else if (row.used_count >= row.max_uses && claim?.status !== "verified") {
    return { ok: false, reason: "exhausted", inviteType };
  }

  return { ok: true, inviteType };
}
