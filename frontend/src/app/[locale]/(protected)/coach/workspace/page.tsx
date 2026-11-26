"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations, useLocale } from "next-intl";
import { Link } from "@/i18n/routing";
import { authHeaders } from "@/lib/firebase";
import type { BookingWithRelations, MarketplaceCoach } from "@/lib/marketplaceFirestore";

interface Earnings {
  total: number;
  sessions: number;
}

interface MyRoleStateLite {
  role: "none" | "peer" | "coach" | "admin";
  roleStatus: "none" | "active" | "suspended";
  application: { status: string; requested_role: "peer" | "coach" } | null;
}

/**
 * 教练工作台：面向已开通 peer / coach 身份的教练，
 * 与学员的「转型工作台」（/coach）在措辞和内容上明确区分。
 */
export default function CoachWorkspacePage() {
  const t = useTranslations("coachManage");
  const locale = useLocale();
  const [coach, setCoach] = useState<MarketplaceCoach | null>(null);
  const [bookings, setBookings] = useState<BookingWithRelations[]>([]);
  const [earnings, setEarnings] = useState<Earnings>({ total: 0, sessions: 0 });
  const [roleState, setRoleState] = useState<MyRoleStateLite | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const [profileRes, bookingsRes, roleRes] = await Promise.all([
        fetch("/api/coach/profile", { headers: await authHeaders(), cache: "no-store" }),
        fetch("/api/coach/bookings?scope=coach", { headers: await authHeaders(), cache: "no-store" }),
        fetch("/api/roles/application", { headers: await authHeaders(), cache: "no-store" }),
      ]);
      const profile = profileRes.ok ? await profileRes.json() : {};
      const bookingData = bookingsRes.ok ? await bookingsRes.json() : {};
      const role = roleRes.ok ? await roleRes.json() : null;
      setCoach((profile.coach ?? null) as MarketplaceCoach | null);
      setBookings((bookingData.bookings ?? []) as BookingWithRelations[]);
      setEarnings((bookingData.earnings ?? { total: 0, sessions: 0 }) as Earnings);
      setRoleState(role);
    } catch {
      setError(t("workspace.loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const pending = useMemo(
    () =>
      bookings.filter((b) =>
        b.source === "concierge" ? b.status === "pending_wechat" : b.status === "held",
      ),
    [bookings],
  );

  const upcoming = useMemo(() => {
    const now = Date.now();
    return bookings
      .filter((b) => b.status === "confirmed" && b.slot?.start_at && new Date(b.slot.start_at).getTime() >= now)
      .sort((a, b) => String(a.slot?.start_at).localeCompare(String(b.slot?.start_at)))
      .slice(0, 5);
  }, [bookings]);

  const isActive = roleState?.roleStatus === "active" && (roleState?.role === "coach" || roleState?.role === "peer");

  const fmt = (iso?: string | null) => {
    if (!iso) return t("workspace.timeTbd");
    return new Date(iso).toLocaleString(locale === "en" ? "en-US" : "zh-CN", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  const appStatus = roleState?.application?.status;
  const statusText = !roleState
    ? t("workspace.statusUnknown")
    : isActive
      ? t("workspace.statusActive", {
          role: roleState.role === "coach" ? "Coach" : "Peer",
        })
      : appStatus
        ? t(`workspace.appStatus.${appStatus}`)
        : t("workspace.statusNone");

  if (loading) {
    return (
      <div className="min-h-screen bg-muted">
        <div className="py-24 text-center text-sm text-muted-foreground">{t("loading")}</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-muted">
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight text-brand">{t("workspace.title")}</h1>
            <p className="mt-1.5 text-sm text-muted-foreground">{t("workspace.subtitle")}</p>
          </div>
          <Link
            href="/coach/manage"
            className="rounded-full bg-brand px-4 py-2 text-xs font-medium text-white hover:bg-brand-hover"
          >
            {t("workspace.openManage")}
          </Link>
        </div>

        {error && (
          <p className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>
        )}

        {!isActive && (
          <section className="mt-5 rounded-2xl border border-amber-200 bg-amber-50 p-5">
            <p className="text-sm font-semibold text-amber-900">{t("workspace.notActiveTitle")}</p>
            <p className="mt-1.5 text-sm leading-relaxed text-amber-800">{t("workspace.notActiveDesc")}</p>
            <Link
              href="/become-coach"
              className="mt-3 inline-block rounded-full bg-brand px-4 py-2 text-xs font-medium text-white hover:bg-brand-hover"
            >
              {t("workspace.notActiveCta")}
            </Link>
          </section>
        )}

        {/* 数据概览 */}
        <section className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label={t("workspace.stats.pending")} value={String(pending.length)} accent={pending.length > 0} />
          <Stat label={t("workspace.stats.upcoming")} value={String(upcoming.length)} />
          <Stat label={t("workspace.stats.earnings")} value={`¥${earnings.total}`} />
          <Stat
            label={t("workspace.stats.profile")}
            value={coach?.verified ? t("workspace.stats.profileVerified") : t("workspace.stats.profilePending")}
            small
          />
        </section>

        <div className="mt-5 grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
          {/* 收到的请求 */}
          <section className="rounded-2xl border border-border bg-white p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground">{t("workspace.requests.title")}</h2>
              <Link href="/coach/manage?tab=bookings" className="text-xs text-brand hover:underline">
                {t("workspace.viewAll")}
              </Link>
            </div>
            {pending.length === 0 ? (
              <p className="mt-4 rounded-xl border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
                {t("workspace.requests.empty")}
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-border">
                {pending.slice(0, 5).map((b) => (
                  <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">
                        {b.coachee_name || t("bookings.student")}
                        {b.source === "concierge" && (
                          <span className="ml-2 rounded-full bg-brand-light px-2 py-0.5 text-[10px] font-medium text-brand">
                            {t("workspace.requests.concierge")}
                          </span>
                        )}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {b.question || b.expected_time || fmt(b.slot?.start_at)}
                      </p>
                    </div>
                    <Link
                      href="/coach/manage?tab=bookings"
                      className="shrink-0 rounded-full border border-brand px-3 py-1 text-[11px] font-medium text-brand hover:bg-brand-light"
                    >
                      {t("workspace.requests.handle")}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* 即将开始 */}
          <section className="rounded-2xl border border-border bg-white p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground">{t("workspace.upcoming.title")}</h2>
              <Link href="/coach/manage?tab=bookings" className="text-xs text-brand hover:underline">
                {t("workspace.viewAll")}
              </Link>
            </div>
            {upcoming.length === 0 ? (
              <p className="mt-4 rounded-xl border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
                {t("workspace.upcoming.empty")}
              </p>
            ) : (
              <ul className="mt-3 space-y-2.5">
                {upcoming.map((b) => (
                  <li key={b.id} className="rounded-xl bg-muted/60 px-3 py-2.5">
                    <p className="text-sm font-medium text-foreground">{b.coachee_name || t("bookings.student")}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{fmt(b.slot?.start_at)}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {/* 审核状态 + 快捷入口 */}
        <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
          <section className="rounded-2xl border border-border bg-white p-5">
            <h2 className="text-sm font-semibold text-foreground">{t("workspace.review.title")}</h2>
            <p className="mt-2 text-sm text-muted-foreground">{statusText}</p>
            <Link href="/become-coach" className="mt-3 inline-block text-xs text-brand hover:underline">
              {t("workspace.review.link")}
            </Link>
          </section>

          <section className="rounded-2xl border border-border bg-white p-5">
            <h2 className="text-sm font-semibold text-foreground">{t("workspace.quick.title")}</h2>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <QuickLink href="/coach/profile" label={t("workspace.quick.profile")} />
              <QuickLink href="/coach/manage?tab=slots" label={t("workspace.quick.slots")} />
              <QuickLink href="/coach/manage?tab=earnings" label={t("workspace.quick.earnings")} />
              <QuickLink href="/coach/manage?tab=verify" label={t("workspace.quick.verify")} />
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}

function Stat({ label, value, accent, small }: { label: string; value: string; accent?: boolean; small?: boolean }) {
  return (
    <div className="rounded-2xl border border-border bg-white p-4">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p
        className={`mt-1.5 font-semibold ${small ? "text-sm" : "text-2xl"} ${
          accent ? "text-rose-600" : "text-brand"
        }`}
      >
        {value}
      </p>
    </div>
  );
}

function QuickLink({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      className="flex min-h-10 items-center justify-center rounded-xl border border-border px-3 py-2 text-center text-xs text-muted-foreground transition-colors hover:border-brand hover:text-brand"
    >
      {label}
    </Link>
  );
}
