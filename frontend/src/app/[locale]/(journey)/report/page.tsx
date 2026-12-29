"use client";

import { Suspense, useEffect, useState, useCallback } from "react";
import { useSearchParams } from "next/navigation";
import { Link } from "@/i18n/routing";
import AppShell from "@/components/AppShell";
import { Button } from "@/components/ui/Button";
import { useTranslations, useLocale } from "next-intl";
import { storeReport, syncReportToSupabase } from "@/lib/reportStore";
import { readAnonReport, saveAnonReport, clearAnonReport, readAnonMarker } from "@/lib/anonReport";
import { getStoredUser } from "@/lib/userStore";
import { useAuth } from "@/lib/auth";
import { authHeaders } from "@/lib/firebase";
import { track } from "@/lib/analyticsClient";
import { EVENTS } from "@/lib/analytics";
import AssessmentCard from "@/components/AssessmentCard";
import ReportResources from "@/components/ReportResources";
import { SkeletonPanel } from "@/components/Skeleton";
import type { AssessmentResult } from "@/lib/assessment/types";
import { STARS, WORK_STYLES } from "@/lib/assessment/questionnaire";

type Priority = "high" | "medium" | "low";
type Feasibility = "high" | "medium" | "low";
type ModuleKey = "overview" | "paths" | "skills" | "plan" | "risks";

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

function LoadingState() {
  const t = useTranslations("report");
  return (
    <div className="mx-auto w-full max-w-4xl px-6 py-16 sm:px-8">
      <SkeletonPanel lines={4} />
      <p className="mt-6 text-sm text-muted-foreground">{t("loading.title")}</p>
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
  const [tab, setTab] = useState<ModuleKey>("overview");
  const { user, loading: authLoading } = useAuth();
  const isEn = locale === "en";
  const [fromAnonCopy, setFromAnonCopy] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [claimed, setClaimed] = useState(false);
  const [claimError, setClaimError] = useState("");

  // 注册 / 登录后回到这份报告：报告内容此时已在本机，账号接上即可保存
  const signupHref = `/login?mode=signup&next=${encodeURIComponent(returnTo)}`;
  const signinHref = `/login?next=${encodeURIComponent(returnTo)}`;

  useEffect(() => {
    // 匿名会话副本优先：刷新或前进后退时直接展示这一份，不重新问模型
    if (!authLoading && !user && !focusDirection) {
      const snapshot = readAnonReport<ReportData, UserProfileInput>();
      if (snapshot?.report) {
        setReport(snapshot.report);
        setFromAnonCopy(true);
        return;
      }
    }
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
  }, [focusDirection, authLoading, user]);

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

      // 匿名：正文只进 sessionStorage（关标签页即失效），localStorage 只留标记；
      // 不自动入库，等用户点「这份是我的」
      if (!user) {
        saveAnonReport(report, profile);
        setSaveState("anon");
        return;
      }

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

  /** 匿名报告入库：仅由用户点击触发，不做任何自动认领 */
  const claimAnonReport = useCallback(async () => {
    if (!report) return;
    if (!user) {
      window.location.href = signupHref;
      return;
    }
    setClaiming(true);
    setClaimError("");
    try {
      const res = await fetch("/api/db/report", {
        method: "POST",
        headers: { ...(await authHeaders()), "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "claim",
          report: {
            match_score: report.matchScore ?? null,
            current_assessment: report.currentAssessment,
            feasibility: report.feasibility,
            feasibility_explanation: report.feasibilityExplanation,
            skills_to_acquire: report.skillsToAcquire,
            action_plan: report.actionPlan,
            possible_paths: report.possiblePaths,
            recommended_companies: report.recommendedCompanies ?? [],
            ai_replace_risk: report.aiReplaceRisk ?? null,
            ai_replace_analysis: report.aiReplaceAnalysis ?? null,
            risk_points: report.riskPoints ?? [],
            resume_summary: report.resumeSummary ?? null,
            choice_analysis: report.choiceAnalysis ?? null,
            source: "anon_claim",
            anon_id: readAnonMarker()?.anonId || "",
          },
        }),
      });
      if (!res.ok) throw new Error(`claim failed: ${res.status}`);
      setClaimed(true);
      setSaveState("saved");
      // 入库后工作台需要同一份结论做上下文
      localStorage.setItem("pathway:full-report", JSON.stringify(report));
      if (report.possiblePaths[0]?.title) {
        localStorage.setItem("pathway:primary-path", report.possiblePaths[0].title);
      }
      clearAnonReport();
    } catch {
      setClaimError(isEn ? "Couldn't save. Please try again." : "保存失败，请重试；报告还留在当前浏览器里。");
    } finally {
      setClaiming(false);
    }
  }, [report, user, signupHref, isEn]);

  if (!report) {
    return (
      <AppShell>
        <div className="mx-auto w-full max-w-4xl px-6 py-10 sm:px-8">
          <header className="mb-8">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              {profile.name ? t("header.titleWithName", { name: profile.name }) : t("header.title")}
            </h1>
          </header>
          <SkeletonPanel lines={4} />
        </div>
      </AppShell>
    );
  }

  const primaryPath = report.possiblePaths[0];
  const heroTitle = primaryPath?.title || profile.targetRole || report.possiblePaths[0]?.title || t("paths.primaryTitle");
  const heroDesc = primaryPath?.description || report.currentAssessment;
  const heroScore = report.matchScore ?? primaryPath?.matchScore;

  const metrics = [
    heroScore !== undefined
      ? { label: isEn ? "Match" : "匹配度", value: `${heroScore}/100` }
      : null,
    {
      label: isEn ? "Feasibility" : "可行性",
      value: t(`feasibility.${report.feasibility}`),
    },
    report.aiReplaceRisk !== undefined
      ? { label: isEn ? "AI replacement risk" : "AI 替代风险", value: `${report.aiReplaceRisk}/100` }
      : null,
  ].filter((m): m is { label: string; value: string } => m !== null);

  const tabs: { key: ModuleKey; label: string }[] = [
    { key: "overview", label: isEn ? "Overview" : "概览" },
    { key: "paths", label: isEn ? "Directions" : "方向" },
    { key: "skills", label: isEn ? "Skills" : "技能" },
    { key: "plan", label: isEn ? "Plan" : "计划" },
    { key: "risks", label: isEn ? "Risks" : "风险" },
  ];

  return (
    <AppShell>
      <div className="min-h-screen bg-background pb-24">
        <div className="mx-auto w-full max-w-4xl px-6 py-8 sm:px-8">
          <header className="mb-6">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              {profile.name ? t("header.titleWithName", { name: profile.name }) : t("header.title")}
            </h1>
            <p className="mt-1 text-xs text-muted-foreground">
              {t("header.generatedAt", {
                date: new Date().toLocaleDateString(locale === "zh" ? "zh-CN" : "en-US"),
              })}
              {error ? ` · ${t("header.offlineBadge")}` : ""}
            </p>
          </header>

          {/* 结论：首屏最显眼的位置 */}
          <section className="rounded-2xl border border-border bg-white p-6 sm:p-8">
            <p className="text-xs text-muted-foreground">{isEn ? "Conclusion" : "结论"}</p>
            <h2 className="mt-2 text-2xl font-semibold leading-snug text-foreground sm:text-3xl">
              {heroTitle}
            </h2>
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground">
              {heroDesc}
            </p>
            <dl className="mt-6 flex flex-wrap gap-x-10 gap-y-4 border-t border-border pt-5">
              {metrics.map((m) => (
                <div key={m.label}>
                  <dt className="text-xs text-muted-foreground">{m.label}</dt>
                  <dd className="mt-1 text-lg font-semibold tabular-nums text-foreground sm:text-xl">
                    {m.value}
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          {/* 模块切换：一次只看一块，不必一直往下滚 */}
          <div className="sticky top-14 z-10 -mx-6 mt-6 border-b border-border bg-background/95 px-6 backdrop-blur sm:-mx-8 sm:px-8">
            <div className="flex gap-1 overflow-x-auto">
              {tabs.map((item) => {
                const active = tab === item.key;
                return (
                  <button
                    key={item.key}
                    onClick={() => setTab(item.key)}
                    role="tab"
                    aria-selected={active}
                    className={`relative shrink-0 px-3 py-3 text-sm transition-colors ${
                      active
                        ? "font-medium text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {item.label}
                    {active && <span className="absolute inset-x-2 bottom-0 h-0.5 bg-brand" />}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-6">
            {tab === "overview" && (
              <div className="space-y-6">
                {profile.assessment && <AssessmentCard assessment={profile.assessment} />}

                <section className="rounded-2xl border border-border bg-white p-6">
                  <h2 className="text-base font-semibold text-foreground">{t("assessment.title")}</h2>
                  <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                    {report.currentAssessment}
                  </p>
                </section>

                {report.choiceAnalysis && (
                  <section className="rounded-2xl border border-border bg-white p-6">
                    <h2 className="text-base font-semibold text-foreground">
                      {isEn ? "How this conclusion was reached" : "这份结论怎么来的"}
                    </h2>
                    <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                      {report.choiceAnalysis}
                    </p>
                  </section>
                )}

                {report.resumeSummary && (
                  <section className="rounded-2xl border border-border bg-white p-6">
                    <h2 className="text-base font-semibold text-foreground">{t("resume.title")}</h2>
                    <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                      {report.resumeSummary}
                    </p>
                  </section>
                )}
              </div>
            )}

            {tab === "paths" && (
              <div className="space-y-6">
                {primaryPath && (
                  <section className="rounded-2xl border border-border bg-white p-6">
                    <div className="flex items-start justify-between gap-4">
                      <h2 className="text-lg font-semibold text-foreground">{primaryPath.title}</h2>
                      {primaryPath.matchScore !== undefined && (
                        <span className="shrink-0 text-sm tabular-nums text-muted-foreground">
                          {isEn ? `Match ${primaryPath.matchScore}/100` : `匹配 ${primaryPath.matchScore}/100`}
                        </span>
                      )}
                    </div>
                    <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                      {primaryPath.description}
                    </p>
                    {primaryPath.tags.length > 0 && (
                      <p className="mt-3 text-xs text-muted-foreground">{primaryPath.tags.join(" · ")}</p>
                    )}
                  </section>
                )}

                {report.possiblePaths.length > 1 && (
                  <section>
                    <h3 className="mb-3 text-sm font-medium text-foreground">
                      {t("paths.otherTitle")}
                    </h3>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {report.possiblePaths.slice(1).map((pathway) => (
                        <button
                          key={pathway.title}
                          onClick={() => switchDirection(pathway.title)}
                          className="rounded-2xl border border-border bg-white p-5 text-left transition-colors hover:border-brand/40"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <h4 className="text-sm font-medium text-foreground">{pathway.title}</h4>
                            {pathway.matchScore !== undefined && (
                              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                                {pathway.matchScore}/100
                              </span>
                            )}
                          </div>
                          <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                            {pathway.description}
                          </p>
                        </button>
                      ))}
                    </div>
                    <p className="mt-2 text-xs text-muted-foreground">{t("paths.switchHint")}</p>
                  </section>
                )}
              </div>
            )}

            {tab === "skills" && (
              <section className="rounded-2xl border border-border bg-white p-6">
                <h2 className="text-base font-semibold text-foreground">{t("skills.title")}</h2>
                <ul className="mt-2 divide-y divide-border">
                  {report.skillsToAcquire.map((skill) => (
                    <li key={skill.name} className="flex items-start justify-between gap-4 py-3.5">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground">{skill.name}</p>
                        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                          {skill.description}
                        </p>
                      </div>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {t(`priority.${skill.priority}`)}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {tab === "plan" && (
              <section className="rounded-2xl border border-border bg-white p-6">
                <h2 className="text-base font-semibold text-foreground">{t("plan.title")}</h2>
                <ol className="mt-4 space-y-5">
                  {report.actionPlan.map((step, idx) => (
                    <li key={step.phase} className="flex gap-4">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border text-xs tabular-nums text-muted-foreground">
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1 border-b border-border pb-5 last:border-b-0 last:pb-0">
                        <div className="flex flex-wrap items-baseline gap-x-3">
                          <p className="text-sm font-medium text-foreground">
                            {step.phase} · {step.title}
                          </p>
                          <span className="text-xs text-muted-foreground">{step.duration}</span>
                        </div>
                        <ul className="mt-2 space-y-1">
                          {step.details.map((detail) => (
                            <li key={detail} className="text-sm leading-relaxed text-muted-foreground">
                              {detail}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
            )}

            {tab === "risks" && (
              <div className="space-y-6">
                {report.aiReplaceRisk !== undefined && (
                  <section className="rounded-2xl border border-border bg-white p-6">
                    <div className="flex items-baseline justify-between gap-4">
                      <h2 className="text-base font-semibold text-foreground">{t("aiRisk.title")}</h2>
                      <span className="text-sm tabular-nums text-muted-foreground">
                        {report.aiReplaceRisk}/100
                      </span>
                    </div>
                    <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-brand"
                        style={{ width: `${report.aiReplaceRisk}%` }}
                      />
                    </div>
                    <p className="mt-2 text-xs text-muted-foreground">
                      {report.aiReplaceRisk >= 70
                        ? t("aiRisk.high")
                        : report.aiReplaceRisk >= 40
                        ? t("aiRisk.medium")
                        : t("aiRisk.low")}
                    </p>
                    {report.aiReplaceAnalysis && (
                      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                        {report.aiReplaceAnalysis}
                      </p>
                    )}
                  </section>
                )}

                {report.riskPoints && report.riskPoints.length > 0 && (
                  <section className="rounded-2xl border border-border bg-white p-6">
                    <h2 className="text-base font-semibold text-foreground">{t("risks.title")}</h2>
                    <ul className="mt-2 divide-y divide-border">
                      {report.riskPoints.map((risk, idx) => (
                        <li key={idx} className="py-3 text-sm leading-relaxed text-muted-foreground">
                          {risk}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {report.recommendedCompanies && report.recommendedCompanies.length > 0 && (
                  <section className="rounded-2xl border border-border bg-white p-6">
                    <h2 className="text-base font-semibold text-foreground">{t("companies.title")}</h2>
                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {report.recommendedCompanies.map((company) => (
                        <div
                          key={company.name + company.position}
                          className="rounded-xl border border-border p-4"
                        >
                          <h3 className="text-sm font-medium text-foreground">{company.name}</h3>
                          <p className="mt-0.5 text-xs text-muted-foreground">{company.position}</p>
                          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                            {company.reason}
                          </p>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            )}
          </div>

          {saveState === "saved" && (
            <p className="mt-4 text-xs text-muted-foreground">
              {isEn ? "Saved to your account." : "已更新到你的账户，旧报告保留在历史记录中。"}
            </p>
          )}

          {saveState === "ask" && (
            <div className="mt-4 rounded-2xl border border-border bg-white px-5 py-4">
              <p className="text-sm font-medium text-foreground">
                {isEn
                  ? "You already have a saved report. Replace it with this one?"
                  : "账户里已有一份报告，要用这次的替换吗？"}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button onClick={confirmReplace}>{isEn ? "Replace" : "更新为最新"}</Button>
                <Button variant="secondary" onClick={() => setSaveState("idle")}>
                  {isEn ? "Keep old" : "保留原报告"}
                </Button>
              </div>
            </div>
          )}

          {report && (
            <ReportResources
              directions={report.possiblePaths.map((p) => p.title)}
              skills={report.skillsToAcquire.map((s) => s.name)}
              targetRole={profile.targetRole || ""}
              isEn={isEn}
            />
          )}

          <p className="mt-8 text-[11px] leading-5 text-muted-foreground">{t("aiBanner")}</p>

          {(saveState === "anon" || claimed) && (
            <section
              id="signup-cta"
              className="mt-6 scroll-mt-24 rounded-2xl border border-border bg-white px-5 py-5"
            >
              {claimed ? (
                <p className="text-sm font-medium text-foreground">{t("anon.saved")}</p>
              ) : (
                <>
                  <p className="text-sm font-medium text-foreground">{t("anon.title")}</p>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">{t("anon.body")}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      onClick={claimAnonReport}
                      disabled={claiming}
                      className="btn-primary disabled:opacity-60"
                    >
                      {claiming
                        ? t("anon.saving")
                        : user
                        ? t("anon.claim")
                        : t("anon.signupCta")}
                    </button>
                    {!user && (
                      <Link href={signinHref} className="btn-secondary">
                        {isEn ? "Sign in" : "已有账号，登录"}
                      </Link>
                    )}
                  </div>
                  {claimError && <p className="mt-2 text-xs text-rose-600">{claimError}</p>}
                </>
              )}
            </section>
          )}

          <section className="sticky bottom-0 -mx-6 mt-6 border-t border-border bg-background/90 px-6 py-3 backdrop-blur sm:-mx-8 sm:px-8">
            <div className="flex items-center justify-end gap-2">
              <Link
                href="/coach?tab=human"
                onClick={() => track(EVENTS.bookingClick, { source: "report_coach_list" })}
                className="btn-secondary flex-1 sm:flex-none"
              >
                {t("cta.bookCoach")}
              </Link>
              <button
                onClick={() => {
                  // 匿名状态下不把报告正文写进 localStorage，先让用户把报告存进账号
                  if (!user) {
                    window.location.href = signupHref;
                    return;
                  }
                  const primary = report.possiblePaths[0]?.title || profile.targetRole || "";
                  if (primary) localStorage.setItem("pathway:primary-path", primary);
                  localStorage.setItem("pathway:full-report", JSON.stringify(report));
                  window.location.href = "/coach?tab=ai&action=start";
                }}
                className="btn-primary flex-1 sm:flex-none"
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

