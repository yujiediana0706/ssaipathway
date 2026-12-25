/* ───────────────────────────────────────────────
 *  知途星图 · 测评类型定义
 *  题库/计分规则见 questionnaire.ts、scoring.ts
 * ─────────────────────────────────────────────── */

export type Locale = "zh" | "en";

/** 中英双语文本 */
export interface Bi {
  zh: string;
  en: string;
}

export const STAR_KEYS = [
  "vision",
  "navigation",
  "curiosity",
  "confidence",
  "network",
] as const;

export type StarKey = (typeof STAR_KEYS)[number];

export type WorkStyleKey = "analysis" | "collaboration" | "action" | "steady";

export type InterestTypeKey =
  | "explore" // 探究
  | "create" // 创造
  | "drive" // 推动
  | "companion" // 陪伴
  | "order" // 秩序
  | "build"; // 动手

export type FeasibilityKey = "high" | "medium" | "low";

export type PathType = "A" | "B";

/** 用户对单题的选择（含得分与风格，便于回放与 AI 引用） */
export interface AssessmentAnswer {
  option: string;
  label: string;
  score: number;
  style: WorkStyleKey;
}

export interface StarLevelTitles {
  low: Bi;
  mid: Bi;
  high: Bi;
}

export interface StarMeta {
  key: StarKey;
  name: Bi;
  trait: Bi;
  /** 一句话小注 */
  note: Bi;
  /** 1-2 星 / 3 星 / 4-5 星 的分级称号 */
  titles: StarLevelTitles;
  bright: Bi;
  dim: Bi;
  emoji: string;
}

export interface DirectionSuggestion {
  key: string;
  title: Bi;
  description: Bi;
  interestType: InterestTypeKey;
  interestLabel: Bi;
  skills: Bi[];
  /** primary = 主推；reference = 参考 */
  priority: "primary" | "reference";
}

/** 完整测评结果：落 localStorage，并作为结构化输入交给 AI */
export interface AssessmentResult {
  version: 1;
  path: PathType;
  answers: Record<string, AssessmentAnswer>;
  stars: Record<StarKey, number>;
  ranking: StarKey[];
  brightest: StarKey;
  toLight: StarKey;
  typeKey: string;
  typeName: Bi;
  typeTagline: Bi;
  /** B 路径的目标岗位（目的地星） */
  target?: string;
  styleCounts: Record<WorkStyleKey, number>;
  workStyle: WorkStyleKey;
  interestCards: string[];
  interestTypes: InterestTypeKey[];
  painPoints: string[];
  startingPoint: string;
  directions: DirectionSuggestion[];
  feasibility: FeasibilityKey;
  openAnswer?: string;
  createdAt: number;
}
