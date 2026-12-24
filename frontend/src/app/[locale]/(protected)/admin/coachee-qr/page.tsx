"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocale } from "next-intl";
import QRCode from "qrcode";
import { authHeaders } from "@/lib/firebase";

/**
 * 学员（coachee）入口二维码
 * - 二维码内容即 /{locale}/start?src=...&ref=...，扫码直接进测评，无需注册
 * - 全在前端生成，不落库；注册页会读取渠道做归因
 */
const DEFAULT_ORIGIN = "https://yourpathwayai.com";

const PRESETS = [
  { src: "qr", zh: "通用二维码", en: "General QR" },
  { src: "wechat", zh: "微信 / 私域", en: "WeChat" },
  { src: "xiaohongshu", zh: "小红书", en: "Xiaohongshu" },
  { src: "offline", zh: "线下活动", en: "Offline event" },
];

export default function CoacheeQrPage() {
  const isEn = useLocale() === "en";
  const label = (zh: string, en: string) => (isEn ? en : zh);

  const [checking, setChecking] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [src, setSrc] = useState("qr");
  const [ref, setRef] = useState("");
  const [lang, setLang] = useState<"zh" | "en">("zh");
  const [qr, setQr] = useState<{ link: string; dataUrl: string } | null>(null);
  const [failedLink, setFailedLink] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/me", { headers: await authHeaders(), cache: "no-store" });
        const data = res.ok ? await res.json().catch(() => ({})) : {};
        if (!data?.isAdmin) setForbidden(true);
      } catch {
        setForbidden(true);
      } finally {
        setChecking(false);
      }
    })();
  }, []);

  // 二维码指向当前访问域名：在后台（yourpathwayai.com）打开时即为线上地址
  const link = useMemo(() => {
    const origin = typeof window === "undefined" ? DEFAULT_ORIGIN : window.location.origin;
    const params = new URLSearchParams();
    params.set("src", src.trim() || "qr");
    if (ref.trim()) params.set("ref", ref.trim());
    return `${origin}/${lang}/start?${params.toString()}`;
  }, [src, ref, lang]);

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(link, { width: 1200, margin: 2, errorCorrectionLevel: "M" })
      .then((url) => {
        if (active) setQr({ link, dataUrl: url });
      })
      .catch(() => {
        if (active) setFailedLink(link);
      });
    return () => {
      active = false;
    };
  }, [link]);

  // 链接变化后、新图生成前不展示旧二维码
  const dataUrl = qr?.link === link ? qr.dataUrl : "";
  const failed = failedLink === link;

  const download = useCallback(() => {
    if (!dataUrl) return;
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = `pathway-coachee-${lang}-${(src.trim() || "qr").replace(/[^\w-]/g, "")}.png`;
    a.click();
  }, [dataUrl, lang, src]);

  const copy = async () => {
    try {
      await navigator.clipboard?.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* 复制失败时用户可手动选择 */
    }
  };

  if (checking) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10 text-sm text-muted-foreground">
        {label("加载中…", "Loading…")}
      </div>
    );
  }

  if (forbidden) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10 text-sm text-amber-700">
        {label("仅管理员可访问此页面。", "Admins only.")}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <h1 className="text-xl font-semibold text-foreground">
        {label("学员入口二维码", "Coachee entry QR")}
      </h1>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">
        {label(
          "二维码指向学员入口：扫码后直接开始职业测评，生成画像和报告，最后再引导注册。渠道与推荐人会记在注册归因里（events: entry_land / signup_complete）。",
          "The QR opens the coachee entry: scan → assessment → profile & report → sign-up prompt. Channel and referrer are recorded for attribution.",
        )}
      </p>

      <section className="mt-6 grid grid-cols-1 gap-6 rounded-2xl border border-border bg-white p-5 sm:grid-cols-[1fr_260px]">
        <div className="space-y-4">
          <div>
            <p className="text-xs text-muted-foreground">{label("渠道标识（src）", "Channel (src)")}</p>
            <input
              value={src}
              onChange={(e) => setSrc(e.target.value)}
              placeholder="qr"
              className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-foreground"
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {PRESETS.map((p) => (
                <button
                  key={p.src}
                  type="button"
                  onClick={() => setSrc(p.src)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] transition-colors ${
                    src === p.src
                      ? "border-brand bg-brand text-white"
                      : "border-border text-muted-foreground hover:border-brand-border hover:text-brand"
                  }`}
                >
                  {label(p.zh, p.en)}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="text-xs text-muted-foreground">
              {label("推荐人 / 合作方（ref，可选）", "Referrer / partner (ref, optional)")}
            </p>
            <input
              value={ref}
              onChange={(e) => setRef(e.target.value)}
              placeholder={label("例如：某位教练或社团名", "e.g. a coach or community")}
              className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm text-foreground"
            />
          </div>

          <div>
            <p className="text-xs text-muted-foreground">{label("落地语言", "Landing language")}</p>
            <div className="mt-1 inline-flex gap-1 rounded-xl bg-muted p-1">
              {(["zh", "en"] as const).map((l) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => setLang(l)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    lang === l ? "bg-white text-brand shadow-sm" : "text-muted-foreground"
                  }`}
                >
                  {l === "zh" ? "中文" : "English"}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="text-xs text-muted-foreground">{label("二维码内容", "QR content")}</p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <input
                readOnly
                value={link}
                className="min-w-0 flex-1 rounded-lg border border-border bg-muted px-3 py-2 text-xs text-foreground"
              />
              <button
                type="button"
                onClick={() => void copy()}
                className="rounded-lg border border-brand px-3 py-2 text-xs font-medium text-brand hover:bg-brand-light"
              >
                {copied ? label("已复制", "Copied") : label("复制链接", "Copy link")}
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-border bg-white p-4">
          {failed ? (
            <p className="text-xs text-amber-800">
              {label("二维码生成失败，请重试。", "Failed to generate QR, please retry.")}
            </p>
          ) : dataUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={dataUrl} alt={label("学员入口二维码", "Coachee entry QR")} width={200} height={200} />
          ) : (
            <p className="text-xs text-muted-foreground">{label("生成中…", "Generating…")}</p>
          )}
          <button
            type="button"
            onClick={download}
            disabled={!dataUrl}
            className="w-full rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-hover disabled:opacity-60"
          >
            {label("下载 PNG", "Download PNG")}
          </button>
        </div>
      </section>

      <p className="mt-4 text-[11px] leading-5 text-muted-foreground">
        {label(
          "链接按当前访问域名生成；在 yourpathwayai.com 后台打开时即为线上地址。不同渠道用一个二维码就够，也可以给每个合作方单独带 ref 方便区分。",
          "The link uses the current domain. Open this on yourpathwayai.com to get the production link. Use one QR per channel, or set ref per partner.",
        )}
      </p>
    </div>
  );
}
