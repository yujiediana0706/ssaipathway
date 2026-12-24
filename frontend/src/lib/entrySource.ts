// 学员入口（二维码 / 渠道链接）的渠道归因
// 扫码后落在 /start，写入本地；注册成功时读取并上报，用于区分来源。
const ENTRY_KEY = "pathway:entry";

export interface EntrySource {
  /** 渠道标识，例如 qr / wechat / xiaohongshu / offline */
  src: string;
  /** 推荐人 / 合作方，可空 */
  ref: string;
  at: number;
}

export function storeEntrySource(src: string, ref: string): EntrySource {
  const entry: EntrySource = { src, ref, at: Date.now() };
  try {
    localStorage.setItem(ENTRY_KEY, JSON.stringify(entry));
  } catch {
    // 隐私模式下写入失败时不影响进入测评
  }
  return entry;
}

export function readEntrySource(): EntrySource | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(ENTRY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<EntrySource>;
    return {
      src: typeof parsed.src === "string" ? parsed.src.slice(0, 40) : "",
      ref: typeof parsed.ref === "string" ? parsed.ref.slice(0, 60) : "",
      at: typeof parsed.at === "number" ? parsed.at : 0,
    };
  } catch {
    return null;
  }
}
