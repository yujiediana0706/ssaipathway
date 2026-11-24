// ============================================================
// 角色申请 AI 首审
// - 规则层：完整度 / 材料分类 / 声明与正文匹配 / 定价
// - LLM 层：在规则结果上给出维度评分、风险点、建议与命中理由
// - 只写 ai_review，不改变申请状态；AI 不可用时降级为 failed，人工可直接审
// ============================================================
import { generateChat } from "./ai";
import { readAllCoachDocs, textContainsAny, type ReadDocResult } from "./coachDocReader";
import {
  saveApplicationAIReview,
  type AIReviewDimension,
  type AIVerdict,
  type ApplicationAIReview,
  type RoleApplication,
} from "./roleApplications";

const EDU_KEYWORDS = [
  "学位", "毕业证", "毕业证明", "毕业证书", "学士", "硕士", "博士", "文凭",
  "diploma", "degree", "bachelor", "master", "phd", "graduation certificate",
  "university", "college", "academy", "毕业于",
];
const WORK_KEYWORDS = [
  "劳动合同", "入职", "任职", "职位", "在职证明", "离职证明", "社保证明",
  "工资单", "薪资", "公司", "employment", "offer letter", "salary",
  "work experience", "certificate of employment",
];
const CERT_KEYWORDS = [
  "认证", "证书", "资格证", "ICF", "GCDF", "ACTP", "ACCC", "NLP", "PMP", "CPA",
  "certificate", "credential", "license", "qualification",
];

const DIM_LABELS: Record<string, { zh: string; en: string }> = {
  profile: { zh: "基本资料完整度", en: "Profile completeness" },
  experience: { zh: "经历真实性", en: "Experience credibility" },
  education: { zh: "学历材料", en: "Education documents" },
  work: { zh: "工作材料", en: "Employment documents" },
  credential: { zh: "职业资质", en: "Professional credentials" },
  pricing: { zh: "定价合理性", en: "Pricing" },
};

function dim(key: string, score: number, note: string): AIReviewDimension {
  return {
    key,
    label: DIM_LABELS[key]?.zh ?? key,
    label_en: DIM_LABELS[key]?.en ?? key,
    score: Math.max(0, Math.min(100, Math.round(score))),
    note,
  };
}

function docSummary(doc: ReadDocResult): string {
  if (doc.kind === "image") return `「${doc.name}」—— 图片/扫描件，未接入 OCR`;
  if (doc.kind === "error") return `「${doc.name}」—— 读取失败：${doc.note ?? "未知错误"}`;
  if (doc.kind === "unsupported") return `「${doc.name}」—— ${doc.note ?? "暂不支持的文件类型"}`;
  const text = doc.preview.split(/\n+/).filter((l) => l.trim()).slice(0, 6).join(" | ");
  return `「${doc.name}」(${doc.kind})—— ${text || "正文为空"}`;
}

function extractJson(text: string): unknown | null {
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const raw = fenced ? fenced[1] : text;
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
}

/**
 * 对申请跑一轮 AI 首审。任何 AI 异常都不抛出，返回 failed 结论供人工继续审核。
 */
export async function runApplicationAIReview(app: RoleApplication): Promise<ApplicationAIReview> {
  const p = app.profile;
  const materials = app.materials;
  const dimensions: AIReviewDimension[] = [];
  const risks: string[] = [];
  const reasons: string[] = [];

  // ─── 0. 读取材料正文 ─────────────────────────────────────────
  let parsedDocs: ReadDocResult[] = [];
  let docReaderFailed = false;
  try {
    parsedDocs = await readAllCoachDocs({
      education_docs: materials.education_docs,
      work_docs: materials.work_docs,
      verification_docs: materials.verification_docs,
      other_docs: materials.other_docs,
    });
  } catch (err) {
    docReaderFailed = true;
    console.warn("[role-ai-review] doc reader failed:", err);
  }

  const textDocs = parsedDocs.filter((d) => ["pdf", "docx", "text"].includes(d.kind) && d.text.length > 0);
  const imageDocs = parsedDocs.filter((d) => d.kind === "image");
  const allText = textDocs.map((d) => d.text).join("\n").toLowerCase();
  const companies = (p.companies ?? []).filter(Boolean);
  const schools = (p.schools ?? []).filter(Boolean);

  // ─── 1. 基本资料 ─────────────────────────────────────────────
  let profileScore = 100;
  if (!p.headline) {
    profileScore -= 15;
    risks.push("未填写一句话介绍");
  }
  if ((p.bio ?? "").trim().length < 40) {
    profileScore -= 20;
    risks.push("个人简介过短（少于 40 字），难以判断辅导风格");
  }
  if ((p.topic_tags ?? []).length < 3) {
    profileScore -= 10;
    risks.push("擅长标签少于 3 个");
  }
  if (p.price_single == null && p.price_package_5 == null) {
    profileScore -= 40;
    risks.push("未填写任何价格");
  }
  dimensions.push(dim("profile", profileScore, `简介 ${(p.bio ?? "").trim().length} 字，标签 ${(p.topic_tags ?? []).length} 个`));

  // ─── 2. 经历真实性 ───────────────────────────────────────────
  const declared = [...companies, ...schools];
  const hit = declared.filter((v) => v.length >= 2 && allText.includes(v.toLowerCase().slice(0, 2))).length;
  let experienceScore = 100;
  if (declared.length > 0 && textDocs.length > 0 && hit === 0) {
    experienceScore -= 35;
    risks.push(`声明的 ${declared.length} 个公司/学校均未在材料正文中找到`);
    reasons.push("声明经历与材料正文无法对应");
  } else if (declared.length > 0 && textDocs.length > 0 && hit < declared.length) {
    experienceScore -= 10;
  }
  if (imageDocs.length > 0) {
    experienceScore -= 5;
    risks.push(`${imageDocs.length} 份图片材料未接入 OCR，需人工查看`);
  }
  dimensions.push(
    dim(
      "experience",
      experienceScore,
      declared.length
        ? `声明 ${declared.length} 项，材料正文可对应 ${hit} 项`
        : "未填写公司/学校经历",
    ),
  );

  // ─── 3. 学历材料 ─────────────────────────────────────────────
  const eduDocs = parsedDocs.filter((d) => d.category === "education_docs");
  const eduText = eduDocs.filter((d) => ["pdf", "docx", "text"].includes(d.kind) && d.text.length > 0);
  let eduScore = 100;
  if (materials.education_docs.length === 0) {
    eduScore = 0;
    risks.push("缺少学历证明");
  } else if (eduText.length === 0) {
    eduScore = 65;
    risks.push("学历证明未解析出正文（可能是图片/扫描件），需人工查看");
  } else if (!eduText.some((d) => textContainsAny(d.text, EDU_KEYWORDS))) {
    eduScore = 55;
    risks.push("学历证明正文未出现学历类关键词，疑似分类错误");
    reasons.push("学历证明材料内容与分类不符");
  }
  dimensions.push(dim("education", eduScore, `已上传 ${materials.education_docs.length} 份，可解析正文 ${eduText.length} 份`));

  // ─── 4. 工作材料 ─────────────────────────────────────────────
  const workDocs = parsedDocs.filter((d) => d.category === "work_docs");
  const workText = workDocs.filter((d) => ["pdf", "docx", "text"].includes(d.kind) && d.text.length > 0);
  const degreeInWork = workText.filter(
    (d) => textContainsAny(d.text, EDU_KEYWORDS) && !textContainsAny(d.text, WORK_KEYWORDS),
  );
  let workScore = 100;
  if (materials.work_docs.length === 0) {
    workScore = 0;
    risks.push("缺少工作证明");
  } else if (degreeInWork.length > 0) {
    workScore = 55;
    risks.push(`工作证明中 ${degreeInWork.length} 份正文为学历类内容，疑似分类错误`);
    reasons.push("工作证明材料疑似误用学历证书");
  } else if (workText.length === 0) {
    workScore = 65;
    risks.push("工作证明未解析出正文（可能是图片/扫描件），需人工查看");
  } else if (!workText.some((d) => textContainsAny(d.text, WORK_KEYWORDS))) {
    workScore = 70;
    risks.push("工作证明正文未出现任职/合同类关键词");
  }
  dimensions.push(dim("work", workScore, `已上传 ${materials.work_docs.length} 份，可解析正文 ${workText.length} 份`));

  // ─── 5. 职业资质（仅 Coach） ─────────────────────────────────
  if (app.requested_role === "coach") {
    const certDocs = parsedDocs.filter((d) => d.category === "verification_docs");
    const certText = certDocs.filter((d) => ["pdf", "docx", "text"].includes(d.kind) && d.text.length > 0);
    let certScore = 100;
    if (materials.verification_docs.length === 0) {
      certScore = 0;
      risks.push("申请 Coach 但未上传职业资格证书");
    } else if (certText.length === 0) {
      certScore = 70;
      risks.push("职业资格证书未解析出正文，需人工核对真伪");
    } else if (!certText.some((d) => textContainsAny(d.text, CERT_KEYWORDS))) {
      certScore = 60;
      risks.push("资格证书正文未出现认证类关键词，需人工确认");
    }
    dimensions.push(
      dim("credential", certScore, `已上传 ${materials.verification_docs.length} 份资格证书`),
    );
  }

  // ─── 6. 定价 ─────────────────────────────────────────────────
  const duration = p.session_duration_min === 30 ? 30 : 60;
  let priceScore = 100;
  if (p.price_single != null) {
    if (p.price_single < 30) {
      priceScore = 60;
      risks.push(`单次定价 ¥${p.price_single}/${duration} 分钟偏低`);
    } else if (p.price_single > 5000) {
      priceScore = 55;
      risks.push(`单次定价 ¥${p.price_single}/${duration} 分钟偏高`);
    }
  }
  dimensions.push(
    dim("pricing", priceScore, p.price_single != null ? `¥${p.price_single}/${duration} 分钟` : "仅填写套餐价"),
  );

  const avg = Math.round(dimensions.reduce((s, d) => s + d.score, 0) / Math.max(1, dimensions.length));

  let verdict: AIVerdict = "needs_human";
  if (risks.some((r) => r.includes("缺少"))) verdict = "reject";
  else if (avg >= 85 && risks.length === 0) verdict = "pass";
  else if (avg < 60) verdict = "reject";

  let summary =
    verdict === "pass"
      ? "材料齐全、声明与证明基本一致，建议管理员快速复核后通过。"
      : verdict === "reject"
        ? "存在缺失或明显不一致的材料，不建议直接通过，请核实后驳回或退回补充。"
        : "材料基本齐全，但存在需要人工确认的风险点。";

  let model = docReaderFailed ? "rule-only" : "rule-based";
  let failed = false;
  let error: string | null = null;

  // ─── 7. LLM 综合 ─────────────────────────────────────────────
  try {
    const docLines = parsedDocs.map(docSummary);
    const system =
      "你是职业成长平台的入驻审核助手。只输出 JSON，不输出解释文字。" +
      "结论只能作为建议，最终由人工管理员决定；不要自动拒绝申请人。";
    const user = `请对以下角色申请做首审，给出维度评分、风险点、建议与命中理由。\n\n` +
      `申请信息：\n` +
      `- 身份类型：${app.requested_role === "coach" ? "Coach" : "Peer"}\n` +
      `- 展示名称：${p.display_name}\n` +
      `- 一句话介绍：${p.headline ?? "（无）"}\n` +
      `- 个人简介：${(p.bio ?? "（无）").slice(0, 500)}\n` +
      `- 公司：${companies.join("、") || "（无）"}\n` +
      `- 学校：${schools.join("、") || "（无）"}\n` +
      `- 标签：${(p.topic_tags ?? []).join("、") || "（无）"}\n` +
      `- 定价：¥${p.price_single ?? "-"}/${duration} 分钟，5 次套餐 ¥${p.price_package_5 ?? "-"}\n\n` +
      `材料正文摘要：\n${docLines.length ? docLines.join("\n") : "（无材料）"}\n\n` +
      `规则层初判：总分 ${avg}，建议 ${verdict}，风险点 ${JSON.stringify(risks)}，维度 ${JSON.stringify(dimensions)}\n\n` +
      `输出 JSON：\n` +
      `{\n` +
      `  "score": 0-100 的整数,\n` +
      `  "verdict": "pass" | "needs_human" | "reject",\n` +
      `  "summary": "60 字以内的首审结论",\n` +
      `  "dimensions": [{"key":"profile|experience|education|work|credential|pricing","score":0-100,"note":"评分依据"}],\n` +
      `  "risks": ["需要人工核实的风险点"],\n` +
      `  "reasons": ["命中该建议的关键理由"]\n` +
      `}`;

    const { content } = await generateChat([{ role: "user", content: user }], system, {
      maxTokens: 1600,
      temperature: 0.2,
    });
    const parsed = extractJson(content) as {
      score?: number;
      verdict?: string;
      summary?: string;
      dimensions?: { key?: string; score?: number; note?: string }[];
      risks?: string[];
      reasons?: string[];
    } | null;

    if (parsed && typeof parsed.score === "number") {
      model = "llm+doc";
      const llmVerdict = String(parsed.verdict ?? "");
      if (["pass", "needs_human", "reject"].includes(llmVerdict)) {
        // 规则层发现硬缺失时不允许 AI 给出「通过倾向」
        verdict = risks.some((r) => r.includes("缺少")) ? "reject" : (llmVerdict as AIVerdict);
      }
      if (typeof parsed.summary === "string" && parsed.summary.trim()) summary = parsed.summary.trim();
      if (Array.isArray(parsed.dimensions)) {
        for (const d of parsed.dimensions) {
          if (!d?.key || typeof d.score !== "number") continue;
          const existing = dimensions.find((x) => x.key === d.key);
          if (existing) {
            existing.score = Math.max(0, Math.min(100, Math.round((existing.score + d.score) / 2)));
            if (d.note) existing.note = String(d.note).slice(0, 300);
          }
        }
      }
      if (Array.isArray(parsed.risks)) {
        for (const r of parsed.risks) if (typeof r === "string" && r.trim()) risks.push(r.trim());
      }
      if (Array.isArray(parsed.reasons)) {
        for (const r of parsed.reasons) if (typeof r === "string" && r.trim()) reasons.push(r.trim());
      }
    } else {
      throw new Error("AI 返回内容无法解析");
    }
  } catch (err) {
    failed = true;
    error = err instanceof Error ? err.message : String(err);
    console.warn("[role-ai-review] LLM unavailable, degrade to rule result:", error);
  }

  const score = Math.round(dimensions.reduce((s, d) => s + d.score, 0) / Math.max(1, dimensions.length));

  return {
    status: failed ? "failed" : "done",
    score,
    verdict,
    summary: failed ? "AI 首审未完成，请人工直接审核" : summary,
    dimensions,
    risks: [...new Set(risks)],
    reasons: [...new Set(reasons.length ? reasons : risks)],
    model: failed ? "rule-only" : model,
    reviewed_at: new Date().toISOString(),
    error,
  };
}

/** 拉取申请 → 跑 AI 首审 → 落库。失败也写入 failed 结论，绝不阻断人工审核。 */
export async function runAndStoreApplicationAIReview(applicationId: string): Promise<ApplicationAIReview | null> {
  const { getApplicationById } = await import("./roleApplications");
  const app = await getApplicationById(applicationId);
  if (!app) return null;
  if (!["submitted", "under_review", "needs_info"].includes(app.status)) return app.ai_review ?? null;
  const review = await runApplicationAIReview(app);
  await saveApplicationAIReview(applicationId, review);
  return review;
}
