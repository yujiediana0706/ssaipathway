import { generateChat, generateChatStream, type ChatMessage, type TokenUsage } from "@/lib/ai";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { getAuthedUser } from "@/lib/firebaseAdmin";
import { buildMemoryContext } from "@/lib/userMemory";
import * as db from "@/lib/firestore";
import {
  analyzeUserStyle,
  buildAdaptBlock,
  CORE_RULES_EN,
  CORE_RULES_ZH,
  SELF_CHECK_EN,
  SELF_CHECK_ZH,
} from "@/lib/coachRules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface ChatRequestBody {
  messages: ChatMessage[];
  systemPrompt?: string;
  stream?: boolean;
  maxTokens?: number;
  locale?: string;
  /** 传 false 可关闭长期记忆注入（如模拟面试等不需要用户画像的会话） */
  useMemory?: boolean;
  /** 仅 AI 教练「小北」开启：注入对话规则层与长度自适应 */
  coachMode?: boolean;
}

type StoredReportLike = {
  possible_paths?: { title?: string }[];
  skills_to_acquire?: { name?: string; priority?: string }[];
  action_plan?: { details?: string[] }[];
};

/**
 * 把报告的结论压成一段「权威上下文」：方向、技能优先级、行动项。
 * 工作台对话必须与这三类一致，不能另起一套。
 */
function buildReportLock(report: StoredReportLike | null, en: boolean): string {
  if (!report) return "";
  const paths = Array.isArray(report.possible_paths) ? report.possible_paths : [];
  const skills = Array.isArray(report.skills_to_acquire) ? report.skills_to_acquire : [];
  const actions = Array.isArray(report.action_plan) ? report.action_plan : [];
  const lines: string[] = [];

  const primary = paths[0]?.title;
  if (primary) {
    const others = paths.slice(1, 3).map((p) => p.title).filter(Boolean);
    lines.push(`主推方向：${primary}${others.length ? `；备选：${others.join("、")}` : ""}`);
  }
  if (skills.length) {
    lines.push(
      `技能（按优先级）：${skills
        .map((s) => `${s.name || ""}${s.priority ? `（${s.priority}）` : ""}`)
        .join("；")}`
    );
  }
  const actionText = actions.flatMap((p) => (Array.isArray(p.details) ? p.details : [])).slice(0, 6);
  if (actionText.length) lines.push(`行动项：${actionText.join("；")}`);
  if (!lines.length) return "";

  return en
    ? `\n\n[Report — authoritative]\n${lines.join(
        "\n"
      )}\nKeep the direction, skill priorities and action items consistent with the above. Do not propose a different primary direction; if the user wants to change it, call out the difference first.`
    : `\n\n【诊断报告结论（以此为准）】\n${lines.join(
        "\n"
      )}\n你的建议必须与上面的方向、技能优先级、行动项一致；不要另起主推方向，也不要推荐被报告排除的方向。如果用户自己想换方向，先明确指出与报告的差异，再讨论怎么调整。`;
}

interface ChatResponseJson {
  content: string;
  usage?: TokenUsage;
}

/** 教练模式兜底：去掉 Markdown 标记，并在句子边界截到硬上限 */
function enforceCoachFormat(text: string, max = 1000): string {
  let out = (text || "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/`{1,3}([^`]*)`{1,3}/g, "$1")
    .replace(/^\s*[-*+•]\s+/gm, "")
    .replace(/^\s*\d+[.、)]\s+/gm, "")
    .trim();
  if (out.length > max) {
    const cut = out.slice(0, max);
    const idx = Math.max(
      cut.lastIndexOf("。"),
      cut.lastIndexOf("！"),
      cut.lastIndexOf("？"),
      cut.lastIndexOf("\n")
    );
    out = (idx > max * 0.6 ? cut.slice(0, idx + 1) : cut).trim();
  }
  return out;
}

export async function POST(request: Request): Promise<Response> {
  // 每分钟每 IP 最多 30 次对话请求，避免 AI 额度被刷
  const limited = await rateLimit(`chat:${clientIp(request)}`, {
    limit: 30,
    windowMs: 60 * 1000,
  });
  if (!limited.ok) {
    return Response.json(
      { error: "Too many requests, please slow down." },
      { status: 429, headers: { "Retry-After": String(limited.retryAfterSeconds) } }
    );
  }

  let body: ChatRequestBody;

  try {
    body = (await request.json()) as ChatRequestBody;
  } catch {
    return Response.json(
      { error: "Invalid JSON body" },
      { status: 400 }
    );
  }

  if (!body.messages || !Array.isArray(body.messages)) {
    return Response.json(
      { error: "Missing or invalid 'messages' field" },
      { status: 400 }
    );
  }

  if (body.messages.length === 0) {
    return Response.json(
      { error: "'messages' array must not be empty" },
      { status: 400 }
    );
  }

  const validRoles = new Set(["system", "user", "assistant"]);
  for (const msg of body.messages) {
    if (!validRoles.has(msg.role)) {
      return Response.json(
        {
          error: `Invalid message role: "${msg.role}". Must be one of: system, user, assistant`,
        },
        { status: 400 }
      );
    }
    if (typeof msg.content !== "string" || msg.content.trim().length === 0) {
      return Response.json(
        { error: "Each message must have a non-empty 'content' string" },
        { status: 400 }
      );
    }
  }

  try {
    // 按界面语言约束模型输出语言
    const localeSuffix =
      body.locale === "en"
        ? "\n\nThe user's interface language is English. Reply in English."
        : "\n\n用户界面语言为中文，请用中文回复。";
    // 已登录用户：按本次提问检索长期记忆（诊断 / 简历 / 咨询纪要）注入
    let memoryBlock = "";
    const authedUser = await getAuthedUser(request).catch(() => null);
    if (body.useMemory !== false && authedUser) {
      const lastUserMsg =
        [...body.messages].reverse().find((m) => m.role === "user")?.content || "";
      memoryBlock = await buildMemoryContext(
        authedUser.id,
        lastUserMsg,
        body.locale === "en"
      ).catch(() => "");
    }

    // 教练模式：把这份报告的结构化结论注入为权威上下文，
    // 方向 / 技能优先级 / 行动项不再由对话模型另算一套
    let reportLock = "";
    if (body.coachMode && authedUser) {
      const latest = await db.getLatestReportByUserId(authedUser.id).catch(() => null);
      reportLock = buildReportLock((latest as StoredReportLike | null) ?? null, body.locale === "en");
    }

    const basePrompt = body.systemPrompt
      ? body.systemPrompt + localeSuffix
      : localeSuffix.trim();

    // AI 教练模式：注入规则层 + 本轮长度/情绪适配 + 自检清单
    const en = body.locale === "en";
    const style = body.coachMode ? analyzeUserStyle(body.messages) : null;
    const rulesBlock = body.coachMode && style
      ? [
          basePrompt,
          reportLock,
          en ? CORE_RULES_EN : CORE_RULES_ZH,
          buildAdaptBlock(style, en),
          memoryBlock,
          en ? SELF_CHECK_EN : SELF_CHECK_ZH,
          // 放在最末尾，利用近因效应强化格式与长度硬约束
          en
            ? `【Hard constraint】Reply in ${style.minChars}–${style.maxChars} characters. No Markdown: no #, no **, no bullet or numbered lists. Separate points with line breaks only.`
            : `【硬约束】本轮回复 ${style.minChars}–${style.maxChars} 字；禁止使用 Markdown（不要 #、**、- 列表、1. 2. 编号）；需要分点时直接换行。`,
        ]
          .filter(Boolean)
          .join("\n\n")
      : memoryBlock || reportLock
        ? `${basePrompt}\n\n${reportLock}\n\n${memoryBlock}`
        : basePrompt;

    const systemPrompt = rulesBlock;

    if (body.stream) {
      const stream = await generateChatStream(body.messages, systemPrompt);

      return new Response(stream, {
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
          "Access-Control-Allow-Origin": "*",
        },
      });
    }

    const { content: raw, usage } = await generateChat(
      body.messages,
      systemPrompt,
      body.coachMode
        ? { maxTokens: body.maxTokens ?? 1200, temperature: 0.5 }
        : body.maxTokens
    );

    let content = body.coachMode ? enforceCoachFormat(raw, 1000) : raw;

    // 危机信号：无条件附加官方心理援助热线，不依赖模型自觉
    if (body.coachMode && style?.emotion === "crisis" && !content.includes("12356")) {
      const hotlines = en
        ? [
            "",
            "Please reach out right now — these are free and confidential:",
            "· Mainland China 24h psychological support hotline: 12356",
            "· Beijing Suicide Research and Prevention Center: 010-82951332",
            "· Hope 24 Hotline: 400-161-9995",
            "If you are outside mainland China, tell me your city or country and I will find the local number.",
          ].join("\n")
        : [
            "",
            "请现在就联系下面任意一条，都是免费且保密的：",
            "· 全国心理援助热线（24 小时）：12356",
            "· 北京心理危机研究与干预中心：010-82951332",
            "· 希望 24 热线：400-161-9995",
            "如果你不在中国大陆，告诉我你在哪个城市或国家，我帮你找当地的号码。",
          ].join("\n");
      content = `${content}\n${hotlines}`;
    }

    const responseBody: ChatResponseJson = { content };
    if (usage) {
      responseBody.usage = usage;
    }

    return Response.json(responseBody, {
      headers: {
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("[API chat] Error:", error);

    const message =
      error instanceof Error ? error.message : "Internal server error";

    return Response.json(
      { error: message },
      { status: 500 }
    );
  }
}