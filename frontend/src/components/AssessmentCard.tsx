"use client";

import { useLocale } from "next-intl";
import { STARS, WORK_STYLES } from "@/lib/assessment/questionnaire";
import { getStarTitle } from "@/lib/assessment/scoring";
import { STAR_KEYS, type AssessmentResult, type Bi, type StarKey } from "@/lib/assessment/types";

export default function AssessmentCard({ assessment }: { assessment: AssessmentResult }) {
  const locale = useLocale();
  const L = (text: Bi) => (locale === "en" ? text.en : text.zh);

  const topTwo = assessment.ranking.slice(0, 2);
  const brightest = STARS[assessment.brightest];
  const toLight = STARS[assessment.toLight];
  const workStyle = WORK_STYLES[assessment.workStyle];
  const target: Bi | undefined = assessment.target
    ? { zh: assessment.target, en: assessment.target }
    : assessment.directions[0]?.title;

  const starLabel = (key: StarKey) => {
    const star = STARS[key];
    return `${L(star.name)} · ${L(getStarTitle(key, assessment.stars[key]))}`;
  };

  return (
    <section className="mb-6 overflow-hidden rounded-2xl border border-border bg-white">
      {/* 标题区 */}
      <div className="border-b border-border bg-gradient-to-br from-brand-light/70 via-white to-white p-5">
        <p className="text-[11px] font-medium tracking-wide text-muted-foreground">
          {locale === "en" ? "YOUR WORK STAR TYPE" : "你的职场星格"}
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <h2 className="text-2xl font-bold text-brand">{L(assessment.typeName)}</h2>
          {!assessment.typeKey.match(/^[0-9]{2}$/) ? (
            <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-medium text-muted-foreground shadow-sm">
              {locale === "en" ? "SPECIAL" : "特殊星格"}
            </span>
          ) : null}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">{L(assessment.typeTagline)}</p>

        <div className="mt-3 flex flex-wrap gap-2">
          <span className="rounded-full bg-white px-2.5 py-1 text-[10px] text-foreground/70 shadow-sm">
            {brightest.emoji} {locale === "en" ? "Brightest" : "最亮"} · {starLabel(assessment.brightest)}
          </span>
          <span className="rounded-full bg-white px-2.5 py-1 text-[10px] text-foreground/70 shadow-sm">
            {STARS[topTwo[1]].emoji} {locale === "en" ? "Second" : "第二亮"} · {starLabel(topTwo[1])}
          </span>
          {target && assessment.path === "B" && (
            <span className="rounded-full bg-brand px-2.5 py-1 text-[10px] text-white shadow-sm">
              {locale === "en" ? "Destination" : "目的地星"} · {L(target)}
            </span>
          )}
        </div>
      </div>

      <div className="grid gap-5 p-5 sm:grid-cols-[1.15fr_1fr]">
        {/* 五维星图 */}
        <div>
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-brand">
              {locale === "en" ? "Five stars" : "五维星图"}
            </h3>
            <span className="text-[10px] text-muted-foreground">
              {locale === "en" ? "1–5 · from 9 scenarios" : "1–5 分 · 来自 9 道情境题"}
            </span>
          </div>
          <ul className="space-y-3">
            {STAR_KEYS.map((key) => {
              const star = STARS[key];
              const level = assessment.stars[key];
              const title = getStarTitle(key, level);
              const isBrightest = key === assessment.brightest;
              return (
                <li key={key} className="grid grid-cols-[104px_1fr_34px] items-center gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs">
                      <span>{star.emoji}</span>
                      <span className={isBrightest ? "font-semibold text-brand" : "text-foreground"}>
                        {L(star.name)}
                      </span>
                    </div>
                    <p className="truncate text-[10px] text-muted-foreground" title={L(star.note)}>
                      {L(title)}
                    </p>
                  </div>
                  <div className="flex gap-1" title={L(star.note)}>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <span
                        key={n}
                        className={`h-1.5 flex-1 rounded-full ${
                          n <= level ? (isBrightest ? "bg-brand" : "bg-brand/45") : "bg-muted"
                        }`}
                      />
                    ))}
                  </div>
                  <span className="text-right text-[11px] tabular-nums text-muted-foreground">
                    {level}/5
                  </span>
                </li>
              );
            })}
          </ul>
        </div>

        {/* 优势 / 盲区 / 转型意义 */}
        <div className="space-y-2">
          <div className="rounded-xl bg-[#fafafa] p-3.5">
            <p className="text-[10px] font-medium text-muted-foreground">
              {locale === "en" ? "Strength" : "优势"}
            </p>
            <ul className="mt-1.5 space-y-1">
              {topTwo.map((key) => (
                <li key={key} className="text-xs leading-relaxed text-foreground">
                  {L(STARS[key].bright)}
                  <span className="ml-1 text-[10px] text-muted-foreground">
                    （{L(STARS[key].name)} {assessment.stars[key]} 星，{L(getStarTitle(key, assessment.stars[key]))}）
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-xl bg-[#fafafa] p-3.5">
            <p className="text-[10px] font-medium text-muted-foreground">
              {locale === "en" ? "Blind spot" : "盲区"}
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-foreground">
              {L(toLight.dim)}
              <span className="ml-1 text-[10px] text-muted-foreground">
                （{L(toLight.name)} {assessment.stars[assessment.toLight]} 星，{L(getStarTitle(assessment.toLight, assessment.stars[assessment.toLight]))}）
              </span>
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-brand">
              {assessment.toLight === "vision"
                ? locale === "en"
                  ? "Try setting one small goal for the next two weeks."
                  : "建议先给自己定一个 2 周内的小目标。"
                : locale === "en"
                ? `Use one small project to practise ${L(toLight.name)}.`
                : `建议先用一个小项目，把「${L(toLight.name)}」练起来。`}
            </p>
          </div>

          <div className="rounded-xl border border-brand/15 bg-brand-light/40 p-3.5">
            <p className="text-[10px] font-medium text-muted-foreground">
              {locale === "en" ? "What it means for your transition" : "对转型的意义"}
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-foreground">
              {assessment.path === "B" && target
                ? locale === "en"
                  ? `For moving into ${L(target)}, your ${L(brightest.name)} is the foundation. Use one small project to strengthen ${L(toLight.name)} first.`
                  : `对于转向「${L(target)}」，你的「${L(brightest.name)}」是底子，建议先用一个小项目补「${L(toLight.name)}」。`
                : locale === "en"
                ? `Your ${L(brightest.name)} makes low-cost exploration a good first move. Strengthen ${L(toLight.name)} first.`
                : `你的「${L(brightest.name)}」适合先做低成本探索，建议先补「${L(toLight.name)}」。`}
            </p>
          </div>
        </div>
      </div>

      {/* 核心特质 / 核心优势 */}
      <div className="grid gap-2 border-t border-border p-5 pt-4 sm:grid-cols-2">
        <div className="rounded-xl border border-border/70 p-3">
          <p className="text-[10px] text-muted-foreground">
            {locale === "en" ? "Core traits" : "核心特质"}
          </p>
          <p className="mt-1 text-sm font-medium text-brand">
            {assessment.ranking
              .slice(0, 3)
              .map((k) => L(STARS[k].trait))
              .join(" · ")}
          </p>
        </div>
        <div className="rounded-xl border border-border/70 p-3">
          <p className="text-[10px] text-muted-foreground">
            {locale === "en" ? "Core strengths" : "核心优势"}
          </p>
          <p className="mt-1 text-sm font-medium text-brand">
            {workStyle.strengths.map((s) => L(s)).join(" · ")}
          </p>
        </div>
      </div>
    </section>
  );
}
