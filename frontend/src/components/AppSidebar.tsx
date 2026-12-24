"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Link, usePathname } from "@/i18n/routing";
import { useTranslations } from "next-intl";
import { authHeaders } from "@/lib/firebase";
import { useAuth } from "@/lib/auth";

type Item = { href: string; label: string; icon: React.ReactNode };

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className="h-[18px] w-[18px]" aria-hidden="true">
      <path d={d} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function AppSidebar({ fixed = false }: { fixed?: boolean }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const currentQuery = searchParams?.toString() ?? "";
  const { user } = useAuth();
  const t = useTranslations("common");
  const [isAdmin, setIsAdmin] = useState(false);
  const [canBootstrap, setCanBootstrap] = useState(false);
  const [isCoach, setIsCoach] = useState(false);
  const [isPeer, setIsPeer] = useState(false);
  // 申请状态：用于把「成为教练」换成人人都看得懂的「我的申请 · 审核中」
  const [applicationStatus, setApplicationStatus] = useState<string | null>(null);
  const [requestedRole, setRequestedRole] = useState<"peer" | "coach" | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  // 提交/撤回申请后立刻刷新侧栏状态，无需整页刷新
  useEffect(() => {
    const onUpdated = () => setRefreshKey((n) => n + 1);
    window.addEventListener("role-application-updated", onUpdated);
    return () => window.removeEventListener("role-application-updated", onUpdated);
  }, []);

  useEffect(() => {
    if (!user) return;
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    // 首次 /api/me 可能因客户端 token 还没刷新出来而 401；
    // 失败后按退避重试，避免管理员入口因为一次早到的 401 而永久消失。
    const delays = [0, 1000, 2000, 4000, 8000];
    const run = async (i: number) => {
      try {
        const res = await fetch("/api/me", { headers: await authHeaders() });
        if (!active) return;
        if (res.ok) {
          const data = await res.json();
          setIsAdmin(!!data.isAdmin);
          // 首个管理员白名单内且尚未 claim：也展示管理入口，点进去完成启用
          setCanBootstrap(!!data.bootstrapEligible);
          setIsCoach(!!data.isCoach);
          setIsPeer(!!data.isPeer);
          setApplicationStatus(data.applicationStatus ?? null);
          setRequestedRole(data.requestedRole === "coach" || data.requestedRole === "peer" ? data.requestedRole : null);
          return;
        }
      } catch {
        /* 网络异常继续重试 */
      }
      if (active && i + 1 < delays.length) {
        retryTimer = setTimeout(() => void run(i + 1), delays[i + 1]);
      }
    };
    void run(0);
    return () => {
      active = false;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [user, refreshKey]);

  const APPLY_STATUS_SHORT: Record<string, string> = {
    draft: "草稿未提交",
    submitted: "等待审核",
    under_review: "审核中",
    needs_info: "待补充材料",
    approved: "已通过",
    rejected: "未通过",
  };
  const hasApplication = !!applicationStatus && applicationStatus !== "withdrawn";
  const roleWord = requestedRole === "coach" ? "Coach" : requestedRole === "peer" ? "Peer" : "";
  const applyLabel = hasApplication
    ? `我的${roleWord ? ` ${roleWord} ` : ""}申请 · ${APPLY_STATUS_SHORT[applicationStatus!] ?? "处理中"}`
    : "申请成为 Peer / Coach";

  const groups: { title: string; items: Item[] }[] = [
    // 有申请记录时，把「我的申请」单独置顶：Peer 不需要理解「成为教练」这一入口
    ...(hasApplication
      ? [
          {
            title: "身份申请",
            items: [
              {
                href: "/become-coach",
                label: applyLabel,
                icon: <Icon d="M8 4h8l3 3v13H5V4h3ZM8 9h8M8 13h5" />,
              },
            ],
          },
        ]
      : []),
    {
      title: "成长",
      items: [
        {
          href: "/coach",
          label: t("nav.coachCenter"),
          icon: <Icon d="M4 17V9m5 8V5m5 12v-6m5 6V8" />,
        },
        {
          href: "/resume-optimize",
          label: "简历优化",
          icon: <Icon d="M7 4h7l4 4v12H7zM14 4v4h4M9.5 13h5M9.5 16h3" />,
        },
        {
          href: "/reports",
          label: "历史诊断",
          icon: <Icon d="M4 5h16v14H4zM8 9h8M8 13h5M8 16h3" />,
        },
      ],
    },
    {
      title: "连接",
      items: [
        {
          href: "/coaches",
          label: t("nav.coaches"),
          icon: <Icon d="M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20m4.5-9a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM20 20v-1.5a3.5 3.5 0 0 0-2.6-3.4M15.5 4.2a3.5 3.5 0 0 1 0 6.6" />,
        },
        {
          href: "/my-bookings",
          label: t("nav.myBookings"),
          icon: <Icon d="M5 7h14v13H5zM8 4v4m8-4v4M5 11h14" />,
        },
        ...(!hasApplication
          ? [
              {
                href: "/become-coach",
                label: applyLabel,
                icon: <Icon d="M12 4l2.4 4.9 5.4.8-3.9 3.8.9 5.4-4.8-2.5-4.8 2.5.9-5.4L4.2 9.7l5.4-.8z" />,
              },
            ]
          : []),
        ...(isCoach && !isAdmin
          ? [
              {
                href: "/leads",
                label: "线索跟进",
                icon: <Icon d="M4 6h16v5H4zM4 15h10v5H4zM17.5 15.5l2.5 2.5" />,
              },
            ]
          : []),
      ],
    },
    // 教练专区：只有已开通 peer / coach 身份的人可见，措辞与学员工作台明确区分
    ...(isCoach || isPeer
      ? [
          {
            title: t("nav.coachZone"),
            items: [
              {
                href: "/coach/workspace",
                label: t("nav.coachWorkspace"),
                icon: <Icon d="M4 5h16v14H4zM8 9h8M8 13h5M8 16h3" />,
              },
              {
                href: "/coach/profile",
                label: t("nav.coachProfile"),
                icon: <Icon d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0M16.5 6.5l3 3M19.5 6.5l-3 3" />,
              },
              {
                href: "/coach/manage?tab=slots",
                label: t("nav.coachSlots"),
                icon: <Icon d="M5 7h14v13H5zM8 4v4m8-4v4M5 11h14" />,
              },
              {
                href: "/coach/manage?tab=earnings",
                label: t("nav.coachEarnings"),
                icon: <Icon d="M4 18V7m5 11V4m5 14v-7m5 7V9" />,
              },
            ],
          },
        ]
      : []),
    ...(isAdmin || canBootstrap
      ? [
          {
            title: "管理",
            items: [
              {
                href: "/admin/verifications",
                label: t("nav.admin"),
                icon: <Icon d="M12 3l7 3v6c0 4.2-2.9 7.6-7 9-4.1-1.4-7-4.8-7-9V6l7-3Zm-2.5 9 2 2 4-4" />,
              },
              // 以下为已生效管理员专属；仅引导中的用户点入后只会看到“启用首个管理员”
              ...(isAdmin
                ? [
                    {
                      href: "/admin/coaches",
                      label: "教练管理",
                      icon: <Icon d="M4 20v-1.5A3.5 3.5 0 0 1 7.5 15h4A3.5 3.5 0 0 1 15 18.5V20M9.5 12a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM17 11h4M19 9v4" />,
                    },
                    {
                      href: "/admin/invites",
                      label: t("nav.invites"),
                      icon: <Icon d="M4 8h16v10H4zM8 8V6a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M12 12v3" />,
                    },
                    {
                      href: "/admin/coachee-qr",
                      label: "学员二维码",
                      icon: <Icon d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2v2h-2zM14 18h2v2h-2zM18 18h2v2h-2z" />,
                    },
                    {
                      href: "/leads",
                      label: "线索跟进",
                      icon: <Icon d="M4 6h16v5H4zM4 15h10v5H4zM17.5 15.5l2.5 2.5" />,
                    },
                    {
                      href: "/admin/funnel",
                      label: "漏斗数据",
                      icon: <Icon d="M4 5h16l-6 7v6l-4 2v-8z" />,
                    },
                  ]
                : []),
            ],
          },
        ]
      : []),
  ];

  return (
    <>
      {/* 桌面：左侧竖排 */}
      <aside className={`sticky top-[72px] hidden w-56 shrink-0 flex-col self-start lg:ml-6 lg:flex xl:ml-10 ${fixed ? "lg:h-full" : ""}`}>
        <nav className={`flex max-h-[calc(100vh-88px)] flex-col gap-6 overflow-y-auto overscroll-contain rounded-2xl border border-border bg-white p-3 shadow-[0_1px_3px_rgba(15,23,42,0.04)] ${fixed ? "lg:max-h-full" : ""}`}>
          {groups.map((group) => (
            <div key={group.title}>
              <p className="mb-1.5 px-3 text-[11px] font-medium uppercase tracking-wider text-muted-foreground/70">
                {group.title}
              </p>
              <div className="flex flex-col gap-0.5">
                {group.items.map((item) => {
                  const [hrefPath, hrefQuery = ""] = item.href.split("?");
                  // 精确匹配：/coach 只高亮自身；带 query 的入口按参数区分（slots / earnings）
                  const pathMatch =
                    hrefPath === "/coach"
                      ? pathname === "/coach"
                      : pathname === hrefPath || pathname?.startsWith(`${hrefPath}/`);
                  const queryMatch = hrefQuery
                    ? [...new URLSearchParams(hrefQuery).entries()].every(
                        ([k, v]) => new URLSearchParams(currentQuery).get(k) === v,
                      )
                    : true;
                  const active = pathMatch && queryMatch;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={`relative flex min-h-10 items-center gap-2.5 rounded-xl px-3 py-2 text-sm transition-colors ${
                        active
                          ? "bg-brand-light font-medium text-brand"
                          : "text-muted-foreground hover:bg-muted hover:text-foreground"
                      }`}
                    >
                      {active && (
                        <span className="absolute left-0 top-1/2 h-4 w-[2px] -translate-y-1/2 rounded-full bg-gold-dark" />
                      )}
                      <span className={active ? "text-brand" : "text-muted-foreground"}>{item.icon}</span>
                      <span className="truncate">{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
      </aside>

      {/* 移动端：横向滚动 */}
      <div className="sticky top-14 z-30 flex w-full min-w-0 gap-2 overflow-x-auto border-b border-border bg-background/90 px-4 py-2 backdrop-blur lg:hidden">
        {groups.flatMap((g) => g.items).map((item) => {
          const [hrefPath, hrefQuery = ""] = item.href.split("?");
          const pathMatch =
            hrefPath === "/coach"
              ? pathname === "/coach"
              : pathname === hrefPath || pathname?.startsWith(`${hrefPath}/`);
          const queryMatch = hrefQuery
            ? [...new URLSearchParams(hrefQuery).entries()].every(
                ([k, v]) => new URLSearchParams(currentQuery).get(k) === v,
              )
            : true;
          const active = pathMatch && queryMatch;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`inline-flex min-h-10 shrink-0 items-center rounded-full px-3.5 py-2 text-xs font-medium transition-colors ${
                active ? "bg-brand text-white" : "bg-muted text-muted-foreground"
              }`}
            >
              {item.label}
            </Link>
          );
        })}
      </div>
    </>
  );
}
