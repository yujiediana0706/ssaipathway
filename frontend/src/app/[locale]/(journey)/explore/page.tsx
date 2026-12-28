"use client";

import { useSearchParams } from "next/navigation";
import { useRouter } from "@/i18n/routing";
import { useLocale, useTranslations } from "next-intl";
import { useState, useRef, useEffect, Suspense, useMemo } from "react";
import { useVoiceInput } from "@/hooks/useVoiceInput";
import LocaleSwitcher from "@/components/LocaleSwitcher";
import { SkeletonPanel } from "@/components/Skeleton";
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
 *  知途星图 · 连续测评
 *  建档（4 屏，同一张卡片）→ 9 道情境题 → 卡点 → 兴趣（A）→ 起点 → 开放题
 *  → 简历 → JD（B）→ 报告
 *  建档与问卷不再分成两个页面，统一在同一卡片内推进。
 * ─────────────────────────────────────────────── */

type ProfileStage =
  | "profile_name"
  | "profile_role"
  | "profile_years"
  | "profile_direction";

type Stage =
  | ProfileStage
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

const DRAFT_KEY = "pathway:explore:draft:v1";
/** 旧版本会把这些数据留在 localStorage，全新开始时要一并清掉 */
const LEGACY_KEYS = ["pathway:full-report", "pathway:report", "pathway:primary-path"];

interface ExploreDraft {
  basics: Basics;
  stage: Stage;
  questionIndex: number;
  pendingOption: string | null;
  answers: Record<string, AssessmentAnswer>;
  painPoints: string[];
  interestCards: string[];
  startingPoint: string;
  pendingStarting: string | null;
  openAnswer: string;
  jdText: string;
  resume: ResumeState;
  input: string;
}

function clearExploreDraft() {
  if (typeof window === "undefined") return;
  sessionStorage.removeItem(DRAFT_KEY);
  LEGACY_KEYS.forEach((key) => localStorage.removeItem(key));
}

/**
 * 只有「同一轮作答中刷新页面」才恢复草稿。
 * 新打开 /zh/explore、从 /zh/start 进来、站内跳转回来，都视为重新开始，先清空再返回 null。
 */
function readDraft(): ExploreDraft | null {
  if (typeof window === "undefined") return null;
  const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  const isReload = nav?.type === "reload";
  if (!isReload) {
    clearExploreDraft();
    return null;
  }
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    return raw ? (JSON.parse(raw) as ExploreDraft) : null;
  } catch {
    return null;
  }
}

const PART: Record<Exclude<Stage, "generating">, { index: number; label: Bi }> = {
  profile_name: { index: 1, label: { zh: "基础档案", en: "Profile" } },
  profile_role: { index: 1, label: { zh: "基础档案", en: "Profile" } },
  profile_years: { index: 1, label: { zh: "基础档案", en: "Profile" } },
  profile_direction: { index: 1, label: { zh: "基础档案", en: "Profile" } },
  questions: { index: 2, label: { zh: "情境题", en: "Scenarios" } },
  pain: { index: 3, label: { zh: "当下的卡点", en: "Current blockers" } },
  interests: { index: 4, label: { zh: "兴趣线索", en: "Interest signals" } },
  starting: { index: 5, label: { zh: "你的起点", en: "Your starting point" } },
  open: { index: 6, label: { zh: "最后一句", en: "One last line" } },
  resume: { index: 7, label: { zh: "简历", en: "Resume" } },
  jd: { index: 8, label: { zh: "目标岗位", en: "Target role" } },
};

const HEADING: Record<Exclude<Stage, "generating">, Bi> = {
  profile_name: { zh: "先认识一下你。", en: "Let's start with you." },
  profile_role: { zh: "再多了解一点。", en: "A little more about you." },
  profile_years: { zh: "你的经验积累。", en: "Your experience so far." },
  profile_direction: { zh: "你想往哪走？", en: "Where do you want to go?" },
  questions: { zh: "我想先看看你在职场里的第一反应。", en: "Let's start with your first reaction at work." },
  pain: { zh: "现在最卡你的是什么？", en: "What's blocking you most right now?" },
  interests: { zh: "你最想做哪 3 件事？", en: "Which 3 things would you most want to do?" },
  starting: { zh: "你为什么想转？", en: "Why do you want to change?" },
  open: { zh: "如果下周一不用做现在的工作…", en: "If you didn't have to do your current job next Monday…" },
  resume: { zh: "要不要让我看看你的简历？", en: "Shall I take a look at your resume?" },
  jd: { zh: "贴一段真实 JD，我来校准差距。", en: "Paste a real JD and I'll calibrate the gap." },
};

const PROFILE_QUESTIONS = {
  name: { zh: "我该怎么称呼你？", en: "What should I call you?" },
  role: { zh: "你现在做什么工作？", en: "What do you do now?" },
  years: { zh: "你在现在的方向上积累多久了？", en: "How long have you been in this field?" },
  direction: { zh: "你现在的转型处在哪一步？", en: "Where are you in your transition?" },
} satisfies Record<string, Bi>;

const YEAR_OPTIONS: { value: string; label: Bi }[] = [
  { value: "0 到 1 年", label: { zh: "0 到 1 年", en: "0–1 year" } },
  { value: "2 到 4 年", label: { zh: "2 到 4 年", en: "2–4 years" } },
  { value: "5 到 8 年", label: { zh: "5 到 8 年", en: "5–8 years" } },
  { value: "8 年以上", label: { zh: "8 年以上", en: "8+ years" } },
];

const DIRECTION_OPTIONS: {
  value: PathType;
  title: Bi;
  desc: Bi;
}[] = [
  {
    value: "A",
    title: { zh: "还在探索，没有明确方向", en: "Still exploring, no clear direction yet" },
    desc: { zh: "先看清兴趣和可能的方向。", en: "Map your interests and possible directions first." },
  },
  {
    value: "B",
    title: { zh: "已有目标方向", en: "I already have a target direction" },
    desc: { zh: "围绕目标岗位看匹配和差距。", en: "Focus on fit and gaps for your target role." },
  },
];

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

  const [basics, setBasics] = useState<Basics>(() => {
    const type = searchParams.get("type") === "B" ? "B" : "A";
    return { name: "", currentRole: "", years: "", target: "", type };
  });
  const path: PathType = basics.type;

  const [hydrated, setHydrated] = useState(false);
  const [stage, setStage] = useState<Stage>("profile_name");
  const [profileError, setProfileError] = useState("");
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
  const [uploadingName, setUploadingName] = useState("");
  const [uploadError, setUploadError] = useState("");
  const [generating, setGenerating] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const syncedStageRef = useRef<Stage | null>(null);

  const { supported: voiceSupported, listening, interim, toggle: toggleVoice } =
    useVoiceInput({
      onFinal: (text) => setInput((prev) => (prev ? prev + " " + text : text)),
    });

  useEffect(() => {
    track(EVENTS.quizStart, { surface: "explore" });
  }, []);

  useEffect(() => {
    if (stage === "profile_name" || stage === "generating") return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [stage]);

  /* 进入不同阶段时，把输入框切到对应内容（首帧 / 草稿恢复时不覆盖） */
  useEffect(() => {
    if (syncedStageRef.current === null || syncedStageRef.current === stage) {
      syncedStageRef.current = stage;
      return;
    }
    syncedStageRef.current = stage;
    if (stage === "profile_name") setInput(basics.name);
    else if (stage === "profile_role") setInput(basics.currentRole);
    else if (stage === "profile_direction") setInput(basics.target);
    else if (stage === "open" || stage === "jd") setInput("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage]);

  /* 水合完成后再恢复草稿：SSR 与首帧都按空白渲染，避免 hydration 不一致 */
  useEffect(() => {
    const saved = readDraft();
    if (saved) {
      syncedStageRef.current = saved.stage;
      setBasics(saved.basics);
      setStage(saved.stage);
      setQuestionIndex(saved.questionIndex);
      setPendingOption(saved.pendingOption);
      setAnswers(saved.answers);
      setPainPoints(saved.painPoints);
      setInterestCards(saved.interestCards);
      setStartingPoint(saved.startingPoint);
      setPendingStarting(saved.pendingStarting);
      setOpenAnswer(saved.openAnswer);
      setJdText(saved.jdText);
      setResume(saved.resume);
      setInput(saved.input);
    }
    setHydrated(true);
  }, []);

  /* 同一轮作答的进度只存在 sessionStorage，刷新可恢复；开始生成报告后清掉 */
  useEffect(() => {
    if (!hydrated || stage === "generating") return;
    const snapshot: ExploreDraft = {
      basics,
      stage,
      questionIndex,
      pendingOption,
      answers,
      painPoints,
      interestCards,
      startingPoint,
      pendingStarting,
      openAnswer,
      jdText,
      resume,
      input,
    };
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify(snapshot));
    } catch {
      /* 存不下就算了，不影响作答 */
    }
  }, [
    hydrated,
    basics,
    stage,
    questionIndex,
    pendingOption,
    answers,
    painPoints,
    interestCards,
    startingPoint,
    pendingStarting,
    openAnswer,
    jdText,
    resume,
    input,
  ]);

  /* 切题时回到卡片顶部 */
  useEffect(() => {
    cardRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  }, [questionIndex, stage]);

  const currentQuestion = QUESTIONS[questionIndex];
  const currentOption = currentQuestion?.options.find((o) => o.key === pendingOption);

  const goBackQuestion = () => {
    if (questionIndex === 0) {
      setStage("profile_direction");
      return;
    }
    const prev = questionIndex - 1;
    setAnswers((old) => {
      const next = { ...old };
      QUESTIONS.slice(prev).forEach((q) => delete next[q.id]);
      return next;
    });
    setQuestionIndex(prev);
    setPendingOption(null);
  };

  /* ─── 四步建档：与问卷共用同一张卡片 ─── */

  const persistBasics = (next: Basics): StoredUser => {
    const now = Date.now();
    const prev = getStoredUser();
    const base: StoredUser =
      prev ?? {
        name: "",
        currentRole: "",
        years: "",
        skills: "",
        interests: "",
        target: "",
        type: null,
        createdAt: now,
        updatedAt: now,
      };
    const user: StoredUser = {
      ...base,
      name: next.name.trim(),
      currentRole: next.currentRole.trim(),
      years: next.years.trim(),
      target: next.type === "B" ? next.target.trim() : "",
      type: next.type,
      updatedAt: now,
      createdAt: base.createdAt || now,
    };
    storeUser(user);
    return user;
  };

  const goNextProfile = () => {
    const value = input.trim();

    if (stage === "profile_name") {
      if (!value) {
        setProfileError(isEn ? "Tell me what to call you first." : "先告诉我怎么称呼你～");
        return;
      }
      const next = { ...basics, name: value };
      setBasics(next);
      persistBasics(next);
      setProfileError("");
      setStage("profile_role");
      return;
    }

    if (stage === "profile_role") {
      if (!value) {
        setProfileError(isEn ? "Your current role helps me read your experience." : "写一句你现在的岗位或主要工作就好。");
        return;
      }
      const next = { ...basics, currentRole: value };
      setBasics(next);
      persistBasics(next);
      setProfileError("");
      setStage("profile_years");
      return;
    }

    if (stage === "profile_years") {
      if (!basics.years) {
        setProfileError(isEn ? "Pick the range closest to your experience." : "选一个最接近你年限的区间。");
        return;
      }
      setProfileError("");
      setStage("profile_direction");
      return;
    }

    if (stage === "profile_direction") {
      if (basics.type === "B" && !value) {
        setProfileError(isEn ? "Add your target role so I can calibrate the path." : "写一下你的目标岗位，我才能帮你校准路径。");
        return;
      }
      const next = { ...basics, target: basics.type === "B" ? value : "" };
      setBasics(next);
      const user = persistBasics(next);
      // 建档完成即落库，避免用户中途离开后丢失基础档案
      void syncUserToSupabase(user)
        .then((userId) => {
          if (userId) console.info("[Pathway] Profile synced:", userId);
        })
        .catch((err) => console.warn("[Pathway] Profile sync failed:", err));
      setProfileError("");
      setStage("questions");
    }
  };

  const goBackProfile = () => {
    setProfileError("");
    if (stage === "profile_role") setStage("profile_name");
    else if (stage === "profile_years") setStage("profile_role");
    else if (stage === "profile_direction") setStage("profile_years");
  };

  const chooseYear = (value: string) => {
    setProfileError("");
    setBasics((prev) => ({ ...prev, years: value }));
  };

  const chooseDirection = (type: PathType) => {
    setProfileError("");
    setBasics((prev) => ({ ...prev, type, target: type === "A" ? "" : prev.target }));
    if (type === "A") setInput("");
  };

  const submitDock = () => {
    if (stage === "profile_name" || stage === "profile_role") {
      goNextProfile();
      return;
    }
    if (stage === "open") {
      if (!input.trim()) {
        setStage("resume");
        return;
      }
      setOpenAnswer(input.trim());
      setInput("");
      setStage("resume");
    }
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
    setUploadingName(file.name);
    setUploadError("");
    try {
      const up = await uploadResumeFile(file);
      if (!up) {
        // 上传失败时不留下半份文件，让用户重试或跳过
        setResume({ fileName: "", storagePath: "", text: "", hasResume: false });
        setUploadError(isEn ? "Upload failed. Try again, or skip for now." : "上传失败，可以重试或先跳过。");
        return;
      }
      setResume({
        fileName: up.name || file.name,
        storagePath: up.path,
        text: up.text,
        hasResume: Boolean(up.path || up.text),
      });
    } finally {
      setUploading(false);
      setUploadingName("");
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
    clearExploreDraft();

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
  const totalScreens =
    4 + TOTAL_QUESTIONS + 1 + (hasInterests ? 1 : 0) + 1 + 1 + 1 + (hasJd ? 1 : 0);

  const progressPct = useMemo(() => {
    if (stage === "generating") return 100;
    let done = 0;
    if (stage === "profile_role") done = 1;
    else if (stage === "profile_years") done = 2;
    else if (stage === "profile_direction") done = 3;
    else if (stage === "questions") done = 4 + questionIndex;
    else if (stage === "pain") done = 4 + TOTAL_QUESTIONS;
    else if (stage === "interests") done = 4 + TOTAL_QUESTIONS + 1;
    else if (stage === "starting") done = 4 + TOTAL_QUESTIONS + 1 + (hasInterests ? 1 : 0);
    else if (stage === "open") done = 4 + TOTAL_QUESTIONS + 2 + (hasInterests ? 1 : 0);
    else if (stage === "resume") done = 4 + TOTAL_QUESTIONS + 3 + (hasInterests ? 1 : 0);
    else if (stage === "jd") done = 4 + TOTAL_QUESTIONS + 4 + (hasInterests ? 1 : 0);
    return Math.round(Math.min(1, done / totalScreens) * 100);
  }, [stage, questionIndex, hasInterests, totalScreens]);

  const part = stage !== "generating" ? PART[stage] : null;
  const heading = stage !== "generating" ? HEADING[stage] : null;

  const pager = useMemo(() => {
    if (stage === "profile_name") return "1 / 4";
    if (stage === "profile_role") return "2 / 4";
    if (stage === "profile_years") return "3 / 4";
    if (stage === "profile_direction") return "4 / 4";
    if (stage === "questions") return `${questionIndex + 1} / ${TOTAL_QUESTIONS}`;
    if (stage === "pain") return "1 / 1";
    if (stage === "interests") return `${interestCards.length} / 3`;
    if (stage === "starting") return "1 / 1";
    return "";
  }, [stage, questionIndex, interestCards.length]);

  const removeResume = () =>
    setResume({ fileName: "", storagePath: "", text: "", hasResume: false });

  const parsedChars = resume.text.replace(/\s/g, "").length;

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
                  stage !== "profile_name" &&
                  !window.confirm(
                    isEn
                      ? "Your answers won't be saved if you leave now. Leave anyway?"
                      : "离开后本次作答不会保存，确定退出吗？"
                  )
                ) {
                  return;
                }
                clearExploreDraft();
                router.push("/");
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
            <p className="mt-5 text-[11px] font-medium tracking-wide text-muted-foreground">
              {part ? `${isEn ? "PART" : "第"} ${part.index}${isEn ? " · " : " 部分 · "}${L(part.label)}` : ""}
            </p>
            <h1 className="mt-1 text-[17px] font-semibold leading-relaxed text-foreground">
              {heading ? L(heading) : ""}
            </h1>
          </div>

          {/* 首帧占位：水合完成前不渲染题目，避免与草稿状态不一致 */}
          {!hydrated && (
            <div className="mt-8">
              <SkeletonPanel lines={3} />
            </div>
          )}

          {/* 生成中 */}
          {hydrated && stage === "generating" && (
            <div className="mt-8">
              <SkeletonPanel lines={4} />
              <p className="mt-6 text-center text-sm text-muted-foreground">
                {isEn ? "Generating your report…" : "正在生成报告…"}
              </p>
            </div>
          )}

          {/* 题目卡片 */}
          {hydrated && stage !== "generating" && (
            <div className="mt-6">
              {/* 部分 / 进度 */}
              <div className="mb-5 flex items-center justify-between border-b border-black/[0.06] pb-2 text-[11px] text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <span className="text-[10px]">▤</span>
                  {part ? L(part.label) : ""}
                </span>
                <span className="inline-flex items-center gap-2">
                  {stage === "questions" && (
                    <button
                      onClick={goBackQuestion}
                      className="rounded px-1 text-sm leading-none text-muted-foreground transition-colors hover:text-brand"
                      aria-label={isEn ? "Previous question" : "上一题"}
                    >
                      ‹
                    </button>
                  )}
                  <span className="tabular-nums">{pager}</span>
                </span>
              </div>

              {/* 建档：昵称 */}
              {stage === "profile_name" && (
                <>
                  <p className="text-sm font-semibold text-foreground">{L(PROFILE_QUESTIONS.name)}</p>
                  <div className="relative mt-4">
                    <input
                      value={input + (interim ? " " + interim : "")}
                      onChange={(e) => {
                        setInput(e.target.value);
                        setProfileError("");
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          goNextProfile();
                        }
                      }}
                      placeholder={isEn ? "Your nickname" : "你的昵称"}
                      autoComplete="off"
                      className="h-11 w-full rounded-xl border border-black/[0.08] bg-white pl-3.5 pr-11 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-brand"
                    />
                    {voiceSupported && (
                      <button
                        onClick={toggleVoice}
                        className={`absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-sm transition-colors ${
                          listening ? "bg-brand text-white" : "text-muted-foreground hover:bg-muted hover:text-brand"
                        }`}
                        aria-label={isEn ? "Voice input" : "语音输入"}
                        title={isEn ? "Voice input" : "语音输入"}
                      >
                        🎙
                      </button>
                    )}
                  </div>
                  <div className="mt-4 flex items-center justify-end">
                    <button
                      onClick={goNextProfile}
                      disabled={!input.trim()}
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-brand px-4 py-1.5 text-xs font-medium text-white transition-opacity disabled:opacity-30"
                    >
                      {isEn ? "Continue" : "继续"} <span className="text-[10px]">↵</span>
                    </button>
                  </div>
                </>
              )}

              {/* 建档：当前岗位 */}
              {stage === "profile_role" && (
                <>
                  <p className="text-sm font-semibold text-foreground">{L(PROFILE_QUESTIONS.role)}</p>
                  <div className="relative mt-4">
                    <input
                      value={input + (interim ? " " + interim : "")}
                      onChange={(e) => {
                        setInput(e.target.value);
                        setProfileError("");
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          goNextProfile();
                        }
                      }}
                      placeholder={isEn ? "Your current role" : "你现在的岗位或主要工作"}
                      autoComplete="off"
                      className="h-11 w-full rounded-xl border border-black/[0.08] bg-white pl-3.5 pr-11 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-brand"
                    />
                    {voiceSupported && (
                      <button
                        onClick={toggleVoice}
                        className={`absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-sm transition-colors ${
                          listening ? "bg-brand text-white" : "text-muted-foreground hover:bg-muted hover:text-brand"
                        }`}
                        aria-label={isEn ? "Voice input" : "语音输入"}
                        title={isEn ? "Voice input" : "语音输入"}
                      >
                        🎙
                      </button>
                    )}
                  </div>
                  <div className="mt-4 flex items-center justify-between">
                    <button
                      onClick={goBackProfile}
                      className="text-xs text-muted-foreground hover:text-brand"
                    >
                      {isEn ? "Back" : "上一步"}
                    </button>
                    <button
                      onClick={goNextProfile}
                      disabled={!input.trim()}
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-brand px-4 py-1.5 text-xs font-medium text-white transition-opacity disabled:opacity-30"
                    >
                      {isEn ? "Continue" : "继续"} <span className="text-[10px]">↵</span>
                    </button>
                  </div>
                </>
              )}

              {/* 建档：年限 */}
              {stage === "profile_years" && (
                <>
                  <p className="text-sm font-semibold text-foreground">{L(PROFILE_QUESTIONS.years)}</p>
                  <div className="mt-3 space-y-0.5">
                    {YEAR_OPTIONS.map((opt, idx) => {
                      const active = basics.years === opt.value;
                      return (
                        <button
                          key={opt.value}
                          onClick={() => chooseYear(opt.value)}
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
                          <span className="text-sm">{L(opt.label)}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="mt-4 flex justify-between">
                    <button
                      onClick={goBackProfile}
                      className="text-xs text-muted-foreground hover:text-brand"
                    >
                      {isEn ? "Back" : "上一步"}
                    </button>
                    <button
                      onClick={goNextProfile}
                      disabled={!basics.years}
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-brand px-4 py-1.5 text-xs font-medium text-white transition-opacity disabled:opacity-30"
                    >
                      {isEn ? "Continue" : "继续"} <span className="text-[10px]">↵</span>
                    </button>
                  </div>
                </>
              )}

              {/* 建档：转型方向 */}
              {stage === "profile_direction" && (
                <>
                  <p className="text-sm font-semibold text-foreground">{L(PROFILE_QUESTIONS.direction)}</p>
                  <div className="mt-3 space-y-1.5">
                    {DIRECTION_OPTIONS.map((opt) => {
                      const active = basics.type === opt.value;
                      return (
                        <button
                          key={opt.value}
                          onClick={() => chooseDirection(opt.value)}
                          className={`w-full rounded-xl border px-3 py-2.5 text-left transition-colors ${
                            active
                              ? "border-brand/30 bg-brand-light/70 text-brand"
                              : "border-black/[0.05] bg-white text-foreground hover:border-black/10"
                          }`}
                        >
                          <p className="text-sm font-medium">
                            {opt.value}. {L(opt.title)}
                          </p>
                          <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                            {L(opt.desc)}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                  <div className="mt-4 flex justify-between">
                    <button
                      onClick={goBackProfile}
                      className="text-xs text-muted-foreground hover:text-brand"
                    >
                      {isEn ? "Back" : "上一步"}
                    </button>
                    <button
                      onClick={goNextProfile}
                      disabled={basics.type === "B" && !input.trim()}
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-brand px-4 py-1.5 text-xs font-medium text-white transition-opacity disabled:opacity-30"
                    >
                      {isEn ? "Start" : "开始测评"} <span className="text-[10px]">↵</span>
                    </button>
                  </div>
                </>
              )}

              {/* 建档提示 */}
              {stage.startsWith("profile") && profileError && (
                <p className="mt-3 text-[11px] text-amber-700">{profileError}</p>
              )}

              {/* 情境题 */}
              {stage === "questions" && currentQuestion && (
                <>
                  <p className="mb-3 text-sm font-semibold text-foreground">{L(currentQuestion.text)}</p>
                  <div className="space-y-0.5">
                    {currentQuestion.options.map((opt, idx) => (
                      <OptionRow
                        key={opt.key}
                        label={L(opt.label)}
                        index={idx}
                        active={pendingOption === opt.key}
                        onClick={() => setPendingOption(opt.key)}
                      />
                    ))}
                  </div>
                  <div className="mt-4 flex items-center justify-end gap-3">
                    <button
                      onClick={confirmAnswer}
                      disabled={!pendingOption}
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-brand px-4 py-1.5 text-xs font-medium text-white transition-opacity disabled:opacity-30"
                    >
                      {isEn ? "Confirm" : "确认"} <span className="text-[10px]">↵</span>
                    </button>
                  </div>
                </>
              )}

              {/* 卡点 */}
              {stage === "pain" && (
                <>
                  <p className="mb-3 text-sm font-semibold text-foreground">{L(FLOW.pain.title)}</p>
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
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-brand px-4 py-1.5 text-xs font-medium text-white transition-opacity disabled:opacity-30"
                    >
                      {isEn ? "Confirm" : "确认"} <span className="text-[10px]">↵</span>
                    </button>
                  </div>
                </>
              )}

              {/* 兴趣卡片 */}
              {stage === "interests" && (
                <>
                  <p className="mb-3 text-sm font-semibold text-foreground">{L(FLOW.interests.title)}</p>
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
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-brand px-4 py-1.5 text-xs font-medium text-white transition-opacity disabled:opacity-30"
                    >
                      {isEn ? "Confirm" : "确认"} <span className="text-[10px]">↵</span>
                    </button>
                  </div>
                </>
              )}

              {/* 起点 */}
              {stage === "starting" && (
                <>
                  <p className="mb-3 text-sm font-semibold text-foreground">{L(FLOW.starting.title)}</p>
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
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-brand px-4 py-1.5 text-xs font-medium text-white transition-opacity disabled:opacity-30"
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
                  <textarea
                    rows={4}
                    value={input + (interim ? " " + interim : "")}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder={
                      listening ? t("input.placeholderListening") : t("input.placeholderOpen")
                    }
                    className="mt-4 w-full resize-y rounded-xl border border-black/[0.08] bg-white p-3.5 text-sm leading-relaxed text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-brand"
                  />
                  <div className="mt-4 flex items-center justify-between">
                    <button
                      onClick={() => setStage("starting")}
                      className="text-xs text-muted-foreground hover:text-brand"
                    >
                      {isEn ? "Back" : "上一步"}
                    </button>
                    <div className="flex items-center gap-2">
                      {voiceSupported && (
                        <button
                          onClick={toggleVoice}
                          className={`flex h-8 w-8 items-center justify-center rounded-lg text-sm transition-colors ${
                            listening ? "bg-brand text-white" : "bg-muted text-muted-foreground hover:text-brand"
                          }`}
                          aria-label={isEn ? "Voice input" : "语音输入"}
                          title={isEn ? "Voice input" : "语音输入"}
                        >
                          🎙
                        </button>
                      )}
                      <button
                        onClick={() => setStage("resume")}
                        className="text-xs text-muted-foreground transition-colors hover:text-brand"
                      >
                        {L(FLOW.open.skip)}
                      </button>
                      <button
                        onClick={submitDock}
                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-brand px-4 py-1.5 text-xs font-medium text-white"
                      >
                        {isEn ? "Continue" : "继续"} <span className="text-[10px]">↵</span>
                      </button>
                    </div>
                  </div>
                </>
              )}

              {/* 简历：上传后停在本页，确认后才继续 */}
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
                        : resume.fileName
                        ? isEn
                          ? "Replace file"
                          : "重新上传"
                        : L(FLOW.resume.upload)}
                    </button>
                    <button
                      onClick={() => afterResume(resume)}
                      disabled={uploading}
                      className="rounded-xl border border-black/[0.08] bg-white px-4 py-2.5 text-sm text-foreground transition-colors hover:bg-muted disabled:opacity-40"
                    >
                      {resume.fileName ? (isEn ? "Continue" : "继续") : L(FLOW.resume.later)}
                    </button>
                  </div>
                  {uploadError && <p className="mt-2 text-[11px] text-rose-600">{uploadError}</p>}
                  {resume.fileName && (
                    <div className="mt-3 flex items-start justify-between gap-3 text-[11px] leading-5 text-muted-foreground">
                      <p>
                        {t("resume.selected", { name: resume.fileName })}
                        {resume.text
                          ? ` · ${L(FLOW.resume.parsed).replace("{count}", String(parsedChars))}`
                          : ""}
                      </p>
                      <button
                        onClick={removeResume}
                        disabled={uploading}
                        className="shrink-0 text-muted-foreground transition-colors hover:text-brand"
                      >
                        {isEn ? "Remove" : "删除"}
                      </button>
                    </div>
                  )}
                </>
              )}

              {/* JD */}
              {stage === "jd" && (
                <>
                  <p className="text-sm font-semibold text-foreground">{L(FLOW.jd.title)}</p>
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

          <p className="mt-6 border-t border-black/[0.05] pt-4 text-center text-[10px] leading-relaxed text-muted-foreground">
            {t("disclosure.ai")}
          </p>
        </div>

      </main>
    </div>
  );
}

/** 选项行：左侧字母序号 + 整行可点 */
function OptionRow({
  label,
  index,
  active,
  onClick,
}: {
  label: string;
  index: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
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
}
