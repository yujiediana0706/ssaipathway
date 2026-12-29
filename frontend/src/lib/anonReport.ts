// ─── 匿名报告的会话级副本 ───────────────────────────────────────
// 规则（B2）：
//   · 匿名生成的报告正文只存 sessionStorage：刷新、前进后退仍在，关闭标签页/浏览器即失效；
//   · localStorage 只留一个不含正文的标记，用来在报告页提示「还没保存」并给出「这份是我的」入口；
//   · 登录后不自动认领，只有用户明确点击才会 claim 入库。

const SESSION_KEY = "pathway:anon-report:v1";
const MARKER_KEY = "pathway:anon-report-marker";
const ANON_ID_KEY = "pathway:anon-id";

export interface AnonReportSnapshot<TReport = unknown, TProfile = unknown> {
  anonId: string;
  generatedAt: number;
  report: TReport;
  profile: TProfile;
}

export interface AnonReportMarker {
  anonId: string;
  generatedAt: number;
  direction?: string;
}

function randomId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `anon_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function getAnonId(): string {
  if (typeof window === "undefined") return "";
  try {
    const existing = sessionStorage.getItem(ANON_ID_KEY);
    if (existing) return existing;
    const id = randomId();
    sessionStorage.setItem(ANON_ID_KEY, id);
    return id;
  } catch {
    return "";
  }
}

export function saveAnonReport<TReport, TProfile>(report: TReport, profile: TProfile): void {
  if (typeof window === "undefined") return;
  const snapshot: AnonReportSnapshot<TReport, TProfile> = {
    anonId: getAnonId(),
    generatedAt: Date.now(),
    report,
    profile,
  };
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(snapshot));
  } catch {
    /* 存不下就不存，页面当前渲染不受影响 */
  }
  try {
    const marker: AnonReportMarker = {
      anonId: snapshot.anonId,
      generatedAt: snapshot.generatedAt,
      direction:
        (report as { possiblePaths?: { title?: string }[] })?.possiblePaths?.[0]?.title || undefined,
    };
    localStorage.setItem(MARKER_KEY, JSON.stringify(marker));
  } catch {
    /* ignore */
  }
}

export function readAnonReport<TReport, TProfile>(): AnonReportSnapshot<TReport, TProfile> | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as AnonReportSnapshot<TReport, TProfile>;
  } catch {
    return null;
  }
}

export function clearAnonReport(): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(MARKER_KEY);
  } catch {
    /* ignore */
  }
}

/** 只读标记：会话副本可能已随标签页关闭而消失，但标记还在，用于提示与重新进入 */
export function readAnonMarker(): AnonReportMarker | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(MARKER_KEY);
    return raw ? (JSON.parse(raw) as AnonReportMarker) : null;
  } catch {
    return null;
  }
}
