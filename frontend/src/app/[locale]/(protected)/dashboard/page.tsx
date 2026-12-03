"use client";

import { useEffect, useState, useRef, useCallback } from "react";
import { useTranslations, useLocale } from "next-intl";
import { Link } from "@/i18n/routing";
import { useAuth } from "@/lib/auth";
import { authHeaders } from "@/lib/firebase";

interface Resume {
  id: string;
  file_name: string;
  file_path: string;
  file_size: number | null;
  file_type: string | null;
  source: string;
  is_primary: boolean;
  created_at: string;
  full_text_length: number;
}

interface OptimizeSessionLite {
  id: string;
  resumeFileName: string;
  strategy: string;
  strictLayout: boolean;
  jdPreview: string;
  updatedAt: string;
}

const APPLICATION_STATUS_TEXT: Record<string, string> = {
  draft: "草稿未提交",
  submitted: "等待审核",
  under_review: "审核中",
  needs_info: "待补充材料",
  approved: "已通过",
  rejected: "未通过",
  withdrawn: "已撤回",
};

export default function DashboardPage() {
  const t = useTranslations("dashboard");
  const locale = useLocale();
  const { user, profile, signOut, refreshProfile } = useAuth();
  const [resumes, setResumes] = useState<Resume[]>([]);
  const [sessions, setSessions] = useState<OptimizeSessionLite[]>([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [isAdmin, setIsAdmin] = useState(false);
  const [canBootstrap, setCanBootstrap] = useState(false);
  // 身份申请状态：Peer 用户也能在个人中心直接看到申请进度
  const [application, setApplication] = useState<{ status: string; role: "peer" | "coach" | null } | null>(null);
  const [roleActive, setRoleActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadResumes = useCallback(async () => {
    try {
      const headers = await authHeaders();
      const res = await fetch("/api/resume", { headers });
      if (res.ok) {
        const d = await res.json();
        if (Array.isArray(d.resumes)) setResumes(d.resumes);
      }
    } catch { /* ignore */ }
  }, []);

  const loadSessions = useCallback(async () => {
    try {
      const headers = await authHeaders();
      const res = await fetch("/api/resume-optimize/session", { headers });
      if (res.ok) {
        const d = await res.json();
        if (Array.isArray(d.sessions)) setSessions(d.sessions);
      }
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    loadResumes();
    loadSessions();
    refreshProfile();
    void (async () => {
      try {
        const res = await fetch("/api/me", { headers: await authHeaders() });
        if (res.ok) {
          const d = await res.json();
          setIsAdmin(!!d.isAdmin);
          setCanBootstrap(!!d.bootstrapEligible);
          setRoleActive(!!d.role && d.role !== "none" && d.roleStatus === "active");
          if (d.applicationStatus && d.applicationStatus !== "withdrawn") {
            setApplication({
              status: d.applicationStatus,
              role: d.requestedRole === "coach" || d.requestedRole === "peer" ? d.requestedRole : null,
            });
          } else {
            setApplication(null);
          }
        }
      } catch { /* ignore */ }
    })();
  }, [loadResumes, loadSessions, refreshProfile]);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    if (resumes.length >= 3) {
      setError(t("resumes.limit"));
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    const file = files[0];
    setError("");
    setSuccess("");
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("source", "upload");

      // FormData 必须由浏览器自动生成 multipart boundary，不能带 Content-Type
      const headers = await authHeaders();
      delete headers["Content-Type"];
      const res = await fetch("/api/resume/upload", {
        method: "POST",
        headers,
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || t("resumes.uploadFailed"));
      } else {
        setSuccess(`${t("resumes.uploaded", { name: data.name })}${data.extractedLength ? t("resumes.parsedSuffix", { count: data.extractedLength }) : ""}`);
        await loadResumes();
      }
    } catch (err: any) {
      setError(err?.message || t("resumes.uploadError"));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleSetPrimary = async (id: string) => {
    const res = await fetch("/api/resume", {
      method: "POST",
      headers: await authHeaders(),
      body: JSON.stringify({ action: "set-primary", id }),
    });
    if (res.ok) await loadResumes();
  };

  const handleDelete = async (id: string) => {
    if (!confirm(t("resumes.deleteConfirm"))) return;
    const res = await fetch("/api/resume", {
      method: "DELETE",
      headers: await authHeaders(),
      body: JSON.stringify({ id }),
    });
    if (res.ok) {
      await loadResumes();
      setSuccess(t("resumes.deleted"));
    }
  };

  const displayName =
    profile?.name || user?.displayName || user?.email?.split("@")[0] || "";

  return (
    <div className="min-h-screen bg-muted">
      <main className="mx-auto max-w-4xl px-6 py-8">
        <header className="mb-8">
          <h1 className="text-2xl font-semibold tracking-tight text-brand">{t("header.title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("header.description")}
          </p>
        </header>

        {/* 身份申请进度：Peer / Coach 申请人都在这里直接找到入口 */}
        {application && (
          <Link
            href="/become-coach"
            className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-brand bg-gradient-to-r from-brand-light to-sage p-5 transition-all hover:shadow-md"
          >
            <div>
              <h2 className="text-sm font-semibold text-brand">
                我的 {application.role ? (application.role === "coach" ? "Coach" : "Peer") : ""} 申请 ·{" "}
                {APPLICATION_STATUS_TEXT[application.status] ?? "处理中"}
              </h2>
              <p className="mt-1 text-xs text-muted-foreground">
                查看审核进度、补充材料或撤回申请
              </p>
            </div>
            <span className="shrink-0 rounded-full bg-brand px-4 py-2 text-xs font-medium text-white">
              查看申请进度 →
            </span>
          </Link>
        )}

        {/* 账号信息 */}
        <section className="mb-6 rounded-2xl border border-border bg-white p-6">
          <h2 className="mb-4 text-sm font-medium text-foreground">{t("account.title")}</h2>
          <div className="grid grid-cols-2 gap-4 text-sm">
            <InfoRow label={t("account.name")} value={displayName} />
            <InfoRow label={t("account.email")} value={user?.email || ""} />
            <InfoRow label={t("account.currentRole")} value={profile?.current_role || t("account.notFilled")} />
            <InfoRow label={t("account.targetRole")} value={profile?.target_role || t("account.exploring")} />
          </div>
        </section>

        {(isAdmin || canBootstrap) && (
          <Link
            href="/admin/verifications"
            className="mb-6 flex items-center justify-between rounded-2xl border border-amber-200 bg-amber-50 p-5 transition-all hover:shadow-md"
          >
            <div>
              <h2 className="text-sm font-semibold text-amber-800">
                {isAdmin ? "🛡️ 教练入驻审核后台" : "🛡️ 启用管理员权限"}
              </h2>
              <p className="mt-1 text-xs text-amber-700">
                {isAdmin
                  ? "审核新教练提交的学历/工作证明材料：先看 AI 初审结论，再做人工通过或驳回"
                  : "你位于首个管理员白名单，点此完成启用后即可审核教练入驻与管理合伙人"}
              </p>
            </div>
            <span className="rounded-full bg-amber-600 px-4 py-2 text-xs font-medium text-white">
              {isAdmin ? "进入审核 →" : "立即启用 →"}
            </span>
          </Link>
        )}

        {/* 简历 JD 定向优化工作台 */}
        <Link
          href="/resume-optimize"
          className="mb-6 flex items-center justify-between rounded-2xl border border-brand bg-gradient-to-r from-brand-light to-sage p-6 transition-all hover:shadow-lg"
        >
          <div>
            <h2 className="text-base font-semibold text-brand">简历 JD 定向优化工作台</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              上传简历与目标 JD，AI 先输出匹配分析报告，再基于报告定向改写简历，保留原始排版
            </p>
          </div>
          <span className="rounded-full bg-brand px-4 py-2 text-sm font-medium text-white">
            新建优化 →
          </span>
        </Link>

        {/* 优化简历版本库 */}
        <section className="mb-6 rounded-2xl border border-border bg-white p-6">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-medium text-foreground">📂 优化简历版本库</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                每次针对不同岗位 JD 优化后保存的版本，可继续调整、重生成或导出
              </p>
            </div>
            <Link
              href="/resume-optimize"
              className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-brand hover:border-brand hover:bg-brand-light/30"
            >
              + 新的优化
            </Link>
          </div>

          {sessions.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-muted/50 p-6 text-center">
              <div className="mb-2 text-2xl">🎯</div>
              <p className="text-sm text-muted-foreground">
                还没有针对 JD 优化过简历。<Link href="/resume-optimize" className="text-brand underline">去创建第一个版本</Link>
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {sessions.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between gap-4 rounded-xl border border-border bg-muted/30 px-4 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium text-foreground">
                        🎯 {s.strategy || "JD 定向优化"}
                      </span>
                      {s.strictLayout && (
                        <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                          严格排版
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      📄 {s.resumeFileName} · {new Date(s.updatedAt).toLocaleDateString(locale === "zh" ? "zh-CN" : "en-US")}
                    </p>
                    {s.jdPreview && (
                      <p className="mt-1 truncate text-[11px] text-muted-foreground/80 line-clamp-1">
                        JD: {s.jdPreview}
                      </p>
                    )}
                  </div>
                  <Link
                    href={`/resume-optimize?sessionId=${s.id}`}
                    className="shrink-0 rounded-lg bg-brand px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-hover"
                  >
                    继续优化 →
                  </Link>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 真人教练市场 */}
        <section className="mb-6 rounded-2xl border border-border bg-white p-6">
          <h2 className="mb-1 text-sm font-medium text-foreground">{t("coachMarket.title")}</h2>
          <p className="mb-4 text-xs text-muted-foreground">
            {t("coachMarket.description")}
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Link href="/coaches" className="rounded-xl border border-border p-4 transition-colors hover:border-brand hover:bg-brand-light/30">
              <p className="text-sm font-medium text-brand">{t("coachMarket.findCoach")}</p>
              <p className="mt-1 text-xs text-muted-foreground">{t("coachMarket.findCoachHint")}</p>
            </Link>
            <Link href="/my-bookings" className="rounded-xl border border-border p-4 transition-colors hover:border-brand hover:bg-brand-light/30">
              <p className="text-sm font-medium text-brand">{t("coachMarket.myBookings")}</p>
              <p className="mt-1 text-xs text-muted-foreground">{t("coachMarket.myBookingsHint")}</p>
            </Link>
            <Link
              href={roleActive ? "/coach/manage" : "/become-coach"}
              className="rounded-xl border border-border p-4 transition-colors hover:border-brand hover:bg-brand-light/30"
            >
              <p className="text-sm font-medium text-brand">
                {roleActive ? t("coachMarket.coachCenter") : t("coachMarket.applyTitle")}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {roleActive ? t("coachMarket.coachCenterHint") : t("coachMarket.applyHint")}
              </p>
            </Link>
            {(isAdmin || canBootstrap) && (
              <Link href="/admin/verifications" className="rounded-xl border border-border p-4 transition-colors hover:border-brand hover:bg-brand-light/30">
                <p className="text-sm font-medium text-brand">
                  {isAdmin ? t("coachMarket.adminReview") : "启用管理员权限"}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {isAdmin ? t("coachMarket.adminReviewHint") : "你位于首个管理员白名单，点此完成启用"}
                </p>
              </Link>
            )}
          </div>
        </section>

        {/* 简历管理 */}
        <section className="rounded-2xl border border-border bg-white p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-medium text-foreground">
              {t("resumes.title")} <span className="text-xs text-muted-foreground">{t("resumes.count", { count: resumes.length })}</span>
            </h2>
            <label
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-brand-hover ${
                resumes.length >= 3 || uploading ? "cursor-not-allowed opacity-50" : ""
              }`}
            >
              {uploading ? t("resumes.uploading") : t("resumes.upload")}
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.docx,.doc,.txt"
                onChange={handleUpload}
                className="hidden"
                disabled={uploading || resumes.length >= 3}
              />
            </label>
          </div>

          {error && (
            <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
              {error}
            </div>
          )}
          {success && (
            <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
              {success}
            </div>
          )}

          {resumes.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-muted/50 p-8 text-center">
              <div className="mb-2 text-3xl">📄</div>
              <p className="text-sm text-muted-foreground">
                {t("resumes.empty")}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {resumes.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between rounded-xl border border-border bg-muted/30 px-4 py-3"
                >
                  <div className="flex items-center gap-3">
                    <span className="text-lg">📄</span>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-foreground">
                          {r.file_name}
                        </span>
                        {r.is_primary && (
                          <span className="rounded-full bg-brand px-2 py-0.5 text-[10px] font-medium text-white">
                            {t("resumes.primary")}
                          </span>
                        )}
                        {r.source === "diagnosis" && (
                          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                            {t("resumes.fromJourney")}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        {r.full_text_length > 0
                          ? t("resumes.parsed", { count: Math.round(r.full_text_length / 1000 * 10) / 10 })
                          : t("resumes.parseFailed")}
                        {" · "}
                        {new Date(r.created_at).toLocaleDateString(locale === "zh" ? "zh-CN" : "en-US")}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {!r.is_primary && (
                      <button
                        onClick={() => handleSetPrimary(r.id)}
                        className="rounded-md px-2.5 py-1 text-xs text-muted-foreground hover:bg-brand-light hover:text-brand"
                      >
                        {t("resumes.setPrimary")}
                      </button>
                    )}
                    <button
                      onClick={() => handleDelete(r.id)}
                      className="rounded-md px-2.5 py-1 text-xs text-rose-600 hover:bg-rose-50"
                    >
                      {t("resumes.delete")}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  const t = useTranslations("dashboard");
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="break-words text-sm text-foreground">{value || t("account.notFilled")}</span>
    </div>
  );
}
