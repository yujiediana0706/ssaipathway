"use client";

import { useSearchParams } from "next/navigation";
import { useRouter } from "@/i18n/routing";
import { useLocale, useTranslations } from "next-intl";
import { useState, useRef, useEffect, Suspense, useMemo } from "react";
import { useVoiceInput } from "@/hooks/useVoiceInput";
import LocaleSwitcher from "@/components/LocaleSwitcher";
import {
  storeUser,
  syncUserToSupabase,
  getAnonId,
  getStoredUser,
  type StoredUser,
} from "@/lib/userStore";
import { track } from "@/lib/analyticsClient";
import { EVENTS } from "@/lib/analytics";
import {
  INTEREST_CARDS,
  INTEREST_TYPE_LABELS,
  PAIN_POINTS,
  QUESTIONS,
  STARTING_POINTS,
} from "@/lib/assessment/questionnaire";
import { computeAssessment } from "@/lib/assessment/scoring";
import { FLOW } from "@/lib/assessment/ui";
import type {
  AssessmentAnswer,
  Bi,
  PathType,
} from "@/lib/assessment/types";

/* ───────────────────────────────────────────────
 *  15 屏职业测评
 *  A 探索型：基本信息 → 方向 → 9 情境题 → 卡点 → 兴趣卡片 → 起点 → 开放题 → 简历 → 报告
 *  B 目标型：基本信息 → 方向 → 目标岗位 → 9 情境题 → 卡点 → 起点 → 开放题 → 简历 → JD → 报告
 *  基本信息与方向在 onboarding 完成，本页从情境题开始。
 * ─────────────────────────────────────────────── */

type Stage =
  | "welcome"
  | "questions"
  | "pain"
  | "interests"
  | "starting"
  | "open"
  | "resume"
  | "jd"
  | "generating";

interface ResumeState {
  fileName: string;
  storagePath: string;
  text: string;
  hasResume: boolean;
}

interface Basics {
  name: string;
  currentRole: string;
  years: string;
  target: string;
  type: PathType;
}

const TOTAL_QUESTIONS = QUESTIONS.length;

const PART: Record<Exclude<Stage, "welcome" | "generating">, { index: number; label: Bi }> = {
  questions: { index: 1, label: { zh: "情境题", en: "Scenarios" } },
  pain: { index: 2, label: { zh: "当下的卡点", en: "Current blockers" } },
  interests: { index: 3, label: { zh: "兴趣线索", en: "Interest signals" } },
  starting: { index: 4, label: { zh: "你的起点", en: "Your starting point" } },
  open: { index: 5, label: { zh: "最后一句", en: "One last line" } },
  resume: { index: 6, label: { zh: "简历", en: "Resume" } },
  jd: { index: 7, label: { zh: "目标岗位", en: "Target role" } },
};

const HEADING: Record<Exclude<Stage, "welcome" | "generating">, Bi> = {
  questions: { zh: "我想先看看你在职场里的第一反应。", en: "Let's start with your first reaction at work." },
  pain: { zh: "现在最卡你的是什么？", en: "What's blocking you most right now?" },
  interests: { zh: "你最想做哪 3 件事？", en: "Which 3 things would you most want to do?" },
  starting: { zh: "你为什么想转？", en: "Why do you want to change?" },
  open: { zh: "如果下周一不用做现在的工作…", en: "If you didn't have to do your current job next Monday…" },
  resume: { zh: "要不要让我看看你的简历？", en: "Shall I take a look at your resume?" },
  jd: { zh: "贴一段真实 JD，我来校准差距。", en: "Paste a real JD and I'll calibrate the gap." },
};

async function uploadResumeFile(
  file: File
): Promise<{ path: string; name: string; text: string } | null> {
  if (typeof window === "undefined") return null;
  try {
    const formData = new FormData();
    formData.append("file", file);
    formData.append("source", "diagnosis");
    formData.append("anonId", getAnonId());

    const res = await fetch("/api/resume/upload", { method: "POST", body: formData });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      console.warn("[Resume] Upload failed:", res.status, errText);
      return null;
    }
    const data = await res.json();
    return {
      path: data.path || "",
      name: data.name || file.name,
      text: data.extractedText || "",
    };
  } catch (err) {
    console.warn("[Resume] Upload error:", err);
    return null;
  }
}

export default function ExplorePage() {
  const t = useTranslations("explore");
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#f6f6f7] text-sm text-muted-foreground">
          {t("loading")}
        </div>
      }
    >
      <ExploreInner />
    </Suspense>
  );
}

function ExploreInner() {
  const t = useTranslations("explore");
  const locale = useLocale();
  const router = useRouter();
  const searchParams = useSearchParams();
  const isEn = locale === "en";
  const L = (text: Bi) => (isEn ? text.en : text.zh);

  const [basics] = useState<Basics>(() => {
    const stored = getStoredUser();
    const type = (stored?.type || searchParams.get("type") || "A") as PathType;
    return {
      name: stored?.name || searchParams.get("name") || "",
      currentRole: stored?.currentRole || searchParams.get("role") || "",
      years: stored?.years || searchParams.get("years") || "",
      target: stored?.target || searchParams.get("target") || "",
      type: type === "B" ? "B" : "A",
    };
  });
  const path: PathType = basics.type;

  const [stage, setStage] = useState<Stage>("welcome");
  const [questionIndex, setQuestionIndex] = useState(0);
  const [pendingOption, setPendingOption] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, AssessmentAnswer>>({});
  const [painPoints, setPainPoints] = useState<string[]>([]);
  const [interestCards, setInterestCards] = useState<string[]>([]);
  const [startingPoint, setStartingPoint] = useState("");
  const [pendingStarting, setPendingStarting] = useState<string | null>(null);
  const [openAnswer, setOpenAnswer] = useState("");
  const [jdText, setJdText] = useState("");
  const [resume, setResume] = useState<ResumeState>({
    fileName: "",
    storagePath: "",
    text: "",
    hasResume: false,
  });
  const [resumeConsent, setResumeConsent] = useState(false);
  const [input, setInput] = useState("");
  const [uploading, setUploading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  const { supported: voiceSupported, listening, interim, toggle: toggleVoice } =
    useVoiceInput({
      onFinal: (text) => setInput((prev) => (prev ? prev + " " + text : text)),
    });

  useEffect(() => {
    if (stage === "welcome" || stage === "generating") return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [stage]);

  /* 切题时回到卡片顶部 */
  useEffect(() => {
    cardRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  }, [questionIndex, stage]);

  const currentQuestion = QUESTIONS[questionIndex];
  const currentOption = currentQuestion?.options.find((o) => o.key === pendingOption);

  const goBackQuestion = () => {
    if (questionIndex === 0) return;
    const prev = questionIndex - 1;
    setAnswers((old) => {
      const next = { ...old };
      QUESTIONS.slice(prev).forEach((q) => delete next[q.id]);
      return next;
    });
    setQuestionIndex(prev);
    setPendingOption(null);
  };

  const confirmAnswer = () => {
    if (!currentQuestion || !currentOption) return;
    const answer: AssessmentAnswer = {
      option: currentOption.key,
      label: L(currentOption.label),
      score: currentOption.score,
      style: currentOption.style,
    };
    setAnswers((prev) => ({ ...prev, [currentQuestion.id]: answer }));
    track(EVENTS.quizAnswer, {
      q: questionIndex + 1,
      option: currentOption.key,
      question_id: currentQuestion.id,
    });
    if (questionIndex + 1 < TOTAL_QUESTIONS) {
      setQuestionIndex(questionIndex + 1);
      setPendingOption(null);
    } else {
      setStage("pain");
    }
  };

  const togglePainPoint = (id: string) => {
    setPainPoints((prev) => {
      if (prev.includes(id)) return prev.filter((p) => p !== id);
      if (prev.length >= 2) return prev;
      return [...prev, id];
    });
  };

  const toggleInterestCard = (id: string) => {
    setInterestCards((prev) => {
      if (prev.includes(id)) return prev.filter((c) => c !== id);
      if (prev.length >= 3) return prev;
      return [...prev, id];
    });
  };

  const afterResume = (next: ResumeState) => {
    if (path === "B") {
      setStage("jd");
    } else {
      beginGenerate({ resumeOverride: next });
    }
  };

  const handleFileUpload = async (file: File) => {
    if (uploading || !file) return;
    setUploading(true);
    try {
      const up = await uploadResumeFile(file);
      const next: ResumeState = up
        ? {
            fileName: up.name || file.name,
            storagePath: up.path,
            text: up.text,
            hasResume: Boolean(up.path || up.text),
          }
        : { fileName: file.name, storagePath: "", text: "", hasResume: false };
      setResume(next);
      afterResume(next);
    } finally {
      setUploading(false);
    }
  };

  const submitJd = () => {
    const text = input.trim();
    setInput("");
    setJdText(text);
    beginGenerate({ jdOverride: text });
  };

  /* 生成报告：把结构化测评落本地，再跳转报告页 */
  const beginGenerate = (opts?: { resumeOverride?: ResumeState; jdOverride?: string }) => {
    if (generating) return;
    const finalResume = opts?.resumeOverride ?? resume;
    const finalJd = opts?.jdOverride ?? jdText;

    setGenerating(true);
    setStage("generating");

    setTimeout(() => {
      const assessment = computeAssessment({
        path,
        answers,
        painPoints,
        interestCards,
        startingPoint,
        openAnswer,
        target: path === "B" ? basics.target : undefined,
      });

      const primarySkills =
        assessment.directions
          .find((d) => d.priority === "primary")
          ?.skills.map((s) => s.zh)
          .join("、") ?? "";
      const interestText = assessment.interestTypes
        .map((k) => INTEREST_TYPE_LABELS[k].zh)
        .join("、");

      const now = Date.now();
      const userData: StoredUser = {
        name: basics.name,
        currentRole: basics.currentRole,
        years: basics.years,
        skills: primarySkills,
        interests: interestText,
        target: path === "B" ? basics.target : "",
        type: path,
        personality: `assessment:${assessment.typeKey}`,
        coachNote: openAnswer.trim(),
        resumeFileName: finalResume.fileName,
        resumeStoragePath: finalResume.storagePath,
        resumeText: finalResume.text,
        jdText: finalJd,
        exploreDetail: {
          assessment,
          answers: Object.fromEntries(
            Object.entries(answers).map(([id, a]) => [id, a.label])
          ),
          openAnswer,
        },
        createdAt: now,
        updatedAt: now,
      };

      storeUser(userData);

      (async () => {
        try {
          const userId = await syncUserToSupabase(userData);
          if (userId) console.info("[Pathway] User synced:", userId);
        } catch (err) {
          console.warn("[Pathway] Supabase sync failed:", err);
        }
      })();

      const params = new URLSearchParams({
        type: path,
        name: basics.name,
        role: basics.currentRole,
        years: basics.years,
        personality: `assessment:${assessment.typeKey}`,
      });
      if (basics.target) params.set("target", basics.target);

      track(EVENTS.quizComplete, {
        type: path,
        archetype: assessment.typeKey,
        brightest: assessment.brightest,
        worst: assessment.toLight,
        work_style: assessment.workStyle,
        has_resume: finalResume.hasResume,
        has_jd: Boolean(finalJd),
      });

      setTimeout(() => router.push(`/report?${params.toString()}`), 600);
    }, 900);
  };

  /* ─── 进度 ─── */

  const hasInterests = path === "A";
  const hasJd = path === "B";
  const totalScreens = TOTAL_QUESTIONS + 1 + (hasInterests ? 1 : 0) + 1 + 1 + 1 + (hasJd ? 1 : 0);

  const progressPct = useMemo(() => {
    if (stage === "welcome") return 0;
    if (stage === "generating") return 100;
    let done = 0;
    if (stage === "questions") done = questionIndex;
    else if (stage === "pain") done = TOTAL_QUESTIONS;
    else if (stage === "interests") done = TOTAL_QUESTIONS + 1;
    else if (stage === "starting") done = TOTAL_QUESTIONS + 1 + (hasInterests ? 1 : 0);
    else if (stage === "open") done = TOTAL_QUESTIONS + 2 + (hasInterests ? 1 : 0);
    else if (stage === "resume") done = TOTAL_QUESTIONS + 3 + (hasInterests ? 1 : 0);
    else if (stage === "jd") done = TOTAL_QUESTIONS + 4 + (hasInterests ? 1 : 0);
    return Math.round(Math.min(1, done / totalScreens) * 100);
  }, [stage, questionIndex, hasInterests, totalScreens]);

  const part = stage !== "welcome" && stage !== "generating" ? PART[stage] : null;
  const heading = stage !== "welcome" && stage !== "generating" ? HEADING[stage] : null;

  const pager = useMemo(() => {
    if (stage === "questions") return `${questionIndex + 1} / ${TOTAL_QUESTIONS}`;
    if (stage === "pain") return "1 / 1";
    if (stage === "interests") return `${interestCards.length} / 3`;
    if (stage === "starting") return "1 / 1";
    return "";
  }, [stage, questionIndex, interestCards.length]);

  /* ─── 选项行 ─── */
  const optionRow = (
    key: string,
    label: string,
    active: boolean,
    onClick: () => void,
    index: number
  ) => (
    <button
      key={key}
      onClick={onClick}
      className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
        active ? "bg-brand-light/70 text-brand" : "text-foreground hover:bg-black/[0.035]"
      }`}
    >
      <span
        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-medium ${
          active ? "bg-brand text-white" : "bg-muted text-muted-foreground"
        }`}
      >
        {String.fromCharCode(65 + index)}
      </span>
      <span className="text-sm leading-relaxed">{label}</span>
    </button>
  );

  return (
    <div className="min-h-screen bg-[#f6f6f7]">
      {/* 极简头部 */}
      <header className="sticky top-0 z-10 border-b border-black/[0.04] bg-[#f6f6f7]/85 backdrop-blur">
        <div className="mx-auto flex w-full max-w-[720px] items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="text-base">🧭</span>
            <span className="text-sm font-semibold text-brand">{t("header.title")}</span>
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden text-[11px] text-muted-foreground sm:inline">
              {stage === "questions"
                ? t("header.question", { current: questionIndex + 1, total: TOTAL_QUESTIONS })
                : part
                ? `${isEn ? "Part" : "第"} ${part.index} ${isEn ? "" : "部分"}`
                : ""}
            </span>
            <LocaleSwitcher />
            <button
              onClick={() => {
                if (
                  stage !== "welcome" &&
                  !window.confirm(
                    isEn
                      ? "Your answers won't be saved if you leave now. Leave anyway?"
                      : "离开后本次作答不会保存，确定退出吗？"
                  )
                ) {
                  return;
                }
                router.push("/onboarding");
              }}
              className="text-xs text-muted-foreground hover:text-brand"
            >
              {t("header.back")}
            </button>
          </div>
        </div>
        <div className="h-px w-full bg-black/[0.05]">
          <div
            className="h-full bg-brand transition-all duration-500 ease-out"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[720px] flex-col items-center px-4 py-8 sm:py-12">
        <div
          ref={cardRef}
          className="w-full max-w-[560px] overflow-hidden rounded-[28px] border border-black/[0.05] bg-white p-6 shadow-[0_24px_70px_-30px_rgba(0,0,0,0.25)] sm:p-8"
        >
          {/* 顶部光球 + 标题 */}
          <div className="flex flex-col items-center text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-sky-100 via-rose-50 to-indigo-100 shadow-inner">
              <span className="text-2xl">✦</span>
            </div>
            {stage === "welcome" ? (
              <>
                <p className="mt-5 text-sm font-medium text-foreground">{t("chat.greeting", { name: basics.name.trim() || t("chat.greetingFallback") })}</p>
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                  {isEn ? "About 4 minutes. No right answers." : "大约 4 分钟，没有对错。"}
                </p>
                <button
                  onClick={() => setStage("questions")}
                  className="mt-6 rounded-full bg-brand px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-hover"
                >
                  {isEn ? "I'm ready" : "准备好了"}
                </button>
              </>
            ) : (
              <>
                <p className="mt-5 text-[11px] font-medium tracking-wide text-muted-foreground">
                  {part ? `${isEn ? "PART" : "第"} ${part.index}${isEn ? " · " : " 部分 · "}${L(part.label)}` : ""}
                </p>
                <h1 className="mt-1 text-[17px] font-semibold leading-relaxed text-foreground">
                  {heading ? L(heading) : ""}
                </h1>
              </>
            )}
          </div>

          {/* 欢迎页结束 */}
          {stage === "welcome" && (
            <div className="mt-7 flex items-center justify-center gap-4 text-[11px] text-muted-foreground">
              <span>🌱 {isEn ? "No right answers" : "没有对错"}</span>
              <span>⏱ {isEn ? "~4 min" : "约 4 分钟"}</span>
              <span>🔒 {isEn ? "Resume optional" : "简历可选"}</span>
            </div>
          )}

          {/* 题目卡片 */}
          {stage !== "welcome" && stage !== "generating" && (
            <div className="mt-6 rounded-2xl border border-black/[0.06] bg-[#fafafa] p-4">
              {/* 内部标题栏 */}
              <div className="mb-4 flex items-center justify-between text-[11px] text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <span className="text-[10px]">▤</span>
                  {part ? L(part.label) : ""}
                </span>
                <span className="inline-flex items-center gap-2">
                  {stage === "questions" && (
                    <button
                      onClick={goBackQuestion}
                      disabled={questionIndex === 0}
                      className="rounded px-1 text-sm leading-none text-muted-foreground transition-colors hover:text-brand disabled:opacity-30"
                      aria-label={isEn ? "Previous question" : "上一题"}
                    >
                      ‹
                    </button>
                  )}
                  <span className="tabular-nums">{pager}</span>
                  <span className="text-sm leading-none opacity-30">›</span>
                </span>
              </div>

              {/* 情境题 */}
              {stage === "questions" && currentQuestion && (
                <>
                  <p className="mb-3 text-sm font-semibold text-foreground">{L(currentQuestion.text)}</p>
                  <div className="space-y-0.5">
                    {currentQuestion.options.map((opt, idx) =>
                      optionRow(opt.key, L(opt.label), pendingOption === opt.key, () => setPendingOption(opt.key), idx)
                    )}
                  </div>
                  <div className="mt-4 flex items-center justify-between">
                    <span className="text-[11px] text-muted-foreground">{L(currentQuestion.hint)}</span>
                    <button
                      onClick={confirmAnswer}
                      disabled={!pendingOption}
                      className="inline-flex items-center gap-1 rounded-full bg-brand px-4 py-1.5 text-xs font-medium text-white transition-opacity disabled:opacity-30"
                    >
                      {isEn ? "Confirm" : "确认"} <span className="text-[10px]">↵</span>
                    </button>
                  </div>
                </>
              )}

              {/* 卡点 */}
              {stage === "pain" && (
                <>
                  <p className="mb-1 text-sm font-semibold text-foreground">{L(FLOW.pain.title)}</p>
                  <p className="mb-3 text-[11px] text-muted-foreground">{L(FLOW.pain.hint)}</p>
                  <div className="space-y-0.5">
                    {PAIN_POINTS.map((p, idx) => {
                      const active = painPoints.includes(p.id);
                      return (
                        <button
                          key={p.id}
                          onClick={() => togglePainPoint(p.id)}
                          className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                            active ? "bg-brand-light/70 text-brand" : "text-foreground hover:bg-black/[0.035]"
                          }`}
                        >
                          <span
                            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] ${
                              active ? "bg-brand text-white" : "bg-muted text-muted-foreground"
                            }`}
                          >
                            {active ? "✓" : String.fromCharCode(65 + idx)}
                          </span>
                          <span className="text-sm leading-relaxed">{L(p.label)}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="mt-4 flex items-center justify-between">
                    <span className="text-[11px] text-muted-foreground">
                      {isEn ? `${painPoints.length}/2 selected` : `已选 ${painPoints.length}/2`}
                    </span>
                    <button
                      onClick={() => setStage(path === "A" ? "interests" : "starting")}
                      disabled={painPoints.length === 0}
                      className="inline-flex items-center gap-1 rounded-full bg-brand px-4 py-1.5 text-xs font-medium text-white transition-opacity disabled:opacity-30"
                    >
                      {isEn ? "Confirm" : "确认"} <span className="text-[10px]">↵</span>
                    </button>
                  </div>
                </>
              )}

              {/* 兴趣卡片 */}
              {stage === "interests" && (
                <>
                  <p className="mb-1 text-sm font-semibold text-foreground">{L(FLOW.interests.title)}</p>
                  <p className="mb-3 text-[11px] text-muted-foreground">{L(FLOW.interests.hint)}</p>
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {INTEREST_CARDS.map((card) => {
                      const active = interestCards.includes(card.id);
                      return (
                        <button
                          key={card.id}
                          onClick={() => toggleInterestCard(card.id)}
                          className={`rounded-xl border px-3 py-2.5 text-left transition-colors ${
                            active
                              ? "border-brand/30 bg-brand-light/70 text-brand"
                              : "border-black/[0.05] bg-white text-foreground hover:border-black/10"
                          }`}
                        >
                          <span className="text-[10px] text-muted-foreground">
                            {L(INTEREST_TYPE_LABELS[card.type])}
                          </span>
                          <p className="mt-0.5 text-[13px] leading-relaxed">{L(card.label)}</p>
                        </button>
                      );
                    })}
                  </div>
                  <div className="mt-4 flex items-center justify-between">
                    <span className="text-[11px] text-muted-foreground">
                      {isEn ? `${interestCards.length}/3 selected` : `已选 ${interestCards.length}/3`}
                    </span>
                    <button
                      onClick={() => setStage("starting")}
                      disabled={interestCards.length !== 3}
                      className="inline-flex items-center gap-1 rounded-full bg-brand px-4 py-1.5 text-xs font-medium text-white transition-opacity disabled:opacity-30"
                    >
                      {isEn ? "Confirm" : "确认"} <span className="text-[10px]">↵</span>
                    </button>
                  </div>
                </>
              )}

              {/* 起点 */}
              {stage === "starting" && (
                <>
                  <p className="mb-1 text-sm font-semibold text-foreground">{L(FLOW.starting.title)}</p>
                  <p className="mb-3 text-[11px] text-muted-foreground">{L(FLOW.starting.hint)}</p>
                  <div className="space-y-0.5">
                    {STARTING_POINTS.map((p, idx) => {
                      const active = pendingStarting === p.id;
                      return (
                        <button
                          key={p.id}
                          onClick={() => setPendingStarting(p.id)}
                          className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                            active ? "bg-brand-light/70 text-brand" : "text-foreground hover:bg-black/[0.035]"
                          }`}
                        >
                          <span
                            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] ${
                              active ? "bg-brand text-white" : "bg-muted text-muted-foreground"
                            }`}
                          >
                            {String.fromCharCode(65 + idx)}
                          </span>
                          <span className="text-sm leading-relaxed">{L(p.label)}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="mt-4 flex justify-end">
                    <button
                      onClick={() => {
                        if (!pendingStarting) return;
                        setStartingPoint(pendingStarting);
                        setStage("open");
                      }}
                      disabled={!pendingStarting}
                      className="inline-flex items-center gap-1 rounded-full bg-brand px-4 py-1.5 text-xs font-medium text-white transition-opacity disabled:opacity-30"
                    >
                      {isEn ? "Confirm" : "确认"} <span className="text-[10px]">↵</span>
                    </button>
                  </div>
                </>
              )}

              {/* 开放题 */}
              {stage === "open" && (
                <>
                  <p className="text-sm font-semibold text-foreground">{L(FLOW.open.intro)}</p>
                  <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">{L(FLOW.open.hint)}</p>
                  <div className="mt-4 flex justify-end">
                    <button
                      onClick={() => setStage("resume")}
                      className="text-xs text-muted-foreground transition-colors hover:text-brand"
                    >
                      {L(FLOW.open.skip)}
                    </button>
                  </div>
                </>
              )}

              {/* 简历 */}
              {stage === "resume" && (
                <>
                  <p className="text-sm font-semibold text-foreground">{L(FLOW.resume.intro)}</p>
                  <label className="mt-3 flex items-start gap-2 rounded-xl border border-black/[0.06] bg-white px-3 py-2.5 text-[11px] leading-5 text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={resumeConsent}
                      onChange={(e) => setResumeConsent(e.target.checked)}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-brand)]"
                    />
                    <span>{t("resume.consent")}</span>
                  </label>
                  <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".pdf,.doc,.docx,.txt"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) handleFileUpload(file);
                        e.currentTarget.value = "";
                      }}
                    />
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      disabled={!resumeConsent || uploading}
                      className="flex items-center justify-center gap-2 rounded-xl bg-brand px-4 py-2.5 text-sm font-medium text-white transition-opacity disabled:opacity-30"
                    >
                      <span>📎</span>
                      {uploading
                        ? isEn
                          ? "Uploading…"
                          : "正在上传…"
                        : L(FLOW.resume.upload)}
                    </button>
                    <button
                      onClick={() => afterResume(resume)}
                      disabled={uploading}
                      className="rounded-xl border border-black/[0.08] bg-white px-4 py-2.5 text-sm text-foreground transition-colors hover:bg-muted disabled:opacity-40"
                    >
                      {L(FLOW.resume.later)}
                    </button>
                  </div>
                  {resume.fileName && (
                    <p className="mt-3 text-[11px] text-muted-foreground">
                      {t("resume.selected", { name: resume.fileName })}
                      {resume.text ? ` · ${L(FLOW.resume.parsed).replace("{count}", String(resume.text.replace(/\s/g, "").length))}` : ""}
                    </p>
                  )}
                </>
              )}

              {/* JD */}
              {stage === "jd" && (
                <>
                  <p className="text-sm font-semibold text-foreground">{L(FLOW.jd.title)}</p>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{L(FLOW.jd.hint)}</p>
                  <textarea
                    rows={5}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder={t("input.placeholderJd")}
                    className="mt-3 w-full resize-y rounded-xl border border-black/[0.08] bg-white p-3 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:border-brand"
                  />
                  <div className="mt-4 flex items-center justify-between">
                    <button
                      onClick={() => beginGenerate({ jdOverride: "" })}
                      className="text-xs text-muted-foreground transition-colors hover:text-brand"
                    >
                      {L(FLOW.jd.skip)}
                    </button>
                    <button
                      onClick={submitJd}
                      className="inline-flex items-center gap-1 rounded-full bg-brand px-4 py-1.5 text-xs font-medium text-white"
                    >
                      {L(FLOW.jd.submit)} <span className="text-[10px]">↵</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* 底部输入 dock：开放题 */}
          {stage === "open" && (
            <div className="mt-3 flex items-end gap-2 rounded-2xl border border-black/[0.07] bg-white p-2 focus-within:border-brand">
              {voiceSupported && (
                <button
                  onClick={toggleVoice}
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-base transition-colors ${
                    listening ? "bg-brand text-white" : "bg-muted text-muted-foreground hover:text-brand"
                  }`}
                  aria-label={isEn ? "Voice input" : "语音输入"}
                  title={isEn ? "Voice input" : "语音输入"}
                >
                  🎙
                </button>
              )}
              <textarea
                rows={1}
                value={input + (interim ? " " + interim : "")}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    if (!input.trim()) {
                      setStage("resume");
                      return;
                    }
                    setOpenAnswer(input.trim());
                    setInput("");
                    setStage("resume");
                  }
                }}
                placeholder={
                  listening ? t("input.placeholderListening") : t("input.placeholderOpen")
                }
                className="max-h-32 flex-1 resize-none bg-transparent px-2 py-2 text-sm text-foreground outline-none placeholder:text-muted-foreground"
              />
              <button
                onClick={() => {
                  if (!input.trim()) {
                    setStage("resume");
                    return;
                  }
                  setOpenAnswer(input.trim());
                  setInput("");
                  setStage("resume");
                }}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand text-sm text-white"
                aria-label={isEn ? "Send" : "发送"}
              >
                ↑
              </button>
            </div>
          )}

          <p className="mt-6 text-center text-[10px] leading-relaxed text-muted-foreground">
            {t("disclosure.ai")}
          </p>
        </div>
      </main>
    </div>
  );
}
