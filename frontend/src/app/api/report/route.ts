import { generateDiagnosticReport } from "@/lib/ai";
import { getAdminStorage } from "@/lib/firebaseAdmin";
import type { DiagnosticReport } from "@/lib/types";
import type { DiagnosticReportInput } from "@/lib/ai";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface ReportRequestBody {
  userProfile: DiagnosticReportInput;
  locale?: string;
}

/** 从 Firebase Storage 下载简历文件并提取文本 */
async function fetchResumeContent(storagePath: string): Promise<string | null> {
  if (!storagePath) return null;

  const storage = getAdminStorage();
  if (!storage) return null;

  try {
    const bucket = storage.bucket();
    const file = bucket.file(storagePath);
    const [buffer] = await file.download();
    const ext = storagePath.split(".").pop()?.toLowerCase();

    // .txt: 直接读取
    if (ext === "txt") {
      return buffer.toString("utf-8");
    }

    // .pdf: 使用 unpdf（兼容 Node.js/Edge，无 DOM 依赖）
    if (ext === "pdf") {
      try {
        const { extractText } = await import("unpdf");
        // unpdf 要求 Uint8Array，不是 Buffer
        const uint8 = new Uint8Array(buffer);
        const result = await extractText(uint8, { mergePages: true });
        const text = result.text || "";
        console.info("[Resume] PDF parsed, text length:", text.length);
        return text.slice(0, 12000) || null;
      } catch (err) {
        console.warn("[Resume] PDF parse failed:", err);
        return null;
      }
    }

    // .docx: 使用 mammoth
    if (ext === "docx") {
      try {
        const mammoth = await import("mammoth");
        const result = await mammoth.extractRawText({ buffer });
        return result.value || null;
      } catch (err) {
        console.warn("[Resume] DOCX parse failed:", err);
        return `[Word简历，无法解析内容，文件名: ${storagePath}]`;
      }
    }

    // .doc (旧格式): 尝试读取为文本
    if (ext === "doc") {
      const text = buffer.toString("utf-8").replace(/[^\x20-\x7E\u4e00-\u9fff\u3000-\u303f\uff00-\uffef\n\r]/g, " ").replace(/\s+/g, " ").trim();
      return text.slice(0, 12000) || `[Word简历，文件名: ${storagePath}]`;
    }

    // 兜底
    return `[简历文件: ${storagePath}]`;
  } catch (err) {
    console.warn("[Resume] Fetch error:", err);
    return null;
  }
}

function validateUserProfile(profile: DiagnosticReportInput): string | null {
  if (!profile.name || profile.name.trim().length === 0) {
    return "userProfile.name is required";
  }
  if (!profile.currentRole || profile.currentRole.trim().length === 0) {
    return "userProfile.currentRole is required";
  }
  if (!Array.isArray(profile.skills)) {
    return "userProfile.skills must be an array";
  }
  if (profile.skills.length === 0) {
    return "userProfile.skills must not be empty";
  }
  if (!profile.experience || profile.experience.trim().length === 0) {
    return "userProfile.experience is required";
  }
  return null;
}

export async function POST(request: Request): Promise<Response> {
  let body: ReportRequestBody;

  try {
    body = (await request.json()) as ReportRequestBody;
  } catch {
    return Response.json(
      { error: "Invalid JSON body" },
      { status: 400 }
    );
  }

  if (!body.userProfile) {
    return Response.json(
      { error: "Missing 'userProfile' field" },
      { status: 400 }
    );
  }

  const {
    personality,
    coachNote,
    archetype,
    resumeStoragePath,
    resumeText,
    jdText,
    assessment,
    exploreAnswers,
    archetypeScores,
    focusDirection,
    ...restProfile
  } = body.userProfile;

  // 简历全文优先使用前端上传时已经抽取好的文本；
  // 只有没有文本时才回源到 Firebase Storage 重新下载解析。
  let resumeContent: string | undefined = resumeText?.trim() || undefined;
  if (resumeContent) {
    console.info("[Report] Using client-provided resume text, length:", resumeContent.length);
    console.info("[Report] Resume preview (first 120 chars):", resumeContent.slice(0, 120));
  }
  if (!resumeContent && resumeStoragePath) {
    console.info("[Report] Fetching resume from storage:", resumeStoragePath);
    resumeContent = (await fetchResumeContent(resumeStoragePath)) || undefined;
    if (resumeContent) {
      console.info("[Report] Resume content extracted, length:", resumeContent.length);
      console.info("[Report] Resume preview (first 200 chars):", resumeContent.slice(0, 200));
    } else {
      console.warn("[Report] Resume content is empty after extraction");
    }
  }

  const enhancedProfile: DiagnosticReportInput = {
    ...restProfile,
    name: restProfile.name?.trim() || "匿名用户",
    currentRole: restProfile.currentRole?.trim() || "未提供",
    experience: restProfile.experience?.trim() || "未提供",
    skills:
      Array.isArray(restProfile.skills) && restProfile.skills.length > 0
        ? restProfile.skills
        : ["通用能力"],
    interests: (body.userProfile as any).interests,
    personality,
    coachNote,
    archetype,
    resumeStoragePath,
    resumeContent,
    jdText,
    assessment,
    exploreAnswers,
    archetypeScores,
    focusDirection,
  };

  const validationError = validateUserProfile(enhancedProfile);
  if (validationError) {
    return Response.json(
      { error: validationError },
      { status: 400 }
    );
  }

  try {
    const report: DiagnosticReport = await generateDiagnosticReport(
      enhancedProfile,
      body.locale === "en" ? "en" : "zh"
    );

    return Response.json(report, {
      headers: {
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("[API report] Error:", error);

    const message =
      error instanceof Error ? error.message : "Internal server error";

    return Response.json(
      { error: message },
      { status: 500 }
    );
  }
}
