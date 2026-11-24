"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { Link } from "@/i18n/routing";
import { authHeaders } from "@/lib/firebase";

type Status = "draft" | "submitted" | "under_review" | "needs_info" | "approved" | "rejected" | "withdrawn";
type Role = "peer" | "coach";

interface DocRef {
  path: string;
  name: string;
  uploaded_at?: string;
}

interface AIReview {
  status: "pending" | "done" | "failed";
  score: number;
  verdict: "pass" | "needs_human" | "reject";
  summary: string;
  dimensions: { key: string; label: string; label_en: string; score: number; note: string }[];
  risks: string[];
  reasons: string[];
  model: string;
  reviewed_at: string;
  error?: string | null;
}

interface Application {
  id: string;
  user_id: string;
  user_email: string;
  user_name: string;
  requested_role: Role;
  status: Status;
  profile: {
    display_name: string;
    avatar_url?: string | null;
    headline?: string | null;
    bio?: string | null;
    companies?: string[];
    schools?: string[];
    topic_tags?: string[];
    focus_areas?: string[];
    price_single?: number | null;
    price_package_5?: number | null;
    session_duration_min?: number;
    meeting_link?: string | null;
  };
  materials: {
    education_docs: DocRef[];
    work_docs: DocRef[];
    other_docs: DocRef[];
    verification_docs: DocRef[];
  };
  reason: string | null;
  submitted_at: string | null;
  reviewer_email: string | null;
  review_started_at: string | null;
  reviewed_at: string | null;
  reviewed_by_email: string | null;
  ai_review: AIReview | null;
  supplement_reason: string | null;
  supplement_requested_at: string | null;
  supplement_requested_by_email: string | null;
  status_history: {
    from: Status;
    to: Status;
    at: string;
    actor_email: string;
    reason?: string | null;
  }[];
  lease_remaining_minutes?: number | null;
  waiting_hours?: number | null;
  overdue?: boolean;
}

interface AuditRow {
  id: string;
  action?: string;
  actor_email?: string;
  at?: string;
  reason?: string | null;
  from_status?: string | null;
  to_status?: string | null;
}

const STATUS_LABEL: Record<Status, string> = {
  draft: "草稿",
  submitted: "待审核",
  under_review: "审核中",
  needs_info: "待补充材料",
  approved: "已通过",
  rejected: "已驳回",
  withdrawn: "已撤回",
};

const STATUS_STYLE: Record<Status, string> = {
  draft: "bg-slate-100 text-slate-600",
  submitted: "bg-amber-50 text-amber-700 border-amber-200",
  under_review: "bg-blue-50 text-blue-700 border-blue-200",
  needs_info: "bg-orange-50 text-orange-700 border-orange-200",
  approved: "bg-emerald-50 text-emerald-700 border-emerald-200",
  rejected: "bg-rose-50 text-rose-700 border-rose-200",
  withdrawn: "bg-slate-100 text-slate-500",
};

const VERDICT: Record<AIReview["verdict"], { label: string; cls: string }> = {
  pass: { label: "建议通过", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  needs_human: { label: "存疑 · 需人工重点核对", cls: "bg-amber-50 text-amber-700 border-amber-200" },
  reject: { label: "建议驳回", cls: "bg-rose-50 text-rose-700 border-rose-200" },
};

const MATERIAL_GROUPS: { key: keyof Application["materials"]; label: string }[] = [
  { key: "education_docs", label: "学历证明" },
  { key: "work_docs", label: "工作证明" },
  { key: "verification_docs", label: "职业资格证书" },
  { key: "other_docs", label: "其他材料" },
];

function fmt(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString("zh-CN", { hour12: false });
}

function DocButton({ doc }: { doc: DocRef }) {
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/coach-docs/view?path=${encodeURIComponent(doc.path)}`, {
        headers: await authHeaders(),
      });
      const data = await res.json();
      if (res.ok && data.url) window.open(data.url, "_blank", "noopener");
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      type="button"
      onClick={() => void open()}
      disabled={busy}
      className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700 hover:border-brand-300 hover:text-brand-600 disabled:opacity-50"
    >
      {doc.name || doc.path.split("/").pop()} {busy ? "…" : "↗"}
    </button>
  );
}

export default function ApplicationDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id;
  const [app, setApp] = useState<Application | null>(null);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [me, setMe] = useState<{ id?: string; email?: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    const headers = await authHeaders();
    const res = await fetch(`/api/admin/role-applications/${id}`, { headers, cache: "no-store" });
    const data = await res.json();
    if (!res.ok) {
      setErr(data.error || "加载失败");
    } else {
      setApp(data.application);
      setAudit(data.audit ?? []);
      setMe(data.me ?? null);
      setErr(null);
    }
    setLoading(false);
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  // AI 首审进行中时自动轮询
  useEffect(() => {
    if (app?.ai_review?.status !== "pending") return;
    const timer = setInterval(() => void load(), 4000);
    return () => clearInterval(timer);
  }, [app?.ai_review?.status, load]);

  const isMine = useMemo(() => {
    if (!app || !me) return false;
    return !!app.reviewer_email && app.reviewer_email === me.email;
  }, [app, me]);

  const act = useCallback(
    async (action: string, opts?: { needReason?: boolean; confirm?: string }) => {
      if (!app) return;
      if (opts?.needReason && !reason.trim()) {
        setErr("请先填写审核原因 / 补充说明");
        return;
      }
      if (opts?.confirm && !window.confirm(opts.confirm)) return;
      setBusy(action);
      setErr(null);
      setMsg(null);
      try {
        const headers = await authHeaders();
        const res = await fetch(`/api/admin/role-applications/${app.id}`, {
          method: "POST",
          headers,
          body: JSON.stringify({ action, reason: reason.trim() }),
        });
        const data = await res.json();
        if (!res.ok) {
          setErr(data.error || "操作失败");
          return;
        }
        setApp(data.application);
        setReason("");
        const next: Record<string, string> = {
          begin_review: "已认领，当前状态：审核中。可在此页直接通过 / 驳回 / 退回补充材料。",
          release_review: "已释放认领，申请回到待审核，其他管理员可接手。",
          return_for_info: "已退回补充材料，等待申请人修改后重新提交。",
          approve: "已通过。申请人身份已生效。",
          reject: "已驳回，原因已记录并会展示给申请人。",
          rerun_ai_review: "AI 首审已重新执行。",
        };
        setMsg(next[action] ?? "操作成功");
        await load();
      } finally {
        setBusy(null);
      }
    },
    [app, reason, load],
  );

  if (loading) return <div className="p-8 text-sm text-slate-500">加载中…</div>;
  if (err && !app) return <div className="p-8 text-sm text-rose-600">{err}</div>;
  if (!app) return <div className="p-8 text-sm text-slate-500">申请不存在</div>;

  const p = app.profile;
  const ai = app.ai_review;
  const canClaim = app.status === "submitted";
  const canDecide = app.status === "under_review";
  const canReturn = ["submitted", "under_review"].includes(app.status);
  const lease = app.lease_remaining_minutes;

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 md:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/admin/verifications" className="text-xs text-slate-500 hover:text-brand-600">
            ← 返回审核后台
          </Link>
          <h1 className="mt-2 text-xl font-semibold text-slate-900">
            {p.display_name || app.user_name || "未命名"} · {app.requested_role === "coach" ? "Coach" : "Peer"} 申请
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span className={`rounded-full border px-2 py-0.5 ${STATUS_STYLE[app.status]}`}>{STATUS_LABEL[app.status]}</span>
            <span>申请编号 {app.id}</span>
            <span>提交于 {fmt(app.submitted_at)}</span>
            {app.overdue && <span className="text-rose-600">已超时</span>}
          </div>
        </div>
        <div className="text-xs text-slate-500">
          {app.reviewer_email ? (
            <div className="text-right">
              <div>审核人：{app.reviewer_email}</div>
              <div>{lease ? `租约剩余约 ${lease} 分钟` : "租约已过期，可重新认领"}</div>
            </div>
          ) : (
            <div className="text-right">尚未认领</div>
          )}
        </div>
      </div>

      {(msg || err) && (
        <div className={`rounded-lg border px-3 py-2 text-sm ${err ? "border-rose-200 bg-rose-50 text-rose-700" : "border-emerald-200 bg-emerald-50 text-emerald-700"}`}>
          {err || msg}
        </div>
      )}

      {app.status === "needs_info" && (
        <div className="rounded-lg border border-orange-200 bg-orange-50 px-4 py-3 text-sm text-orange-800">
          <div className="font-medium">已退回补充材料，等待申请人修改</div>
          <div className="mt-1 whitespace-pre-wrap">{app.supplement_reason}</div>
          <div className="mt-1 text-xs text-orange-600">
            {app.supplement_requested_by_email} · {fmt(app.supplement_requested_at)}
          </div>
        </div>
      )}

      {app.status === "under_review" && !isMine && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          当前由 <b>{app.reviewer_email}</b> 审核中{lease ? `（租约剩余约 ${lease} 分钟）` : "（租约已过期）"}。
          如对方无法继续，可等待租约到期后由其释放，或联系对方释放认领。
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1.6fr_1fr]">
        <div className="space-y-6">
          {/* 申请人资料 */}
          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="text-sm font-semibold text-slate-900">申请人资料</h2>
            <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
              <Item label="账号邮箱" value={app.user_email} />
              <Item label="展示名称" value={p.display_name} />
              <Item label="一句话介绍" value={p.headline} />
              <Item label="单次价格" value={p.price_single != null ? `¥${p.price_single} / ${p.session_duration_min === 30 ? 30 : 60} 分钟` : null} />
              <Item label="5 次套餐价" value={p.price_package_5 != null ? `¥${p.price_package_5}` : null} />
              <Item label="会议链接" value={p.meeting_link} />
              <Item label="过往公司" value={(p.companies ?? []).join("、")} />
              <Item label="毕业院校" value={(p.schools ?? []).join("、")} />
              <Item label="擅长标签" value={(p.topic_tags ?? []).join("、")} />
              <Item label="可解决的问题" value={(p.focus_areas ?? []).join("、")} />
            </dl>
            <div className="mt-4 border-t border-slate-100 pt-4 text-sm">
              <div className="text-xs text-slate-500">个人简介</div>
              <p className="mt-1 whitespace-pre-wrap text-slate-700">{p.bio || "—"}</p>
            </div>
            {app.reason && (
              <div className="mt-4 rounded-lg bg-slate-50 p-3 text-sm">
                <div className="text-xs text-slate-500">申请人说明</div>
                <p className="mt-1 whitespace-pre-wrap text-slate-700">{app.reason}</p>
              </div>
            )}
          </section>

          {/* AI 首审 */}
          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">AI 首审结论</h2>
              <button
                type="button"
                onClick={() => void act("rerun_ai_review")}
                disabled={busy === "rerun_ai_review"}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50"
              >
                {busy === "rerun_ai_review" ? "执行中…" : "重新跑 AI 首审"}
              </button>
            </div>

            {!ai && <p className="mt-3 text-sm text-slate-500">暂无 AI 结论，可点击右上角重新执行。</p>}

            {ai?.status === "pending" && (
              <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600">
                AI 首审进行中，页面会自动刷新；期间可直接人工审核，不会被阻塞。
              </div>
            )}

            {ai?.status === "failed" && (
              <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                <div className="font-medium">AI 首审未完成</div>
                <div className="mt-1 text-xs">AI 服务暂不可用，已保留规则检查结果；请管理员直接人工审核。</div>
                {ai.error && <div className="mt-1 break-all text-[11px] text-amber-600">原因：{ai.error}</div>}
              </div>
            )}

            {ai && ai.status !== "pending" && (
              <div className="mt-3 space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`rounded-full border px-2.5 py-1 text-xs ${VERDICT[ai.verdict].cls}`}>
                    {VERDICT[ai.verdict].label}
                  </span>
                  <span className="text-sm text-slate-700">综合评分 <b>{ai.score}</b> / 100</span>
                  <span className="text-[11px] text-slate-400">模型 {ai.model} · {fmt(ai.reviewed_at)}</span>
                </div>
                <p className="text-sm text-slate-700">{ai.summary}</p>

                <div className="space-y-2">
                  {ai.dimensions.map((d) => (
                    <div key={d.key}>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-700">{d.label}</span>
                        <span className="tabular-nums text-slate-500">{d.score}</span>
                      </div>
                      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100">
                        <div
                          className={`h-full ${d.score >= 80 ? "bg-emerald-500" : d.score >= 60 ? "bg-amber-500" : "bg-rose-500"}`}
                          style={{ width: `${Math.max(2, Math.min(100, d.score))}%` }}
                        />
                      </div>
                      {d.note && <div className="mt-1 text-[11px] text-slate-500">{d.note}</div>}
                    </div>
                  ))}
                </div>

                {ai.risks.length > 0 && (
                  <div>
                    <div className="text-xs font-medium text-slate-700">风险点</div>
                    <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-rose-600">
                      {ai.risks.map((r, i) => <li key={i}>{r}</li>)}
                    </ul>
                  </div>
                )}

                {ai.reasons.length > 0 && (
                  <div>
                    <div className="text-xs font-medium text-slate-700">命中理由</div>
                    <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-slate-600">
                      {ai.reasons.map((r, i) => <li key={i}>{r}</li>)}
                    </ul>
                  </div>
                )}

                <p className="rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-500">
                  AI 仅做首审建议与风险标注，不会自动通过或拒绝；终审由管理员决定。
                </p>
              </div>
            )}
          </section>

          {/* 材料 */}
          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="text-sm font-semibold text-slate-900">上传材料</h2>
            <div className="mt-3 space-y-3">
              {MATERIAL_GROUPS.map((g) => {
                const docs = app.materials[g.key] ?? [];
                return (
                  <div key={g.key}>
                    <div className="text-xs font-medium text-slate-600">{g.label}（{docs.length}）</div>
                    {docs.length === 0 ? (
                      <div className="mt-1 text-xs text-slate-400">未上传</div>
                    ) : (
                      <div className="mt-1 flex flex-wrap gap-2">
                        {docs.map((doc) => (
                          <DocButton key={doc.path} doc={doc} />
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        {/* 右侧动作 & 历史 */}
        <div className="space-y-6">
          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="text-sm font-semibold text-slate-900">审核动作</h2>
            <p className="mt-1 text-xs text-slate-500">
              {app.status === "submitted" && "此申请尚未认领。点击「开始审核」后即可在本页完成全部审批。"}
              {app.status === "under_review" && (isMine ? "你是当前审核人，可随时完成审批或释放认领。" : "由其他管理员审核中，暂无可执行动作。")}
              {app.status === "needs_info" && "等待申请人补充材料后重新提交。"}
              {["approved", "rejected", "withdrawn", "draft"].includes(app.status) && "该申请已结束，无需继续操作。"}
            </p>

            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              placeholder="审核原因 / 驳回理由 / 需要补充的材料（通过、驳回、退回时必填）"
              className="mt-3 w-full rounded-lg border border-slate-200 p-2 text-xs outline-none focus:border-brand-400"
            />

            <div className="mt-3 flex flex-wrap gap-2">
              {canClaim && (
                <button
                  type="button"
                  onClick={() => void act("begin_review")}
                  disabled={!!busy}
                  className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-50"
                >
                  {busy === "begin_review" ? "认领中…" : "开始审核"}
                </button>
              )}
              {canDecide && isMine && (
                <>
                  <button
                    type="button"
                    onClick={() => void act("approve", { needReason: true, confirm: "确认通过该申请？通过后身份立即生效。" })}
                    disabled={!!busy}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    通过
                  </button>
                  <button
                    type="button"
                    onClick={() => void act("reject", { needReason: true, confirm: "确认驳回该申请？原因会展示给申请人。" })}
                    disabled={!!busy}
                    className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50"
                  >
                    驳回
                  </button>
                  <button
                    type="button"
                    onClick={() => void act("release_review")}
                    disabled={!!busy}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                  >
                    释放认领
                  </button>
                </>
              )}
              {canDecide && !isMine && app.reviewer_email && !lease && (
                <button
                  type="button"
                  onClick={() => void act("release_review")}
                  disabled={!!busy}
                  className="rounded-lg border border-amber-300 px-3 py-1.5 text-xs text-amber-700 hover:bg-amber-50 disabled:opacity-50"
                >
                  强制释放认领
                </button>
              )}
              {canReturn && (canClaim || isMine) && (
                <button
                  type="button"
                  onClick={() => void act("return_for_info", { needReason: true, confirm: "确认退回补充材料？" })}
                  disabled={!!busy}
                  className="rounded-lg border border-orange-200 px-3 py-1.5 text-xs text-orange-700 hover:bg-orange-50 disabled:opacity-50"
                >
                  退回补充材料
                </button>
              )}
            </div>

            {app.status === "under_review" && !isMine && app.reviewer_email && (
              <p className="mt-3 text-[11px] text-slate-400">如需紧急处理，请联系 {app.reviewer_email} 释放认领。</p>
            )}
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="text-sm font-semibold text-slate-900">审核历史</h2>
            <ol className="mt-3 space-y-3">
              {app.status_history.length === 0 && <li className="text-xs text-slate-400">暂无记录</li>}
              {[...app.status_history].reverse().map((h, i) => (
                <li key={i} className="border-l-2 border-slate-100 pl-3 text-xs">
                  <div className="font-medium text-slate-700">
                    {STATUS_LABEL[h.from]} → {STATUS_LABEL[h.to]}
                  </div>
                  <div className="text-slate-500">{fmt(h.at)} · {h.actor_email}</div>
                  {h.reason && <div className="mt-1 whitespace-pre-wrap text-slate-600">{h.reason}</div>}
                </li>
              ))}
            </ol>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="text-sm font-semibold text-slate-900">审计流水</h2>
            <ul className="mt-3 space-y-2">
              {audit.length === 0 && <li className="text-xs text-slate-400">暂无审计记录</li>}
              {audit.slice(0, 30).map((a) => (
                <li key={a.id} className="text-xs">
                  <div className="font-medium text-slate-700">{a.action}</div>
                  <div className="text-slate-500">{fmt(a.at)} · {a.actor_email}</div>
                  {a.reason && <div className="whitespace-pre-wrap text-slate-600">{a.reason}</div>}
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}

function Item({ label, value }: { label: string; value?: string | null }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="mt-0.5 break-words text-slate-800">{value || "—"}</dd>
    </div>
  );
}
