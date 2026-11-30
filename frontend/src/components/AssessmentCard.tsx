"use client";

import { useLocale } from "next-intl";
import {
  INTEREST_TYPE_LABELS,
  PAIN_POINTS,
  STARTING_POINTS,
  STARS,
  WORK_STYLES,
  WORK_STYLE_ORDER,
} from "@/lib/assessment/questionnaire";
import { STAR_KEYS, type AssessmentResult, type Bi } from "@/lib/assessment/types";

export default function AssessmentCard({ assessment }: { assessment: AssessmentResult }) {
  const locale = useLocale();
  const L = (text: Bi) => (locale === "en" ? text.en : text.zh);

  const brightest = STARS[assessment.brightest];
  const toLight = STARS[assessment.toLight];
  const workStyle = WORK_STYLES[assessment.workStyle];
  const interests = assessment.interestTypes.map((k) => L(INTEREST_TYPE_LABELS[k]));
  const pains = assessment.painPoints
    .map((id) => PAIN_POINTS.find((p) => p.id === id))
    .filter(Boolean);
  const starting = STARTING_POINTS.find((s) => s.id === assessment.startingPoint);

  return (
    <section className="mb-6 overflow-hidden rounded-2xl border border-border bg-white">
      <div className="border-b border-border bg-gradient-to-br from-brand-light/70 via-white to-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-medium tracking-wide text-muted-foreground">
              {locale === "en" ? "STAR MAP" : "星图测评"}
            </p>
            <h2 className="mt-1 text-2xl font-bold text-brand">
              {L(assessment.typeName)}
              <span className="ml-2 rounded-full bg-white px-2 py-0.5 align-middle text-[10px] font-medium text-muted-foreground shadow-sm">
                {assessment.typeKey}
              </span>
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">{L(assessment.typeTagline)}</p>
          </div>
          <div className="flex gap-2">
            <span className="rounded-full bg-white px-2.5 py-1 text-[10px] text-foreground/70 shadow-sm">
              {brightest.emoji} {locale === "en" ? "Brightest" : "最亮"} · {L(brightest.name)}
            </span>
            <span className="rounded-full bg-white px-2.5 py-1 text-[10px] text-muted-foreground shadow-sm">
              {toLight.emoji} {locale === "en" ? "To light" : "待点亮"} · {L(toLight.name)}
            </span>
          </div>
        </div>
      </div>

      <div className="grid gap-5 p-5 sm:grid-cols-[1.4fr_1fr]">
        {/* 五颗星 */}
        <div>
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-brand">
              {locale === "en" ? "Five stars" : "五颗星"}
            </h3>
            <span className="text-[10px] text-muted-foreground">
              {locale === "en" ? "1–5, computed from 9 scenarios" : "1–5 分 · 来自 9 道情境题"}
            </span>
          </div>
          <ul className="space-y-2.5">
            {STAR_KEYS.map((key) => {
              const star = STARS[key];
              const level = assessment.stars[key];
              const isBrightest = key === assessment.brightest;
              return (
                <li key={key} className="grid grid-cols-[64px_1fr_36px] items-center gap-2">
                  <div className="flex items-center gap-1.5 text-xs">
                    <span>{star.emoji}</span>
                    <span className={isBrightest ? "font-semibold text-brand" : "text-foreground"}>
                      {L(star.name)}
                    </span>
                  </div>
                  <div className="flex gap-1">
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

        {/* 职场风格 */}
        <div className="rounded-xl bg-[#fafafa] p-4">
          <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
            {locale === "en" ? "Work style" : "职场风格"}
          </p>
          <p className="mt-1 text-sm font-semibold text-brand">
            {L(workStyle.name)} · {L(workStyle.nickname)}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{L(workStyle.desc)}</p>
          <div className="mt-3 flex flex-wrap gap-1">
            {WORK_STYLE_ORDER.map((k) => (
              <span
                key={k}
                className={`rounded-full px-2 py-0.5 text-[10px] ${
                  k === assessment.workStyle
                    ? "bg-brand text-white"
                    : "bg-white text-muted-foreground"
                }`}
              >
                {L(WORK_STYLES[k].name)} {assessment.styleCounts[k]}/9
              </span>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-1">
            {workStyle.strengths.map((s) => (
              <span key={s.zh} className="rounded-full bg-white px-2 py-0.5 text-[10px] text-foreground/70">
                {L(s)}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* 兴趣 / 卡点 / 起点 */}
      <div className="grid gap-2 border-t border-border p-5 pt-4 sm:grid-cols-3">
        <div className="rounded-xl border border-border/70 p-3">
          <p className="text-[10px] text-muted-foreground">
            {locale === "en" ? "Interest signals" : "兴趣线索"}
          </p>
          <p className="mt-1 text-sm font-medium text-brand">
            {interests.length ? interests.join(" · ") : locale === "en" ? "Not provided" : "未提供"}
          </p>
        </div>
        <div className="rounded-xl border border-border/70 p-3">
          <p className="text-[10px] text-muted-foreground">
            {locale === "en" ? "Current blockers" : "当下卡点"}
          </p>
          <p className="mt-1 text-sm font-medium text-brand">
            {pains.length
              ? pains.map((p) => L(p!.label)).join(" · ")
              : locale === "en"
              ? "None selected"
              : "未选择"}
          </p>
        </div>
        <div className="rounded-xl border border-border/70 p-3">
          <p className="text-[10px] text-muted-foreground">
            {locale === "en" ? "Starting point" : "起点"}
          </p>
          <p className="mt-1 text-sm font-medium text-brand">
            {starting
              ? L(starting.label)
              : locale === "en"
              ? "Not provided"
              : "未提供"}
          </p>
        </div>
      </div>
    </section>
  );
}
