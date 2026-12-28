"use client";

import { useCallback, useEffect, useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Link, useRouter } from "@/i18n/routing";
import AppShell from "@/components/AppShell";
import VerifiedBadge from "@/components/VerifiedBadge";
import type { MarketplaceCoach } from "@/lib/marketplaceFirestore";
import { focusAreaLabel } from "@/lib/coachFocusAreas";
import { useSpeechRecognition } from "@/lib/useSpeechRecognition";
import { CITY_OPTIONS, formatLocation } from "@/lib/geoOptions";
import { coachPriceSummary } from "@/lib/pricing";
import { SkeletonList } from "@/components/Skeleton";

interface SearchHit {
  coach: MarketplaceCoach;
  match_score: number;
  match_reason: string;
  score_breakdown?: { bm25?: number; vector?: number; fused?: number; rerank?: number };
}

const POPULAR_TAGS = [
  { value: "职业转型", key: "careerTransition" },
  { value: "AI 产品", key: "aiProduct" },
  { value: "艺术留学", key: "artStudyAbroad" },
  { value: "心理咨询", key: "psychology" },
  { value: "留学语培", key: "languageStudyAbroad" },
  { value: "创业辅导", key: "entrepreneurship" },
];
const QUERY_PLACEHOLDERS = [
  "我想转行做儿童美育",
  "刚毕业想进 AI 产品岗",
  "想裸辞做独立开发者",
];

function DirectoryInner() {
  const t = useTranslations("coaches");
  const router = useRouter();
  const sp = useSearchParams();
  const q = sp.get("q") ?? "";
  const verified = sp.get("verified") === "1";
  const tag = sp.get("tag") ?? "";
  const maxPrice = sp.get("maxPrice") ?? "";
  const loc = sp.get("loc") ?? "";
  const tierParam = sp.get("tier") ?? "";
  const tier = tierParam === "peer" || tierParam === "coach" ? tierParam : "";
  // 后端沿用 peer / mentor 作为分级字段，对外统一叫 Peer / Coach
  const apiTier = tier === "coach" ? "mentor" : tier;

  const [input, setInput] = useState(q);
  const [locInput, setLocInput] = useState(loc);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  // 列表请求超时/失败时给出可重试提示，避免一直停在加载态
  const [listFailed, setListFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const speech = useSpeechRecognition();
  const displayValue = speech.isListening && speech.interim
    ? input + (input ? " " : "") + speech.interim
    : input;

  const toggleVoice = () => {
    if (speech.isListening) {
      speech.stop();
      return;
    }
    speech.start((finalText) => {
      setInput((prev) => (prev ? prev + (prev.endsWith(" ") ? "" : " ") : "") + finalText);
    });
  };

  useEffect(() => { setInput(q); }, [q]);
  useEffect(() => { setLocInput(loc); }, [loc]);

  const updateParams = useCallback((patch: Record<string, string>) => {
    const next = new URLSearchParams(sp.toString());
    Object.entries(patch).forEach(([k, v]) => {
      if (v) next.set(k, v);
      else next.delete(k);
    });
    router.replace(`/coaches?${next.toString()}`);
  }, [router, sp]);

  // 混合检索：有 q 就走 search endpoint，没 q 就走普通列表
  useEffect(() => {
    const query = q.trim();
    const doSearch = async () => {
      setLoading(true);
      setListFailed(false);
      try {
        if (!query) {
          const params = new URLSearchParams();
          if (verified) params.set("verified", "1");
          if (tag) params.set("tag", tag);
          if (maxPrice) params.set("maxPrice", maxPrice);
          if (loc) params.set("loc", loc);
          if (apiTier) params.set("tier", apiTier);
          const r = await fetch(`/api/coaches?${params.toString()}`, {
            cache: "no-store",
            signal: AbortSignal.timeout(15000),
          });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const d = await r.json();
          setHits((d.coaches ?? []).map((c: MarketplaceCoach) => ({
            coach: c,
            match_score: 0,
            match_reason: "",
          })));
        } else {
          const r = await fetch("/api/coaches/search", {
            method: "POST",
            cache: "no-store",
            signal: AbortSignal.timeout(20000),
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              query,
              verifiedOnly: verified,
              tag: tag || undefined,
              maxPrice: maxPrice ? parseInt(maxPrice) : undefined,
              location: loc || undefined,
              tier: apiTier || undefined,
            }),
          });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const d = await r.json();
          setHits(d.coaches ?? []);
          setHasSearched(true);
        }
      } catch {
        // 超时/网络异常：结束加载并给出可重试的提示，避免一直停在"匹配中…"
        setListFailed(true);
      } finally {
        setLoading(false);
      }
    };
    doSearch();
  }, [q, verified, tag, maxPrice, loc, tier, reloadKey]);

  return (
    <AppShell>
    <div className="min-h-screen bg-muted">
      <main className="mx-auto max-w-6xl px-6 py-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-brand">{t("header.title")}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{t("header.subtitle")}</p>
          </div>
          <Link href="/become-coach"
            className="rounded-full bg-brand px-5 py-2 text-sm font-medium text-white hover:bg-brand-hover">
            {t("header.becomeCoach")}
          </Link>
        </div>

        {/* 自然语言搜索框 */}
        <div className="mt-6 space-y-3 rounded-2xl border border-border bg-white p-5">
          <form
            className="w-full"
            onSubmit={(e) => { e.preventDefault(); updateParams({ q: input.trim() }); }}
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-2.5">
              <div className="relative min-w-0 flex-1">
                <textarea
                  value={displayValue}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      updateParams({ q: input.trim() });
                    }
                  }}
                  placeholder={QUERY_PLACEHOLDERS[Math.floor(Date.now() / 30000) % QUERY_PLACEHOLDERS.length]}
                  rows={1}
                  className={`h-12 w-full resize-none rounded-full border py-2.5 pl-5 pr-16 text-sm leading-6 outline-none transition-colors ${
                    speech.isListening ? "border-rose-400 bg-rose-50/30" : "border-border focus:border-brand"
                  }`}
                />
                <div className="absolute right-2.5 top-1/2 flex -translate-y-1/2 items-center gap-1">
                  {speech.isSupported && (
                    <button
                      type="button"
                      onClick={toggleVoice}
                      title={speech.isListening ? "停止语音输入" : "语音输入"}
                      className={`relative rounded-full p-1.5 transition-colors ${
                        speech.isListening
                          ? "text-rose-500 hover:bg-rose-50"
                          : "text-muted-foreground hover:bg-muted"
                      }`}
                    >
                      {speech.isListening && (
                        <span className="absolute inset-0 animate-ping rounded-full bg-rose-400/40" />
                      )}
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="relative">
                        <rect x="9" y="2" width="6" height="12" rx="3" />
                        <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3" />
                      </svg>
                    </button>
                  )}
                  {input && (
                    <button
                      type="button"
                      onClick={() => setInput("")}
                      className="rounded-full p-1.5 text-muted-foreground hover:bg-muted"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                        <path d="M18 6L6 18M6 6l12 12" />
                      </svg>
                    </button>
                  )}
                </div>
              </div>
              <button type="submit" disabled={!input.trim() || loading}
                className="h-12 w-full shrink-0 rounded-full bg-brand px-6 text-sm font-medium text-white transition-opacity hover:bg-brand-hover disabled:opacity-50 sm:w-auto">
                {loading ? "匹配中…" : "开始匹配"}
              </button>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {speech.isListening ? (
                <span className="text-rose-500">正在聆听，说完再点一次麦克风结束</span>
              ) : speech.error ? (
                <span className="text-rose-500">语音识别失败：{speech.error}，请检查麦克风权限</span>
              ) : (
                <>{speech.isSupported ? "描述你的情况，会按相关度排序；也可以点麦克风说。" : "描述你的情况，会按相关度排序。"}</>
              )}
            </p>
          </form>

          {/* 次级筛选 */}
          {/* Peer / Mentor 分段筛选 + 区别说明 */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <div className="flex overflow-hidden rounded-full border border-border" role="group" aria-label={t("tierFilter.label")}>
              {[
                { value: "", label: t("tierFilter.all") },
                { value: "peer", label: t("tierFilter.peer") },
                { value: "coach", label: t("tierFilter.mentor") },
              ].map((opt) => (
                <button key={opt.value}
                  onClick={() => updateParams({ tier: opt.value })}
                  className={`px-3.5 py-1.5 text-xs transition-colors ${
                    tier === opt.value
                      ? "bg-brand text-white"
                      : "bg-white text-muted-foreground hover:bg-muted"
                  }`}>
                  {opt.label}
                </button>
              ))}
            </div>
            <button
              onClick={() => updateParams({ verified: verified ? "" : "1" })}
              className={`flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs transition-colors ${
                verified ? "border-brand bg-brand-light text-brand" : "border-border text-muted-foreground hover:border-brand"
              }`}
            >
              <VerifiedBadge size={14} /> {t("filters.verifiedOnly")}
            </button>
            <div className="flex items-center gap-1 rounded-full border border-border bg-white py-1 pl-2.5 pr-1.5 focus-within:border-brand">
              <input
                list="coach-city-options"
                value={locInput}
                onChange={(e) => setLocInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    updateParams({ loc: locInput.trim() });
                  }
                }}
                onBlur={() => {
                  if (locInput.trim() !== loc) updateParams({ loc: locInput.trim() });
                }}
                placeholder="按现居城市"
                aria-label="按现居城市筛选"
                className="w-24 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
              />
              <datalist id="coach-city-options">
                {CITY_OPTIONS.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
              {loc && (
                <button
                  type="button"
                  onClick={() => updateParams({ loc: "" })}
                  aria-label="清除地点筛选"
                  className="rounded-full px-1 text-xs text-muted-foreground hover:text-brand"
                >
                  ×
                </button>
              )}
            </div>
            {POPULAR_TAGS.map((tagOption) => (
              <button key={tagOption.value}
                onClick={() => updateParams({ tag: tag === tagOption.value ? "" : tagOption.value })}
                className={`rounded-full border px-3 py-1.5 text-xs transition-colors ${
                  tag === tagOption.value ? "border-brand bg-brand text-white" : "border-border text-muted-foreground hover:border-brand"
                }`}>
                {t(`filters.tags.${tagOption.key}`)}
              </button>
            ))}
          </div>

          {/* Peer vs Mentor 区别说明 */}
          <details className="group rounded-xl bg-muted/60 px-3.5 py-2.5 open:bg-amber-50/60">
            <summary className="flex cursor-pointer list-none items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground">
              {t("tierExplainer.summary")}
            </summary>
            <div className="mt-2.5 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
              <div className="rounded-lg bg-white p-3">
                <p className="font-semibold text-foreground">{t("tierExplainer.peerTitle")}</p>
                <p className="mt-1 leading-relaxed text-muted-foreground">{t("tierExplainer.peerBody")}</p>
                <p className="mt-1.5 text-[11px] text-muted-foreground">{t("tierExplainer.peerReqs")}</p>
              </div>
              <div className="rounded-lg bg-white p-3">
                <p className="font-semibold text-foreground">{t("tierExplainer.mentorTitle")}</p>
                <p className="mt-1 leading-relaxed text-muted-foreground">{t("tierExplainer.mentorBody")}</p>
                <p className="mt-1.5 text-[11px] text-muted-foreground">{t("tierExplainer.mentorReqs")}</p>
              </div>
            </div>
          </details>
        </div>

        {/* 结果 */}
        {loading ? (
          <div className="mt-6">
            <SkeletonList />
          </div>
        ) : listFailed ? (
          <div className="py-20 text-center">
            <p className="text-sm text-muted-foreground">{t("loadFailed")}</p>
            <button
              onClick={() => setReloadKey((n) => n + 1)}
              className="mt-4 rounded-full border border-border px-5 py-2 text-sm font-medium text-foreground hover:border-brand"
            >
              {t("retry")}
            </button>
          </div>
        ) : hits.length === 0 ? (
          <div className="py-20 text-center">
            <p className="text-sm text-muted-foreground">
              {q ? "没找到合适的教练，换个描述试试。" : t("empty")}
            </p>
          </div>
        ) : (
          <div className="mt-6">
            {hasSearched && q && (
              <p className="mb-3 text-xs text-muted-foreground">
                共 {hits.length} 位教练，按相关度排序
              </p>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {hits.map((h) => {
                const c = h.coach;
                const location = formatLocation(c.location_city, c.location_country);
                return (
                  <Link
                    key={c.id}
                    href={`/coaches/${c.id}`}
                    className="flex flex-col rounded-2xl border border-border bg-white p-5 transition-colors hover:border-brand/40"
                  >
                    <div className="flex items-start gap-3">
                      {c.avatar_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={c.avatar_url}
                          alt={c.display_name}
                          width={56}
                          height={56}
                          className="h-14 w-14 shrink-0 rounded-full bg-muted object-cover"
                        />
                      ) : (
                        <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-muted text-lg font-medium text-muted-foreground">
                          {c.display_name.slice(0, 1)}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[15px] font-medium text-foreground">
                            {c.display_name}
                          </span>
                          {c.verified && <VerifiedBadge size={14} />}
                        </div>
                        <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                          {c.headline || t("card.fallbackHeadline")}
                        </p>
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          {c.tier === "mentor" ? "Coach" : "Peer"}
                          {location ? ` · ${location}` : ""}
                        </p>
                      </div>
                      {h.match_score > 0 && (
                        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                          {h.match_score}
                        </span>
                      )}
                    </div>

                    {c.bio && (
                      <p className="mt-3 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                        {c.bio}
                      </p>
                    )}

                    {(c.schools.length > 0 || c.companies.length > 0) && (
                      <p className="mt-2 line-clamp-1 text-[11px] text-muted-foreground">
                        {[...c.schools.slice(0, 1), ...c.companies.slice(0, 1)].join(" · ")}
                        {c.verified ? "（已审核）" : ""}
                      </p>
                    )}

                    {c.focus_areas?.length > 0 && (
                      <p className="mt-2 line-clamp-1 text-[11px] text-muted-foreground">
                        {c.focus_areas.slice(0, 3).map((area) => focusAreaLabel(area, t)).join(" · ")}
                      </p>
                    )}

                    {h.match_reason && (
                      <p className="mt-2 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                        {h.match_reason}
                      </p>
                    )}

                    <div className="mt-auto flex items-center justify-between pt-4 text-xs">
                      <span className="text-muted-foreground">
                        {c.rating_avg != null
                          ? t("card.rating", { rating: c.rating_avg, count: c.review_count ?? 0 })
                          : t("card.noReviews")}
                      </span>
                      <span className="font-medium text-foreground">{coachPriceSummary(c)}</span>
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        )}

        <p className="mx-auto mt-8 max-w-3xl text-center text-[11px] leading-5 text-muted-foreground">
          {t("disclaimer.body")}
        </p>
      </main>
    </div>
    </AppShell>
  );
}

export default function CoachesPage() {
  const t = useTranslations("coaches");
  return (
    <Suspense fallback={<div className="py-20 text-center text-sm text-muted-foreground">{t("loading")}</div>}>
      <DirectoryInner />
    </Suspense>
  );
}
