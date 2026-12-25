import {
  DIRECTION_LIBRARY,
  INTEREST_CARDS,
  INTEREST_TYPE_LABELS,
  PAIN_POINTS,
  QUESTIONS,
  QUESTIONS_BY_STAR,
  STARS,
  STAR_TYPES,
  STARTING_POINTS,
  TARGET_KEYWORD_RULES,
  WORK_STYLES,
  WORK_STYLE_ORDER,
  type StarType,
} from "./questionnaire";
import {
  STAR_KEYS,
  type AssessmentAnswer,
  type AssessmentResult,
  type DirectionSuggestion,
  type FeasibilityKey,
  type InterestTypeKey,
  type PathType,
  type StarKey,
  type WorkStyleKey,
} from "./types";

export interface AssessmentInput {
  path: PathType;
  answers: Record<string, AssessmentAnswer>;
  painPoints: string[];
  interestCards: string[];
  startingPoint: string;
  openAnswer?: string;
  /** 仅路径 B：用户填写的目标岗位 */
  target?: string;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 每颗星 = 该星各题得分的平均值，四舍五入到整数，最低 1 */
export function computeStars(answers: Record<string, AssessmentAnswer>): Record<StarKey, number> {
  const out = {} as Record<StarKey, number>;
  for (const star of STAR_KEYS) {
    const ids = QUESTIONS_BY_STAR[star] ?? [];
    const scores = ids
      .map((id) => answers[id]?.score)
      .filter((v): v is number => typeof v === "number");
    const avg = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 1;
    out[star] = clamp(Math.round(avg), 1, 5);
  }
  return out;
}

/** 按级别从高到低排序；并列时按规划力、执行力、尝鲜力、自信力、协作力的固定顺序 */
export function rankStars(stars: Record<StarKey, number>): StarKey[] {
  return [...STAR_KEYS].sort(
    (a, b) => stars[b] - stars[a] || STAR_KEYS.indexOf(a) - STAR_KEYS.indexOf(b)
  );
}

export type StarLevelBand = "low" | "mid" | "high";

/** 1-2 星为低档，3 星为中档，4-5 星为高档 */
export function getStarBand(level: number): StarLevelBand {
  if (level >= 4) return "high";
  if (level === 3) return "mid";
  return "low";
}

/** 某个维度在某个星级下的分级称号 */
export function getStarTitle(star: StarKey, level: number) {
  return STARS[star].titles[getStarBand(level)];
}

/** 取排名前两颗星，按固定顺序组成键（如执行力+尝鲜力 = 12） */
export function computeTypeKey(ranking: StarKey[]): string {
  const idx = ranking
    .slice(0, 2)
    .map((k) => STAR_KEYS.indexOf(k))
    .sort((a, b) => a - b);
  return `${idx[0]}${idx[1]}`;
}

/**
 * 星格判定：先看两种特殊情况，再取最亮两颗星的组合。
 * 1. 五项均 >= 4 星 → 五边形战士
 * 2. 五项最高分 <= 3 星 → 慢热潜力股
 */
export function resolveStarType(
  stars: Record<StarKey, number>,
  ranking: StarKey[]
): { key: string; type: StarType } {
  const values = STAR_KEYS.map((k) => stars[k]);
  if (values.every((v) => v >= 4)) {
    return { key: "penta", type: STAR_TYPES.penta };
  }
  if (Math.max(...values) <= 3) {
    return { key: "slow", type: STAR_TYPES.slow };
  }
  const key = computeTypeKey(ranking);
  return { key, type: STAR_TYPES[key] ?? STAR_TYPES["01"] };
}

export function computeWorkStyle(answers: Record<string, AssessmentAnswer>): {
  counts: Record<WorkStyleKey, number>;
  workStyle: WorkStyleKey;
} {
  const counts: Record<WorkStyleKey, number> = {
    analysis: 0,
    collaboration: 0,
    action: 0,
    steady: 0,
  };
  for (const q of QUESTIONS) {
    const answer = answers[q.id];
    if (answer) counts[answer.style] += 1;
  }
  let workStyle: WorkStyleKey = "analysis";
  let best = -1;
  for (const key of WORK_STYLE_ORDER) {
    if (counts[key] > best) {
      best = counts[key];
      workStyle = key;
    }
  }
  return { counts, workStyle };
}

/** 兴趣线索：数量多的在前；并列时先选的在前；只出现一类时补默认第二类 */
export function computeInterestTypes(cardIds: string[]): InterestTypeKey[] {
  const order: InterestTypeKey[] = [];
  const counts: Partial<Record<InterestTypeKey, { count: number; first: number }>> = {};

  cardIds.forEach((id, index) => {
    const card = INTEREST_CARDS.find((c) => c.id === id);
    if (!card) return;
    if (!counts[card.type]) {
      counts[card.type] = { count: 0, first: index };
      order.push(card.type);
    }
    counts[card.type]!.count += 1;
  });

  const sorted = order
    .slice()
    .sort((a, b) => {
      const ca = counts[a]!;
      const cb = counts[b]!;
      return cb.count - ca.count || ca.first - cb.first;
    })
    .slice(0, 2);

  if (sorted.length === 0) return ["explore", "drive"];
  if (sorted.length === 1) {
    const second: InterestTypeKey = sorted[0] === "drive" ? "explore" : "drive";
    return [sorted[0], second];
  }
  return sorted;
}

/** 路径 B：目标岗位关键词 → 兴趣类型，未命中时落到「推动」 */
export function matchTargetInterestType(target: string): InterestTypeKey {
  const text = (target || "").toLowerCase();
  for (const rule of TARGET_KEYWORD_RULES) {
    if (rule.keywords.some((kw) => text.includes(kw.toLowerCase()))) return rule.type;
  }
  return "drive";
}

function buildTypeADirections(interestTypes: InterestTypeKey[]): DirectionSuggestion[] {
  const first = interestTypes[0] ?? "explore";
  const second = interestTypes[1] ?? "drive";
  const firstLib = DIRECTION_LIBRARY[first] ?? [];
  const secondLib = DIRECTION_LIBRARY[second] ?? [];

  const picks: DirectionSuggestion[] = [];
  if (firstLib[0]) picks.push({ ...firstLib[0], priority: "primary" });
  if (firstLib[1]) picks.push({ ...firstLib[1], priority: "reference" });
  if (secondLib[0]) picks.push({ ...secondLib[0], priority: "reference" });

  const seen = new Set<string>();
  return picks.filter((d) => {
    if (!d || seen.has(d.key)) return false;
    seen.add(d.key);
    return true;
  });
}

function buildTypeBDirections(target: string): DirectionSuggestion[] {
  const type = matchTargetInterestType(target);
  const label = INTEREST_TYPE_LABELS[type];
  const lib = DIRECTION_LIBRARY[type] ?? [];
  const best = matchTargetLibraryItem(lib, target);
  const primary: DirectionSuggestion = {
    key: "user_target",
    title: { zh: target, en: target },
    description: {
      zh: `你指定的目标方向。先按「${best?.title.zh ?? label.zh}」的能力模型准备，再用真实 JD 校准差距。`,
      en: `Your chosen target. Prepare against the ${best?.title.en ?? label.en} capability model first, then calibrate the gap with a real JD.`,
    },
    interestType: type,
    interestLabel: label,
    skills: best?.skills ?? [],
    priority: "primary",
  };

  // B 模式只给目标岗位本身，避免把同兴趣类型下不相关的岗位带进报告。
  return [primary];
}

/** 在兴趣类型的方向库里，挑出与目标岗位最接近的能力模型 */
function matchTargetLibraryItem(
  lib: DirectionSuggestion[],
  target: string
): DirectionSuggestion | undefined {
  if (lib.length === 0) return undefined;
  const text = (target || "").toLowerCase();

  const hints: Record<string, string[]> = {
    customer_success: ["客户成功", "客户运营", "续费", "csm", "customer success"],
    learning_designer: ["培训", "学习设计", "课程", "讲师", "教研", "teacher", "training", "learning"],
    product_manager: ["产品经理", "product manager"],
    project_ops_manager: ["项目经理", "运营经理", "project manager"],
    ux_researcher: ["用户研究", "用研", "researcher"],
    data_analyst: ["数据分析", "analyst", "data"],
    ux_designer: ["体验设计", "交互设计", "ux", "designer"],
    design_strategist: ["设计策略", "design strateg"],
    ops_process_manager: ["流程", "运营流程", "process"],
    pmo: ["pmo", "项目管控"],
    software_engineer: ["软件工程师", "开发工程师", "software engineer"],
    support_engineer: ["技术支持", "support engineer"],
  };

  let best = lib[0];
  let bestScore = -1;
  for (const item of lib) {
    let score = 0;
    const titleZh = item.title.zh.toLowerCase();
    const titleEn = item.title.en.toLowerCase();
    if (text.includes(titleZh) || text.includes(titleEn)) score += 10;
    if (titleZh.includes(text) || titleEn.includes(text)) score += 8;
    for (const token of `${titleZh} ${titleEn}`.split(/[\s/、]+/)) {
      if (token.length >= 2 && text.includes(token)) score += 4;
    }
    for (const hint of hints[item.key] ?? []) {
      if (text.includes(hint.toLowerCase())) score += 6;
    }
    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }
  return best;
}

function computeFeasibility(stars: Record<StarKey, number>): FeasibilityKey {
  const values = STAR_KEYS.map((k) => stars[k]);
  const avg = values.reduce((a, b) => a + b, 0) / values.length;
  if (avg >= 4) return "high";
  if (avg >= 3) return "medium";
  return "low";
}

export function computeAssessment(input: AssessmentInput): AssessmentResult {
  const stars = computeStars(input.answers);
  const ranking = rankStars(stars);
  const { key: typeKey, type } = resolveStarType(stars, ranking);
  const { counts, workStyle } = computeWorkStyle(input.answers);

  const interestTypes =
    input.path === "A"
      ? computeInterestTypes(input.interestCards)
      : [matchTargetInterestType(input.target || "")];

  const directions =
    input.path === "B" && input.target
      ? buildTypeBDirections(input.target)
      : buildTypeADirections(interestTypes);

  return {
    version: 1,
    path: input.path,
    answers: input.answers,
    stars,
    ranking,
    brightest: ranking[0],
    toLight: ranking[ranking.length - 1],
    typeKey,
    typeName: type.name,
    typeTagline: type.tagline,
    target: input.path === "B" ? input.target?.trim() || undefined : undefined,
    styleCounts: counts,
    workStyle,
    interestCards: input.interestCards,
    interestTypes,
    painPoints: input.painPoints,
    startingPoint: input.startingPoint,
    directions,
    feasibility: computeFeasibility(stars),
    openAnswer: input.openAnswer?.trim() || undefined,
    createdAt: Date.now(),
  };
}

/* ───────────────────────────────────────────────
 *  给 AI 的结构化测评摘要（中文，禁止改写数值）
 * ─────────────────────────────────────────────── */

const FEASIBILITY_ZH: Record<FeasibilityKey, string> = {
  high: "较高可行性",
  medium: "中等可行性",
  low: "需要更多准备",
};

export function formatAssessmentForPrompt(a: AssessmentResult): string {
  const starLine = STAR_KEYS.map(
    (k) => `${STARS[k].name.zh} ${a.stars[k]}/5（${getStarTitle(k, a.stars[k]).zh}）`
  ).join("、");
  const rankLine = a.ranking.map((k) => STARS[k].name.zh).join(" > ");
  const styleLine = WORK_STYLE_ORDER.map(
    (k) => `${WORK_STYLES[k].name.zh} ${a.styleCounts[k]}/9`
  ).join("、");
  const workStyle = WORK_STYLES[a.workStyle];
  const painLabels = a.painPoints
    .map((id) => PAIN_POINTS.find((p) => p.id === id)?.label.zh)
    .filter(Boolean)
    .join("、");
  const painAdvice = a.painPoints
    .map((id) => {
      const p = PAIN_POINTS.find((x) => x.id === id);
      return p ? `${p.label.zh} → ${p.advice.zh}` : "";
    })
    .filter(Boolean)
    .join("；");
  const starting = STARTING_POINTS.find((s) => s.id === a.startingPoint);
  const interests = a.interestTypes
    .map((t) => INTEREST_TYPE_LABELS[t].zh)
    .join("、");
  const directionLine = a.directions
    .map((d) => {
      const skills = d.skills.map((s) => s.zh).join("/");
      return `${d.priority === "primary" ? "主推" : "参考"}：${d.title.zh}（${d.description.zh}；关键技能：${skills}）`;
    })
    .join("；");

  return [
    `- 测评路径：${a.path === "A" ? "A 探索型（没有明确方向）" : "B 目标型（已有目标岗位）"}`,
    `- 五颗星等级（1-5）：${starLine}`,
    `- 星序（高→低）：${rankLine}`,
    `- 最亮星：${STARS[a.brightest].name.zh}（${getStarTitle(a.brightest, a.stars[a.brightest]).zh}）；待点亮星：${STARS[a.toLight].name.zh}（${getStarTitle(a.toLight, a.stars[a.toLight]).zh}）`,
    `- 星格（12 种）：${a.typeKey} ${a.typeName.zh}——${a.typeTagline.zh}`,
    a.target ? `- 目的地星（B 路径目标岗位）：${a.target}` : "",
    `- 职场风格：${workStyle.name.zh}（${workStyle.nickname.zh}），九题选择分布：${styleLine}`,
    `- 兴趣线索：${interests || "未提供"}`,
    `- 用户所选卡点：${painLabels || "未选择"}${painAdvice ? `；对应建议：${painAdvice}` : ""}`,
    `- 起点语气：${starting ? starting.tone.zh : "未选择"}`,
    `- 方向：${directionLine || "未生成"}`,
    `- 基于星图的转型可行性：${FEASIBILITY_ZH[a.feasibility]}`,
    a.openAnswer ? `- 用户开放题原文（最高优先级意愿来源）：${a.openAnswer}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** 报告页/兜底文案用的紧凑摘要 */
export function summarizeAssessment(a: AssessmentResult, locale: "zh" | "en"): string {
  const lang = locale === "en" ? "en" : "zh";
  if (lang === "en") {
    return `Brightest star: ${STARS[a.brightest].name.en}; star to light up: ${STARS[a.toLight].name.en}; work style: ${WORK_STYLES[a.workStyle].name.en}.`;
  }
  return `最亮星是「${STARS[a.brightest].name.zh}」，待点亮的是「${STARS[a.toLight].name.zh}」，职场风格偏「${WORK_STYLES[a.workStyle].name.zh}」。`;
}
