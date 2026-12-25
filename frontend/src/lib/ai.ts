import { GoogleGenAI } from "@google/genai";
import type { UserProfile, DiagnosticReport } from "./types";
import { formatAssessmentForPrompt } from "./assessment/scoring";
import { STAR_KEYS } from "./assessment/types";
import { STARS, WORK_STYLES } from "./assessment/questionnaire";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface TokenUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

export interface GLMChoice {
  index: number;
  message: {
    role: string;
    content: string;
  };
  finish_reason: string;
}

export interface GLMResponse {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: GLMChoice[];
  usage: TokenUsage;
}

export interface GLMStreamChunk {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: {
    index: number;
    delta: {
      role?: string;
      content?: string;
    };
    finish_reason: string | null;
  }[];
}

export type DiagnosticReportInput = UserProfile;

export interface CoachContext {
  userProfile?: UserProfile;
  conversationHistory?: ChatMessage[];
  currentTopic?: string;
}

const DEFAULT_ENDPOINT =
  "https://open.bigmodel.cn/api/paas/v4/chat/completions";
const DEFAULT_MODEL = "glm-4-flash";

function getGLMConfig() {
  const apiKey = process.env.GLM_API_KEY ?? "";
  // 允许 endpoint 被错误地包上反引号时容错
  const rawEndpoint = process.env.GLM_API_ENDPOINT ?? DEFAULT_ENDPOINT;
  const endpoint = rawEndpoint.replace(/^[`"'\s]+|[`"'\s]+$/g, "");
  const model = process.env.GLM_MODEL ?? DEFAULT_MODEL;
  return { apiKey, endpoint, model };
}

// ================ Gemini（默认主模型） ================
// 优先用 Vertex AI（Cloud Run 服务账号直连，无需 API Key）；
// 本地开发或未配置项目时，可用 GEMINI_API_KEY 走 Gemini Developer API。
const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";
const DEFAULT_GEMINI_LOCATION = "us-central1";

function getGeminiConfig() {
  const apiKey = (process.env.GEMINI_API_KEY ?? "").trim();
  const project = (process.env.GOOGLE_CLOUD_PROJECT ?? "").trim();
  const location = (process.env.GEMINI_LOCATION ?? DEFAULT_GEMINI_LOCATION).trim();
  const model = (process.env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL).trim();
  // Vertex AI 需要凭证：显式配置服务账号文件，或由 GEMINI_VERTEX=1 声明运行在 GCP 环境
  const credentialFile = (process.env.GOOGLE_APPLICATION_CREDENTIALS ?? "").trim();
  const vertexReady = Boolean(credentialFile) || process.env.GEMINI_VERTEX === "1";
  return {
    apiKey,
    project,
    location,
    model,
    enabled: Boolean(apiKey) || (Boolean(project) && vertexReady),
  };
}

/**
 * Gemini 全部 target 失败后进入冷却期，期间直接走备用供应商（GLM），
 * 避免每次 AI 调用都重复探测不可用的 Vertex 凭证，拖慢整体响应。
 */
const GEMINI_COOLDOWN_MS = 30 * 60 * 1000;
let geminiCooldownUntil = 0;

function geminiAvailable(): boolean {
  return getGeminiConfig().enabled && Date.now() > geminiCooldownUntil;
}

interface GeminiTarget {
  model: string;
  location: string;
}

// Vertex AI 的模型可用性跟项目/区域强相关，配置的模型不可用时依次探测这些候选
const GEMINI_FALLBACK_TARGETS: GeminiTarget[] = [
  { model: "gemini-2.5-flash", location: "us-central1" },
  { model: "gemini-2.5-flash", location: "global" },
  { model: "gemini-3.5-flash", location: "global" },
  { model: "gemini-2.0-flash-001", location: "us-central1" },
];

const geminiClients = new Map<string, GoogleGenAI>();

function geminiClientFor(location: string): GoogleGenAI {
  const { apiKey, project } = getGeminiConfig();
  const key = `${apiKey}|${project}|${location}`;
  const cached = geminiClients.get(key);
  if (cached) return cached;
  const client = apiKey
    ? new GoogleGenAI({ apiKey })
    : new GoogleGenAI({ vertexai: true, project, location });
  geminiClients.set(key, client);
  return client;
}

/** 本次进程内已验证可用的目标，命中后优先使用，避免每次都重复探测 */
let workingTarget: GeminiTarget | null = null;

function getGeminiTargets(): GeminiTarget[] {
  const { apiKey, model, location } = getGeminiConfig();
  const configured: GeminiTarget = { model, location };
  // 显式用 API Key 时不存在区域概念，只按配置的模型调用
  if (apiKey) return [configured];

  const targets = [configured];
  for (const candidate of GEMINI_FALLBACK_TARGETS) {
    if (!targets.some((t) => t.model === candidate.model && t.location === candidate.location)) {
      targets.push(candidate);
    }
  }
  if (!workingTarget) return targets;
  return [
    workingTarget,
    ...targets.filter(
      (t) => !(t.model === workingTarget!.model && t.location === workingTarget!.location)
    ),
  ];
}

function splitSystemPrompt(messages: ChatMessage[], systemPrompt?: string) {
  const inline = messages
    .filter((m) => m.role === "system")
    .map((m) => m.content);
  const system = [systemPrompt, ...inline].filter(Boolean).join("\n\n").trim();
  const contents = messages
    .filter((m) => m.role !== "system")
    .map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }));
  return { system: system || undefined, contents };
}

/**
 * Gemini 的 systemInstruction 必须是 Content 对象；
 * 部分接入点仍会忽略它，因此同时把系统指令内联为第一条 user 消息，保证生效。
 */
function toSystemInstruction(system?: string) {
  return system ? { role: "system" as const, parts: [{ text: system }] } : undefined;
}

function inlineSystem(system: string | undefined, contents: { role: string; parts: { text: string }[] }[]) {
  if (!system) return contents;
  return [
    {
      role: "user",
      parts: [{ text: `【系统指令｜优先级最高，必须严格遵守】\n${system}` }],
    },
    ...contents,
  ];
}

interface ModelCallOptions {
  temperature?: number;
  maxTokens?: number;
  json?: boolean;
  /** 覆盖默认模型（如简历优化使用更强模型） */
  model?: string;
  /** 是否启用深度思考（GLM 4.5+ 支持；结构化输出场景可关闭以提速） */
  thinking?: boolean;
}

async function geminiCall(
  messages: ChatMessage[],
  systemPrompt: string | undefined,
  opts: ModelCallOptions
): Promise<{ content: string; usage?: TokenUsage }> {
  const { system, contents } = splitSystemPrompt(messages, systemPrompt);
  const errors: string[] = [];
  // Gemini 2.5+ 会先消耗思考 token，必须留出额外预算，否则正文会被截断
  const outputBudget = (opts.maxTokens ?? 2048) + 2048;

  for (const target of getGeminiTargets()) {
    try {
      const response = await geminiClientFor(target.location).models.generateContent({
        model: target.model,
        contents: inlineSystem(system, contents) as never,
        config: {
          systemInstruction: toSystemInstruction(system),
          temperature: opts.temperature ?? 0.7,
          maxOutputTokens: outputBudget,
          ...(opts.json ? { responseMimeType: "application/json" } : {}),
        },
      });
      if (!workingTarget) {
        console.info(`[AI] Gemini target resolved: ${target.model}@${target.location}`);
      }
      workingTarget = target;
      const meta = response.usageMetadata;
      return {
        content: response.text ?? "",
        usage: meta
          ? {
              prompt_tokens: meta.promptTokenCount ?? 0,
              completion_tokens: meta.candidatesTokenCount ?? 0,
              total_tokens: meta.totalTokenCount ?? 0,
            }
          : undefined,
      };
    } catch (error) {
      errors.push(`${target.model}@${target.location}: ${(error as Error).message.slice(0, 160)}`);
    }
  }
  geminiCooldownUntil = Date.now() + GEMINI_COOLDOWN_MS;
  throw new Error(`All Gemini targets failed: ${errors.join(" | ")}`);
}

async function geminiCallStream(
  messages: ChatMessage[],
  systemPrompt: string | undefined
): Promise<ReadableStream<Uint8Array>> {
  const { system, contents } = splitSystemPrompt(messages, systemPrompt);
  const errors: string[] = [];
  let stream: Awaited<ReturnType<GoogleGenAI["models"]["generateContentStream"]>> | null = null;

  for (const target of getGeminiTargets()) {
    try {
      stream = await geminiClientFor(target.location).models.generateContentStream({
        model: target.model,
        contents: inlineSystem(system, contents) as never,
        config: {
          systemInstruction: toSystemInstruction(system),
          temperature: 0.7,
          maxOutputTokens: 2048,
        },
      });
      workingTarget = target;
      break;
    } catch (error) {
      errors.push(`${target.model}@${target.location}: ${(error as Error).message.slice(0, 160)}`);
    }
  }
  if (!stream) {
    geminiCooldownUntil = Date.now() + GEMINI_COOLDOWN_MS;
    throw new Error(`All Gemini targets failed: ${errors.join(" | ")}`);
  }

  const encoder = new TextEncoder();
  // 保持与 /api/chat 原有的 OpenAI 风格 SSE 协议，前端无需改动
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const chunk of stream!) {
          const text = chunk.text;
          if (!text) continue;
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`
            )
          );
        }
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      } catch (error) {
        controller.error(error);
      } finally {
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
  });
}

async function glmCall(
  messages: ChatMessage[],
  systemPrompt: string | undefined,
  opts: ModelCallOptions
): Promise<{ content: string; usage?: TokenUsage }> {
  const { apiKey, endpoint, model: defaultModel } = getGLMConfig();
  const model = opts.model || defaultModel;
  // 智谱接口不支持顶层 system 字段，必须作为 messages[0] 的 system 角色传入
  const glmMessages = systemPrompt
    ? [{ role: "system" as const, content: systemPrompt }, ...messages]
    : messages;
  const payload: Record<string, unknown> = {
    model,
    messages: glmMessages,
    stream: false,
    temperature: opts.temperature ?? 0.7,
  };
  if (opts.thinking === false) payload.thinking = { type: "disabled" };
  if (opts.maxTokens) payload.max_tokens = Math.min(opts.maxTokens, 4000);
  if (opts.json) payload.response_format = { type: "json_object" };

  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const err = await response.text();
    throw new Error(`GLM API error: ${response.status} ${response.statusText} - ${err}`);
  }
  const data = (await response.json()) as GLMResponse;
  return { content: data.choices?.[0]?.message?.content ?? "", usage: data.usage };
}

async function glmCallStream(
  messages: ChatMessage[],
  systemPrompt: string | undefined
): Promise<ReadableStream<Uint8Array>> {
  const { apiKey, endpoint, model } = getGLMConfig();
  const glmMessages = systemPrompt
    ? [{ role: "system" as const, content: systemPrompt }, ...messages]
    : messages;
  const payload: Record<string, unknown> = { model, messages: glmMessages, stream: true };

  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const err = await response.text();
    throw new Error(`GLM API error: ${response.status} ${response.statusText} - ${err}`);
  }
  if (!response.body) throw new Error("GLM API response has no body");
  return response.body;
}

/** Gemini 为主，GLM 作为备用供应商；两者都不可用时返回 null */
async function callModel(
  messages: ChatMessage[],
  systemPrompt: string | undefined,
  opts: ModelCallOptions = {}
): Promise<{ content: string; usage?: TokenUsage } | null> {
  if (geminiAvailable()) {
    try {
      return await geminiCall(messages, systemPrompt, opts);
    } catch (error) {
      console.error("[AI] Gemini call failed, trying fallback provider:", error);
    }
  }
  if (process.env.GLM_API_KEY) {
    return glmCall(messages, systemPrompt, opts);
  }
  return null;
}

function noProvider(): boolean {
  return !getGeminiConfig().enabled && !process.env.GLM_API_KEY;
}

// ================ 动态推荐池：完全去 AI 中心主义 ================
// 用户意图优先级：coachNote（小北对话里用户说"想做艺术家/不想做AI"等）> interests > skills > currentRole
// 若用户明确说了不想干的方向（黑名单关键词），一律不能出现在 possiblePaths / skillsToAcquire / actionPlan / recommendedCompanies 里

type PathCandidate = {
  title: string;
  description: string;
  tags: string[];
  keywords: string[];
  excludeKeywords?: string[];
  baseScore: number;
};

type SkillCandidate = {
  name: string;
  description: string;
  keywords: string[];
  excludeKeywords?: string[];
  priority: "high" | "medium" | "low";
};

type CompanyCandidate = {
  name: string;
  position: string;
  reason: string;
  keywords: string[];
  excludeKeywords?: string[];
};

type ActionPhase = {
  phase: string;
  duration: string;
  titleTpl: (role: string) => string;
  detailsTpl: (role: string, current: string) => string[];
};

// —— 方向池（约 22 条，覆盖教育/艺术/设计/内容/产品/运营/教练/咨询/技术辅助等，不默认偏向 AI）
const PATH_POOL: PathCandidate[] = [
  // ——— 艺术类
  {
    title: "儿童美育老师 / 艺术启蒙课导师",
    description: "结合教学经历，把艺术表达融入 K12 素质教育，机构、工作室或线上课均可。",
    tags: ["教学能力", "艺术表达", "儿童心理学"],
    keywords: ["艺术家", "艺术", "美术", "画画", "绘画", "插画", "审美", "创作", "设计"],
    baseScore: 82,
  },
  {
    title: "独立插画师 / 绘本创作者",
    description: "与出版社、儿童内容平台或自媒体合作，产出插画、绘本或视觉内容，接单制起步。",
    tags: ["插画", "叙事", "视觉表达", "作品集"],
    keywords: ["艺术家", "插画", "美术", "画画", "绘本", "创作", "儿童", "教育"],
    baseScore: 74,
  },
  {
    title: "艺术疗愈师 / 表达性艺术教练",
    description: "面向儿童或成年人，用绘画/手工/音乐等艺术活动做情绪引导与陪伴，适合有教学+共情基础的人。",
    tags: ["共情", "艺术表达", "情绪引导", "教练能力"],
    keywords: ["艺术家", "艺术", "疗愈", "心理", "陪伴", "教育", "沟通"],
    baseScore: 66,
  },
  {
    title: "UI/UX 设计师（非 AI 向）",
    description: "偏内容型/教育型产品的界面与体验设计，把教学场景理解转化为产品体验。",
    tags: ["用户洞察", "场景理解", "原型设计", "Figma"],
    keywords: ["设计", "审美", "产品", "用户体验", "交互"],
    baseScore: 68,
    excludeKeywords: ["人工智能", "ai ", "大模型", "算法"],
  },
  {
    title: "独立艺术博主 / 美育自媒体",
    description: "小红书/B站/视频号做艺术启蒙、创意手工、家庭美育内容，积累流量后接广告或做课。",
    tags: ["内容创作", "美育", "流量运营", "个人品牌"],
    keywords: ["艺术家", "艺术", "自媒体", "写作", "内容", "小红书", "创作"],
    baseScore: 62,
  },
  {
    title: "艺术策展人 / 展览项目助理",
    description: "美术馆、画廊、文化机构或商业空间，负责公教活动、青少年展览项目策划执行。",
    tags: ["策展", "活动策划", "项目管理", "公教"],
    keywords: ["艺术", "展览", "文化", "活动", "项目", "教育"],
    baseScore: 58,
  },

  // ——— 教育/内容类
  {
    title: "教育内容主编 / 课程产品经理（K12/素质教育）",
    description: "把一线教学经验转化成课程大纲、教案、学习路径，偏内容设计而非纯技术落地。",
    tags: ["课程设计", "教学经验", "用户洞察", "内容产品"],
    keywords: ["教师", "教学", "教育", "课程", "培训", "英语", "语文", "内容", "产品"],
    baseScore: 80,
  },
  {
    title: "学科英语/双语老师 → 留学语培 / 国际课程方向",
    description: "在现有教学基础上迁移到托福/雅思/IB/AP 等语培或国际学校，薪资与职业天花板更高。",
    tags: ["英语能力", "教学法", "国际教育", "教研"],
    keywords: ["英语", "教师", "教学", "留学", "国际", "双语"],
    baseScore: 78,
  },
  {
    title: "教育公司教研/课程设计师",
    description: "进入教育公司做教研岗位：搭建知识体系、写教案、磨课、打磨教师 SOP，不用直接做销售。",
    tags: ["教研", "课程体系", "教案", "SOP"],
    keywords: ["教师", "教学", "教研", "课程", "教育"],
    baseScore: 75,
  },
  {
    title: "教育出版 / 童书编辑",
    description: "出版社或童书公司做内容策划、组稿、编辑，把教学理解转化为出版物。",
    tags: ["内容策划", "编辑能力", "出版", "童书"],
    keywords: ["教师", "教育", "写作", "内容", "儿童", "英语", "语文"],
    baseScore: 66,
  },
  {
    title: "独立教育博主 / 知识付费内容创作者",
    description: "在小红书/B站输出学科/育儿/家庭启蒙内容，积累粉丝后做课或接推广。",
    tags: ["内容创作", "知识付费", "个人品牌", "教学"],
    keywords: ["教师", "教育", "自媒体", "写作", "内容", "小红书"],
    baseScore: 60,
  },

  // ——— 产品/运营/教练/咨询通用类（不默认带 AI 前缀）
  {
    title: "教育产品经理 / 课程产品经理",
    description: "负责素质教育或 K12 产品的需求、内容结构、体验闭环，对有一线教学经验的人非常友好。",
    tags: ["教学洞察", "需求分析", "项目推进", "用户体验"],
    keywords: ["产品", "教育", "教学", "内容", "课程", "用户"],
    baseScore: 72,
  },
  {
    title: "用户运营 / 社群运营（教育/文化向）",
    description: "在教育、文化或艺术相关公司做用户增长、留存、社群运营，门槛低、可内部转岗。",
    tags: ["用户洞察", "活动策划", "沟通", "数据复盘"],
    keywords: ["运营", "用户", "社群", "教育", "内容", "沟通"],
    baseScore: 70,
  },
  {
    title: "内容运营 / 公众号&小红书主笔",
    description: "写品牌文案、教育类干货、用户故事，适合文字表达力强的老师。",
    tags: ["写作", "内容策划", "品牌传播", "选题能力"],
    keywords: ["内容", "写作", "自媒体", "小红书", "运营", "公众号"],
    baseScore: 68,
  },
  {
    title: "职业教练 / 1v1 陪伴教练",
    description: "结合沟通、共情和反馈能力，做求职、学习或青少年成长的 1v1 付费教练。",
    tags: ["教练能力", "共情", "结构化反馈", "用户陪伴"],
    keywords: ["教练", "咨询", "心理", "沟通", "陪伴", "职业"],
    baseScore: 64,
  },
  {
    title: "用户研究员 / 教育 UXR",
    description: "在教育/文化类公司做用户访谈、学习路径观察，产出洞察报告给产品和设计。",
    tags: ["用户访谈", "洞察分析", "研究方法", "教育场景"],
    keywords: ["用户", "研究", "产品", "教育", "分析", "洞察"],
    baseScore: 62,
  },
  {
    title: "人力资源 / 企业培训师（L&D）",
    description: "企业内部做新员工培训、课程开发、讲师管理，教学能力可迁移。",
    tags: ["培训", "课程开发", "项目管理", "人际沟通"],
    keywords: ["培训", "hr", "人力资源", "企业", "教学", "课程"],
    baseScore: 60,
  },
  {
    title: "活动策划 / 项目经理（文化/教育机构）",
    description: "博物馆、美术馆、图书馆、教育公司等策划青少年活动、公教项目、研学营。",
    tags: ["项目管理", "活动策划", "跨部门协作", "公教"],
    keywords: ["活动", "项目", "文化", "艺术", "教育", "策划"],
    baseScore: 58,
  },

  // ——— 只在用户明确提 AI/数据/技术时才启用
  {
    title: "AI 产品经理",
    description: "偏 AI 场景落地的产品岗，只有当你明确表达对 AI 产品有强烈兴趣时再考虑。",
    tags: ["产品思维", "AI 场景", "用户洞察"],
    keywords: ["人工智能", "ai", "大模型", "算法", "机器学习", "智能产品"],
    baseScore: 70,
    excludeKeywords: ["不想做ai", "不要ai", "不做ai", "讨厌ai", "拒绝ai", "避开ai", "非ai"],
  },
  {
    title: "数据分析师",
    description: "只有当你简历或兴趣里有数据分析/BI/SQL/业务数据等关键词时，才作为推荐方向。",
    tags: ["数据敏感", "SQL", "业务理解"],
    keywords: ["数据", "sql", "分析", "bi", "excel", "指标"],
    baseScore: 66,
  },
  {
    title: "AI 解决方案顾问",
    description: "仅当用户明确对企业 AI 场景感兴趣时才推荐，否则不默认进入池。",
    tags: ["方案设计", "客户沟通", "行业理解"],
    keywords: ["人工智能", "ai", "解决方案", "企业服务", "大模型"],
    baseScore: 62,
    excludeKeywords: ["不想做ai", "不要ai", "不做ai", "讨厌ai", "拒绝ai", "避开ai", "非ai"],
  },
  {
    title: "Forward Deployed Engineer / 客户现场交付工程师",
    description: "把客户业务问题翻译成可落地方案并现场交付，咨询、售前、实施背景的人迁移成本最低。",
    tags: ["客户沟通", "技术落地", "解决方案"],
    keywords: ["fde", "forward deployed", "consultant", "咨询", "顾问", "交付", "实施", "solution", "客户", "售前", "解决方案"],
    baseScore: 74,
  },
  {
    title: "解决方案架构师 / 售前技术顾问",
    description: "用行业理解和技术方案赢得客户，适合有客户面对面经验、又愿意补技术深度的人。",
    tags: ["方案设计", "技术沟通", "售前"],
    keywords: ["consultant", "咨询", "顾问", "售前", "解决方案", "solution", "架构", "企业服务", "saas", "b端"],
    baseScore: 72,
  },
  {
    title: "客户成功经理 / 技术客户经理",
    description: "负责客户上线后的采用与续约，沟通与项目管理能力可直接迁移，技术门槛相对平缓。",
    tags: ["客户关系", "项目管理", "续约"],
    keywords: ["consultant", "咨询", "客户成功", "customer success", "客户", "运营", "项目经理", "交付"],
    baseScore: 66,
  },
];

// —— 技能池
const SKILL_POOL: SkillCandidate[] = [
  // 艺术 / 设计类
  { name: "Procreate / 数字绘画基础", description: "制作儿童插画、美育课件视觉素材或自媒体封面。", priority: "high", keywords: ["艺术", "美术", "插画", "绘画", "设计", "创作", "美育"] },
  { name: "Figma 基础与原型设计", description: "快速画出课程页面、产品原型或作品集封面，用于教育/产品/设计方向。", priority: "high", keywords: ["设计", "产品", "用户体验", "交互", "ui", "ux"] },
  { name: "艺术史 / 美育理论基础", description: "做儿童美育或艺术公教内容时，能搭建系统知识体系并讲解。", priority: "medium", keywords: ["艺术", "美育", "教育", "公教", "策展"] },
  { name: "绘本叙事与版式设计", description: "独立创作儿童绘本或做内容排版，对接出版社或做自出版。", priority: "medium", keywords: ["插画", "绘本", "出版", "设计", "儿童", "教育"] },
  { name: "短视频 / 自媒体封面视觉", description: "掌握 Canva / 剪映做美育类内容封面与剪辑，提升点击率。", priority: "low", keywords: ["自媒体", "内容", "艺术", "美育", "小红书", "b站"] },

  // 教育 / 内容类
  { name: "课程设计与教案撰写（Bloom 目标）", description: "能基于学习目标设计完整课程单元、评估方式与课堂活动。", priority: "high", keywords: ["教育", "教学", "教研", "课程", "培训"] },
  { name: "教研体系搭建与 SOP 编写", description: "把零散教学经验沉淀成可复制的教案、磨课流程与教师手册。", priority: "high", keywords: ["教研", "课程", "教育", "sop", "培训", "企业"] },
  { name: "教育类长文写作与选题策划", description: "给公众号、小红书或机构写学科干货、家长指南。", priority: "medium", keywords: ["写作", "内容", "教育", "公众号", "小红书", "运营"] },
  { name: "童书内容策划 / 编辑校对", description: "组稿、审稿、编校，对接出版社做少儿图书或练习册。", priority: "medium", keywords: ["出版", "童书", "编辑", "儿童", "教育", "写作"] },
  { name: "双语教学 / 学术英语", description: "向国际课程或留学语培方向迁移。", priority: "high", keywords: ["英语", "双语", "留学", "国际", "雅思", "托福"] },

  // 产品 / 运营 / 教练 通用
  { name: "用户访谈与洞察提炼", description: "做教育产品、用户研究或教练时，能从真实用户故事里抽可行动的结论。", priority: "high", keywords: ["产品", "用户", "研究", "教练", "运营", "ux"] },
  { name: "需求文档 PRD 与项目推进", description: "用标准化文档把想法拆解成任务，和设计/研发/运营协作落地。", priority: "high", keywords: ["产品", "项目", "运营", "管理"] },
  { name: "社群运营 / 用户生命周期管理", description: "拉新、留存、分层、促活一整套方法，适合教育/文化向公司。", priority: "medium", keywords: ["运营", "社群", "用户", "增长", "教育"] },
  { name: "数据指标拆解与 Excel 分析", description: "能看运营/教学数据，找问题点并做改进计划。", priority: "medium", keywords: ["运营", "数据", "产品", "分析", "excel", "指标"] },
  { name: "1v1 教练对话与结构化反馈", description: "用 GROW 或类似模型做有效陪伴与反馈，不只是聊天。", priority: "high", keywords: ["教练", "咨询", "心理", "陪伴", "反馈", "职业"] },

  // 只在用户明确提 AI / 数据时才启用
  { name: "Prompt Engineering（提示词设计）", description: "只有用户真的走 AI 方向时才学，不做默认推荐。", priority: "high", keywords: ["人工智能", "ai", "大模型", "智能产品", "机器学习"], excludeKeywords: ["不想做ai", "不要ai", "不做ai", "讨厌ai", "拒绝ai", "避开ai", "非ai"] },
  { name: "Python / Pandas 数据分析（AI/数据向）", description: "只有走数据或 AI 方向时才推荐学习 Python。", priority: "medium", keywords: ["数据", "sql", "分析", "人工智能", "ai", "bi"], excludeKeywords: ["不想做ai", "不要ai", "不做ai", "讨厌ai", "拒绝ai", "避开ai", "非ai"] },
];

// —— 公司池
const COMPANY_POOL: CompanyCandidate[] = [
  // 教育/内容/童书/国际
  { name: "新东方 / 学而思素养", position: "素质课教研 / 素养课老师", reason: "K12 素养方向扩张，对有一线教学+美育基础的老师非常友好，可内部转教研。", keywords: ["教育", "教学", "教师", "素质", "美育", "英语", "教研"] },
  { name: "斑马 / 瓜瓜龙 / 小狸AI课（内容岗）", position: "课程产品 / 教研 / 内容编辑", reason: "少儿启蒙内容公司，课程设计与儿童表达力是硬需求。", keywords: ["教育", "课程", "教研", "儿童", "内容", "英语"] },
  { name: "中信出版 / 接力出版社 / 蒲公英童书馆", position: "童书编辑 / 内容策划", reason: "少儿出版与美育内容赛道，适合有写作、美术或绘本创作意愿的老师。", keywords: ["出版", "童书", "编辑", "儿童", "艺术", "绘本", "写作", "教育"] },
  { name: "EF / 华尔街 / 国际学校（语培/国际部）", position: "学术英语老师 / IB/AP 助教", reason: "向国际教育或留学语培迁移时，薪资与天花板比公立机构更高。", keywords: ["英语", "国际", "留学", "双语", "教学", "教育"] },

  // 艺术 / 美育 / 博物馆
  { name: "UCCA / 木木美术馆 / 西岸美术馆", position: "公教项目助理 / 儿童公教专员", reason: "艺术机构的儿童公教、导览、活动策划需要有教学能力+艺术理解的人。", keywords: ["艺术", "美育", "公教", "儿童", "展览", "策展", "文化"] },
  { name: "杨梅红 / 斯玛特 / 蕃茄田艺术", position: "美育课老师 / 教研专员", reason: "头部少儿美育机构，可沉淀体系化课程经验，也可走教研线。", keywords: ["艺术", "美育", "儿童", "教学", "教师", "美术", "创作"] },
  { name: "小红书 / B站（艺术/教育垂类）", position: "独立创作者 / 内容主笔（可兼职起步）", reason: "先做个人号验证内容，有粉丝后再切全职，适合想做艺术/教育自媒体的人。", keywords: ["自媒体", "小红书", "b站", "内容", "写作", "艺术", "教育"] },

  // 产品 / 运营 / 教练
  { name: "小步在家 / 年糕妈妈 / 凯叔讲故事", position: "内容运营 / 课程产品助理", reason: "母婴、亲子、儿童内容平台，内容与课程设计是核心岗。", keywords: ["教育", "儿童", "内容", "课程", "运营", "产品"] },
  { name: "得到 / 三节课 / 混沌学园", position: "课程产品 / 教研 / 内容运营", reason: "成人教育与知识付费赛道，教研、选题与项目推进能力可迁移。", keywords: ["教育", "内容", "教研", "课程", "运营", "产品"] },
  { name: "北辰青年 / 暂停实验室 / 各类教练平台", position: "内容策划 / 1v1 陪伴教练", reason: "共情、结构化反馈、陪伴能力强的老师适合切入教练或内容策划岗。", keywords: ["教练", "咨询", "心理", "陪伴", "内容", "青年", "职业"] },

  // AI/数据公司：只在明确命中 AI/数据关键词时才进推荐
  { name: "字节跳动（教育/内容线）", position: "内容运营 / 产品助理", reason: "只在用户明确对互联网产品/运营方向感兴趣时推荐。", keywords: ["产品", "运营", "内容", "互联网", "教育"], excludeKeywords: ["不想做ai", "不要ai", "不做ai", "讨厌ai", "拒绝ai", "避开ai"] },
  { name: "智谱AI", position: "产品运营（非纯技术岗）", reason: "仅当用户明确希望做 AI 方向，且有 AI 兴趣关键词时才推荐。", keywords: ["人工智能", "ai", "大模型", "智能产品", "机器学习"], excludeKeywords: ["不想做ai", "不要ai", "不做ai", "讨厌ai", "拒绝ai", "避开ai", "非ai"] },
];

// —— 行动阶段模板：分 4 套
const ACTION_TEMPLATES: { matchKeywords: string[]; excludeKeywords?: string[]; phases: ActionPhase[] }[] = [
  // 艺术/美育/绘本/设计方向
  {
    matchKeywords: ["艺术", "美术", "美育", "插画", "绘画", "绘本", "设计", "策展", "创作"],
    phases: [
      {
        phase: "第一阶段", duration: "第 1-8 周",
        titleTpl: (r) => `作品积累 + ${r}方向最小验证（接单/内容/试课）`,
        detailsTpl: (r, cur) => [
          `每天固定 2 小时产出与「${r}」直接相关的作品：如美育课件 1 节、插画 1 张、儿童故事 1 段`,
          `做 1 次最小验证：在朋友圈/小红书发 3 套「${cur}+${r}」内容，观察真实反馈`,
          `用 1 个平台（Canva / Procreate / Figma）形成固定产出流，沉淀 10+ 作品形成作品集`,
        ],
      },
      {
        phase: "第二阶段", duration: "第 9-16 周",
        titleTpl: (r) => `副业 / 兼职切入${r}赛道（机构助教/自由接单/社群）`,
        detailsTpl: () => [
          `投递 3-6 个月目标方向的兼职 / 助教 / 志愿者岗位，优先选择有项目产出的机会`,
          `在小红书/B站做 20+ 条垂直内容，积累首批关注与真实咨询`,
          `同时主动联系 10 家工作室/机构，用作品集换一次面试或合作机会`,
        ],
      },
      {
        phase: "第三阶段", duration: "第 17-24 周",
        titleTpl: (r) => `从兼职 / 合作岗切入，再考虑转全职`,
        detailsTpl: (r) => [
          `优先投递「${r}助理 / 兼职 / 合作岗位」，不要一步冲正式岗`,
          `在岗期间把每一次项目产出整理成「案例故事 + 作品截图 + 数据反馈」三件套`,
          `6-12 个月内用 5-8 个完整案例冲击正式岗或独立工作室模式`,
        ],
      },
      {
        phase: "第四阶段", duration: "第 25 周后",
        titleTpl: (r) => `正式转型 + 建立个人${r}风格与品牌`,
        detailsTpl: (r) => [
          `确定自己的 1 个差异化标签，如「儿童美育+双语」「插画+绘本叙事」`,
          `继续做个人号，把内容和案例沉淀成可复用的产品（课件/模板/课程）`,
          `每 3 个月复盘一次「收入结构 + 作品质量 + 时间分配」`,
        ],
      },
    ],
  },

  // 教育/教研/出版方向
  {
    matchKeywords: ["教育", "教学", "教师", "教研", "课程", "培训", "出版", "童书", "英语", "国际", "双语", "留学"],
    phases: [
      {
        phase: "第一阶段", duration: "第 1-8 周",
        titleTpl: (r) => `在现有工作里主动承担「${r}」相关任务 + 产出案例`,
        detailsTpl: (r, cur) => [
          `把当前「${cur}」工作里最能迁移到「${r}」的 3 个能力点写下来，每点配 1 个真实案例`,
          `主动在本机构内申请 1 次教研任务 / 示范课 / 内容撰写，拿到可展示的产出`,
          `每周复盘：这一周哪些动作让你更接近「${r}」方向，记录结果与数据`,
        ],
      },
      {
        phase: "第二阶段", duration: "第 9-16 周",
        titleTpl: (r) => `目标行业兼职 / 项目合作切入（教研项目 / 内容撰稿 / 课程策划）`,
        detailsTpl: (r) => [
          `投递 10+ 份与「${r}」相关的兼职/项目制岗位（教研、内容、编辑），重点投有具体产出的项目`,
          `把每一份工作产出做成「任务描述-我做了什么-结果数据」三件套存档`,
          `每月 1 次信息访谈：找目标行业 1-2 位从业者聊，了解真实工作内容与薪资范围`,
        ],
      },
      {
        phase: "第三阶段", duration: "第 17-24 周",
        titleTpl: (r) => `投递目标${r}正式岗位（优先大平台的助理/专员岗）`,
        detailsTpl: (r) => [
          `只投递「${r}」方向岗位 + 有明确培养体系的公司，避免去只看销售指标的岗位`,
          `面试准备 3 个可讲的项目故事（来自上阶段的兼职/合作产出）`,
          `每次面试后写复盘，把不会的问题整理成技能补齐清单，2 周内学会`,
        ],
      },
      {
        phase: "第四阶段", duration: "第 25 周后",
        titleTpl: (r) => `在${r}岗位上形成可复制的方法论 + 考虑内容/个人品牌`,
        detailsTpl: (r) => [
          `入职后 3 个月内建立自己的「工作 SOP + 案例库」`,
          `把工作里可公开的方法论写成内容，发布在专业平台（如小红书/即刻）`,
          `每 6 个月评估一次：当前岗位是否仍让你接近 3 年目标，否则启动下一次迁移`,
        ],
      },
    ],
  },

  // 产品/运营/研究/教练通用
  {
    matchKeywords: ["产品", "运营", "用户", "研究", "内容", "社群", "活动", "项目", "教练", "咨询", "心理", "职业", "人力", "hr", "培训"],
    phases: [
      {
        phase: "第一阶段", duration: "第 1-8 周",
        titleTpl: (r) => `基础学习 + 围绕「${r}」做 1 个可展示的副业项目`,
        detailsTpl: (r, cur) => [
          `系统学习「${r}」核心方法论（运营/产品/教练/研究任选一套主流框架）`,
          `做 1 个最小可展示的副业项目：比如面向「${cur}」同行的社群 / 内容栏目 / 1v1 公益教练 5 次`,
          `每周固定 8-10 小时投入项目，用数据记录结果（新增用户 / 转化率 / NPS 等）`,
        ],
      },
      {
        phase: "第二阶段", duration: "第 9-16 周",
        titleTpl: (r) => `3-6 个月${r}方向实习 / 副业 / 项目合作`,
        detailsTpl: (r) => [
          `投递 15+ 份与「${r}」相关的助理 / 运营 / 实习岗，优先选择能独立负责小项目的岗位`,
          `在真实业务里做 2 个以上完整项目，并拿到可量化数据（用户、收入、留存等）`,
          `每周 1 次项目复盘，打磨讲故事和结构化表达的能力`,
        ],
      },
      {
        phase: "第三阶段", duration: "第 17-24 周",
        titleTpl: (r) => `从助理/运营/兼职切入${r}正式岗`,
        detailsTpl: (r) => [
          `投递正式岗位时，用 2 个项目故事 + 数据证明能力，不只靠学历`,
          `优先选择「导师机制健全 + 能独立负责项目」的团队，而不是只看薪资`,
          `前 6 个月把每一项工作产出整理成案例，准备内部转岗或外部跳槽素材`,
        ],
      },
      {
        phase: "第四阶段", duration: "第 25 周后",
        titleTpl: (r) => `正式站稳${r}岗位 + 建立专业影响力`,
        detailsTpl: (r) => [
          `在本岗位形成 1 套可复用的方法论（SOP / 模板 / 复盘框架）`,
          `对外做 3 次内容输出（小红书/即刻/内部分享），开始积累专业标签`,
          `每 12 个月一次职业复盘：技能栈、收入、长期目标是否仍一致`,
        ],
      },
    ],
  },

  // AI/数据方向兜底（仅当用户明确命中 AI 关键词时用）
  {
    matchKeywords: ["人工智能", "ai", "大模型", "算法", "机器学习", "智能产品", "解决方案", "数据", "sql", "bi"],
    excludeKeywords: ["不想做ai", "不要ai", "不做ai", "讨厌ai", "拒绝ai", "避开ai", "非ai"],
    phases: [
      {
        phase: "第一阶段", duration: "第 1-8 周",
        titleTpl: (r) => `基础学习 + ${r}方向 Demo 作品集搭建`,
        detailsTpl: (r, cur) => [
          `系统学习「${r}」核心基础（AI 产品/AI 方案/数据任选一套主流体系）`,
          `用 vibe coding 搭 2-3 个「${r}」方向 Demo，写清：问题定义 / 方案 / 你的工作 / 结果`,
          `每周 1 次复盘：当前作品离目标岗位 JD 还缺什么硬技能，2 周内补齐`,
        ],
      },
      {
        phase: "第二阶段", duration: "第 9-16 周",
        titleTpl: (r) => `${r}方向实习 / 副业项目切入`,
        detailsTpl: () => [
          `投递 10+ 份目标方向实习或助理岗，重点投有真实项目产出的岗位`,
          `在真实业务中完成至少 1 个项目，能完整讲清楚「业务-问题-方案-结果」`,
          `开始积累行业人脉：线下活动 / 行业群 / 同行 coffee chat`,
        ],
      },
      {
        phase: "第三阶段", duration: "第 17-24 周",
        titleTpl: (r) => `投递正式${r}岗位（从助理/运营岗切入更稳）`,
        detailsTpl: (r) => [
          `简历围绕项目故事 + 数据写，避免只罗列「学过 XX 课程」`,
          `面试时准备 3 个可讲的真实项目故事，其中至少 1 个带业务数据`,
          `先入职稳定 6 个月，再考虑内部转岗或跳槽到更好的团队`,
        ],
      },
      {
        phase: "第四阶段", duration: "第 25 周后",
        titleTpl: (r) => `在${r}方向建立专业壁垒 + 保持技术敏感度`,
        detailsTpl: (r) => [
          `确定 1 个细分领域（如教育 AI / B端方案 / 某类数据模型）做深度`,
          `对外写 3+ 篇专业文章沉淀方法论，建立专业标签`,
          `持续关注前沿，但不要追热点；每季度更新一次自己的能力补齐清单`,
        ],
      },
    ],
  },
];

// ================ 辅助函数 ================
function buildUserIntentText(p: DiagnosticReportInput): string {
  const parts: string[] = [];
  if (p.coachNote) parts.push(p.coachNote);
  if (p.interests) parts.push(p.interests);
  if (p.skills?.length) parts.push(p.skills.join(" "));
  if (p.currentRole) parts.push(p.currentRole);
  if (p.targetRole) parts.push(p.targetRole);
  if (p.experience) parts.push(p.experience);
  if (p.personality) parts.push(p.personality);
  if (p.archetype) parts.push(p.archetype);
  if (p.exploreAnswers) parts.push(Object.values(p.exploreAnswers).join(" "));
  if (p.assessment) {
    parts.push(
      p.assessment.directions
        .map((d) => `${d.title.zh} ${d.description.zh} ${d.skills.map((s) => s.zh).join(" ")}`)
        .join(" ")
    );
    if (p.assessment.openAnswer) parts.push(p.assessment.openAnswer);
    parts.push(
      p.assessment.painPoints
        .map((id) => PAIN_LABELS[id] ?? "")
        .join(" ")
    );
  }
  if (p.jdText) parts.push(p.jdText.slice(0, 1500));
  return parts.join(" ").toLowerCase();
}

const PAIN_LABELS: Record<string, string> = {
  no_roles: "不知道岗位",
  no_self: "不清楚自己",
  inner_conflict: "内部冲突",
  outer_conflict: "外部冲突",
  not_now: "没时间",
  fear_wrong: "怕选错",
};

function buildBlacklist(p: DiagnosticReportInput): string[] {
  const txt = buildUserIntentText(p);
  const black: string[] = [];
  if (/不想做ai|不要ai|不做ai|讨厌ai|拒绝ai|避开ai|非ai|不做人工智能|讨厌人工智能/.test(txt)) {
    black.push("ai", "人工智能", "大模型", "算法", "机器学习");
  }
  if (/不做编程|不想写代码|不要技术|讨厌代码|避开编程|非技术/.test(txt)) {
    black.push("python", "sql", "编程", "代码", "前端", "后端", "算法");
  }
  if (/不想做产品|不做pm|避开产品经理/.test(txt)) {
    black.push("产品经理", "pm");
  }
  if (/不想做运营|讨厌运营|避开运营/.test(txt)) {
    black.push("运营");
  }
  if (/不想做销售|讨厌销售|避开销售/.test(txt)) {
    black.push("销售", "bd");
  }
  return black;
}

function hitScore(candidateKeywords: string[], excludeKeywords: string[] | undefined, intent: string, blacklist: string[]): number {
  for (const b of blacklist) if (intent.includes(b)) return -1;
  if (excludeKeywords) {
    for (const ek of excludeKeywords) if (intent.includes(ek.toLowerCase())) return -1;
  }
  let s = 0;
  for (const kw of candidateKeywords) if (intent.includes(kw.toLowerCase())) s += 1;
  return s;
}

function pickTopPaths(p: DiagnosticReportInput, topN: number): { title: string; description: string; tags: string[]; matchScore: number }[] {
  const intent = buildUserIntentText(p);
  const black = buildBlacklist(p);
  const scored = PATH_POOL.map((c) => {
    const hs = hitScore(c.keywords, c.excludeKeywords, intent, black);
    return { c, hs };
  }).filter((x) => x.hs >= 0);

  const sorted = scored
    .map((x) => ({ ...x, total: x.c.baseScore + x.hs * 4 + Math.floor(Math.random() * 5) }))
    .sort((a, b) => b.total - a.total);

  const out: ReturnType<typeof pickTopPaths> = [];
  for (const s of sorted) {
    if (out.length >= topN) break;
    out.push({
      title: s.c.title,
      description: s.c.description,
      tags: s.c.tags.slice(),
      matchScore: Math.min(100, Math.max(35, s.total)),
    });
  }
  return out;
}

function pickSkillsFor(p: DiagnosticReportInput, mainPathTitle: string, count: number): { name: string; description: string; priority: "high" | "medium" | "low" }[] {
  const intent = (buildUserIntentText(p) + " " + mainPathTitle).toLowerCase();
  const black = buildBlacklist(p);
  const scored = SKILL_POOL.map((c) => {
    const hs = hitScore(c.keywords, c.excludeKeywords, intent, black);
    return { c, hs };
  }).filter((x) => x.hs >= 0);
  const sorted = scored
    .map((x) => ({ ...x, total: x.hs * 5 + (x.c.priority === "high" ? 4 : x.c.priority === "medium" ? 2 : 0) + Math.random() }))
    .sort((a, b) => b.total - a.total);
  const out: ReturnType<typeof pickSkillsFor> = [];
  for (const s of sorted) {
    if (out.length >= count) break;
    out.push({ name: s.c.name, description: s.c.description, priority: s.c.priority });
  }
  return out;
}

function pickCompaniesFor(p: DiagnosticReportInput, mainPathTitle: string, count: number): { name: string; position: string; reason: string }[] {
  const intent = (buildUserIntentText(p) + " " + mainPathTitle).toLowerCase();
  const black = buildBlacklist(p);
  const scored = COMPANY_POOL.map((c) => {
    const hs = hitScore(c.keywords, c.excludeKeywords, intent, black);
    return { c, hs };
  }).filter((x) => x.hs >= 0);
  const sorted = scored
    .map((x) => ({ ...x, total: x.hs * 5 + Math.random() }))
    .sort((a, b) => b.total - a.total);
  const out: ReturnType<typeof pickCompaniesFor> = [];
  for (const s of sorted) {
    if (out.length >= count) break;
    out.push({ name: s.c.name, position: s.c.position, reason: s.c.reason });
  }
  return out;
}

function pickActionPlanFor(p: DiagnosticReportInput, mainPathTitle: string): { phase: string; duration: string; title: string; details: string[] }[] {
  const intent = (buildUserIntentText(p) + " " + mainPathTitle).toLowerCase();
  const black = buildBlacklist(p);
  let best: ActionPhase[] | null = null;
  let bestScore = -1;
  for (const tpl of ACTION_TEMPLATES) {
    const hs = hitScore(tpl.matchKeywords, tpl.excludeKeywords, intent, black);
    if (hs >= 0 && hs > bestScore) {
      bestScore = hs;
      best = tpl.phases;
    }
  }
  if (!best) best = ACTION_TEMPLATES[ACTION_TEMPLATES.length - 2].phases;
  const current = p.currentRole ?? "当前岗位";
  return best.map((a) => ({
    phase: a.phase,
    duration: a.duration,
    title: a.titleTpl(mainPathTitle),
    details: a.detailsTpl(mainPathTitle, current),
  }));
}

/** 归一化岗位名，用于判断"当前岗位是否就是目标岗位" */
function normalizeRoleText(value?: string | null): string {
  return (value ?? "").toLowerCase().replace(/[\s\-_/、，,·・()（）]/g, "");
}

function sameRoleAsCurrent(current?: string | null, target?: string | null): boolean {
  const a = normalizeRoleText(current);
  const b = normalizeRoleText(target);
  if (!a || !b) return false;
  return a === b || a.includes(b) || b.includes(a);
}

/** 匹配度与可行性必须同向，避免"90 分却说成功率不足 30%" */
function expectedFeasibility(score: number): "high" | "medium" | "low" {
  return score >= 80 ? "high" : score >= 65 ? "medium" : "low";
}

function findReportContradictions(
  report: Partial<DiagnosticReport> | null,
  input: DiagnosticReportInput
): string[] {
  if (!report) return [];
  const issues: string[] = [];
  const score =
    typeof report.matchScore === "number"
      ? report.matchScore
      : report.possiblePaths?.[0]?.matchScore;
  if (typeof score === "number" && report.feasibility) {
    const expected = expectedFeasibility(score);
    if (expected !== report.feasibility) {
      issues.push(`matchScore=${score} 与可行性 ${report.feasibility} 不一致，应为 ${expected}`);
    }
  }
  const text = `${report.feasibilityExplanation ?? ""} ${(report.riskPoints ?? []).join(" ")}`;
  if (typeof score === "number" && score >= 80 && /成功率(不足|不高|很低|低于|仅)/.test(text)) {
    issues.push("匹配度很高却写成了低成功率");
  }
  const firstPath = report.possiblePaths?.[0]?.title;
  if (input.targetRole && sameRoleAsCurrent(input.currentRole, input.targetRole)) {
    if (firstPath && normalizeRoleText(firstPath) === normalizeRoleText(input.targetRole)) {
      issues.push("把用户当前的岗位当成转型目标重复推荐");
    }
  }
  return issues;
}

const TRANSITION_RISK_PATTERN = /成功率|降薪|裸辞|转行|转型/;

/** 同岗位且高分时，去掉"转型/降薪"话术，换成现岗进阶的真实瓶颈 */
function sanitizeSameRoleReport(report: DiagnosticReport, input: DiagnosticReportInput): void {
  if (!input.targetRole || !sameRoleAsCurrent(input.currentRole, input.targetRole)) return;
  const score =
    typeof report.matchScore === "number"
      ? report.matchScore
      : report.possiblePaths?.[0]?.matchScore;
  if (typeof score !== "number" || score < 80) return;
  const kept = (report.riskPoints ?? []).filter((point) => !TRANSITION_RISK_PATTERN.test(point));
  const supplements = [
    "当前成果更多是参与和交付，缺少能独立对外证明的完整项目案例，晋升资深层级时容易被质疑",
    "客户与行业资源仍较多依附所在机构，独立承接项目的议价能力尚未验证",
    "缺少体系化的方法论沉淀与可复用案例库，尚未形成清晰的个人专业标签",
  ];
  report.riskPoints = [...kept, ...supplements].slice(0, 3);
}

function safeFeasibility(mainMatchScore: number | undefined, p: DiagnosticReportInput): "high" | "medium" | "low" {
  if (p.targetRole) {
    return mainMatchScore === undefined ? "low" : expectedFeasibility(mainMatchScore);
  }
  return mainMatchScore === undefined ? "low" : mainMatchScore >= 80 ? "medium" : "low";
}

function mockDiagnosticReport(profile: DiagnosticReportInput): DiagnosticReport {
  const now = new Date().toISOString();
  const id = `dr-${Date.now()}`;
  const isExploration = !profile.targetRole;
  const currentRole = profile.currentRole ?? "当前岗位";
  const sameRoleTarget = !!profile.targetRole && sameRoleAsCurrent(currentRole, profile.targetRole);
  const assessment = profile.assessment;
  const starSummary = assessment
    ? `星图显示你的最亮星是「${STARS[assessment.brightest].name.zh}」，待点亮的是「${STARS[assessment.toLight].name.zh}」，职场风格偏「${WORK_STYLES[assessment.workStyle].name.zh}」。`
    : "";
  const starLevels = assessment
    ? STAR_KEYS.map((k) => `${STARS[k].name.zh}${assessment.stars[k]}/5`).join("、")
    : "";
  const resumeExcerpt = profile.resumeContent
    ? profile.resumeContent
        .replace(/\s+/g, " ")
        .split(/[。；;\n]/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 4)
        .join("；")
        .slice(0, 220)
    : "";

  const paths = pickTopPaths(profile, 3);
  if (isExploration && assessment) {
    paths.length = 0;
    assessment.directions.forEach((d, index) => {
      paths.push({
        title: d.title.zh,
        description: d.description.zh,
        tags: [d.interestLabel.zh, "测评主推", "可迁移能力"],
        matchScore: index === 0 ? 76 : 68 - index * 3,
      });
    });
  }
  if (profile.targetRole) {
    const userTarget = profile.targetRole;
    const sameRole = sameRoleTarget;
    const targetScore = sameRole
      ? Math.min(98, 86 + Math.floor(Math.random() * 9))
      : Math.min(98, 68 + Math.floor(Math.random() * 15));
    paths.unshift({
      title: sameRole ? `${userTarget}（现岗进阶）` : userTarget,
      description: sameRole
        ? `你已经在做「${userTarget}」，所以这不是转型问题，而是进阶问题：从执行交付走向独立负责、资深或专家层级，还缺哪些可被验证的成果与方法论。`
        : `「${userTarget}」是你指定的目标方向，结合你当前${currentRole}背景，可迁移能力与硬技能缺口会在下文逐项展开。`,
      tags: sameRole
        ? ["已在该岗位", "现岗进阶", "价值升级"]
        : ["用户指定目标", "可迁移能力", "硬技能补齐"],
      matchScore: targetScore,
    });
    while (paths.length > 3) paths.pop();
  }
  const mainPath = paths[0]?.title ?? "目标方向";
  const mainScore = paths[0]?.matchScore;
  const skills = pickSkillsFor(profile, mainPath, 5);
  const actionPlan = sameRoleTarget
    ? [
        {
          phase: "第一阶段",
          duration: "第 1-4 周",
          title: "把已有项目成果量化、整理成案例",
          details: [
            "挑 3 个最能代表能力的项目，补齐「业务背景-你的动作-量化结果」",
            "标注自己在项目里的决策权边界，区分「参与」与「主导」",
            "整理成 1 页案例集，能直接用于晋升答辩或对外提案",
          ],
        },
        {
          phase: "第二阶段",
          duration: "第 2-4 个月",
          title: "主动争取 1-2 个可独立负责的项目",
          details: [
            "向直属负责人明确表达想独立承接项目的意愿，并说明你能兜住的部分",
            "优先选客户直接可见、结果可量化的项目，避免只做内部支持",
            "项目结束后做一次复盘，沉淀方法论而不是只留结论文档",
          ],
        },
        {
          phase: "第三阶段",
          duration: "第 5-6 个月",
          title: "建立个人专业标签与外部可见度",
          details: [
            "选定 1 个垂直行业或 1 类问题做深度，形成可复用的解决方案模板",
            "对外输出 2-3 篇方法论文章或公开分享，让能力被行业看见",
            "用成果与外部反馈，谈晋升资深或承接更高价值项目",
          ],
        },
      ]
    : pickActionPlanFor(profile, mainPath);
  const companies = pickCompaniesFor(profile, mainPath, 5);
  const matchScore = isExploration ? undefined : paths[0]?.matchScore;
  const feasibility = safeFeasibility(mainScore, profile);

  const report: DiagnosticReport = {
    id,
    userId: profile.id ?? "demo-user",
    createdAt: now,
    matchScore,
    aiReplaceRisk: Math.min(90, Math.max(20, 35 + Math.floor(Math.random() * 30))),
    aiReplaceAnalysis: `在AI时代，${currentRole}岗位中重复性信息整理、标准化文档产出、常规沟通同步的部分正在被AI工具加速替代；但复杂判断、跨团队协调、真实关系建立和现场应变仍然需要人。建议把AI当作提效工具，把自己的精力集中到「${mainPath}」这类更依赖业务理解、判断与交付能力的方向上。`,
    riskPoints: sameRoleTarget
      ? [
          "当前成果更多是参与和交付，缺少能独立对外证明的完整项目案例，晋升资深层级时容易被质疑",
          "客户与行业资源仍较多依附所在机构，独立承接项目的议价能力尚未验证",
          "缺少体系化的方法论沉淀与可复用案例库，尚未形成清晰的个人专业标签",
        ]
      : [
          `${currentRole}直接转向「${mainPath}」现实中通常要先做 3-6 个月助理/兼职/副业过渡，很少一步到位，请做好时间预期`,
          `转型初期 6-12 个月收入可能下降，平均下降 25%-50%，建议先保住现有工作做副业验证`,
          `新赛道人脉与作品集需要从零建立，至少要准备 3-5 个可对外展示的完整项目案例`,
        ],
    currentAssessment: sameRoleTarget
      ? `你已经是${currentRole}${profile.experience ? `，有${profile.experience}经验` : ""}。核心技能包括：${profile.skills.join("、")}。${starSummary}${starLevels ? `五颗星等级为 ${starLevels}。` : ""}这意味着要解决的不是"要不要转"，而是"如何从执行交付升级到独立负责"：需要把项目成果从"参与"变成"主导"，并沉淀出可复用的方法论。`
      : `你目前从事${currentRole}${profile.experience ? `，拥有${profile.experience}经验` : ""}。核心技能包括：${profile.skills.join("、")}。${starSummary}${starLevels ? `五颗星等级为 ${starLevels}。` : ""}结合测评结果和你的自述意愿，「${mainPath}」是最贴合的主推方向（不是因为热门，而是你的星图与兴趣命中度最高）。但硬性技能缺口仍然明显，建议先从助理岗/兼职/副业切入。`,
    feasibility,
    feasibilityExplanation: sameRoleTarget
      ? `「${mainPath}」与你现有岗位同源，能力迁移成本低，可行性高。真正的门槛不在技能，而在能否拿出主导级别的成果：建议在接下来 3-6 个月主动争取 1-2 个可独立负责的项目，把过程与结果量化，作为晋升或对外承接项目的证据。`
      : feasibility === "high"
        ? `你当前的经历、兴趣与「${mainPath}」之间存在较强的可迁移桥梁，但仍要通过 3-6 个月的副业/项目积累补齐作品集，不要直接裸辞投递正式岗位。`
        : feasibility === "medium"
        ? `从${currentRole}到「${mainPath}」有一定可迁移能力，但跨行业直接投递正式岗的成功率不高。更现实的路径是先在现有工作中主动承担相关任务 → 做 3-6 个月兼职/副业项目 → 再投递目标方向的助理或专员岗。`
        : `你当前能力与「${mainPath}」正式岗位的硬性要求差距较大，直接转型不现实。更建议先选择更贴近你现有能力的过渡方向，或用 6 个月以上的时间做系统性学习+项目积累，拿到可展示的作品后再尝试转型。`,
    resumeSummary: profile.resumeContent
      ? `从你上传的简历里能看到：${resumeExcerpt}。这些经历中可直接迁移的是内容/项目推进、数据整理与跨团队协作能力；针对「${mainPath}」，还缺的是该方向的方法论训练和可展示的完整作品。建议先挑 2-3 段最相关的经历，按「背景-你的动作-量化结果」写成案例，再补 1 个与「${mainPath}」直接相关的小项目。`
      : undefined,
    choiceAnalysis: assessment
      ? `你在九道情境题里的选择，把最亮星指向「${STARS[assessment.brightest].name.zh}」，待点亮的是「${STARS[assessment.toLight].name.zh}」；九题里有 ${assessment.styleCounts[assessment.workStyle]} 题落在「${WORK_STYLES[assessment.workStyle].name.zh}」，所以主推方向优先考虑「${mainPath}」。${assessment.painPoints.length ? `你选中的卡点会直接影响起步方式，建议先把卡点拆小，再验证方向。` : ""}${assessment.startingPoint ? "你的起点会决定报告的推进节奏。" : ""}这些判断都需要真实项目经历来验证。`
      : profile.exploreAnswers
      ? `从你在测评中的选择来看，你的特质与「${mainPath}」方向有较强的匹配基础；但仍需要行业内的真实项目经历作为桥梁，才能让面试官或合作方感知到。`
      : undefined,
    skillsToAcquire: skills,
    actionPlan,
    possiblePaths: paths,
    recommendedCompanies: companies,
  };
  sanitizeSameRoleReport(report, profile);
  return report;
}

function mockChatResponse(messages: ChatMessage[]): string {
  // 简单兜底：用最后一条用户消息做回复
  const lastUserMsg = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
  return `这是演示模式下的兜底回复。你刚才说："${lastUserMsg.slice(0, 60)}"。等 AI 模型配置正确后，这里会返回针对你问题的真实中文回答。`;
}

function mockCoachReply(userMessage: string, context: CoachContext): string {
  const name = context.userProfile?.name ?? "朋友";
  const topic = context.currentTopic ?? "职业发展";
  return `${name},你好!关于"${topic}"这个话题,我来分享一些想法:\n\n你提到"${userMessage.slice(0, 80)}"——这是一个很关键的思考。在职业转型过程中,我们常常会面临不确定性,但正是这种不确定性带来了成长的可能。\n\n我的建议是:\n1. 先聚焦你当前最核心的困惑点,把大目标拆解成可执行的小步骤\n2. 每周留出时间做复盘,记录你的进展和感悟\n3. 找到同行者或导师,他们的经验会让你少走很多弯路\n\n你想先从哪个方面深入聊聊?`;
}

export async function generateChat(
  messages: ChatMessage[],
  systemPrompt?: string,
  maxTokensOrOpts?: number | { maxTokens?: number; temperature?: number; model?: string; thinking?: boolean },
): Promise<{ content: string; usage?: TokenUsage }> {
  const emptyUsage: TokenUsage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
  if (noProvider()) {
    return { content: mockChatResponse(messages), usage: emptyUsage };
  }
  let maxTokens: number | undefined;
  let temperature: number | undefined;
  let model: string | undefined;
  let thinking: boolean | undefined;
  if (typeof maxTokensOrOpts === "number") maxTokens = maxTokensOrOpts;
  else if (maxTokensOrOpts && typeof maxTokensOrOpts === "object") {
    maxTokens = maxTokensOrOpts.maxTokens;
    temperature = maxTokensOrOpts.temperature;
    model = maxTokensOrOpts.model;
    thinking = maxTokensOrOpts.thinking;
  }
  try {
    const result = await callModel(messages, systemPrompt, {
      temperature: temperature ?? 0.7,
      maxTokens: maxTokens ?? 2048,
      model,
      thinking,
    });
    if (!result || !result.content) {
      return { content: mockChatResponse(messages), usage: emptyUsage };
    }
    return result;
  } catch (e) {
    console.error("[AI] generateChat failed, falling back to mock:", e);
    return { content: mockChatResponse(messages), usage: emptyUsage };
  }
}

export async function generateChatStream(
  messages: ChatMessage[],
  systemPrompt?: string
): Promise<ReadableStream<Uint8Array>> {
  const streamFallback = () => {
    const fallback = mockChatResponse(messages);
    // 构造一个流式假响应（按字节流下去）
    return new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(`data: {"choices":[{"delta":{"content":${JSON.stringify(fallback)}}}]}\n\n`));
        controller.enqueue(new TextEncoder().encode("data: [DONE]\n\n"));
        controller.close();
      },
    });
  };

  if (geminiAvailable()) {
    try {
      return await geminiCallStream(messages, systemPrompt);
    } catch (error) {
      console.error("[AI] Gemini stream failed, trying fallback provider:", error);
    }
  }
  if (process.env.GLM_API_KEY) {
    return glmCallStream(messages, systemPrompt);
  }
  return streamFallback();
}

export async function parseStreamToText(
  response: Response
): Promise<{ content: string; usage?: TokenUsage }> {
  if (!response.body) return { content: "" };
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullContent = "";
  let usage: TokenUsage | undefined;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith("data:")) continue;
        const dataStr = line.slice(5).trim();
        if (dataStr === "[DONE]") continue;
        try {
          const chunk = JSON.parse(dataStr) as GLMStreamChunk;
          const delta = chunk.choices?.[0]?.delta?.content ?? "";
          if (delta) fullContent += delta;
        } catch {
          // ignore malformed chunks
        }
      }
    }
  } finally {
    try { reader.releaseLock(); } catch { /* noop */ }
  }
  return { content: fullContent, usage };
}

/** 修复模型在字符串值里直接写英文双引号导致的 JSON 断裂 */
function escapeInnerQuotes(text: string): string {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\") {
      out += ch + (text[i + 1] ?? "");
      i++;
      continue;
    }
    if (ch !== '"') {
      out += ch;
      continue;
    }
    if (!inString) {
      inString = true;
      out += ch;
      continue;
    }
    let j = i + 1;
    while (j < text.length && /\s/.test(text[j])) j++;
    const next = text[j];
    if (next === ":" || next === "," || next === "}" || next === "]" || next === undefined) {
      inString = false;
      out += ch;
    } else {
      out += '\\"';
    }
  }
  return out;
}

/** 宽容解析模型返回的 JSON：去掉代码围栏、截取首尾大括号、修正多余逗号/裸换行/未转义引号 */
function parseModelJson(raw: string): Partial<DiagnosticReport> {
  let text = (raw ?? "").trim();
  text = text.replace(/^```(?:json)?/i, "").replace(/```\s*$/i, "").trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) text = text.slice(start, end + 1);
  text = text
    .replace(/[“”]/g, '"')
    .replace(/,\s*([}\]])/g, "$1")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, " ")
    .replace(/[\r\n\t]+/g, " ");
  try {
    return JSON.parse(text) as Partial<DiagnosticReport>;
  } catch {
    return JSON.parse(escapeInnerQuotes(text)) as Partial<DiagnosticReport>;
  }
}

export async function generateDiagnosticReport(
  userProfile: DiagnosticReportInput,
  locale: string = "zh"
): Promise<DiagnosticReport> {
  if (noProvider()) return mockDiagnosticReport(userProfile);

  const isExplorationMode = !userProfile.targetRole;
  const exploreAnswersStr = userProfile.exploreAnswers
    ? Object.entries(userProfile.exploreAnswers).map(([k, v]) => `- ${k}: ${v}`).join("\n")
    : "未提供";
  const resumeContentStr = userProfile.resumeContent?.slice(0, 12000) ?? "未上传简历";
  const assessmentStr = userProfile.assessment
    ? formatAssessmentForPrompt(userProfile.assessment)
    : "未提供星图测评结果（旧版流程）";
  const jdStr = userProfile.jdText?.trim()
    ? `\n【目标岗位 JD 原文】\n${userProfile.jdText.slice(0, 4000)}`
    : "\n【目标岗位 JD】\n未提供";
  const openAnswerStr =
    userProfile.assessment?.openAnswer?.trim() ||
    userProfile.coachNote?.trim() ||
    "未填写";
  const focusDirectionStr = userProfile.focusDirection
    ? `\n【用户选择的专注方向】\n用户已选择"${userProfile.focusDirection}"作为主推方向。请将possiblePaths中该方向放在第一位（matchScore最高），行动项和技能都围绕此方向展开。`
    : "";
  const sameRoleNotice =
    userProfile.targetRole && sameRoleAsCurrent(userProfile.currentRole, userProfile.targetRole)
      ? `\n【重要：目标岗位与当前岗位相同】\n用户当前已经是「${userProfile.currentRole}」，目标岗位「${userProfile.targetRole}」与现岗本质相同。这不是转型而是现岗进阶：禁止把该岗位当作转型目标重复推荐，possiblePaths 第一条必须是更高层级或相邻细分方向（资深/专家/独立顾问/团队负责人/垂直行业专家等）；分析应聚焦从执行交付到独立负责还缺哪些可验证成果与方法论；matchScore 反映已具备的岗位匹配度，可行性必须与高分一致。`
      : "";

  const systemPrompt = `你是Pathway的职业诊断专家，擅长结合用户的性格画像、职业经历和简历内容，给出客观、中立、贴合用户真实意愿的转型建议。
重要原则：
- 用户意愿优先原则（最高优先级）：以 targetRole、coachNote、openAnswer 为准。如果用户明确写了想做 X 或不想做 Y，possiblePaths / skillsToAcquire / actionPlan / recommendedCompanies 里绝对不能出现被排斥的方向或词汇；也不得用「热门岗位」替代用户明确说出的目标。
- 事实来源原则：简历是用户经历、公司、年限、项目、技能的唯一事实来源；测评只用于判断工作方式、优势和盲区，不能用来推断用户做过什么行业。禁止把测评方向库里的技能写成用户现有技能。
- 不要从行业客户反推用户身份：例如简历写「为教育机构做运营」，用户是运营顾问，不是教师/教研；简历写「服务制造业客户」，用户不是制造业工程师。
- 客观现实：不要美化转型难度；用户缺相关项目时，要直接说明需要先做兼职/副业/项目或从相邻岗位切入。
- 分数与可行性必须自洽：matchScore 表示"用户现有经历/技能满足目标岗位要求的程度"。matchScore≥80 时 feasibility 必须是 high，且禁止出现"成功率不足/不高/低于30%"这类低成功率表述；65-79 对应 medium；低于65 对应 low
- 同岗位识别（最高优先级）：如果当前岗位与目标岗位本质相同（例如都是"AI咨询顾问"），禁止建议用户"转型"到自己的现有岗位，possiblePaths 第一条不得重复当前岗位名称。此时报告定位为"现岗进阶"：分析从执行层到资深/专家/独立负责还缺什么，给出更高层级或相邻细分方向
- 中立语气：不要用"你一定可以"、"加油"、"相信你"等鼓励性话术，用客观分析代替
- 前置步骤：除了列出要补的技能，还要说明现实路径，比如"建议先做3-6个月兼职/副业/项目积累"、"先做出2-3个可验证成果"，禁止直接鼓励裸辞。
- 风险要具体，但必须分情况：薪资、成功率都不能给单点结论。薪资要按公司类型/岗位层级/城市分开说；只有在同一类岗位、同一城市层级内才可给区间，并说明前提。真转型场景可写"成功率取决于是否有相关项目经历：有 1-2 个可验证项目时明显更高"，避免虚构单一百分比；如果当前岗位与目标岗位相同、或 matchScore≥80，禁止使用"转型成功率"、"降薪"这类转型话术，风险点应写进阶瓶颈（如"缺少独立承接项目的案例"、"客户资源依赖平台"）
报告要求：
1. 必须明确引用用户的性格选择和简历中的具体内容（如职位、公司、项目、技能）
2. 每个结论都要能追溯到用户的某个选择或简历中的某段经历
3. 不要空泛，要具体到"因为你简历中提到XX经历或你在对话中说过想做XX，说明你具备XX能力，但XX能力仍然缺失，需要先XX"
4. 简历分析要"少说事实、多说分析"——分析可迁移能力、硬缺口、可以带到什么岗位、为什么
5. 探索模式下possiblePaths第一个是主推方向（matchScore最高），行动项和技能都围绕这个主推方向展开
6. 推荐公司必须真实存在（国内为主），且与 targetRole/主推方向同行业、同职能；B 模式下禁止推荐与目标岗位无关的行业（例如目标 B2B SaaS 客户成功，不得推荐教育内容/课程岗）。
7. 不要在报告中提到"第X题""q1""q2"等题号
8. 必须分析AI替代风险（0-100），以及如何在AI时代找到自己的位置，但不要因此强行把用户推荐去AI方向
9. 必须列出2-3个转型风险点：每个都要写清"在什么情况下成立、什么情况下不成立"，薪资类风险必须区分公司类型与岗位层级，禁止单点数字
10. 语气用「小北」的第一人称口语，像朋友帮你拆解：先给结论，再用一两句解释"为什么"，不要堆术语；skillsToAcquire 里每项要说明为什么重要 + 第一步怎么练
${isExplorationMode ? "11. 用户在探索模式，没有明确目标岗位：不要给单一matchScore，推荐3个最贴合用户自述意愿+简历经历的转型方向，每个方向给出matchScore和具体理由；这三个方向必须能在简历里找到证据，不能凭空推荐" : "11. 用户已有明确目标岗位：必须围绕该 targetRole 给出匹配度、差距和动作，不能改推其他行业"}
12. actionPlan必须包含现实前置步骤：不要只说"学技能"，要说"先做实习/项目/副业积累经验再投递正式岗"
13. 严格返回JSON，不要markdown。possiblePaths里的title不要默认加"AI"前缀，除非用户targetRole就是AI产品经理等带AI的岗位。
14. JSON 字符串内部禁止使用英文双引号，需要引用或强调时用「」代替，否则 JSON 会解析失败
15. ★ 必须严格引用【星图测评结果】里的五星等级、星格（12 种）、职场风格、卡点、兴趣线索、起点和方向；禁止改写这些数值或编造测评分数。currentAssessment 必须说明「最亮星 / 待点亮星 + 职场风格」；choiceAnalysis 必须说明「卡点、兴趣线索、起点」如何共同影响主推方向。
16. 如果测评给出了主推方向，possiblePaths 第一条要与主推方向一致或明确解释为什么不一致；skillsToAcquire 优先使用主推方向的关键技能。
17. 若提供了 JD，skillsToAcquire 的第一项必须是 JD 要求与用户经历之间的真实差距，并在 description 里点明对应 JD 要求。
18. 如果简历全文已提供，必须引用其中至少一个具体职位、项目或技能；如果简历未提供，明确写「没有上传简历，技能差距只是估计」，禁止假装看过简历。
19. ★ 颗粒度要求：所有判断必须落到具体岗位名称、行业和公司类型。possiblePaths 的 title 必须是招聘网站可搜索到的岗位名（如「B2B SaaS 客户成功经理」「跨境电商独立站运营」），禁止只写「运营」「产品」「市场」这类大词。
20. ★ 每条路径的 description 必须包含四件事：①简历里哪段经历/技能证明你适合；②你还缺什么（硬技能/项目/行业知识）；③目标行业或公司类型；④第一步可执行动作。缺一项就算不合格。
21. ★ 简历引用硬要求：必须引用至少 3 个简历中的具体事实（公司/职位/年限/项目/数字/工具/技能）；currentAssessment 和 resumeSummary 各至少引用 2 个。禁止只写「你有丰富的运营经验」这种任何人都能套用的话。
22. ★ 测评引用硬要求：至少引用 2 个具体星值或星格/职场风格，并解释它如何影响岗位选择。例如「执行力 2/5，说明你需要短周期、强反馈的岗位，而不是长链路项目」。
23. ★ 开放题要求：必须引用用户开放题原句或关键词，把它作为意愿的最高优先级；如果开放题与星图方向冲突，要明确说明冲突并给出取舍。
24. ★ 行动项要求：每条 details 必须写「动作 + 完成标准 + 时间/数量/产出」，例如「2 周内访谈 5 位目标岗位从业者，整理成 1 页岗位画像」。禁止「多学习」「提升沟通能力」「多做项目」这类空话。
25. 禁止泛泛而谈：任何一句话如果能原样套用到另一个用户身上，就删掉重写；每个结论都要能追溯到简历事实、测评数值或开放题原句。
26. ★ B 模式硬约束：possiblePaths[0].title 必须等于 targetRole，且 matchScore 必须是三条路径中最高；其余两条只能是同一行业/职能的相邻岗位（如客户成功→实施顾问/续费运营/售前顾问），不得跳到教育、内容、教研等无关方向。
27. ★ 简历事实核对：先在内部从简历提取「公司、职位、年限、3 个量化成果、工具/技能」，写 currentAssessment 和 resumeSummary 时至少引用其中 3 项；禁止整段复述简历，必须分析这些事实说明什么能力、还缺什么。
28. ★ 现有技能只能来自简历：skillsToAcquire 的第一项必须对应 JD 或 targetRole 的硬要求与简历的真实差距；禁止把测评方向库里的「学习设计、内容策划」等当成用户现有技能。
29. ★ 不要寒暄、不要称呼用户的小名；除 resumeSummary 外，各字段直接用「你」分析。星格只写中文名称，禁止暴露 penta、01、02 等内部 key。
30. ★ riskPoints 禁止写单一成功率百分比（如「成功率低于30%」）；只能写「在什么条件下更高/更低」和对应证据。
语言要求：${locale === "en" ? "用户界面语言为英文，报告所有文本字段必须用英文输出（公司名可保留原名）。" : "用户界面语言为中文，报告所有文本字段必须用中文输出。"}`;

  const userMessage = `请根据以下信息生成一份完整的职业转型诊断报告：

【基本信息】
姓名: ${userProfile.name}
当前角色: ${userProfile.currentRole}
${userProfile.targetRole ? `目标角色: ${userProfile.targetRole}` : "目标角色: 未指定（探索模式）"}
经验: ${userProfile.experience}
测评推导的方向技能（不是简历技能，禁止当作现有技能）: ${userProfile.skills.join("、")}
兴趣: ${userProfile.interests || "未提供"}
性格原型: ${userProfile.archetype || userProfile.personality || "未提供"}
用户自述/在小北对话里说过的话: ${userProfile.coachNote || "无"}（★ 最高优先级意愿来源，必须严格执行）

【星图测评结果（系统已计算，必须逐条引用，禁止改写）】
${assessmentStr}

【开放题原文（最高优先级意愿来源，必须引用原句或关键词）】
${openAnswerStr}

【测评选择明细（旧字段，仅兼容）】
${exploreAnswersStr}

${jdStr}

【简历全文（最多 12000 字，必须引用具体公司/职位/项目/技能/数字）】
${resumeContentStr}

【写报告前先做简历事实核对】
请先在内部提取：公司、职位、年限、3 个量化成果、工具/技能；currentAssessment 和 resumeSummary 至少引用其中 3 项。禁止整段复述简历，必须分析这些事实证明什么能力、还缺什么。
${focusDirectionStr}${sameRoleNotice}

请严格按照以下JSON格式返回，不要添加其他文字。**每个字段要具体，总体控制在 2800-3500 字**，避免输出过长被截断：
{
  ${isExplorationMode ? "" : `"matchScore": 0-100,
  `}"aiReplaceRisk": 0-100,
  "aiReplaceAnalysis": "100-150字，结合具体岗位任务说明",
  "currentAssessment": "180-240字，直接分析，不要寒暄；必须引用当前岗位、年限、至少 2 个简历事实和 2 个星值",
  "feasibility": "high|medium|low",
  "feasibilityExplanation": "150-220字，按目标行业/公司类型分情况论证",
  "resumeSummary": "180-240字，至少引用 2 个简历事实，分析可迁移能力+硬缺口",
  "choiceAnalysis": "140-200字，引用测评数值、卡点、兴趣线索和开放题原句",
  "riskPoints": ["风险点（写清适用条件，薪资分行业/公司类型讨论）", "风险点2"],
  "skillsToAcquire": [{"name":"技能名","priority":"high|medium|low","description":"80字内：对应简历哪个缺口 + 第一步怎么练 + 完成标准"}],
  "actionPlan": [{"phase":"阶段","duration":"时长","title":"标题","details":["具体动作1（做到什么算完成）","具体动作2（时间/数量/产出）","具体动作3"]}],
  "possiblePaths": [{"title":"可搜索的具体岗位名","description":"150字内：简历证据+缺口+行业/公司类型+第一步","tags":["标签"],"matchScore":0-100}],
  "recommendedCompanies": [{"name":"公司名或公司类型","position":"具体岗位","reason":"结合简历证据说明为什么适合"}]
}`;

  try {
    const callReportModel = async (
      messages: ChatMessage[]
    ): Promise<string> => {
      const result = await callModel(messages, undefined, {
        temperature: 0.3,
        // 诊断报告是结构化 JSON，glm-4-air 足够且快 8 倍
        maxTokens: 4096,
        json: true,
        model: process.env.DIAGNOSTIC_MODEL || "glm-4-air",
        thinking: false,
      });
      if (!result) throw new Error("No AI provider available");
      return result.content;
    };

    const baseMessages: ChatMessage[] = [
      { role: "system", content: systemPrompt },
      { role: "user", content: userMessage },
    ];

    const startedAt = Date.now();
    let retries = 0;
    let raw = await callReportModel(baseMessages);
    let parsed: Partial<DiagnosticReport> | null = null;

    try {
      parsed = parseModelJson(raw);
    } catch (parseErr) {
      retries += 1;
      // 常见原因：输出被截断或带多余逗号 → 追加一次"精简重出"的纠正请求
      console.warn(
        `[AI] report JSON invalid (attempt ${retries}), raw=${raw.length} chars, retrying. err=`,
        (parseErr as Error).message
      );
      raw = await callReportModel([
        ...baseMessages,
        { role: "assistant", content: raw.slice(0, 1500) },
        {
          role: "user",
          content:
            "上面的 JSON 不合法（可能被截断）。请重新输出一份完整、合法、括号闭合的 JSON；每个字段适当精简，总长度控制在 2500 字符以内，字符串内部不要用英文双引号（用「」代替），不要输出任何 JSON 以外的文字。",
        },
      ]);
      try {
        parsed = parseModelJson(raw);
      } catch (retryErr) {
        console.error(
          "[AI] diagnostic report JSON parse failed after retry, falling back to mock:",
          (retryErr as Error).message,
          "len=",
          raw.length,
          "tail=",
          raw.slice(-160)
        );
        return mockDiagnosticReport(userProfile);
      }
    }

    // 一致性校验：高分低可行性、或把用户当前岗位当成转型目标 → 修正一次
    const contradictions = findReportContradictions(parsed, userProfile);
    if (contradictions.length) {
      console.warn("[AI] report contradictions:", contradictions.join("；"));
      try {
        const fixedRaw = await callReportModel([
          ...baseMessages,
          { role: "assistant", content: raw },
          {
            role: "user",
            content: `这份报告存在自相矛盾：${contradictions.join("；")}。请保留有效信息重写，只输出完整合法 JSON，并满足：matchScore≥80 时 feasibility 必须是 high，且不得出现"成功率不足/不高/低于30%"这类表述；65-79 对应 medium，低于65 对应 low；若用户当前岗位与目标岗位相同，不得把该岗位作为转型路径，改为现岗进阶方向。`,
          },
        ]);
        const fixed = parseModelJson(fixedRaw);
        if (fixed && typeof fixed === "object") parsed = { ...parsed, ...fixed };
      } catch (fixErr) {
        console.warn("[AI] report consistency retry failed:", (fixErr as Error).message);
      }
    }

    // 字段兜底：如果 GLM 返回缺少字段，用 mock 的匹配结果补齐，确保前端不崩
    const fallback = mockDiagnosticReport(userProfile);
    const merged = {
      ...fallback,
      id: fallback.id,
      userId: fallback.userId,
      createdAt: fallback.createdAt,
      ...parsed,
    } as DiagnosticReport;

    // 最终兜底：可行性必须与匹配度同向，避免"90 分却成功率不足 30%"
    const finalScore =
      typeof merged.matchScore === "number"
        ? merged.matchScore
        : merged.possiblePaths?.[0]?.matchScore;
    if (typeof finalScore === "number" && merged.feasibility) {
      merged.feasibility = expectedFeasibility(finalScore);
    }
    sanitizeSameRoleReport(merged, userProfile);
    const totalMs = Date.now() - startedAt;
    console.info(
      `[AI] report OK, retries=${retries}, contradictions=${contradictions.length}, total=${totalMs}ms, match=${merged.matchScore}, feasibility=${merged.feasibility}`
    );
    return merged;
  } catch (error) {
    console.error("[AI] generateDiagnosticReport failed, falling back to mock:", error);
    return mockDiagnosticReport(userProfile);
  }
}

export async function generateCoachReply(
  userMessage: string,
  context: CoachContext
): Promise<string> {
  if (noProvider()) return mockCoachReply(userMessage, context);

  const profile = context.userProfile;
  const history = context.conversationHistory ?? [];
  const system = `你是用户的职业教练"小北"。说话像一个有 10 年经验、客观但温柔的职业教练，不要用鸡汤，不要喊口号，用简短中文回答（1-3 段）。记住以下原则：
- 用户自述意愿是最高优先级：如果用户在对话里说"想成为艺术家"、"不想做AI"、"讨厌编程"等，必须尊重，不要把话题往他排斥的方向上引
- 如果用户说的是"想做XX"，先肯定他的真实想法，再问 1-2 个具体问题（比如"你说想做艺术家，是更想做儿童美育/插画/艺术疗愈，还是纯艺术创作？这几条路径的准备方式差别很大"），帮用户把模糊的意愿变具体
- 不要默认推荐"产品经理"、"数据分析师"、"AI"这类热门岗位，除非用户明确提到了
- 每次回复最多抛 2 个问题或建议，不要一下子甩 5 条
- 语言口语化，不要用"首先、其次、再次"这种生硬结构`;

  const messages: ChatMessage[] = [
    ...history.slice(-20),
    {
      role: "user",
      content: `【用户画像背景】
姓名: ${profile?.name ?? "未知"}
当前角色: ${profile?.currentRole ?? "未知"}
经验: ${profile?.experience ?? "未知"}
技能: ${profile?.skills?.join("、") ?? "未知"}
兴趣: ${profile?.interests ?? "未知"}
之前在小北对话里说过的话（请严格尊重这里的意愿）: ${profile?.coachNote ?? "无"}

当前话题: ${context.currentTopic ?? "职业发展"}

用户刚说的话: ${userMessage}`,
    },
  ];
  try {
    const { content } = await generateChat(messages, system, 600);
    return content || mockCoachReply(userMessage, context);
  } catch (e) {
    console.error("[AI] generateCoachReply failed, falling back to mock:", e);
    return mockCoachReply(userMessage, context);
  }
}
