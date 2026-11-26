"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/routing";
import { authHeaders } from "@/lib/firebase";
import VerifiedBadge from "@/components/VerifiedBadge";

type CoachDoc = { path: string; name: string; uploaded_at: string };
type Tier = "peer" | "mentor";

interface Coach {
  id: string;
  display_name: string;
  avatar_url: string | null;
  headline: string | null;
  bio: string | null;
  companies: string[];
  schools: string[];
  topic_tags: string[];
  focus_areas: string[];
  price_single: number | null;
  price_package_5: number | null;
  session_duration_min: number;
  buffer_min: number;
  meeting_link: string | null;
  tier: Tier;
  verified: boolean;
  verification_status: "none" | "pending" | "approved" | "rejected";
  education_docs: CoachDoc[];
  work_docs: CoachDoc[];
  other_docs: CoachDoc[];
  verification_docs: CoachDoc[];
  change_review_status?: "pending" | "approved" | "rejected" | null;
  change_review_reason?: string | null;
}

interface ChangeRequest {
  id: string;
  status: "pending" | "approved" | "rejected";
  current_tier: Tier;
  requested_tier: Tier;
  changes: { field: string; label: string; from: string; to: string }[];
  requested_at: string;
  reason: string | null;
}

interface ChangeLog {
  id: string;
  mode: "instant" | "review_requested" | "review_approved" | "review_rejected";
  changes: { field: string; label: string; from: string; to: string }[];
  summary: string;
  at: string;
  actor_email: string;
  reason?: string | null;
}

const MODE_LABEL: Record<ChangeLog["mode"], string> = {
  instant: "即时生效",
  review_requested: "提交复核",
  review_approved: "复核通过",
  review_rejected: "复核驳回",
};

async function uploadHeaders(): Promise<Record<string, string>> {
  const h = await authHeaders();
  delete h["Content-Type"];
  return h;
}

function DocUploader({
  label,
  docs,
  kind,
  onChange,
  required,
}: {
  label: string;
  docs: CoachDoc[];
  kind: "education" | "work" | "verification" | "other";
  onChange: (docs: CoachDoc[]) => void;
  required?: boolean;
}) {
  const t = useTranslations("coachManage");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const ref = useRef<HTMLInputElement>(null);

  const upload = async (file: File) => {
    setBusy(true);
    setErr("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("kind", kind);
      const res = await fetch("/api/coach-docs/upload", { method: "POST", headers: await uploadHeaders(), body: fd });
      const data = await res.json();
      if (!res.ok) {
        setErr(data.error || t("profileEditor.uploadFailed"));
        return;
      }
      onChange([...docs, data.doc as CoachDoc]);
    } finally {
      setBusy(false);
    }
  };

  const preview = async (doc: CoachDoc) => {
    const res = await fetch(`/api/coach-docs/view?path=${encodeURIComponent(doc.path)}`, {
      headers: await authHeaders(),
    });
    const data = await res.json();
    if (res.ok && data.url) window.open(data.url, "_blank", "noopener");
  };

  return (
    <div className="rounded-xl border border-border bg-white p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-foreground">
          {label} {required && <span className="text-red-500">*</span>}
        </p>
        <button
          type="button"
          disabled={busy}
          onClick={() => ref.current?.click()}
          className="rounded-full border border-border px-3 py-1 text-[11px] text-muted-foreground hover:border-brand disabled:opacity-50"
        >
          {busy ? "上传中…" : "+ 上传"}
        </button>
        <input
          ref={ref}
          type="file"
          accept=".pdf,.jpg,.jpeg,.png"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void upload(f);
            e.target.value = "";
          }}
        />
      </div>
      {docs.length === 0 ? (
        <p className="mt-2 text-[11px] text-muted-foreground">未上传</p>
      ) : (
        <ul className="mt-2 space-y-1">
          {docs.map((doc) => (
            <li key={doc.path} className="flex items-center justify-between gap-2 text-[11px]">
              <button type="button" onClick={() => void preview(doc)} className="truncate text-brand hover:underline">
                {doc.name}
              </button>
              <button
                type="button"
                onClick={() => onChange(docs.filter((d) => d.path !== doc.path))}
                className="shrink-0 text-rose-500 hover:underline"
              >
                删除
              </button>
            </li>
          ))}
        </ul>
      )}
      {err && <p className="mt-1 text-[11px] text-rose-600">{err}</p>}
    </div>
  );
}

export default function CoachProfilePage() {
  const t = useTranslations("coachManage");
  const [coach, setCoach] = useState<Coach | null>(null);
  const [pending, setPending] = useState<ChangeRequest | null>(null);
  const [history, setHistory] = useState<ChangeLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // 即时生效字段
  const [displayName, setDisplayName] = useState("");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [headline, setHeadline] = useState("");
  const [bio, setBio] = useState("");
  const [companies, setCompanies] = useState("");
  const [schools, setSchools] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [focusAreas, setFocusAreas] = useState<string[]>([]);
  const [priceSingle, setPriceSingle] = useState("");
  const [pricePackage, setPricePackage] = useState("");
  const [duration, setDuration] = useState(60);
  const [bufferMin, setBufferMin] = useState(0);
  const [meetingLink, setMeetingLink] = useState("");

  // 需复核字段
  const [tier, setTier] = useState<Tier>("peer");
  const [educationDocs, setEducationDocs] = useState<CoachDoc[]>([]);
  const [workDocs, setWorkDocs] = useState<CoachDoc[]>([]);
  const [verificationDocs, setVerificationDocs] = useState<CoachDoc[]>([]);
  const [reviewReason, setReviewReason] = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/coach/profile/update", { headers: await authHeaders(), cache: "no-store" });
    const data = await res.json();
    if (!res.ok) {
      setErr(data.error || t("profileEditor.loadFailed"));
      setLoading(false);
      return;
    }
    const c = data.coach as Coach | null;
    setCoach(c);
    setPending(data.pendingRequest ?? null);
    setHistory(data.history ?? []);
    if (c) {
      setDisplayName(c.display_name ?? "");
      setAvatarUrl(c.avatar_url ?? null);
      setHeadline(c.headline ?? "");
      setBio(c.bio ?? "");
      setCompanies((c.companies ?? []).join("，"));
      setSchools((c.schools ?? []).join("，"));
      setTags(c.topic_tags ?? []);
      setFocusAreas(c.focus_areas ?? []);
      setPriceSingle(c.price_single != null ? String(c.price_single) : "");
      setPricePackage(c.price_package_5 != null ? String(c.price_package_5) : "");
      setDuration(c.session_duration_min === 30 ? 30 : 60);
      setBufferMin(c.buffer_min ?? 0);
      setMeetingLink(c.meeting_link ?? "");
      setTier(c.tier);
      setEducationDocs(c.education_docs ?? []);
      setWorkDocs(c.work_docs ?? []);
      setVerificationDocs(c.verification_docs ?? []);
    }
    setLoading(false);
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const split = (v: string) =>
    v
      .split(/[,，、\n]/)
      .map((s) => s.trim())
      .filter(Boolean);

  const uploadAvatar = async (file: File) => {
    setBusy("avatar");
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("kind", "avatar");
      const res = await fetch("/api/coach-docs/upload", { method: "POST", headers: await uploadHeaders(), body: fd });
      const data = await res.json();
      if (!res.ok) {
        setErr(data.error || t("profileEditor.uploadFailed"));
        return;
      }
      setAvatarUrl(data.publicUrl || null);
      setMsg(t("profileEditor.avatarUploaded"));
    } finally {
      setBusy(null);
    }
  };

  const saveInstant = async () => {
    setBusy("instant");
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch("/api/coach/profile/update", {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify({
          mode: "instant",
          display_name: displayName,
          avatar_url: avatarUrl,
          headline,
          bio,
          companies: split(companies),
          schools: split(schools),
          topic_tags: tags,
          focus_areas: focusAreas,
          price_single: priceSingle === "" ? null : Number(priceSingle),
          price_package_5: pricePackage === "" ? null : Number(pricePackage),
          session_duration_min: duration,
          buffer_min: bufferMin,
          meeting_link: meetingLink,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErr(data.error || t("profileEditor.saveFailed"));
        return;
      }
      setMsg(
        (data.changes?.length ?? 0) > 0
          ? t("profileEditor.instantSaved", { count: data.changes.length })
          : t("profileEditor.noChanges"),
      );
      await load();
    } finally {
      setBusy(null);
    }
  };

  const submitReview = async () => {
    setBusy("review");
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch("/api/coach/profile/update", {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify({
          mode: "review",
          tier,
          education_docs: educationDocs,
          work_docs: workDocs,
          verification_docs: verificationDocs,
          other_docs: coach?.other_docs ?? [],
          reason: reviewReason,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErr(data.error || t("profileEditor.reviewFailed"));
        return;
      }
      setMsg(t("profileEditor.reviewSubmitted"));
      setReviewReason("");
      await load();
    } finally {
      setBusy(null);
    }
  };

  if (loading) {
    return <div className="min-h-screen bg-muted"><div className="py-24 text-center text-sm text-muted-foreground">{t("loading")}</div></div>;
  }
  if (!coach) {
    return (
      <div className="min-h-screen bg-muted">
        <main className="mx-auto max-w-lg px-6 py-20 text-center">
          <h1 className="text-xl font-semibold text-brand">{t("noProfile.title")}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{t("noProfile.desc")}</p>
          <Link href="/become-coach" className="mt-6 inline-block rounded-full bg-brand px-8 py-2.5 text-sm font-medium text-white hover:bg-brand-hover">
            {t("noProfile.cta")}
          </Link>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-muted">
      <main className="mx-auto max-w-3xl space-y-5 px-6 py-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link href="/coach/manage" className="text-xs text-muted-foreground hover:text-brand">
              ← {t("profileEditor.back")}
            </Link>
            <h1 className="mt-1 flex items-center gap-2 text-2xl font-semibold tracking-tight text-brand">
              {t("profileEditor.title")}
              {coach.verified && <VerifiedBadge size={18} />}
            </h1>
            <p className="mt-1 text-xs text-muted-foreground">{t("profileEditor.subtitle")}</p>
          </div>
          <Link href={`/coaches/${coach.id}`} className="rounded-full border border-border bg-white px-4 py-1.5 text-xs text-muted-foreground hover:border-brand">
            {t("header.preview")}
          </Link>
        </div>

        {(msg || err) && (
          <div className={`rounded-xl border px-4 py-2 text-sm ${err ? "border-rose-200 bg-rose-50 text-rose-700" : "border-emerald-200 bg-emerald-50 text-emerald-700"}`}>
            {err || msg}
          </div>
        )}

        {pending && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            <div className="font-medium">{t("profileEditor.pendingTitle")}</div>
            <ul className="mt-1 space-y-1 text-xs">
              {pending.changes.map((c) => (
                <li key={c.field}>{c.label}：{c.from || "（空）"} → {c.to || "（空）"}</li>
              ))}
            </ul>
            <p className="mt-1 text-[11px]">{t("profileEditor.pendingHint")}</p>
          </div>
        )}
        {coach.change_review_status === "rejected" && coach.change_review_reason && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {t("profileEditor.rejectedHint", { reason: coach.change_review_reason })}
          </div>
        )}

        {/* 即时生效 */}
        <section className="rounded-2xl border border-border bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-brand">{t("profileEditor.instantTitle")}</h2>
            <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] text-emerald-700">
              {t("profileEditor.instantBadge")}
            </span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{t("profileEditor.instantHint")}</p>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Field label={t("profileEditor.displayName")}>
              <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} className="input-primary" />
            </Field>
            <Field label={t("profileEditor.headline")}>
              <input value={headline} onChange={(e) => setHeadline(e.target.value)} className="input-primary" />
            </Field>
            <Field label={t("profileEditor.companies")} full>
              <input value={companies} onChange={(e) => setCompanies(e.target.value)} placeholder={t("profileEditor.listPlaceholder")} className="input-primary" />
            </Field>
            <Field label={t("profileEditor.schools")} full>
              <input value={schools} onChange={(e) => setSchools(e.target.value)} placeholder={t("profileEditor.listPlaceholder")} className="input-primary" />
            </Field>
            <Field label={t("profileEditor.tags")} full>
              <TagEditor
                items={tags}
                onChange={setTags}
                placeholder={t("profileEditor.tagPlaceholder")}
                emptyText={t("profileEditor.tagEmpty")}
              />
              <p className="mt-1 text-[11px] text-muted-foreground">{t("profileEditor.tagsHint")}</p>
            </Field>
            <Field label={t("profileEditor.focusAreas")} full>
              <TagEditor
                items={focusAreas}
                onChange={setFocusAreas}
                placeholder={t("profileEditor.tagPlaceholder")}
                emptyText={t("profileEditor.tagEmpty")}
              />
              <p className="mt-1 text-[11px] text-muted-foreground">{t("profileEditor.focusHint")}</p>
            </Field>
            <Field label={t("profileEditor.priceSingle")}>
              <input value={priceSingle} onChange={(e) => setPriceSingle(e.target.value)} inputMode="numeric" className="input-primary" />
            </Field>
            <Field label={t("profileEditor.pricePackage")}>
              <input value={pricePackage} onChange={(e) => setPricePackage(e.target.value)} inputMode="numeric" className="input-primary" />
            </Field>
            <Field label={t("profileEditor.duration")}>
              <select value={duration} onChange={(e) => setDuration(Number(e.target.value) === 30 ? 30 : 60)} className="input-primary">
                <option value={30}>30 min</option>
                <option value={60}>60 min</option>
              </select>
            </Field>
            <Field label={t("profileEditor.meetingLink")}>
              <input value={meetingLink} onChange={(e) => setMeetingLink(e.target.value)} placeholder="https://" className="input-primary" />
            </Field>
            <Field label={t("profileEditor.bio")} full>
              <textarea value={bio} onChange={(e) => setBio(e.target.value)} rows={4} className="input-primary" />
            </Field>
          </div>

          <div className="mt-4 flex items-center gap-3">
            {avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={avatarUrl} alt="avatar" className="h-12 w-12 rounded-full object-cover" />
            ) : (
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-muted text-xs text-muted-foreground">头像</div>
            )}
            <label className="cursor-pointer rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground hover:border-brand">
              {busy === "avatar" ? "上传中…" : t("profileEditor.changeAvatar")}
              <input
                type="file"
                accept=".jpg,.jpeg,.png"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void uploadAvatar(f);
                  e.target.value = "";
                }}
              />
            </label>
          </div>

          <button
            type="button"
            onClick={() => void saveInstant()}
            disabled={busy === "instant"}
            className="mt-5 rounded-full bg-brand px-6 py-2 text-sm font-medium text-white hover:bg-brand-hover disabled:opacity-50"
          >
            {busy === "instant" ? t("profileEditor.saving") : t("profileEditor.saveInstant")}
          </button>
        </section>

        {/* 可预约时间：即时生效 */}
        <AvailabilitySection bufferMin={bufferMin} onBufferChange={setBufferMin} />

        {/* 需重新审核 */}
        <section className="rounded-2xl border border-amber-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-brand">{t("profileEditor.reviewTitle")}</h2>
            <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] text-amber-700">
              {t("profileEditor.reviewBadge")}
            </span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{t("profileEditor.reviewHint")}</p>

          <div className="mt-4">
            <Field label={t("profileEditor.tier")}>
              <select value={tier} onChange={(e) => setTier(e.target.value === "mentor" ? "mentor" : "peer")} className="input-primary">
                <option value="peer">Peer</option>
                <option value="mentor">Coach</option>
              </select>
            </Field>
            <p className="mt-1 text-[11px] text-muted-foreground">{t("profileEditor.tierHint")}</p>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <DocUploader label={t("profileEditor.eduDocs")} docs={educationDocs} kind="education" onChange={setEducationDocs} required />
            <DocUploader label={t("profileEditor.workDocs")} docs={workDocs} kind="work" onChange={setWorkDocs} required />
            <DocUploader label={t("profileEditor.certDocs")} docs={verificationDocs} kind="verification" onChange={setVerificationDocs} />
            <div className="rounded-xl border border-border bg-muted/40 p-3 text-[11px] text-muted-foreground">
              {t("profileEditor.docsHint")}
            </div>
          </div>

          <textarea
            value={reviewReason}
            onChange={(e) => setReviewReason(e.target.value)}
            rows={2}
            placeholder={t("profileEditor.reviewReasonPlaceholder")}
            className="input-primary mt-3"
          />

          <button
            type="button"
            onClick={() => void submitReview()}
            disabled={busy === "review" || !!pending}
            className="mt-4 rounded-full border border-amber-300 bg-amber-50 px-6 py-2 text-sm font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50"
          >
            {busy === "review" ? t("profileEditor.submitting") : pending ? t("profileEditor.pendingButton") : t("profileEditor.submitReview")}
          </button>
        </section>

        {/* 变更记录 */}
        <section className="rounded-2xl border border-border bg-white p-5">
          <h2 className="text-base font-semibold text-brand">{t("profileEditor.historyTitle")}</h2>
          <p className="mt-1 text-xs text-muted-foreground">{t("profileEditor.historyHint")}</p>
          <ul className="mt-3 space-y-3">
            {history.length === 0 && <li className="text-xs text-muted-foreground">{t("profileEditor.noHistory")}</li>}
            {history.map((h) => (
              <li key={h.id} className="border-l-2 border-slate-100 pl-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">{MODE_LABEL[h.mode]}</span>
                  <span className="text-muted-foreground">{new Date(h.at).toLocaleString()}</span>
                </div>
                <p className="mt-1 text-foreground/80">{h.summary}</p>
                {h.reason && <p className="mt-0.5 text-rose-600">审核意见：{h.reason}</p>}
              </li>
            ))}
          </ul>
        </section>
      </main>
    </div>
  );
}

function Field({ label, full, children }: { label: string; full?: boolean; children: React.ReactNode }) {
  return (
    <label className={`block ${full ? "sm:col-span-2" : ""}`}>
      <span className="text-xs text-muted-foreground">{label}</span>
      <div className="mt-1">{children}</div>
    </label>
  );
}

/** 话题标签编辑器：支持新增、删除、上下调整顺序 */
function TagEditor({
  items,
  onChange,
  placeholder,
  emptyText,
}: {
  items: string[];
  onChange: (next: string[]) => void;
  placeholder: string;
  emptyText: string;
}) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const v = draft.trim();
    if (!v) return;
    if (!items.includes(v)) onChange([...items, v]);
    setDraft("");
  };
  const remove = (i: number) => onChange(items.filter((_, idx) => idx !== i));
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= items.length) return;
    const next = [...items];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  return (
    <div className="rounded-xl border border-border bg-white p-2">
      <div className="flex flex-wrap gap-1.5">
        {items.length === 0 && (
          <span className="px-1 py-1 text-[11px] text-muted-foreground">{emptyText}</span>
        )}
        {items.map((item, i) => (
          <span
            key={`${item}-${i}`}
            className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs text-foreground"
          >
            <span>{item}</span>
            <button
              type="button"
              onClick={() => move(i, -1)}
              disabled={i === 0}
              aria-label="上移"
              className="text-muted-foreground hover:text-brand disabled:opacity-30"
            >
              ↑
            </button>
            <button
              type="button"
              onClick={() => move(i, 1)}
              disabled={i === items.length - 1}
              aria-label="下移"
              className="text-muted-foreground hover:text-brand disabled:opacity-30"
            >
              ↓
            </button>
            <button
              type="button"
              onClick={() => remove(i)}
              aria-label="删除"
              className="text-muted-foreground hover:text-rose-500"
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <div className="mt-2 flex gap-2">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          placeholder={placeholder}
          className="input-primary text-xs"
        />
        <button
          type="button"
          onClick={add}
          className="shrink-0 rounded-full border border-border px-3 py-1 text-xs text-muted-foreground hover:border-brand hover:text-brand"
        >
          +
        </button>
      </div>
    </div>
  );
}

interface EditableSlot {
  id: string;
  start_at: string;
  duration_min: number;
  status: "available" | "booked" | "blocked";
}

/** 可预约时间：增删档期、缓冲设置、临时关闭某天（全部即时生效） */
function AvailabilitySection({
  bufferMin,
  onBufferChange,
}: {
  bufferMin: number;
  onBufferChange: (n: number) => void;
}) {
  const t = useTranslations("coachManage");
  const [slots, setSlots] = useState<EditableSlot[]>([]);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("19:00");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/coach/slots", {
      method: "POST",
      headers: await authHeaders(),
      body: JSON.stringify({ action: "mine" }),
    });
    const data = await res.json();
    if (res.ok) {
      setSlots(
        (data.slots ?? []).filter(
          (s: EditableSlot) => new Date(s.start_at).getTime() > Date.now(),
        ),
      );
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const add = async () => {
    if (!date) {
      setErr(t("profileEditor.slotNeedDate"));
      return;
    }
    setBusy("add");
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch("/api/coach/slots", {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify({ action: "add", startAts: [`${date}T${time}:00`] }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErr(data.error || t("profileEditor.slotAddFailed"));
        return;
      }
      if (data.conflicts > 0) setErr(t("profileEditor.slotConflict"));
      else if (data.duplicates > 0) setErr(t("profileEditor.slotDuplicate"));
      else setMsg(t("profileEditor.slotAdded"));
      await load();
    } finally {
      setBusy(null);
    }
  };

  const removeSlot = async (slotId: string) => {
    setBusy(slotId);
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch("/api/coach/slots", {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify({ action: "remove", slotId }),
      });
      if (res.ok) await load();
    } finally {
      setBusy(null);
    }
  };

  const closeDay = async (day: string) => {
    if (!window.confirm(t("profileEditor.closeDayConfirm", { date: day }))) return;
    setBusy(`close-${day}`);
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch("/api/coach/slots", {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify({ action: "close_day", day }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErr(data.error || t("profileEditor.closeDayFailed"));
        return;
      }
      setMsg(t("profileEditor.closeDayDone", { count: data.removed ?? 0 }));
      await load();
    } finally {
      setBusy(null);
    }
  };

  const saveBuffer = async (n: number) => {
    onBufferChange(n);
    setBusy("buffer");
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch("/api/coach/profile/update", {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify({ mode: "instant", buffer_min: n }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setErr(data.error || t("profileEditor.saveFailed"));
        return;
      }
      setMsg(t("profileEditor.bufferSaved"));
    } finally {
      setBusy(null);
    }
  };

  // 按日期分组
  const groups = slots.reduce<Record<string, EditableSlot[]>>((acc, s) => {
    const day = s.start_at.slice(0, 10);
    (acc[day] ||= []).push(s);
    return acc;
  }, {});
  const days = Object.keys(groups).sort();

  return (
    <section className="rounded-2xl border border-border bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-brand">{t("profileEditor.availabilityTitle")}</h2>
        <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] text-emerald-700">
          {t("profileEditor.instantBadge")}
        </span>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{t("profileEditor.availabilityHint")}</p>

      {(msg || err) && (
        <div className={`mt-3 rounded-xl border px-3 py-2 text-xs ${err ? "border-rose-200 bg-rose-50 text-rose-700" : "border-emerald-200 bg-emerald-50 text-emerald-700"}`}>
          {err || msg}
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-end gap-2">
        <label className="text-xs text-muted-foreground">
          <span className="block">{t("profileEditor.slotDate")}</span>
          <input
            type="date"
            value={date}
            min={new Date().toISOString().slice(0, 10)}
            onChange={(e) => setDate(e.target.value)}
            className="input-primary mt-1 text-xs"
          />
        </label>
        <label className="text-xs text-muted-foreground">
          <span className="block">{t("profileEditor.slotTime")}</span>
          <input
            type="time"
            value={time}
            step={1800}
            onChange={(e) => setTime(e.target.value)}
            className="input-primary mt-1 text-xs"
          />
        </label>
        <button
          type="button"
          onClick={() => void add()}
          disabled={busy === "add"}
          className="rounded-full bg-brand px-4 py-2 text-xs font-medium text-white hover:bg-brand-hover disabled:opacity-50"
        >
          {busy === "add" ? t("profileEditor.saving") : t("profileEditor.slotAdd")}
        </button>
        <label className="ml-auto text-xs text-muted-foreground">
          <span className="block">{t("profileEditor.buffer")}</span>
          <select
            value={bufferMin}
            disabled={busy === "buffer"}
            onChange={(e) => void saveBuffer(Number(e.target.value))}
            className="input-primary mt-1 text-xs"
          >
            <option value={0}>{t("profileEditor.bufferNone")}</option>
            <option value={5}>5 min</option>
            <option value={10}>10 min</option>
            <option value={15}>15 min</option>
          </select>
        </label>
      </div>

      <div className="mt-4 space-y-3">
        {days.length === 0 && (
          <p className="text-xs text-muted-foreground">{t("profileEditor.slotEmpty")}</p>
        )}
        {days.map((day) => (
          <div key={day} className="rounded-xl border border-border bg-muted/30 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-medium text-foreground">{day}</p>
              <button
                type="button"
                onClick={() => void closeDay(day)}
                disabled={busy === `close-${day}`}
                className="text-[11px] text-muted-foreground hover:text-rose-500 disabled:opacity-50"
              >
                {t("profileEditor.closeDay")}
              </button>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {groups[day]
                .sort((a, b) => a.start_at.localeCompare(b.start_at))
                .map((s) => (
                  <span
                    key={s.id}
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] ${
                      s.status === "available"
                        ? "bg-white text-foreground"
                        : "bg-amber-50 text-amber-700"
                    }`}
                  >
                    {s.start_at.slice(11, 16)}
                    {s.status === "available" ? (
                      <button
                        type="button"
                        onClick={() => void removeSlot(s.id)}
                        disabled={busy === s.id}
                        className="text-muted-foreground hover:text-rose-500 disabled:opacity-50"
                        aria-label="删除"
                      >
                        ×
                      </button>
                    ) : (
                      <span className="text-[10px]">{t("profileEditor.slotBooked")}</span>
                    )}
                  </span>
                ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
