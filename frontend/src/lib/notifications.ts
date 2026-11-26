// ============================================================
// 站内系统消息（官方通知）
// - 只能由服务端审核动作写入；用户只能读取与标记已读
// - 集合：notifications
// ============================================================
import { getAdminDb } from "./firebaseAdmin";
import { isoNow } from "./roles";

const COLLECTION = "notifications";

export type NotificationType =
  | "role_approved"
  | "role_rejected"
  | "role_needs_info"
  | "role_suspended"
  | "role_restored"
  | "coach_changes_approved"
  | "coach_changes_rejected"
  | "coach_entry_approved"
  | "coach_entry_rejected";

export interface UserNotification {
  id: string;
  type: NotificationType;
  title_zh: string;
  title_en: string;
  body_zh: string;
  body_en: string;
  link: string;
  read_at: string | null;
  created_at: string;
}

function db() {
  const d = getAdminDb();
  if (!d) throw new Error("数据库未配置");
  return d;
}

/** 服务端专属：写入一条系统消息 */
export async function createNotification(input: {
  userId: string;
  type: NotificationType;
  titleZh: string;
  titleEn: string;
  bodyZh: string;
  bodyEn: string;
  link: string;
  actorEmail?: string;
  meta?: Record<string, unknown>;
}): Promise<void> {
  if (!input.userId) return;
  const now = isoNow();
  await db().collection(COLLECTION).add({
    user_id: input.userId,
    type: input.type,
    title_zh: input.titleZh,
    title_en: input.titleEn,
    body_zh: input.bodyZh,
    body_en: input.bodyEn,
    link: input.link,
    read_at: null,
    created_at: now,
    actor_email: input.actorEmail ?? "system",
    meta: input.meta ?? {},
  });
}

/** 当前用户的系统消息（最新 30 条）+ 未读数 */
export async function listNotifications(userId: string): Promise<{
  notifications: UserNotification[];
  unread: number;
}> {
  const snap = await db()
    .collection(COLLECTION)
    .where("user_id", "==", userId)
    .limit(100)
    .get();
  const all = snap.docs.map((d) => {
    const row = d.data();
    return {
      id: d.id,
      type: (row.type as NotificationType) ?? "role_approved",
      title_zh: String(row.title_zh ?? ""),
      title_en: String(row.title_en ?? ""),
      body_zh: String(row.body_zh ?? ""),
      body_en: String(row.body_en ?? ""),
      link: String(row.link ?? "/coach"),
      read_at: (row.read_at as string) ?? null,
      created_at: String(row.created_at ?? ""),
    } as UserNotification;
  });
  all.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return {
    notifications: all.slice(0, 30),
    unread: all.filter((n) => !n.read_at).length,
  };
}

/** 标记单条 / 全部已读（只能操作自己的消息） */
export async function markNotificationsRead(
  userId: string,
  opts: { id?: string; all?: boolean },
): Promise<void> {
  const ref = db().collection(COLLECTION);
  const now = isoNow();
  if (opts.id) {
    const doc = await ref.doc(opts.id).get();
    if (!doc.exists) return;
    if (doc.data()?.user_id !== userId) return;
    await doc.ref.update({ read_at: now });
    return;
  }
  if (opts.all) {
    const snap = await ref.where("user_id", "==", userId).limit(100).get();
    const unread = snap.docs.filter((d) => !d.data().read_at);
    await Promise.all(unread.map((d) => d.ref.update({ read_at: now })));
  }
}
