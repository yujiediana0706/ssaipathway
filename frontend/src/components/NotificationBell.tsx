"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "@/i18n/routing";
import { authHeaders } from "@/lib/firebase";

interface NotificationItem {
  id: string;
  title_zh: string;
  title_en: string;
  body_zh: string;
  body_en: string;
  link: string;
  read_at: string | null;
  created_at: string;
}

/** 右上角系统消息：审核结果、资料变更审批等官方通知 */
export default function NotificationBell() {
  const t = useTranslations("common.notifications");
  const locale = useLocale();
  const router = useRouter();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/notifications", { headers: await authHeaders(), cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      setItems(Array.isArray(data.notifications) ? data.notifications : []);
      setUnread(Number(data.unread ?? 0));
    } catch {
      /* 网络异常时保持现状 */
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 60_000);
    return () => clearInterval(timer);
  }, [load]);

  // 点击外部关闭面板
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const markAll = async () => {
    await fetch("/api/notifications", {
      method: "POST",
      headers: { ...(await authHeaders()), "Content-Type": "application/json" },
      body: JSON.stringify({ all: true }),
    });
    await load();
  };

  const openItem = async (item: NotificationItem) => {
    try {
      if (!item.read_at) {
        await fetch("/api/notifications", {
          method: "POST",
          headers: { ...(await authHeaders()), "Content-Type": "application/json" },
          body: JSON.stringify({ id: item.id }),
        });
      }
    } catch {
      /* 标记失败不阻塞跳转 */
    }
    setOpen(false);
    setUnread((n) => Math.max(0, n - (item.read_at ? 0 : 1)));
    router.push(item.link || "/coach");
  };

  const fmt = (iso: string) => {
    if (!iso) return "";
    return new Date(iso).toLocaleString(locale === "en" ? "en-US" : "zh-CN", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  return (
    <div className="relative" ref={boxRef}>
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          if (!open) void load();
        }}
        aria-label={t("title")}
        aria-expanded={open}
        className="relative flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-brand-light hover:text-brand"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} className="h-[18px] w-[18px]" aria-hidden>
          <path d="M18 8a6 6 0 1 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10.5 21a2 2 0 0 0 3 0" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-semibold leading-none text-white">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-11 z-[60] w-[330px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-border bg-white shadow-[0_12px_40px_rgba(15,23,42,0.16)]">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <p className="text-sm font-semibold text-foreground">{t("title")}</p>
            {unread > 0 && (
              <button type="button" onClick={() => void markAll()} className="text-[11px] text-brand hover:underline">
                {t("markAll")}
              </button>
            )}
          </div>
          <div className="max-h-[360px] overflow-y-auto overscroll-contain">
            {items.length === 0 ? (
              <p className="px-4 py-10 text-center text-xs text-muted-foreground">{t("empty")}</p>
            ) : (
              items.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => void openItem(n)}
                  className={`block w-full border-b border-border/60 px-4 py-3 text-left transition-colors last:border-0 hover:bg-brand-light/40 ${
                    n.read_at ? "" : "bg-brand-light/20"
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${n.read_at ? "bg-transparent" : "bg-rose-500"}`} />
                    <div className="min-w-0">
                      <p className={`truncate text-[13px] ${n.read_at ? "text-foreground/80" : "font-semibold text-foreground"}`}>
                        {locale === "en" ? n.title_en || n.title_zh : n.title_zh || n.title_en}
                      </p>
                      <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-relaxed text-muted-foreground">
                        {locale === "en" ? n.body_en || n.body_zh : n.body_zh || n.body_en}
                      </p>
                      <p className="mt-1 text-[10.5px] text-muted-foreground/70">{fmt(n.created_at)}</p>
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
