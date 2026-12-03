"use client";

import { useEffect, useMemo, useState } from "react";
import { Link } from "@/i18n/routing";
import { authHeaders } from "@/lib/firebase";
import type { MarketplaceCoach } from "@/lib/marketplaceFirestore";

type Tab = "all" | "recommended" | "hidden";

const ACTION_LABEL: Record<string, string> = {
  hide: "隐藏中…",
  show: "恢复中…",
  recommend: "推荐中…",
  unrecommend: "取消中…",
  move_up: "上移中…",
  move_down: "下移中…",
};

export default function AdminCoachesPage() {
  const [coaches, setCoaches] = useState<MarketplaceCoach[]>([]);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<Tab>("all");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/admin/coaches", { headers: await authHeaders() });
        if (!active) return;
        setError("");
        if (res.status === 401 || res.status === 403) {
          setForbidden(true);
          return;
        }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(data.error || "加载失败");
          return;
        }
        setCoaches(data.coaches ?? []);
      } catch {
        if (active) setError("加载失败，请稍后重试");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const act = async (coachId: string, action: string) => {
    setBusy(`${coachId}:${action}`);
    setError("");
    try {
      const res = await fetch("/api/admin/coaches", {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify({ coachId, action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "操作失败");
        return;
      }
      setCoaches(data.coaches ?? []);
    } catch {
      setError("操作失败，请稍后重试");
    } finally {
      setBusy(null);
    }
  };

  const visible = useMemo(() => {
    const keyword = q.trim().toLowerCase();
    return coaches.filter((c) => {
      if (tab === "recommended" && !c.recommended) return false;
      if (tab === "hidden" && !c.admin_hidden) return false;
      if (!keyword) return true;
      return (
        c.display_name.toLowerCase().includes(keyword) ||
        (c.headline ?? "").toLowerCase().includes(keyword) ||
        (c.location_city ?? "").toLowerCase().includes(keyword) ||
        c.topic_tags.some((t) => t.toLowerCase().includes(keyword))
      );
    });
  }, [coaches, q, tab]);

  if (loading) {
    return (
      <div className="min-h-screen bg-muted">
        <div className="py-24 text-center text-sm text-muted-foreground">加载中…</div>
      </div>
    );
  }

  if (forbidden) {
    return (
      <div className="min-h-screen bg-muted">
        <div className="py-24 text-center text-sm text-muted-foreground">你没有管理员权限。</div>
      </div>
    );
  }

  const recommendedCount = coaches.filter((c) => c.recommended).length;
  const hiddenCount = coaches.filter((c) => c.admin_hidden).length;

  return (
    <div className="min-h-screen bg-muted">
      <main className="mx-auto max-w-5xl px-6 py-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-brand">教练管理</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            共 {coaches.length} 位教练 · 推荐 {recommendedCount} 位 · 已隐藏 {hiddenCount} 位。
            隐藏后用户端列表、搜索和详情页都看不到该教练；推荐教练会在列表与搜索中优先展示。
          </p>
        </div>

        {error && (
          <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-700">
            {error}
          </div>
        )}

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <div className="flex gap-1 rounded-full border border-border bg-white p-1 text-sm">
            {([
              ["all", `全部（${coaches.length}）`],
              ["recommended", `推荐（${recommendedCount}）`],
              ["hidden", `已隐藏（${hiddenCount}）`],
            ] as [Tab, string][]).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setTab(k)}
                className={`rounded-full px-4 py-1.5 transition-colors ${
                  tab === k ? "bg-brand text-white" : "text-muted-foreground hover:text-brand"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="按姓名、介绍、城市或标签搜索"
            className="min-w-56 flex-1 rounded-full border border-border bg-white px-4 py-2 text-sm outline-none focus:border-brand"
          />
        </div>

        <div className="mt-6 space-y-3">
          {visible.length === 0 && (
            <div className="rounded-2xl border border-border bg-white p-10 text-center text-sm text-muted-foreground">
              没有符合条件的教练。
            </div>
          )}

          {visible.map((c) => {
            const isBusy = busy?.startsWith(`${c.id}:`);
            return (
              <article key={c.id} className="rounded-2xl border border-border bg-white p-5">
                <div className="flex flex-wrap items-start gap-4">
                  {c.avatar_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={c.avatar_url} alt={c.display_name} className="h-14 w-14 shrink-0 rounded-full object-cover" />
                  ) : (
                    <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-brand-light text-lg font-semibold text-brand">
                      {c.display_name.slice(0, 1)}
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-semibold text-foreground">{c.display_name}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        c.tier === "mentor" ? "bg-amber-100 text-amber-700" : "bg-brand-light text-brand"
                      }`}>
                        {c.tier === "mentor" ? "Coach" : "Peer"}
                      </span>
                      {c.verified ? (
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] text-emerald-700">已认证</span>
                      ) : (
                        <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">未认证</span>
                      )}
                      {c.recommended && (
                        <span className="rounded-full bg-gold-light px-2 py-0.5 text-[11px] font-semibold text-gold-dark">
                          推荐位 #{c.recommend_rank || "-"}
                        </span>
                      )}
                      {c.admin_hidden && (
                        <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] text-rose-700">已隐藏</span>
                      )}
                    </div>

                    <p className="mt-1 line-clamp-1 text-sm text-muted-foreground">
                      {c.headline || "未填写一句话介绍"}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {[c.location_city, c.location_country].filter(Boolean).join(" · ") || "未填写现居地"}
                      {" · "}
                      评分 {c.rating_avg != null ? `${c.rating_avg}（${c.review_count ?? 0}）` : "暂无"}
                      {" · "}
                      完成 {c.sessions_count} 次会话
                    </p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {c.topic_tags.slice(0, 5).map((tag) => (
                        <span key={tag} className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <Link
                      href={`/coaches/${c.id}`}
                      className="rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground hover:border-brand hover:text-brand"
                    >
                      查看主页
                    </Link>
                    <button
                      disabled={isBusy}
                      onClick={() => void act(c.id, c.recommended ? "unrecommend" : "recommend")}
                      className={`rounded-full px-3 py-1.5 text-xs font-medium disabled:opacity-50 ${
                        c.recommended
                          ? "border border-gold-dark/30 bg-gold-light text-gold-dark hover:bg-gold-light/70"
                          : "border border-brand-border text-brand hover:bg-brand-light"
                      }`}
                    >
                      {busy === `${c.id}:${c.recommended ? "unrecommend" : "recommend"}`
                        ? ACTION_LABEL[c.recommended ? "unrecommend" : "recommend"]
                        : c.recommended
                          ? "取消推荐"
                          : "加入推荐"}
                    </button>
                    {c.recommended && (
                      <>
                        <button
                          disabled={isBusy}
                          onClick={() => void act(c.id, "move_up")}
                          title="推荐位上移"
                          className="rounded-full border border-border px-2.5 py-1.5 text-xs text-muted-foreground hover:border-brand hover:text-brand disabled:opacity-50"
                        >
                          {busy === `${c.id}:move_up` ? "…" : "↑ 上移"}
                        </button>
                        <button
                          disabled={isBusy}
                          onClick={() => void act(c.id, "move_down")}
                          title="推荐位下移"
                          className="rounded-full border border-border px-2.5 py-1.5 text-xs text-muted-foreground hover:border-brand hover:text-brand disabled:opacity-50"
                        >
                          {busy === `${c.id}:move_down` ? "…" : "↓ 下移"}
                        </button>
                      </>
                    )}
                    <button
                      disabled={isBusy}
                      onClick={() => void act(c.id, c.admin_hidden ? "show" : "hide")}
                      className={`rounded-full px-3 py-1.5 text-xs font-medium disabled:opacity-50 ${
                        c.admin_hidden
                          ? "bg-brand text-white hover:bg-brand-hover"
                          : "border border-rose-200 text-rose-600 hover:bg-rose-50"
                      }`}
                    >
                      {busy === `${c.id}:${c.admin_hidden ? "show" : "hide"}`
                        ? ACTION_LABEL[c.admin_hidden ? "show" : "hide"]
                        : c.admin_hidden
                          ? "取消隐藏"
                          : "隐藏"}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </main>
    </div>
  );
}
