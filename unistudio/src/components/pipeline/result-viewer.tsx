"use client";

/**
 * Visor de resultado a pantalla completa (Estáticos).
 *
 * Por qué así (2026-12-21, queja: "no es intuitivo ni apetecible"):
 * - El RESULTADO es el protagonista. Antes, original y resultado compartían el
 *   mismo tamaño, y como tienen encuadres distintos (foto cuadrada de la
 *   vendedora frente a la toma 4:5 maquetada) se veían desalineados y torpes.
 * - El original es una REFERENCIA: miniatura que se abre con "Comparar" (o la
 *   tecla C) y queda más chica, al costado.
 * - Lo que hay que verificar en un producto con etiqueta es la etiqueta. Un
 *   click en la imagen la muestra al 100 % con paneo siguiendo el mouse (lupa),
 *   igual que el zoom de una ficha de tienda.
 * - Fondo liso oscuro, no tablero de ajedrez: las salidas son JPG opacos; el
 *   tablero solo agregaba ruido visual.
 */

import React, { useEffect, useRef, useState } from "react";
import { X, Download, Columns2, ZoomIn, ZoomOut } from "lucide-react";
import { cn } from "@/lib/utils/cn";

export interface ResultViewerLabels {
  close: string;
  download: string;
  result: string;
  original: string;
  compare: string;
  hideCompare: string;
  zoomIn: string;
  zoomOut: string;
  zoomHint: string;
}

export function ResultViewer({
  url,
  before,
  label,
  labels,
  onClose,
}: {
  url: string;
  before?: string;
  label: string;
  labels: ResultViewerLabels;
  onClose: () => void;
}) {
  const [compare, setCompare] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [origin, setOrigin] = useState({ x: 50, y: 50 });
  const frameRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (zoom) setZoom(false);
        else onClose();
      } else if ((e.key === "c" || e.key === "C") && before) {
        setCompare((v) => !v);
      } else if (e.key === "z" || e.key === "Z") {
        setZoom((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoom, before, onClose]);

  const track = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = frameRef.current?.getBoundingClientRect();
    if (!r) return;
    setOrigin({
      x: Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100)),
      y: Math.min(100, Math.max(0, ((e.clientY - r.top) / r.height) * 100)),
    });
  };

  const toolBtn =
    "flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors";

  return (
    <div
      className="fixed inset-0 z-[60] flex flex-col bg-[#0b0b0c]/95 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={label}
      onClick={onClose}
    >
      {/* Barra superior: nombre a la izquierda, acciones a la derecha */}
      <div
        className="flex items-center justify-between gap-3 border-b border-white/5 px-4 py-3"
        onClick={(e) => e.stopPropagation()}
      >
        <p className="min-w-0 truncate text-sm text-gray-300">{label}</p>
        <div className="flex flex-shrink-0 items-center gap-2">
          {before && (
            <button
              type="button"
              onClick={() => setCompare((v) => !v)}
              aria-pressed={compare}
              className={cn(
                toolBtn,
                compare
                  ? "border-[var(--accent)] bg-[var(--accent)] text-[#0C0C0E]"
                  : "border-white/10 text-gray-200 hover:border-white/25",
              )}
              title={`${compare ? labels.hideCompare : labels.compare} (C)`}
            >
              <Columns2 className="h-4 w-4" />
              {compare ? labels.hideCompare : labels.compare}
            </button>
          )}
          <button
            type="button"
            onClick={() => setZoom((v) => !v)}
            aria-pressed={zoom}
            className={cn(toolBtn, "border-white/10 text-gray-200 hover:border-white/25")}
            title={`${zoom ? labels.zoomOut : labels.zoomIn} (Z)`}
          >
            {zoom ? <ZoomOut className="h-4 w-4" /> : <ZoomIn className="h-4 w-4" />}
            <span className="hidden sm:inline">{zoom ? labels.zoomOut : labels.zoomIn}</span>
          </button>
          <a
            href={url}
            download
            className={cn(toolBtn, "border-white/10 text-gray-200 hover:border-white/25")}
          >
            <Download className="h-4 w-4" />
            <span className="hidden sm:inline">{labels.download}</span>
          </a>
          <button
            type="button"
            onClick={onClose}
            className={cn(
              toolBtn,
              "border-[var(--border-accent)] bg-[var(--accent-dim)] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-[#0C0C0E]",
            )}
            title={labels.close}
          >
            <X className="h-4 w-4" />
            {labels.close}
            <kbd className="hidden rounded border border-current/30 px-1 text-[11px] opacity-70 sm:inline">Esc</kbd>
          </button>
        </div>
      </div>

      {/* Escenario */}
      <div className="flex min-h-0 flex-1 items-center justify-center gap-4 p-4 sm:p-6">
        {compare && before && (
          <figure
            className="flex h-full w-[30%] min-w-0 flex-col items-center justify-center gap-2"
            onClick={(e) => e.stopPropagation()}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={before}
              alt={labels.original}
              className="max-h-[calc(100%-2rem)] max-w-full rounded-lg bg-white object-contain opacity-90"
            />
            <figcaption className="text-[11px] font-medium uppercase tracking-wider text-gray-500">
              {labels.original}
            </figcaption>
          </figure>
        )}

        <figure
          className={cn(
            "flex h-full min-w-0 flex-col items-center justify-center gap-2",
            compare && before ? "w-[70%]" : "w-full",
          )}
          onClick={(e) => e.stopPropagation()}
        >
          <div
            ref={frameRef}
            onMouseMove={zoom ? track : undefined}
            onClick={(e) => {
              track(e);
              setZoom((v) => !v);
            }}
            className={cn(
              "relative max-h-[calc(100%-2rem)] overflow-hidden rounded-lg shadow-2xl shadow-black/60",
              zoom ? "h-full w-full cursor-zoom-out" : "cursor-zoom-in",
            )}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={url}
              alt={label}
              draggable={false}
              className={cn(
                "block select-none object-contain",
                zoom ? "h-full w-full" : "max-h-[calc(100vh-9rem)] max-w-full",
              )}
              style={
                zoom
                  ? { transform: "scale(2.5)", transformOrigin: `${origin.x}% ${origin.y}%` }
                  : undefined
              }
            />
          </div>
          <figcaption className="text-[11px] font-medium uppercase tracking-wider text-[var(--accent)]">
            {labels.result}
            <span className="ml-2 normal-case tracking-normal text-gray-500">· {labels.zoomHint}</span>
          </figcaption>
        </figure>
      </div>
    </div>
  );
}
