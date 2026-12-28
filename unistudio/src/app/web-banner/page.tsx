"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronLeft, Download, ImagePlus, Images, Loader2, MonitorSmartphone, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dropzone } from "@/components/ui/dropzone";
import { toast } from "@/hooks/use-toast";
import { useI18n } from "@/hooks/useI18n";
import { useGalleryStore } from "@/stores/gallery-store";
import { compressForUpload } from "@/lib/utils/compress-image";
import { cn } from "@/lib/utils/cn";
import { WEB_BANNER_BODY_ES, WEB_BANNER_BODY_EN } from "@/lib/i18n/pages-body/web-banner";

/**
 * Banner para tu web — arma el archivo del carrusel de la tienda Unistyles.
 *
 * La tienda muestra UN archivo por slide en dos cajas (medido 2026-12-28):
 * 1432x810 en computador y ~375x690 en celular, centrado y recortado para
 * llenar. Por eso el resultado es 16:9 con el sujeto al centro, y la vista
 * previa enseña las dos cajas con el mismo degradado que usa la tienda.
 */

type Fill = "extend" | "crop";

interface BannerResult {
  url: string;
  blobUrl: string | null;
  width: number;
  height: number;
  fill: Fill;
  source: { width: number; height: number };
  edgeWarning: boolean;
  upscaled: boolean;
  mobileBox: { width: number; height: number };
}

/** Same overlay the storefront paints over every slide (`.hero-slide-overlay`). */
const STORE_OVERLAY =
  "linear-gradient(to top, rgba(0,0,0,0.8) 0%, rgba(0,0,0,0.4) 40%, rgba(0,0,0,0.3) 100%)";

export default function WebBannerPage() {
  const { t, locale } = useI18n();
  const b = locale === "en" ? WEB_BANNER_BODY_EN : WEB_BANNER_BODY_ES;
  const addImage = useGalleryStore((s) => s.addImage);

  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [fill, setFill] = useState<Fill>("extend");
  const [stage, setStage] = useState<"idle" | "uploading" | "building">("idle");
  const [result, setResult] = useState<BannerResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const [title1, setTitle1] = useState("New");
  const [title2, setTitle2] = useState("Collection");
  const [subtitle, setSubtitle] = useState("Discover this week's picks");
  const [button, setButton] = useState("Shop now");

  // The uploaded copy is reused when only the fill mode changes.
  const uploadedUrl = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  const onDrop = useCallback((files: File[]) => {
    const next = files[0];
    if (!next) return;
    uploadedUrl.current = null;
    setFile(next);
    setPreview(URL.createObjectURL(next));
    setResult(null);
    setError(null);
    setSaved(false);
  }, []);

  const build = useCallback(async () => {
    if (!file) return;
    setError(null);
    setSaved(false);
    try {
      if (!uploadedUrl.current) {
        setStage("uploading");
        const form = new FormData();
        form.append("file", await compressForUpload(file));
        const up = await fetch("/api/upload", { method: "POST", body: form });
        const upJson = await up.json();
        if (!upJson.success) throw new Error(upJson.error || b.errorUpload);
        uploadedUrl.current = upJson.data.blobUrl ?? upJson.data.falUrl ?? upJson.data.url;
      }

      setStage("building");
      const res = await fetch("/api/web-banner", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageUrl: uploadedUrl.current, slot: "hero", fill }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || b.errorBuild);
      setResult(json.data as BannerResult);
    } catch (e) {
      const msg = e instanceof Error ? e.message : b.errorBuild;
      setError(msg);
      toast.error(msg);
    } finally {
      setStage("idle");
    }
  }, [file, fill, b.errorUpload, b.errorBuild]);

  const fileName = `unistyles-carrusel-${new Date().toISOString().slice(0, 10)}.jpg`;

  const saveToGallery = () => {
    if (!result) return;
    addImage({
      id: `web-banner-${Date.now()}`,
      filename: fileName,
      resultUrl: result.blobUrl ?? result.url,
      originalUrl: uploadedUrl.current ?? result.url,
      date: new Date().toISOString(),
      operations: ["web-banner"],
      project: "web",
    });
    setSaved(true);
    toast.success(b.savedGallery);
  };

  const busy = stage !== "idle";
  const kb = result ? Math.round((result.url.length * 3) / 4 / 1024) : 0;

  return (
    <div className="min-h-screen bg-surface text-heading overflow-x-hidden">
      <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-[var(--border-default)] bg-[rgba(12,12,14,0.85)] px-4 md:px-6 py-3 backdrop-blur">
        <Link href="/" className="flex items-center gap-2 text-sm font-medium text-muted transition-default hover:text-[var(--accent)]">
          <ChevronLeft className="h-4 w-4" />
          <span className="hidden sm:inline">{b.home}</span>
        </Link>
        <span className="text-[var(--border-default)]">/</span>
        <div className="flex items-center gap-2 min-w-0">
          <MonitorSmartphone className="h-4 w-4 text-[var(--accent)] shrink-0" />
          <span className="text-sm font-semibold text-heading truncate">{b.crumb}</span>
        </div>
      </header>

      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
        <div className="mb-8">
          <h1 className="text-2xl md:text-3xl font-bold text-heading">{t.pages.webBanner.title}</h1>
          <p className="mt-1 text-sm text-body max-w-3xl">{t.pages.webBanner.subtitle}</p>
        </div>

        <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
          {/* ── Controls ─────────────────────────────────────────── */}
          <div className="space-y-6">
            <section>
              <h2 className="mb-2 text-sm font-semibold text-heading">{b.step1}</h2>
              {preview ? (
                <div className="space-y-2">
                  {/* eslint-disable-next-line @next/next/no-img-element -- local object URL preview */}
                  <img src={preview} alt="" className="max-h-64 w-full rounded-lg border border-[var(--border-default)] bg-surface-light object-contain" />
                  <Dropzone onDrop={onDrop} multiple={false} disabled={busy} label={b.changePhoto} hint="" className="py-3" />
                </div>
              ) : (
                <Dropzone onDrop={onDrop} multiple={false} label={b.dropLabel} hint={b.dropHint} />
              )}
            </section>

            <section>
              <h2 className="mb-2 text-sm font-semibold text-heading">{b.step2}</h2>
              <div className="space-y-2">
                {(
                  [
                    ["extend", b.fillExtend, b.fillExtendHint],
                    ["crop", b.fillCrop, b.fillCropHint],
                  ] as const
                ).map(([value, label, hint]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setFill(value)}
                    aria-pressed={fill === value}
                    className={cn(
                      "w-full rounded-lg border p-3 text-left transition-default",
                      fill === value
                        ? "border-[var(--accent)] bg-surface-elevated"
                        : "border-[var(--border-default)] bg-surface-light hover:border-[var(--accent-muted)]",
                    )}
                  >
                    <span className="block text-sm font-medium text-heading">{label}</span>
                    <span className="mt-0.5 block text-xs text-muted">{hint}</span>
                  </button>
                ))}
              </div>
              <Button
                className="mt-3 w-full"
                onClick={build}
                disabled={!file || busy}
                leftIcon={busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
              >
                {stage === "uploading" ? b.uploading : stage === "building" ? b.building : b.build}
              </Button>
              {error && <p className="mt-2 text-xs text-[var(--error)]">{error}</p>}
            </section>

            {result && (
              <section className="space-y-2">
                <p className="text-xs text-muted">{b.previewNote}</p>
                {(
                  [
                    [b.titleLine1, title1, setTitle1],
                    [b.titleLine2, title2, setTitle2],
                    [b.subtitle, subtitle, setSubtitle],
                    [b.button, button, setButton],
                  ] as const
                ).map(([label, value, set]) => (
                  <label key={label} className="block">
                    <span className="mb-1 block text-xs text-muted">{label}</span>
                    <input
                      value={value}
                      onChange={(e) => set(e.target.value)}
                      className="w-full rounded-md border border-[var(--border-default)] bg-surface-light px-3 py-2 text-sm text-heading outline-none focus:border-[var(--accent)]"
                    />
                  </label>
                ))}
                <p className="text-xs text-muted">{b.textNote}</p>
              </section>
            )}
          </div>

          {/* ── Result ───────────────────────────────────────────── */}
          <div>
            {result ? (
              <div className="space-y-4">
                <h2 className="text-sm font-semibold text-heading">{b.step3}</h2>

                {(result.edgeWarning || result.upscaled || (fill === "extend" && result.fill === "crop")) && (
                  <div className="space-y-1 rounded-lg border border-[var(--warning)]/40 bg-[var(--warning)]/10 p-3 text-xs text-body">
                    {result.edgeWarning && (
                      <p className="flex gap-2"><TriangleAlert className="h-4 w-4 shrink-0 text-[var(--warning)]" />{b.warnEdge}</p>
                    )}
                    {result.upscaled && (
                      <p className="flex gap-2"><TriangleAlert className="h-4 w-4 shrink-0 text-[var(--warning)]" />{b.warnUpscaled(result.source.width, result.source.height)}</p>
                    )}
                    {fill === "extend" && result.fill === "crop" && <p>{b.alreadyWide}</p>}
                  </div>
                )}

                <div className="flex flex-col gap-4 md:flex-row md:items-start">
                  <StorePreview
                    label={b.desktop}
                    src={result.url}
                    aspect={1432 / 810}
                    className="flex-1"
                    title1={title1}
                    title2={title2}
                    subtitle={subtitle}
                    button={button}
                  />
                  <StorePreview
                    label={b.mobile}
                    src={result.url}
                    aspect={result.mobileBox.width / result.mobileBox.height}
                    className="w-44 shrink-0"
                    compact
                    title1={title1}
                    title2={title2}
                    subtitle={subtitle}
                    button={button}
                  />
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <a href={result.url} download={fileName}>
                    <Button leftIcon={<Download className="h-4 w-4" />}>{b.download}</Button>
                  </a>
                  <Button variant="outline" onClick={saveToGallery} disabled={saved} leftIcon={<Images className="h-4 w-4" />}>
                    {saved ? b.savedGallery : b.saveGallery}
                  </Button>
                  <span className="text-xs text-muted">{b.fileInfo(result.width, result.height, kb)}</span>
                </div>
                <p className="text-xs text-muted">{b.nextStep}</p>
              </div>
            ) : (
              <div className="flex aspect-video items-center justify-center rounded-xl border border-dashed border-[var(--border-default)] bg-surface-light text-sm text-muted">
                {b.step3}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Store preview — one slide as the storefront crops and overlays it          */
/* -------------------------------------------------------------------------- */

function StorePreview({
  label,
  src,
  aspect,
  className,
  compact = false,
  title1,
  title2,
  subtitle,
  button,
}: {
  label: string;
  src: string;
  aspect: number;
  className?: string;
  compact?: boolean;
  title1: string;
  title2: string;
  subtitle: string;
  button: string;
}) {
  return (
    <figure className={className}>
      <figcaption className="mb-1.5 text-xs font-medium text-muted">{label}</figcaption>
      <div className="relative overflow-hidden rounded-lg bg-black" style={{ aspectRatio: String(aspect) }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- data URL result */}
        <img src={src} alt="" className="absolute inset-0 h-full w-full object-cover" />
        <div className="absolute inset-0" style={{ background: STORE_OVERLAY }} />
        <div className="absolute inset-0 flex flex-col items-center justify-center px-3 text-center text-white">
          <p className={cn("font-serif leading-[1.1]", compact ? "text-xl" : "text-3xl md:text-5xl")}>
            <span className="block">{title1}</span>
            <span className="block italic">{title2}</span>
          </p>
          {subtitle && (
            <p className={cn("mt-2 font-light text-white/85", compact ? "text-[9px]" : "text-xs md:text-sm")}>{subtitle}</p>
          )}
          {button && (
            <span
              className={cn(
                "mt-3 border border-white/50 uppercase tracking-[0.2em]",
                compact ? "px-3 py-1.5 text-[7px]" : "px-6 py-2.5 text-[10px]",
              )}
            >
              {button}
            </span>
          )}
        </div>
      </div>
    </figure>
  );
}
