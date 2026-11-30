import type { AssessmentResult } from "./assessment/types";

export interface UserProfile {
  id: string;
  name: string;
  currentRole: string;
  targetRole?: string;
  skills: string[];
  experience: string;
  interests?: string;
  personality?: string;
  coachNote?: string;
  archetype?: string;
  resumeStoragePath?: string;
  resumeContent?: string;
  /** 客户端已抽取出的简历全文（优先于从存储重新下载） */
  resumeText?: string;
  /** 路径 B 粘贴的目标岗位 JD 原文 */
  jdText?: string;
  /** 星图测评的结构化结果 */
  assessment?: AssessmentResult;
  exploreAnswers?: Record<string, string>;
  archetypeScores?: Record<string, number>;
  focusDirection?: string;
}

export interface DiagnosticReport {
  id: string;
  userId: string;
  createdAt: string;
  matchScore?: number;
  aiReplaceRisk?: number;
  aiReplaceAnalysis?: string;
  riskPoints?: string[];
  currentAssessment: string;
  feasibility: string;
  feasibilityExplanation: string;
  skillsToAcquire: { name: string; priority: "high" | "medium" | "low"; description?: string }[];
  actionPlan: { phase: string; duration?: string; title?: string; steps?: string[]; details?: string[] }[];
  possiblePaths: { title: string; description: string; tags?: string[]; matchScore?: number }[];
  resumeSummary?: string;
  choiceAnalysis?: string;
  recommendedCompanies?: { name: string; position: string; reason: string }[];
}

export interface CoachProfile {
  id: string;
  name: string;
  avatar: string;
  headline: string;
  industry: string;
  yearsExperience: number;
  ratePerHour: number;
  availableSlots: { day: string; time: string }[];
  rating: number;
  sessionsCount: number;
  coachType?: string;
}

export interface Task {
  id: string;
  userId: string;
  title: string;
  completed: boolean;
  category: "skill" | "task" | "milestone";
  dueDate?: string;
}
