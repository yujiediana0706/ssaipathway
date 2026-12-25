"use client";

import { Suspense, useEffect, useState, useCallback } from "react";
import { useSearchParams } from "next/navigation";
import { Link } from "@/i18n/routing";
import AppShell from "@/components/AppShell";
import { Button } from "@/components/ui/Button";
import { useTranslations, useLocale } from "next-intl";
import { storeReport, syncReportToSupabase } from "@/lib/reportStore";
import { getStoredUser } from "@/lib/userStore";
import { useAuth } from "@/lib/auth";
import { authHeaders } from "@/lib/firebase";
import { track } from "@/lib/analyticsClient";
import { EVENTS } from "@/lib/analytics";
import AssessmentCard from "@/components/AssessmentCard";
import type { AssessmentResult } from "@/lib/assessment/types";
import { STARS, WORK_STYLES } from "@/lib/assessment/questionnaire";

type Priority = "high" | "medium" | "low";
type Feasibility = "high" | "medium" | "low";

type TranslateFn = (key: string, values?: Record<string, string | number>) => string;

interface SkillItem {
  name: string;
  description: string;
  priority: Priority;
}

interface PlanStep {
  phase: string;
  duration: string;
  title: string;
  details: string[];
}

interface Pathway {
  title: string;
  description: string;
  tags: string[];
  matchScore?: number;
}

interface RecommendedCompany {
  name: string;
  position: string;
  reason: string;
}

interface ReportData {
  matchScore?: number;
  aiReplaceRisk?: number;
  aiReplaceAnalysis?: string;
  riskPoints?: string[];
  currentAssessment: string;
  feasibility: Feasibility;
  feasibilityExplanation: string;
  skillsToAcquire: SkillItem[];
  actionPlan: PlanStep[];
  possiblePaths: Pathway[];
  resumeSummary?: string;
  choiceAnalysis?: string;
  recommendedCompanies?: RecommendedCompany[];
}

interface UserProfileInput {
  type: string;
  name: string;
  currentRole: string;
  years: string;
  skills: string;
  interests: string;
  targetRole?: string;
  personality?: string;
  coachNote?: string;
  archetype?: string;
  resume?: string;
  resumeText?: string;
  jdText?: string;
  assessment?: AssessmentResult;
  _exploreDetail?: {
    answers?: Record<string, string>;
    archetypeScores?: Record<string, number>;
    assessment?: AssessmentResult;
    openAnswer?: string;
  };
}

function parseParams(searchParams: URLSearchParams): UserProfileInput {
  // 优先读取本地完整档案（测评结果、简历全文、JD），URL 只作回退
  let exploreDetail: UserProfileInput["_exploreDetail"] = undefined;
  let storedResumePath: string | undefined = undefined;
  let storedResumeText: string | undefined = undefined;
  let storedJdText: string | undefined = undefined;
  let storedName = "";
  let storedRole = "";
  let storedYears = "";
  let storedTarget = "";
  let storedType = "";
  let storedPersonality = "";
  let storedSkills = "";
  let storedInterests = "";
  let storedCoachNote = "";
  try {
    const u = getStoredUser();
    if (u) {
      storedName = u.name || "";
      storedRole = u.currentRole || "";
      storedYears = u.years || "";
      storedTarget = u.target || "";
      storedType = u.type || "";
      storedPersonality = (u.personality as string) || "";
      storedSkills = (u.skills as string) || "";
      storedInterests = (u.interests as string) || "";
      storedCoachNote = (u.coachNote as string) || "";
      storedResumePath = (u.resumeStoragePath as string) || undefined;
      storedResumeText = (u.resumeText as string) || undefined;
      storedJdText = (u.jdText as string) || undefined;
      const detail = u.exploreDetail;
      if (detail && typeof detail === "object") {
        exploreDetail = detail as UserProfileInput["_exploreDetail"];
      }
    }
  } catch {
    /* ignore */
  }

  return {
    type: storedType || searchParams.get("type") || "A",
    name: storedName || searchParams.get("name") || "",
    currentRole: storedRole || searchParams.get("role") || "",
    years: storedYears || searchParams.get("years") || "",
    skills: storedSkills || searchParams.get("skills") || "",
    interests: storedInterests || searchParams.get("interests") || "",
    targetRole: storedTarget || searchParams.get("target") || undefined,
    personality: storedPersonality || searchParams.get("personality") || undefined,
    coachNote:
      storedCoachNote ||
      searchParams.get("note") ||
      exploreDetail?.openAnswer ||
      undefined,
    archetype: searchParams.get("archetype") || undefined,
    resume: storedResumePath || searchParams.get("resume") || undefined,
    resumeText: storedResumeText,
    jdText: storedJdText,
    assessment: exploreDetail?.assessment,
    _exploreDetail: exploreDetail,
  };
}

function buildFallbackReport(
  profile: UserProfileInput,
  t: TranslateFn,
  locale: string
): ReportData {
  const role = profile.currentRole || t("fallback.defaultRole");
  const target = profile.targetRole || t("fallback.defaultTarget");
  const skills = profile.skills || t("fallback.defaultSkills");
  const interests = profile.interests || t("fallback.defaultInterests");
  const isExploration = profile.type !== "B" || !profile.targetRole;

  const matchScore = isExploration ? undefined : (profile.type === "B" ? 72 : 65);

  const assessmentTail = isExploration
    ? t("fallback.assessmentTailExplore")
    : t("fallback.assessmentTailTarget", { target });

  const currentAssessment = profile.years
    ? t("fallback.assessmentWithYears", { role, years: profile.years, skills, interests, tail: assessmentTail })
    : t("fallback.assessmentNoYears", { role, skills, interests, tail: assessmentTail });

  const feasibility: Feasibility = matchScore === undefined ? "low" : matchScore >= 80 ? "high" : matchScore >= 65 ? "medium" : "low";

  const exploreDetail = profile._exploreDetail;
  const assessment = profile.assessment ?? exploreDetail?.assessment;
  const isEn = locale === "en";
  const L = (b: { zh: string; en: string }) => (isEn ? b.en : b.zh);
  const starLine = assessment
    ? isEn
      ? `Brightest star: ${L(STARS[assessment.brightest].name)}; star to light up: ${L(STARS[assessment.toLight].name)}; work style: ${L(WORK_STYLES[assessment.workStyle].name)}.`
      : `最亮星是「${STARS[assessment.brightest].name.zh}」，待点亮的是「${STARS[assessment.toLight].name.zh}」，职场风格偏「${WORK_STYLES[assessment.workStyle].name.zh}」。`
    : "";
  const mainDirection = assessment?.directions.find((d) => d.priority === "primary");
  const mainPathLabel = mainDirection
    ? L(mainDirection.title)
    : profile.targetRole || profile.currentRole || "";
  const choiceAnalysis = assessment
    ? isEn
      ? `${starLine} Your blocked points and interest signals point toward ${mainPathLabel}; validate it with small experiments before committing.`
      : `${starLine} 你选中的卡点和兴趣线索都指向「${mainPathLabel}」，建议先用小实验验证，再决定投入。`
    : exploreDetail?.answers
    ? t("fallback.choiceAnalysis", {
        team: exploreDetail.answers.q5_team || t("fallback.teamDefault"),
        pressure: exploreDetail.answers.q2_pressure || t("fallback.pressureDefault"),
        archetype: profile.archetype || "",
      })
    : undefined;

  const resumeSummary = profile.resume || profile.resumeText
    ? t("fallback.resumeSummary", { role })
    : undefined;

  return {
    matchScore,
    aiReplaceRisk: 55,
    aiReplaceAnalysis: t("fallback.aiAnalysis", { role }),
    riskPoints: [
      t("fallback.riskDirectSwitch", { role: profile.currentRole || t("fallback.currentRole"), target }),
      t("fallback.riskSalary"),
      t("fallback.riskNetwork"),
    ],
    currentAssessment,
    feasibility,
    feasibilityExplanation:
      feasibility === "high"
        ? t("fallback.feasibilityHigh")
        : feasibility === "medium"
        ? t("fallback.feasibilityMedium")
        : t("fallback.feasibilityLow"),
    resumeSummary,
    choiceAnalysis,
    skillsToAcquire: [
      { name: t("fallback.skillPromptName"), description: t("fallback.skillPromptDesc"), priority: "high" },
      { name: t("fallback.skillArchName"), description: t("fallback.skillArchDesc"), priority: "high" },
      { name: t("fallback.skillPythonName"), description: t("fallback.skillPythonDesc"), priority: "medium" },
      { name: t("fallback.skillSqlName"), description: t("fallback.skillSqlDesc"), priority: "medium" },
      { name: t("fallback.skillFrontendName"), description: t("fallback.skillFrontendDesc"), priority: "low" },
    ],
    actionPlan: [
      {
        phase: t("fallback.phase1"), duration: t("fallback.duration1"), title: t("fallback.phase1Title"),
        details: [t("fallback.phase1Detail1"), t("fallback.phase1Detail2"), t("fallback.phase1Detail3")],
      },
      {
        phase: t("fallback.phase2"), duration: t("fallback.duration2"), title: t("fallback.phase2Title"),
        details: [t("fallback.phase2Detail1"), t("fallback.phase2Detail2"), t("fallback.phase2Detail3")],
      },
      {
        phase: t("fallback.phase3"), duration: t("fallback.duration3"), title: t("fallback.phase3Title"),
        details: [t("fallback.phase3Detail1"), t("fallback.phase3Detail2"), t("fallback.phase3Detail3")],
      },
      {
        phase: t("fallback.phase4"), duration: t("fallback.duration4"), title: t("fallback.phase4Title"),
        details: [t("fallback.phase4Detail1"), t("fallback.phase4Detail2"), t("fallback.phase4Detail3")],
      },
    ],
    possiblePaths: isExploration
      ? [
          {
            title: t("fallback.explorePath1Title"),
            description: t("fallback.explorePath1Desc"),
            tags: [t("fallback.explorePath1Tag1"), t("fallback.explorePath1Tag2"), t("fallback.explorePath1Tag3")],
            matchScore: 78,
          },
          {
            title: t("fallback.explorePath2Title"),
            description: t("fallback.explorePath2Desc"),
            tags: [t("fallback.explorePath2Tag1"), t("fallback.explorePath2Tag2"), t("fallback.explorePath2Tag3")],
            matchScore: 72,
          },
          {
            title: t("fallback.explorePath3Title"),
            description: t("fallback.explorePath3Desc"),
            tags: [t("fallback.explorePath3Tag1"), t("fallback.explorePath3Tag2"), t("fallback.explorePath3Tag3")],
            matchScore: 65,
          },
        ]
      : [
          {
            title: target,
            description: t("fallback.targetPathDesc"),
            tags: [t("fallback.targetPathTag1"), t("fallback.targetPathTag2"), t("fallback.targetPathTag3")],
            matchScore: matchScore || 72,
          },
          {
            title: t("fallback.targetSolutionTitle", { target }),
            description: t("fallback.targetSolutionDesc"),
            tags: [t("fallback.targetSolutionTag1"), t("fallback.targetSolutionTag2")],
            matchScore: 68,
          },
          {
            title: t("fallback.aiStartupTitle"),
            description: t("fallback.aiStartupDesc"),
            tags: [t("fallback.aiStartupTag1"), t("fallback.aiStartupTag2")],
            matchScore: 55,
          },
        ],
  };
}

function normalizeFeasibility(raw: unknown): Feasibility {
  if (typeof raw !== "string") return "medium";
  const lower = raw.toLowerCase().trim();
  if (lower === "high" || lower.includes("高") || lower.includes("优秀")) return "high";
  if (lower === "low" || lower.includes("低")) return "low";
  if (lower === "medium" || lower.includes("中")) return "medium";
  return "medium";
}

function normalizeSkills(raw: unknown, t: TranslateFn): SkillItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((s: any) => {
    const rawPriority = (s.priority as string) ?? "medium";
    const priority: Priority =
      rawPriority === "high" || rawPriority === "medium" || rawPriority === "low"
        ? rawPriority
        : "medium";
    return {
      name: s.name ?? t("fallback.unnamedSkill"),
      description: s.description ?? "",
      priority,
    };
  });
}

function normalizeActionPlan(raw: unknown, t: TranslateFn): PlanStep[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((p: any) => {
    const details: string[] = p.details ?? p.steps ?? [];
    return {
      phase: p.phase ?? t("fallback.defaultPhase"),
      duration: p.duration ?? "",
      title: p.title ?? p.phase ?? "",
      details: Array.isArray(details) ? details.map((d: unknown) => String(d)) : [],
    };
  });
}

function normalizePaths(raw: unknown, t: TranslateFn): Pathway[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((p: any) => ({
    title: p.title ?? t("fallback.unnamedPath"),
    description: p.description ?? "",
    tags: Array.isArray(p.tags) ? p.tags.map((tag: unknown) => String(tag)) : [],
    matchScore: typeof p.matchScore === "number" ? p.matchScore : undefined,
  }));
}

async function fetchReport(
  profile: UserProfileInput,
  locale: string,
  t: TranslateFn,
  focusDirection?: string
): Promise<ReportData> {
  const res = await fetch("/api/report", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      locale,
      userProfile: {
        name: profile.name || "匿名用户",
        currentRole: profile.currentRole || "未知",
        experience: profile.years || "未提供",
        skills: profile.skills ? profile.skills.split(/[、,，\s]+/).filter(Boolean) : ["通用能力"],
        interests: profile.interests || "",
        targetRole: profile.targetRole,
        personality: profile.personality || "",
        coachNote: profile.coachNote || "",
        archetype: profile.archetype || "",
        resumeStoragePath: profile.resume || "",
        resumeText: profile.resumeText || "",
        jdText: profile.jdText || "",
        assessment: profile.assessment,
        exploreAnswers: profile._exploreDetail?.answers,
        archetypeScores: profile._exploreDetail?.archetypeScores,
        focusDirection: focusDirection || undefined,
      },
    }),
  });
  if (!res.ok) throw new Error(`API ${res.status}`);
  const data = await res.json();
  return {
    matchScore: typeof data.matchScore === "number" ? data.matchScore : undefined,
    aiReplaceRisk: typeof data.aiReplaceRisk === "number" ? data.aiReplaceRisk : undefined,
    aiReplaceAnalysis: data.aiReplaceAnalysis ?? undefined,
    riskPoints: Array.isArray(data.riskPoints) ? data.riskPoints : [],
    currentAssessment: data.currentAssessment ?? "",
    feasibility: normalizeFeasibility(data.feasibility),
    feasibilityExplanation: data.feasibilityExplanation ?? "",
    skillsToAcquire: normalizeSkills(data.skillsToAcquire, t),
    actionPlan: normalizeActionPlan(data.actionPlan, t),
    possiblePaths: normalizePaths(data.possiblePaths, t),
    resumeSummary: data.resumeSummary ?? undefined,
    choiceAnalysis: data.choiceAnalysis ?? undefined,
    recommendedCompanies: Array.isArray(data.recommendedCompanies) ? data.recommendedCompanies : [],
  };
}

const feasibilityConfig: Record<
  Feasibility,
  { color: string; bg: string; border: string }
> = {
  high: { color: "text-emerald-700", bg: "bg-emerald-50", border: "border-emerald-200" },
  medium: { color: "text-amber-700", bg: "bg-amber-50", border: "border-amber-200" },
  low: { color: "text-rose-700", bg: "bg-rose-50", border: "border-rose-200" },
};

const priorityConfig: Record<
  Priority,
  { color: string; bg: string; border: string }
> = {
  high: { color: "text-rose-700", bg: "bg-rose-50", border: "border-rose-200" },
  medium: { color: "text-amber-700", bg: "bg-amber-50", border: "border-amber-200" },
  low: { color: "text-muted-foreground", bg: "bg-muted", border: "border-border" },
};

function ScoreRing({ score }: { score: number }) {
  const radius = 70;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - score / 100);
  return (
    <div className="relative flex h-44 w-44 items-center justify-center">
      <svg className="h-44 w-44 -rotate-90" viewBox="0 0 160 160">
        <circle cx="80" cy="80" r={radius} fill="none" stroke="#f4f4f5" strokeWidth="12" />
        <circle
          cx="80"
          cy="80"
          r={radius}
          fill="none"
          stroke="url(#scoreGradient)"
          strokeWidth="12"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          className="transition-all duration-700"
        />
        <defs>
          <linearGradient id="scoreGradient" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#18181b" />
            <stop offset="100%" stopColor="#52525b" />
          </linearGradient>
        </defs>
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-4xl font-semibold tracking-tight text-brand">
          {score}
          <span className="text-xl font-normal text-muted-foreground">/100</span>
        </span>
      </div>
    </div>
  );
}

function LoadingState() {
  const t = useTranslations("report");
  return (
    <div className="flex min-h-[40vh] flex-col items-center justify-center px-6 py-16">
      <div className="flex flex-col items-center gap-4">
        <div className="flex gap-1.5">
          <span className="h-2.5 w-2.5 animate-bounce rounded-full bg-brand [animation-delay:-0.3s]"></span>
          <span className="h-2.5 w-2.5 animate-bounce rounded-full bg-brand [animation-delay:-0.15s]"></span>
          <span className="h-2.5 w-2.5 animate-bounce rounded-full bg-brand"></span>
        </div>
        <div className="text-base font-medium text-brand">{t("loading.title")}</div>
        <div className="text-sm text-muted-foreground">{t("loading.subtitle")}</div>
      </div>
    </div>
  );
}

function ReportContent({ profile, returnTo }: { profile: UserProfileInput; returnTo: string }) {
  const t = useTranslations("report");
  const locale = useLocale();
  const [report, setReport] = useState<ReportData | null>(null);
  const [error, setError] = useState(false);
  const [focusDirection, setFocusDirection] = useState<string | undefined>(undefined);
  const [saveState, setSaveState] = useState<"idle" | "anon" | "ask" | "saved">("idle");
  const { user } = useAuth();

  // 注册 / 登录后回到这份报告：报告内容此时已在本机，账号接上即可保存
  const signupHref = `/login?mode=signup&next=${encodeURIComponent(returnTo)}`;
  const signinHref = `/login?next=${encodeURIComponent(returnTo)}`;

  useEffect(() => {
    let cancelled = false;
    setReport(null);
    fetchReport(profile, locale, t, focusDirection)
      .then((r) => {
        if (!cancelled) setReport(r);
      })
      .catch(() => {
        if (!cancelled) {
          setError(true);
          setReport(buildFallbackReport(profile, t, locale));
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusDirection]);

  const switchDirection = useCallback((dir: string) => {
    setFocusDirection(dir);
    // 滚动到顶部，让用户看到新的主推方向
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, []);

  useEffect(() => {
    if (report) {
      track(EVENTS.reportView, { match_score: report.matchScore, archetype: profile.archetype || "" });
      const savedReportData = {
        matchScore: report.matchScore,
        skillsToAcquire: report.skillsToAcquire,
        actionPlan: report.actionPlan,
        savedAt: Date.now(),
      };
      storeReport(savedReportData);

      // 保存完整报告到 localStorage 供 coach 页面使用
      localStorage.setItem("pathway:full-report", JSON.stringify(report));
      if (report.possiblePaths[0]?.title) {
        localStorage.setItem("pathway:primary-path", report.possiblePaths[0].title);
      }

      // 账户版本：未登录提示登录；已登录且有旧报告时询问是否替换
      const syncToAccount = () =>
        syncReportToSupabase(savedReportData, user?.uid || "").then((id) => {
          if (id) {
            console.info("[Pathway] Report synced:", id);
            setSaveState("saved");
          }
        });

      (async () => {
        if (!user) {
          setSaveState("anon");
          return;
        }
        try {
          const res = await fetch("/api/db/report", {
            method: "POST",
            headers: { ...(await authHeaders()), "Content-Type": "application/json" },
            body: JSON.stringify({ action: "latest" }),
          });
          const data = await res.json().catch(() => ({}));
          if (data?.report) {
            setSaveState("ask");
          } else {
            await syncToAccount();
          }
        } catch {
          setSaveState("anon");
        }
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report, user]);

  const confirmReplace = useCallback(async () => {
    if (!report) return;
    const data = {
      matchScore: report.matchScore,
      skillsToAcquire: report.skillsToAcquire,
      actionPlan: report.actionPlan,
      savedAt: Date.now(),
    };
    const id = await syncReportToSupabase(data, user?.uid || "");
    if (id) setSaveState("saved");
  }, [report, user]);

  if (!report) {
    return (
      <AppShell>
      <p className="mx-auto w-full max-w-4xl px-6 pt-4 text-[11px] leading-5 text-muted-foreground sm:px-8">
        {t("aiBanner")}
      </p>
      <div className="min-h-screen bg-background pb-24">
        <div className="mx-auto w-full max-w-4xl px-6 py-10 sm:px-8">
          <header className="mb-8 flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <p className="text-sm text-muted-foreground">{t("header.reportLabel")}</p>
            </div>
            <h1 className="text-3xl font-semibold tracking-tight text-brand">
              {profile.name ? t("header.titleWithName", { name: profile.name }) : t("header.title")}
            </h1>
          </header>
          {profile.assessment && <AssessmentCard assessment={profile.assessment} />}
          <LoadingState />
        </div>
      </div>
      </AppShell>
    );
  }

  const feasibility = feasibilityConfig[report.feasibility];

  return (
    <AppShell>
    <p className="mx-auto w-full max-w-4xl px-6 pt-4 text-[11px] leading-5 text-muted-foreground sm:px-8">
      {t("aiBanner")}
    </p>
    <div className="min-h-screen bg-background pb-24">
      <div className="mx-auto w-full max-w-4xl px-6 py-10 sm:px-8">
        <header className="mb-8 flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <p className="text-sm text-muted-foreground">{t("header.reportLabel")}</p>
            {error && (
              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-700">
                {t("header.offlineBadge")}
              </span>
            )}
          </div>
          <h1 className="text-3xl font-semibold tracking-tight text-brand">
            {profile.name ? t("header.titleWithName", { name: profile.name }) : t("header.title")}
          </h1>
          <p className="text-sm text-muted-foreground">
            {t("header.generatedAt", {
              date: new Date().toLocaleDateString(locale === "zh" ? "zh-CN" : "en-US"),
            })}
          </p>
        </header>

        {saveState === "ask" && (
          <div className="mb-8 rounded-2xl border border-brand/20 bg-brand-light/40 px-5 py-4">
            <p className="text-sm font-medium text-foreground">
              你账户里已有一份诊断报告。要把这次的诊断更新为最新吗？
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              更新后旧报告会保留在历史记录里，随时可以回看。
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button onClick={confirmReplace}>更新为最新报告</Button>
              <Button variant="secondary" onClick={() => setSaveState("idle")}>
                保留原报告
              </Button>
            </div>
          </div>
        )}

        {saveState === "anon" && (
          <div className="mb-8 rounded-2xl border border-brand/25 bg-brand-light/40 px-5 py-5">
            <p className="text-sm font-semibold text-foreground">注册后，这份报告会存进你的账户</p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              现在只存在这台设备上。注册后换设备、下次打开都能继续看，也能把报告直接发给 Coach / Peer。
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link
                href={signupHref}
                className="rounded-xl bg-brand px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-hover"
              >
                注册并保存报告
              </Link>
              <Link
                href={signinHref}
                className="rounded-xl border border-border bg-white px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted"
              >
                已有账号，登录
              </Link>
            </div>
          </div>
        )}

        {saveState === "saved" && (
          <p className="mb-6 text-xs text-emerald-600">已更新到你的账户，旧报告保留在历史记录中。</p>
        )}

        {profile.assessment && <AssessmentCard assessment={profile.assessment} />}

        {/* AI 替代风险 */}
        {report.aiReplaceRisk !== undefined && (
          <section className="card mb-6 border-l-4 border-l-amber-500">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-base font-semibold text-brand">
                <span className="text-base">🤖</span> {t("aiRisk.title")}
              </h2>
              <div className="flex items-center gap-2">
                <div className="h-2 w-24 overflow-hidden rounded-full bg-gray-200">
                  <div
                    className={`h-full rounded-full ${
                      report.aiReplaceRisk >= 70 ? "bg-red-500" : report.aiReplaceRisk >= 40 ? "bg-amber-500" : "bg-emerald-500"
                    }`}
                    style={{ width: `${report.aiReplaceRisk}%` }}
                  />
                </div>
                <span className={`text-sm font-bold ${
                  report.aiReplaceRisk >= 70 ? "text-red-600" : report.aiReplaceRisk >= 40 ? "text-amber-600" : "text-emerald-600"
                }`}>
                  {report.aiReplaceRisk}/100
                </span>
              </div>
            </div>
            <div className="mb-2 flex items-center gap-2">
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                report.aiReplaceRisk >= 70 ? "bg-red-50 text-red-700" : report.aiReplaceRisk >= 40 ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"
              }`}>
                {report.aiReplaceRisk >= 70 ? t("aiRisk.high") : report.aiReplaceRisk >= 40 ? t("aiRisk.medium") : t("aiRisk.low")}
              </span>
            </div>
            {report.aiReplaceAnalysis && (
              <p className="text-sm leading-relaxed text-muted-foreground">{report.aiReplaceAnalysis}</p>
            )}
          </section>
        )}

        {/* 简历摘要 */}
        {report.resumeSummary && (
          <section className="card mb-6 border-l-4 border-l-tech">
            <h2 className="mb-3 flex items-center gap-2 text-base font-semibold text-brand">
              <span className="text-base">📄</span> {t("resume.title")}
            </h2>
            <p className="text-sm leading-relaxed text-muted-foreground">{report.resumeSummary}</p>
          </section>
        )}

        {/* 选择-结论关联分析 */}
        {report.choiceAnalysis && (
          <section className="card mb-6 border-l-4 border-l-brand">
            <h2 className="mb-3 flex items-center gap-2 text-base font-semibold text-brand">
              <span className="text-base">🔗</span> {t("analysis.title")}
            </h2>
            <p className="text-sm leading-relaxed text-muted-foreground">{report.choiceAnalysis}</p>
            {profile._exploreDetail?.answers && (
              <p className="mt-2 text-xs text-muted-foreground">
                {t("analysis.basis")}
              </p>
            )}
          </section>
        )}

        {/* 模式感知：Type A（探索）→ 主推方向在前；Type B（定向）→ 匹配度在前 */}
        {profile.type === "B" && report.matchScore !== undefined ? (
          <section className="card mb-6 flex flex-col items-center gap-6 sm:flex-row sm:gap-10">
            <ScoreRing score={report.matchScore} />
            <div className="flex flex-col items-center gap-2 text-center sm:items-start sm:text-left">
              <span className="inline-flex items-center rounded-full bg-brand px-3 py-1 text-xs font-medium text-white">
                {report.matchScore >= 75 ? t("match.excellent") : report.matchScore >= 60 ? t("match.good") : t("match.needsWork")}
              </span>
              <h2 className="text-xl font-semibold text-brand">
                {t("match.heading", { role: profile.targetRole || t("match.defaultRole") })}
              </h2>
              <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
                {t("match.description")}
              </p>
            </div>
          </section>
        ) : (
          <section className="mb-6">
            <div className="mb-4 flex items-center gap-2">
              <h2 className="text-base font-semibold text-brand">{t("paths.primaryTitle")}</h2>
              <span className="rounded-full bg-brand-light px-2 py-0.5 text-[10px] text-muted-foreground">
                {t("paths.explorationBadge")}
              </span>
            </div>

            {/* 主推方向大卡片 */}
            {report.possiblePaths.length > 0 && (
              <div className="card relative mb-4 overflow-hidden border-2 border-brand bg-gradient-to-br from-brand-light to-white">
                <span className="absolute right-3 top-3 rounded-full bg-brand px-2.5 py-1 text-[10px] font-medium text-white">
                  {t("paths.bestRecommendation")}
                </span>
                <div className="flex items-start justify-between gap-3 pr-20">
                  <div className="flex-1">
                    <h3 className="text-xl font-bold text-brand">{report.possiblePaths[0].title}</h3>
                    {report.possiblePaths[0].matchScore !== undefined && (
                      <p className="mt-1 text-sm text-brand">
                        {t("paths.matchScoreLabel")} <span className="text-lg font-bold">{report.possiblePaths[0].matchScore}</span>/100
                      </p>
                    )}
                  </div>
                </div>
                <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{report.possiblePaths[0].description}</p>
                {report.possiblePaths[0].tags.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {report.possiblePaths[0].tags.map((tag) => (
                      <span key={tag} className="chip">{tag}</span>
                    ))}
                  </div>
                )}
                <p className="mt-3 text-xs text-muted-foreground">
                  {t("paths.followsDirection")}
                </p>
              </div>
            )}

            {/* 其他参考方向 */}
            {report.possiblePaths.length > 1 && (
              <>
                <div className="mb-3 flex items-center gap-2">
                  <h3 className="text-sm font-medium text-brand">{t("paths.otherTitle")}</h3>
                  <span className="text-[10px] text-muted-foreground">{t("paths.switchHint")}</span>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {report.possiblePaths.slice(1).map((pathway) => (
                    <button
                      key={pathway.title}
                      onClick={() => switchDirection(pathway.title)}
                      className="card text-left transition-all hover:-translate-y-0.5 hover:border-brand-border hover:shadow-md"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <h4 className="text-sm font-semibold text-brand">{pathway.title}</h4>
                        {pathway.matchScore !== undefined && (
                          <span className="shrink-0 rounded-full bg-brand-light px-2 py-0.5 text-[10px] font-semibold text-brand">
                            {pathway.matchScore}/100
                          </span>
                        )}
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground line-clamp-2">{pathway.description}</p>
                      <span className="mt-2 inline-flex items-center gap-1 text-[10px] font-medium text-brand">
                        {t("paths.switchAction")}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </section>
        )}

        <section className="card mb-6">
          <h2 className="mb-3 text-base font-semibold text-brand">{t("assessment.title")}</h2>
          <p className="text-sm leading-relaxed text-muted-foreground">{report.currentAssessment}</p>
        </section>

        <section className="card mb-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-semibold text-brand">{t("feasibility.title")}</h2>
            <span className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-medium ${feasibility.bg} ${feasibility.color} ${feasibility.border}`}>
              {t(`feasibility.${report.feasibility}`)}
            </span>
          </div>
          <p className="text-sm leading-relaxed text-muted-foreground">{report.feasibilityExplanation}</p>
        </section>

        <section className="card mb-6">
          <h2 className="mb-4 text-base font-semibold text-brand">{t("skills.title")}</h2>
          <ul className="flex flex-col divide-y divide-border">
            {report.skillsToAcquire.map((skill) => {
              const cfg = priorityConfig[skill.priority];
              return (
                <li key={skill.name} className="flex items-start justify-between gap-4 py-4">
                  <div className="flex-1">
                    <p className="text-sm font-medium text-brand">{skill.name}</p>
                    <p className="mt-0.5 text-sm text-muted-foreground">{skill.description}</p>
                  </div>
                  <span className={`shrink-0 self-center inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-medium ${cfg.bg} ${cfg.color} ${cfg.border}`}>
                    {t(`priority.${skill.priority}`)}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="card mb-6">
          <h2 className="mb-6 text-base font-semibold text-brand">{t("plan.title")}</h2>
          <ol className="relative ml-2 flex flex-col gap-6 border-l-2 border-dashed border-border pl-6">
            {report.actionPlan.map((step, idx) => (
              <li key={step.phase} className="relative">
                <span className="absolute -left-[31px] top-1 flex h-5 w-5 items-center justify-center rounded-full bg-brand text-[10px] font-semibold text-white ring-4 ring-white">
                  {idx + 1}
                </span>
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <p className="text-sm font-medium text-brand">{step.phase} · {step.title}</p>
                  <span className="text-xs text-muted-foreground">{step.duration}</span>
                </div>
                <ul className="mt-2 space-y-1">
                  {step.details.map((detail) => (
                    <li key={detail} className="text-sm leading-relaxed text-muted-foreground">· {detail}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </section>

        {/* 定向模式下的转型路径 */}
        {profile.type === "B" && (
          <section className="mb-6">
            <h2 className="mb-4 text-base font-semibold text-brand">{t("directPaths.title")}</h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              {report.possiblePaths.map((pathway) => (
                <div key={pathway.title} className="card flex flex-col gap-3 transition-all hover:-translate-y-0.5 hover:border-brand-border hover:shadow-md">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-base font-semibold text-brand">{pathway.title}</h3>
                    {pathway.matchScore !== undefined && (
                      <span className="shrink-0 rounded-full bg-brand-light px-2.5 py-1 text-xs font-semibold text-brand">
                        {pathway.matchScore}/100
                      </span>
                    )}
                  </div>
                  <p className="text-sm leading-relaxed text-muted-foreground">{pathway.description}</p>
                  <div className="mt-auto flex flex-wrap gap-1.5 pt-2">
                    {pathway.tags.map((tag) => (
                      <span key={tag} className="chip">{tag}</span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* 转型风险点 */}
        {report.riskPoints && report.riskPoints.length > 0 && (
          <section className="card mb-6 border-l-4 border-l-red-400">
            <h2 className="mb-3 flex items-center gap-2 text-base font-semibold text-brand">
              <span className="text-base">⚠️</span> {t("risks.title")}
            </h2>
            <p className="mb-3 text-xs text-muted-foreground">
              {t("risks.description")}
            </p>
            <ul className="space-y-2">
              {report.riskPoints.map((risk, idx) => (
                <li key={idx} className="flex items-start gap-2 rounded-lg bg-red-50/50 p-2.5">
                  <span className="mt-0.5 text-xs text-red-500 shrink-0">●</span>
                  <span className="text-sm leading-relaxed text-foreground/80">{risk}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* 推荐公司 */}
        {report.recommendedCompanies && report.recommendedCompanies.length > 0 && (
          <section className="card mb-6">
            <h2 className="mb-4 flex items-center gap-2 text-base font-semibold text-brand">
              <span>🏢</span> {t("companies.title")}
            </h2>
            <p className="mb-4 text-xs text-muted-foreground">
              {t("companies.description")}
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {report.recommendedCompanies.map((company) => (
                <div key={company.name + company.position} className="rounded-xl border border-border bg-white p-4 transition-colors hover:border-brand-border">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-brand">{company.name}</h3>
                      <p className="mt-0.5 text-xs text-muted-foreground">{company.position}</p>
                    </div>
                    <span className="shrink-0 rounded-full bg-brand-light px-2 py-0.5 text-[10px] font-medium text-brand">
                      {t("companies.matchBadge")}
                    </span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{company.reason}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* 报告读完后的注册引导：把这份报告带回账号 */}
        {!user && (
          <section className="mt-4 rounded-2xl border border-brand bg-gradient-to-br from-brand-light to-white px-6 py-6 text-center">
            <p className="text-base font-semibold text-brand">把这份报告带走</p>
            <p className="mx-auto mt-1.5 max-w-md text-xs leading-5 text-muted-foreground">
              注册一个账号，测评结果、画像和报告都会保存下来，换设备也能继续；之后约 Coach / Peer 也只需要登录。
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Link href={signupHref} className="btn-primary">
                注册并保存报告
              </Link>
              <Link href={signinHref} className="btn-secondary">
                已有账号，登录
              </Link>
            </div>
          </section>
        )}

        {/* 开始转型 CTA */}
        <section className="sticky bottom-0 -mx-6 mt-4 border-t border-border bg-background/90 px-6 py-5 backdrop-blur sm:-mx-8 sm:px-8">
          <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
            <Link
              href="/coach?tab=human"
              onClick={() => track(EVENTS.bookingClick, { source: "report_coach_list" })}
              className="btn-secondary"
            >
              {t("cta.bookCoach")}
            </Link>
            <button
              onClick={() => {
                // 保存主推方向到 localStorage，coach 页面会读取
                const primaryPath = report.possiblePaths[0]?.title || profile.targetRole || "";
                if (primaryPath) {
                  localStorage.setItem("pathway:primary-path", primaryPath);
                }
                // 保存完整报告数据供 coach 页面使用
                localStorage.setItem("pathway:full-report", JSON.stringify(report));
                window.location.href = "/coach?tab=ai&action=start";
              }}
              className="btn-primary"
            >
              {t("cta.start")}
            </button>
          </div>
        </section>
      </div>
    </div>
    </AppShell>
  );
}

export default function ReportPage() {
  return (
    <Suspense fallback={<LoadingState />}>
      <ReportInner />
    </Suspense>
  );
}

function ReportInner() {
  const searchParams = useSearchParams();
  const profile = parseParams(searchParams);
  // 注册 / 登录后回到同一份报告（带上当前查询参数，避免 URL 参数是唯一数据源时丢内容）
  const query = searchParams.toString();
  const returnTo = query ? `/report?${query}` : "/report";
  return <ReportContent profile={profile} returnTo={returnTo} />;
}

