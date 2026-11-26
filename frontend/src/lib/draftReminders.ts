// ============================================================
// 教练 / Peer 申请草稿提醒
// - 草稿保存后 24h、72h 各提醒一次，不每日轰炸
// - 用事务抢占提醒标记，重复执行 cron 不会重复发信
// - 提交后 saveApplication 会清空提醒标记，不再发送
// ============================================================
import { getAdminDb } from "./firebaseAdmin";
import { sendDraftReminderEmail } from "./email";

const COLLECTION = "role_applications";

export interface DraftReminderDetail {
  id: string;
  email: string;
  role: "peer" | "coach";
  stage: 24 | 72;
  hours: number;
  sent: boolean;
  error?: string;
}

export interface DraftReminderResult {
  scanned: number;
  candidates: number;
  sent: number;
  failed: number;
  details: DraftReminderDetail[];
}

function appBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || "https://yourpathwayai.com").replace(/\/$/, "");
}

function continueUrl(role: "peer" | "coach", locale: "zh" | "en"): string {
  return `${appBaseUrl()}/${locale}/become-coach?role=${role}`;
}

/**
 * 扫描草稿并发送提醒。dryRun 只返回将要发送的候选，不发信、不写标记。
 */
export async function processDraftReminders(
  opts: { dryRun?: boolean; now?: Date } = {},
): Promise<DraftReminderResult> {
  const db = getAdminDb();
  if (!db) throw new Error("数据库未配置");

  const now = opts.now ?? new Date();
  const snap = await db.collection(COLLECTION).where("status", "==", "draft").limit(500).get();
  const result: DraftReminderResult = {
    scanned: snap.size,
    candidates: 0,
    sent: 0,
    failed: 0,
    details: [],
  };

  for (const doc of snap.docs) {
    const row = doc.data() as Record<string, unknown>;
    const last = String(row.draft_last_activity_at ?? row.updated_at ?? row.created_at ?? "");
    const lastMs = new Date(last).getTime();
    if (!Number.isFinite(lastMs)) continue;
    const hours = Math.floor((now.getTime() - lastMs) / 3_600_000);

    // 到 72h 只发 72h 这一封；避免 cron 停摆后一次性补发两封
    const stage: 24 | 72 | null = hours >= 72 ? 72 : hours >= 24 ? 24 : null;
    if (!stage) continue;

    const sentKey = stage === 72 ? "draft_reminder_72h_sent_at" : "draft_reminder_24h_sent_at";
    if (row[sentKey]) continue;
    // 24h 提醒已发过、且未到 72h：本轮不重复
    if (stage === 24 && row.draft_reminder_24h_sent_at) continue;

    const role: "peer" | "coach" = row.requested_role === "coach" ? "coach" : "peer";
    const email = String(row.user_email ?? "");
    const profile = (row.profile ?? {}) as Record<string, unknown>;
    const name = String(profile.display_name ?? row.user_name ?? "");
    if (!email) continue;

    result.candidates += 1;
    const detail: DraftReminderDetail = { id: doc.id, email, role, stage, hours, sent: false };
    result.details.push(detail);

    if (opts.dryRun) continue;

    // 先占标记：事务内 re-check，避免并发 / 重复执行导致重复发信
    const claimedAt = now.toISOString();
    const claimed = await db.runTransaction(async (tx) => {
      const fresh = await tx.get(doc.ref);
      if (!fresh.exists) return false;
      const d = fresh.data() as Record<string, unknown>;
      if (d.status !== "draft" || d[sentKey]) return false;
      tx.update(doc.ref, { [sentKey]: claimedAt, draft_reminder_claimed_at: claimedAt });
      return true;
    });
    if (!claimed) continue;

    const mail = await sendDraftReminderEmail({
      to: email,
      displayName: name,
      role,
      stage,
      continueUrl: continueUrl(role, "zh"),
      enUrl: continueUrl(role, "en"),
    });

    if (mail.success) {
      detail.sent = true;
      result.sent += 1;
    } else {
      detail.error = mail.error;
      result.failed += 1;
      // 发信失败撤销标记，下轮 cron 可重试
      await doc.ref.update({ [sentKey]: null, draft_reminder_claimed_at: null }).catch(() => {});
    }
  }

  return result;
}
