// ─── 账号级本地数据隔离 ─────────────────────────────────────────
// 同一浏览器切换账号时，localStorage 里的档案、报告、行动项必须整包清理，
// 否则 B 账号会读到 A 的界面与数据，旧数据还可能被回填/同步进 B 的服务端档案。
// 规则：
//   · 本地数据带 id 且与当前 uid 不一致 → 一律清理；
//   · 匿名旅程数据（无 id、无 owner）→ 保留，允许注册后认领；
//   · owner 记录当前登录 uid，用于识别「A 登出、B 登录」。

const OWNER_KEY = "pathway:auth-owner";

export const USER_SCOPED_KEYS = [
  "pathway:user",
  "pathway:report",
  "pathway:full-report",
  "pathway:primary-path",
  "pathway:action-items",
  "pathway:skill-items",
] as const;

export function clearUserScopedStorage(): void {
  if (typeof window === "undefined") return;
  for (const key of USER_SCOPED_KEYS) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  }
}

/** 本地缓存归属的 uid；空字符串表示匿名旅程数据或没有数据 */
export function getLocalOwner(): string {
  if (typeof window === "undefined") return "";
  try {
    const raw = localStorage.getItem("pathway:user");
    if (raw) {
      const id = (JSON.parse(raw) as { id?: string } | null)?.id;
      if (id) return String(id);
    }
    return localStorage.getItem(OWNER_KEY) || "";
  } catch {
    return "";
  }
}

/** 本地缓存里记录的登录邮箱 */
export function getLocalEmail(): string {
  if (typeof window === "undefined") return "";
  try {
    const raw = localStorage.getItem("pathway:user");
    if (!raw) return "";
    const email = (JSON.parse(raw) as { email?: string } | null)?.email;
    return (email || "").trim().toLowerCase();
  } catch {
    return "";
  }
}

/**
 * 当前登录账号是否可以使用本地缓存（匿名数据或无数据时返回 true）。
 * 同时校验 uid 与邮箱：历史版本可能把旧账号的档案字段挂在当前 uid 下，
 * 这类脏缓存必须靠邮箱识别并清理。
 */
export function isLocalDataOwnedBy(uid: string, email?: string): boolean {
  if (!uid) return false;
  const owner = getLocalOwner();
  if (owner && owner !== uid) return false;
  const cachedEmail = getLocalEmail();
  if (email && cachedEmail && cachedEmail !== email.trim().toLowerCase()) return false;
  return true;
}

/**
 * 登录态确定后调用：发现账号切换则清理旧账号的业务缓存，并记录当前 uid。
 * 必须在读取本地档案（含回填、报告恢复）之前执行。
 */
export function reconcileUserScope(uid: string, email?: string): void {
  if (typeof window === "undefined" || !uid) return;
  let previousOwner = "";
  let cachedUserId = "";
  let cachedEmail = "";
  try {
    previousOwner = localStorage.getItem(OWNER_KEY) || "";
    const raw = localStorage.getItem("pathway:user");
    if (raw) {
      const parsed = JSON.parse(raw) as { id?: string; email?: string } | null;
      cachedUserId = String(parsed?.id || "");
      cachedEmail = (parsed?.email || "").trim().toLowerCase();
    }
  } catch {
    /* ignore */
  }
  const emailMismatch =
    !!email && !!cachedEmail && cachedEmail !== email.trim().toLowerCase();
  if (
    (previousOwner && previousOwner !== uid) ||
    (cachedUserId && cachedUserId !== uid) ||
    emailMismatch
  ) {
    clearUserScopedStorage();
  }
  try {
    localStorage.setItem(OWNER_KEY, uid);
  } catch {
    /* ignore */
  }
}
