"use client";

import React, { useState, useCallback, useRef, useEffect } from "react";
import Link from "next/link";
import {
  ChevronLeft,
  Upload,
  X,
  Play,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Package,
  Sparkles,
  Download,
  Wand2,
  FolderOpen,
  RefreshCw,
  RotateCw,
  Palette,
  Maximize2,
  Search,
  Scissors,
  Crop,
  Square,
  Image as ImageIcon,
  Smartphone,
  ZoomIn,
  Layers,
  Clapperboard,
  Eye,
  Info,
  type LucideIcon,
} from "lucide-react";
import { Switch } from "@/components/ui/switch";
import JSZip from "jszip";
import { saveAs } from "file-saver";
import { cn } from "@/lib/utils/cn";
import { useI18n } from "@/hooks/useI18n";
import { ResultViewer } from "@/components/pipeline/result-viewer";
import { toast } from "@/hooks/use-toast";
import { useGalleryStore } from "@/stores/gallery-store";
import {
  getAdaptiveBgConfig,
  classifyProductTone,
  type ProductTone,
  GUIDE_SCENES,
  GUIDE_SCENE_IDS_BY_TYPE,
  STILL_LIFE_BY_TONE,
  guideSceneFor,
  recommendShoot,
  type GuideSceneId,
  PRODUCT_TYPE_LABELS,
  BRAND_LABELS,
  STATIC_PRODUCT_ENHANCE_NORMALIZE,
  type StaticProductType,
  type StaticBrand,
} from "@/lib/pipelines/static-product";
import { inferProductContextFromPath } from "@/lib/pipelines/folder-routing";
import {
  staticProductDescriptor,
  type StaticProductFeatures,
} from "@/lib/processing/product-features";
import type { VerifiedProductImage } from "@/lib/processing/product-image-search";
import {
  SCENE_PRESETS,
  SCENE_CATEGORY_LABELS,
  findScenePreset,
  getScenePresetsForType,
  type SceneCategory,
} from "@/lib/pipelines/scene-presets";

/* ------------------------------------------------------------------ */
/*  Types                                                               */
/* ------------------------------------------------------------------ */

type JobStatus = "idle" | "uploading" | "isolating" | "normalizing" | "generating" | "done" | "error";

/**
 * Steps:
 *  - isolate / normalize: shared prep (bg-remove + center 2000×2000).
 *  - white / adaptive / vertical: the 3 final outputs, generated in parallel
 *    after normalize. Each composites the SAME pixel-perfect product onto a
 *    different background — guaranteeing the bottle/jar shape is identical
 *    across all 3 outputs.
 */
type StepKey =
  | "restore"
  | "isolate"
  | "normalize"
  | "white"
  | "adaptive"
  | "hero"
  | "vertical"
  | "upscale"
  | "shadow"
  | "lifestyleVideo";

interface StepSnapshot {
  /** URL después de completar este paso */
  resultUrl?: string;
  /** Costo incurrido en este paso */
  cost: number;
  /** Estado del paso específico */
  status: "idle" | "running" | "done" | "skipped" | "error";
  /** Mensaje de error si falló */
  error?: string;
  /** Warning opcional del validador IA */
  warning?: string;
}

interface Job {
  id: string;
  file: File;
  previewUrl: string;
  /** Dimensiones REALES de la foto original — leídas al subir. Sirven para
   *  DETECTAR calidad y mostrar un tip: foto chica (<800px) => resultado suave. */
  sourceWidth?: number;
  sourceHeight?: number;
  productType: StaticProductType;
  brand: StaticBrand;
  status: JobStatus;
  /**
   * resultUrl es el "main" output mostrado en el thumbnail principal — apunta
   * a `steps.adaptive.resultUrl` cuando está listo (es el de "catálogo Sephora",
   * el más vistoso). Los 3 outputs reales viven en `steps.white/adaptive/vertical`.
   */
  resultUrl?: string;
  error?: string;
  cost: number;
  steps: Record<StepKey, StepSnapshot>;
  /**
   * Features extraídos de ESTA foto vía Claude Vision. Se inyectan en los
   * prompts de bg-generate para que el fondo respete el frasco real (forma,
   * color, etiqueta) en vez de usar un template genérico por marca+tipo.
   */
  productFeatures?: StaticProductFeatures | null;
  /**
   * Escena manual elegida desde SCENE_PRESETS (mesa elegante, vanity, playa,
   * café parisino, manos sosteniendo, etc). Si null/undefined usa el default
   * por brand+tipo (matriz de getAdaptiveBgConfig).
   */
  sceneOverride?: string | null;
  /** Acción del video lifestyle (spray, mist, rotación, luz, dolly-in). */
  videoAction?: LifestyleVideoAction;
  /** Toggle: ¿generar el video lifestyle? Opt-in porque cuesta $0.05 + 60-120s. */
  generateVideo?: boolean;
  /**
   * Toggle: ¿escalar el adaptativo a alta resolución + QC de color? Opt-in
   * porque cuesta $0.02 y suma 15-40s. Usa Real-ESRGAN (fiel), nunca Clarity.
   */
  upscaleOutput?: boolean;
  /**
   * Toggle: ¿agregar sombra de contacto realista al blanco e-commerce? Opt-in.
   * Sharp puro (gratis) — aterriza el producto para que no parezca pegado.
   */
  addShadow?: boolean;
  /**
   * Toggle: ¿generar el blanco e-commerce con Photoroom (recorte + fondo +
   * sombra en un solo paso) en vez del Sharp puro? Opt-in, default OFF — no
   * cambia nada salvo que la usuaria lo active. Usa el sandbox de Photoroom
   * (gratis, con marca de agua) para no quemar la cuota del plan de prueba.
   */
  usePhotoroom?: boolean;
  /**
   * Búsqueda de la foto OFICIAL del producto en internet (Claude + web search
   * + verificación Vision). Las fotos de la vendedora son diminutas y ningún
   * upscaler recupera letras que no están en los píxeles; la foto oficial sí
   * las tiene. La usuaria elige la candidata: nunca se reemplaza sola.
   */
  officialSearch?: {
    status: "running" | "done" | "error";
    candidates?: VerifiedProductImage[];
    /** Por qué el verificador descartó cada foto encontrada. */
    rejectedNotes?: { domain: string; note: string }[];
    /** Páginas del producto que encontró (para mostrar que sí buscó). */
    pagesFound?: number;
    error?: string;
    cost?: number;
  };
  /** Si la foto fuente se reemplazó por una oficial: de dónde salió. */
  sourceOrigin?: { domain: string; pageUrl: string | null; sourceUrl: string };
  /** Tono medido del envase recortado → escena de contraste (frasco negro ≠ fondo negro). */
  productTone?: ProductTone;
}

const INITIAL_STEPS: Record<StepKey, StepSnapshot> = {
  // PASO 1 — restaurar la foto MALA a HD ANTES de todo. Si esto sale bien, el
  // resto (recorte, fondos, hero, video) parte de una imagen buena.
  restore: { cost: 0, status: "idle" },
  isolate: { cost: 0, status: "idle" },
  normalize: { cost: 0, status: "idle" },
  white: { cost: 0, status: "idle" },
  adaptive: { cost: 0, status: "idle" },
  // Hero editorial 4:5 (1080×1350) — STANDARD, siempre corre. Mismo fondo y
  // MISMO seed que adaptive → los 3 formatos (1:1, 4:5, 9:16) quedan cohesivos.
  hero: { cost: 0, status: "idle" },
  vertical: { cost: 0, status: "idle" },
  // Upscale alta-res + QC — opt-in. Escala el adaptive (o el white si falló)
  // con Clarity (resemblance 0.85, creativity 0.25).
  upscale: { cost: 0, status: "idle" },
  // Sombra de contacto — opt-in. Aterriza el producto sobre el white e-commerce.
  shadow: { cost: 0, status: "idle" },
  // Video lifestyle 5s 9:16 — opt-in. Se genera DESPUÉS del adaptive, usando
  // ese frame como starting image. wan-2.2-fast anima sobre ese frame con un
  // prompt según la acción elegida (spray, mist, rotación, luz cinemática).
  lifestyleVideo: { cost: 0, status: "idle" },
};

/**
 * Acciones que la usuaria puede elegir para el video lifestyle. Cada una mapea
 * a un prompt específico que wan-2.2-fast usa para animar el frame estático.
 */
type LifestyleVideoAction = "auto" | "spray" | "mist" | "rotacion" | "luz" | "dolly-in";

const LIFESTYLE_VIDEO_ACTIONS: { value: LifestyleVideoAction; label: string; promptHint: string }[] = [
  { value: "auto",      label: "Automático (cinemático suave)", promptHint: "locked-off static camera, the fragrance bottle stays perfectly still and unchanged with its label sharp, only the ambient light shimmers gently and soft highlights drift across the surface, no new objects, seamless calm loop" },
  { value: "spray",     label: "Spray de perfume", promptHint: "elegant feminine hand entering frame from the right, gracefully spraying the fragrance bottle in slow motion, soft mist particles dispersing in the air, golden hour backlight catching the mist, premium fragrance commercial cinematic" },
  { value: "mist",      label: "Aroma flotando", promptHint: "soft golden mist particles slowly floating around the fragrance bottle, ethereal aromatic clouds rising upward, dreamy slow motion, magical fragrance ad aesthetic" },
  { value: "rotacion",  label: "Rotación 360° suave", promptHint: "fragrance bottle slowly rotating 360 degrees on its base, smooth continuous motion, professional product showcase video, light catches different facets" },
  { value: "luz",       label: "Luz cinemática pulsante", promptHint: "cinematic light beams sweeping across the fragrance bottle, dramatic chiaroscuro lighting changes, slow camera push-in, premium luxury fragrance trailer aesthetic" },
  { value: "dolly-in",  label: "Acercamiento dolly-in", promptHint: "smooth cinematic dolly-in camera movement approaching the fragrance bottle, subtle depth of field shift, editorial fragrance film, magazine commercial" },
];

/** Escena efectiva: la elegida a mano manda; si no, la recomendada por el nombre. */
function sceneForJob(
  productType: StaticProductType,
  sceneOverride: string | null | undefined,
  fileName: string,
  tone?: ProductTone,
): GuideSceneId | null {
  if (sceneOverride) return guideSceneFor(productType, sceneOverride);
  return recommendShoot(fileName, tone).sceneId;
}

interface StepMeta {
  label: string;
  icon: LucideIcon;
  costHint: string;
  description: string;
  /** Lo que hace este paso en lenguaje humano */
  what?: string;
  /** Proveedor / modelo usado */
  provider?: string;
  /** Tiempo típico */
  duration?: string;
  /** Modos típicos de falla */
  canFail?: string[];
  /** Qué hacer si falla */
  tips?: string[];
}

const STEP_META: Record<StepKey, StepMeta> = {
  restore: {
    label: "Restaurar a HD",
    icon: Sparkles,
    costHint: "$0.10",
    description: "Reconstruye la foto original a alta resolución y nitidez.",
    what: "PASO 1 — sube la resolución de tu foto original ANTES de todo. Real-ESRGAN agranda de forma FIEL (mantiene tu texto real, NO inventa letras). Si el paso 1 sale bien, todo lo demás parte de una imagen más grande.",
    provider: "Real-ESRGAN (Replicate) — fiel, no inventa.",
    duration: "10–30 s",
    canFail: ["Si la foto original es diminuta (ej. 200px), el resultado se ve suave — el límite es la foto de origen, no el modelo.", "Si falla, sigue con la foto original."],
    tips: ["Es el paso más importante: si la foto entra mala, todo sale mal.", "Sube fotos de al menos 1000px para resultados nítidos — de una foto de 200px NINGÚN modelo saca HD real sin inventar."],
  },
  isolate: {
    label: "Quitar fondo",
    icon: Scissors,
    costHint: "$0.01",
    description: "Aísla el producto sobre transparente.",
    what: "Quita el fondo de tu foto y deja solo el producto sobre fondo transparente — base para todos los outputs siguientes.",
    provider: "Replicate rembg (cjwbw/rembg). Fallback: WithoutBG Docker.",
    duration: "5–15 s",
    canFail: ["Si el producto tiene partes brillantes o transparentes (frasco vidrio), el borde puede salir con halo."],
    tips: ["Reintentá si el primer intento dejó halo.", "Para frascos de vidrio considerá una foto con fondo más contrastante."],
  },
  normalize: {
    label: "Centrar 2000×2000",
    icon: Crop,
    costHint: "Gratis",
    description: "Resize y centrado consistente entre fotos del mismo SKU.",
    what: "Centra y normaliza el lienzo a 2000×2000 px para que todas las fotos del mismo SKU se vean alineadas en el catálogo.",
    provider: "Sharp (server-side) — gratis, sin IA.",
    duration: "<1 s",
    canFail: ["Si la imagen original es muy chica (<1000px), puede salir pixelada."],
    tips: ["Subí fotos de al menos 1500×1500 para mejor calidad."],
  },
  white: {
    label: "Blanco e-commerce",
    icon: Square,
    costHint: "Gratis",
    description: "Fondo #FFFFFF puro, listo para Amazon/MercadoLibre/listing. Sharp puro, no pasa por modelo IA.",
    what: "Compone el producto sobre fondo blanco puro (#FFFFFF), formato exigido por Amazon, MercadoLibre y la mayoría de marketplaces.",
    provider: "Sharp composite — sin IA, garantiza pixel-perfect.",
    duration: "<1 s",
    canFail: ["Casi nunca falla. Si el isolate dejó halo, ese halo se preserva en blanco."],
    tips: ["Para listings de Amazon usá este output."],
  },
  adaptive: {
    label: "Adaptativo catálogo",
    icon: Palette,
    costHint: "$0.003",
    description: "Fondo decidido por marca+tipo (mármol, gradient, playa). 1:1, listo para web/Instagram feed.",
    what: "Genera un fondo único basado en la marca y tipo del producto (mármol para premium, gradient para teen, playa para verano). Compone TU producto encima en pixel-perfect.",
    provider: "Flux Schnell (Replicate) + Sharp composite. Mode 'fast'.",
    duration: "8–15 s",
    canFail: [
      "Schnell puede rechazar el prompt por filtro NSFW blando para algunas marcas premium (palabra 'luxury' dispara) — con retry automático en este branch.",
      "Si el prompt supera ~150 palabras (combo HD+NO_DUP+brand), retry con prompt strippeado.",
    ],
    tips: [
      "Si sale raro, click 'Cambiar' para editar el prompt y regenerar.",
      "Perfumes: escena P01 de la guía (travertino), con el frasco apoyado en el piso detectado y su sombra.",
    ],
  },
  hero: {
    label: "Hero editorial 4:5",
    icon: ImageIcon,
    costHint: "$0.003",
    description: "Mismo fondo adaptativo en 4:5 (1080×1350). Ideal para el feed de Instagram y Facebook.",
    what: "Genera el mismo fondo adaptativo pero en 4:5 vertical (1080×1350) — el formato que más ocupa el feed de Instagram y Facebook. Mismo seed que el adaptativo y el vertical → catálogo cohesivo. Compone TU producto encima en pixel-perfect.",
    provider: "Flux Schnell + Sharp composite. Mismo seed que adaptive.",
    duration: "8–15 s",
    canFail: ["Mismo riesgo que adaptive (filtro NSFW)."],
    tips: [
      "Usá este output para el feed de Instagram y Facebook — el 4:5 ocupa más pantalla que el 1:1.",
      "Comparte seed con adaptativo y vertical → los 3 formatos se ven cohesivos.",
      "Perfumes: escena de color de la guía (teal P03, o negro P02 si el frasco es claro), frasco a la derecha y espacio libre a la izquierda para texto.",
    ],
  },
  vertical: {
    label: "Vertical 9:16",
    icon: Smartphone,
    costHint: "$0.003",
    description: "Mismo fondo adaptativo en formato vertical. Listo para Reels/Stories/TikTok.",
    what: "Mismo fondo adaptativo del paso anterior pero en 9:16 — para Reels, Stories, TikTok. Mismo seed → estética cohesiva con el 1:1.",
    provider: "Flux Schnell + Sharp composite. Mismo seed que adaptive.",
    duration: "8–15 s",
    canFail: ["Mismo riesgo que adaptive (filtro NSFW)."],
    tips: [
      "Usá este output para Reels y Stories.",
      "Perfumes: escena de la guía según el tono del frasco (P05, P03 o P06), con el frasco apoyado en el piso.",
    ],
  },
  upscale: {
    label: "Alta resolución + QC",
    icon: ZoomIn,
    costHint: "$0.02",
    description: "Escala el adaptativo a mayor resolución y nitidez — listo para zoom en la ficha del producto.",
    what: "Escala el fondo adaptativo a una versión de mayor resolución y más nítida, ideal para el zoom de la ficha del producto y para impresión. Fiel al original — no reinventa el frasco.",
    provider: "Real-ESRGAN (Replicate) — fiel, no redibuja la etiqueta. Sin caída a Clarity.",
    duration: "15–40 s",
    canFail: ["Si la GPU se queda sin memoria, el paso se salta y queda la imagen original (nunca cae a un modelo que redibuje la etiqueta)."],
    tips: [
      "Actívalo cuando necesites zoom en la ficha o material impreso.",
      "Toma el adaptativo como base (o el blanco si el adaptativo falló).",
      "Si la foto de origen es diminuta, mejor usa \"Buscar foto oficial\": escalar no recupera letras que no están en los píxeles.",
    ],
  },
  shadow: {
    label: "Sombra de contacto",
    icon: Layers,
    costHint: "Gratis",
    description: "Sombra de contacto realista sobre el blanco e-commerce para que el producto no parezca pegado.",
    what: "Agrega una sombra de contacto realista al output blanco e-commerce para aterrizar el producto sobre la superficie y que no parezca recortado y pegado.",
    provider: "Sharp (contact shadow) — sin IA, gratis.",
    duration: "<1 s",
    canFail: ["Si el blanco e-commerce falló, no hay base sobre la cual aplicar la sombra."],
    tips: [
      "Actívalo si el blanco e-commerce se ve flotando o recortado.",
      "Se aplica sobre el output blanco (#FFFFFF).",
    ],
  },
  lifestyleVideo: {
    label: "Video Reels lifestyle",
    icon: Clapperboard,
    costHint: "$0.05",
    description: "Video 5s 9:16 con animación cinemática (spray, mist, rotación). Listo para Reels/Stories/TikTok.",
    what: "Genera un video corto de 5 segundos en formato vertical 9:16 con animación elegante de tu producto. Elige la acción: spray de perfume con manos, aroma flotando, rotación, luz pulsante. Ideal para redes sociales.",
    provider: "wan-2.2-fast (Replicate). Anima el frame del adaptive con prompt según acción.",
    duration: "60–120 s para generar",
    tips: [
      "Necesitás haber generado el adaptive primero — el video usa esa imagen como punto de partida.",
      "Acción 'Spray' agrega manos virtuales aplicando el perfume — más cinemático.",
      "Si no eliges acción, queda en 'Automático' (dolly-in suave).",
    ],
  },
};

/** Las etapas de IMAGEN estándar que producen un output descargable (orden de display). */
const OUTPUT_STEPS: StepKey[] = ["white", "adaptive", "hero", "vertical"];

/**
 * Outputs a renderizar para un job. A los 4 outputs estándar les sumamos los
 * opt-in (upscale, shadow, video lifestyle) SOLO cuando la usuaria los activó o
 * cuando ya se intentó/generó — así aparecen como tarjeta con su estado en vez
 * de generarse silenciosamente sin mostrarse.
 */
function outputStepsFor(job: Job): StepKey[] {
  const steps: StepKey[] = [...OUTPUT_STEPS];
  if (job.upscaleOutput === true || job.steps.upscale.status !== "idle") steps.push("upscale");
  if (job.addShadow === true || job.steps.shadow.status !== "idle") steps.push("shadow");
  if (job.generateVideo === true || job.steps.lifestyleVideo.status !== "idle") steps.push("lifestyleVideo");
  return steps;
}

/**
 * Proveedor REAL que produjo cada output — derivado de la config del job (NO
 * cambia el procesamiento, es puramente presentación). Se muestra como badge en
 * la tarjeta del output, igual que el badge de proveedor de lencería. `faithful`
 * = motor sin IA que preserva pixel-perfect el producto (verde); el resto usa un
 * modelo generativo (dorado de marca).
 */
function outputProvider(job: Job, key: StepKey): { label: string; faithful: boolean } | null {
  switch (key) {
    case "white":
      return { label: "Sharp", faithful: true };
    case "adaptive":
    case "hero":
    case "vertical":
      return { label: "Flux Schnell", faithful: false };
    case "upscale":
      return { label: "Clarity", faithful: false };
    case "shadow":
      return { label: "Sharp", faithful: true };
    case "lifestyleVideo":
      return { label: "wan-2.2-fast", faithful: false };
    default:
      return null;
  }
}

/* ------------------------------------------------------------------ */
/*  Helpers                                                             */
/* ------------------------------------------------------------------ */

/**
 * Auto-detect brand desde el texto/logo legible en la foto. Vision devuelve
 * marca_legible como string libre ("ésika", "Yanbal Paris", "L'Bel"). Lo
 * matcheamos contra BRAND_LABELS normalizando: lowercase, sin acentos, sin
 * apóstrofos. Si matchea, devolvemos el key del brand. Si no, null.
 *
 * Bug que resuelve: subir un frasco ésika y ver "Yanbal" preseleccionado
 * porque era el default duro. Ahora el default sale de la foto.
 */
function matchBrandFromText(brandText: string | null | undefined): StaticBrand | null {
  if (!brandText || typeof brandText !== "string") return null;
  const normalize = (s: string) =>
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "") // sin acentos
      .replace(/['']/g, "") // sin apóstrofos curvos o rectos
      .replace(/\s+/g, " ")
      .trim();
  const target = normalize(brandText);
  for (const [key, label] of Object.entries(BRAND_LABELS)) {
    const normalizedLabel = normalize(label);
    if (target === normalizedLabel) return key as StaticBrand;
    if (target.includes(normalizedLabel) || normalizedLabel.includes(target)) {
      return key as StaticBrand;
    }
  }
  return null;
}

/**
 * Mide el tono del producto recortado (PNG transparente) en el navegador.
 * Baja a 256 px: suficiente para la proporción de píxeles claros/oscuros.
 * Devuelve null si no se puede leer (CORS, formato): se usan las recetas por defecto.
 */
async function measureProductTone(url: string): Promise<ProductTone | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const bitmap = await createImageBitmap(await res.blob());
    const scale = Math.min(1, 256 / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();
    return classifyProductTone(ctx.getImageData(0, 0, w, h).data);
  } catch {
    return null;
  }
}

async function safeJson(res: Response): Promise<{ success: boolean; data?: any; error?: string; cost?: number }> {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(text.length > 100 ? text.slice(0, 100) + "..." : text || `HTTP ${res.status}`);
  }
}

function StatusPill({ status }: { status: JobStatus }) {
  const { t } = useI18n();
  const sp = t.pipelines.staticProduct;
  const isError = status === "error";
  const isDone = status === "done";
  const isActive = !["idle", "done", "error"].includes(status);
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium",
        isError && "bg-red-500/15 text-red-300",
        isDone && "bg-emerald-500/15 text-emerald-300",
        isActive && "bg-amber-500/15 text-amber-300",
        !isError && !isDone && !isActive && "bg-white/5 text-gray-400",
      )}
    >
      {isActive && <Loader2 className="h-3 w-3 animate-spin" />}
      {isDone && <CheckCircle2 className="h-3 w-3" />}
      {isError && <AlertCircle className="h-3 w-3" />}
      {sp.statusLabels[status]}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/*  Batch from folder helpers — Gap 1 del audit                         */
/* ------------------------------------------------------------------ */

interface InventoryCategoryLite {
  id: string;
  name: string;
  pipeline?: string;
  pipelineParams?: Record<string, string>;
  imageCount: number;
  folders: string[];
}

interface InventoryImage {
  filename: string;
  dataUrl: string;
  size: number;
}

/** base64 data URL → File para reusar el flow existente del pipeline */
function dataUrlToFile(dataUrl: string, filename: string): File {
  const [header, base64] = dataUrl.split(",");
  const mimeMatch = header.match(/data:([^;]+)/);
  const mime = mimeMatch ? mimeMatch[1] : "image/jpeg";
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new File([bytes], filename, { type: mime });
}

/** Carga TODOS los imágenes de un folder vía /api/inventory/load con paginación 10×10 */
async function loadAllFromFolder(
  folder: string,
  onProgress: (loaded: number, total: number) => void,
): Promise<InventoryImage[]> {
  const all: InventoryImage[] = [];
  let offset = 0;
  const limit = 10;
  while (true) {
    const res = await fetch("/api/inventory/load", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folder, offset, limit }),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Error cargando (status ${res.status}): ${errText.slice(0, 120)}`);
    }
    const json = await res.json();
    if (!json.success) throw new Error(json.error || "Error desconocido al cargar");
    const page = json.data.images as InventoryImage[];
    const total = json.data.total as number;
    all.push(...page);
    onProgress(all.length, total);
    if (!json.data.hasMore || page.length === 0) break;
    offset += page.length;
    // seguridad: evitar loops infinitos si total < offset
    if (offset >= total) break;
  }
  return all;
}

/* ------------------------------------------------------------------ */
/*  Upload zone                                                         */
/* ------------------------------------------------------------------ */

function UploadZone({ onFiles }: { onFiles: (files: File[]) => void }) {
  const { t } = useI18n();
  const sp = t.pipelines.staticProduct;
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);

  const handleFiles = (files: FileList | null) => {
    if (!files) return;
    onFiles(Array.from(files).filter((f) => f.type.startsWith("image/")));
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        handleFiles(e.dataTransfer.files);
      }}
      onClick={() => inputRef.current?.click()}
      className={cn(
        "flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 py-10 text-center transition-all cursor-pointer",
        dragOver
          ? "border-[var(--accent)]/60 bg-[var(--accent-dim)]"
          : "border-white/10 bg-white/[0.02] hover:border-white/20",
      )}
    >
      <Upload className="h-6 w-6 text-gray-400" />
      <div>
        <p className="text-sm font-medium text-gray-200">{sp.upload.dropCta}</p>
        <p className="mt-1 text-xs text-gray-500">{sp.upload.dropHint}</p>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => handleFiles(e.target.files)}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  BeforeAfterSlider — comparador deslizable original vs output        */
/* ------------------------------------------------------------------ */

/**
 * Comparador antes/después con divisor deslizable (portado del pipeline de
 * lencería). "Antes" = foto original del producto; "Después" = output generado.
 * A prueba de fallos: sin "después" válido cae a un placeholder; sin "antes"
 * muestra solo el resultado sin slider.
 */
function BeforeAfterSlider({
  before,
  after,
  label,
  className,
}: {
  before?: string;
  after?: string;
  label: string;
  className?: string;
}) {
  const { t } = useI18n();
  const sp = t.pipelines.staticProduct;
  const [pos, setPos] = useState(50);
  const [beforeErr, setBeforeErr] = useState(false);
  const [afterErr, setAfterErr] = useState(false);

  const checkerboard = { background: "repeating-conic-gradient(#2a2a2a 0% 25%, #222 0% 50%) 0 0 / 12px 12px" };

  if (!after || afterErr) {
    return (
      <div
        className={cn("flex items-center justify-center rounded-lg border border-white/10 text-gray-600", className)}
        style={checkerboard}
      >
        —
      </div>
    );
  }
  if (!before || beforeErr) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={after}
        alt=""
        className={cn("rounded-lg object-contain", className)}
        style={checkerboard}
        onError={() => setAfterErr(true)}
      />
    );
  }

  return (
    <div
      className={cn("relative select-none overflow-hidden rounded-lg border border-white/10", className)}
      style={checkerboard}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={after}
        alt=""
        className="absolute inset-0 h-full w-full object-contain"
        onError={() => setAfterErr(true)}
        draggable={false}
      />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={before}
        alt=""
        className="absolute inset-0 h-full w-full object-contain"
        style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}
        onError={() => setBeforeErr(true)}
        draggable={false}
      />
      <span className="pointer-events-none absolute left-1.5 top-1.5 rounded bg-black/60 px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wide text-white/90">
        {sp.beforeAfter.before}
      </span>
      <span className="pointer-events-none absolute right-1.5 top-1.5 rounded bg-[var(--accent)]/80 px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wide text-white">
        {sp.beforeAfter.after}
      </span>
      <div
        className="pointer-events-none absolute inset-y-0 w-0.5 bg-white/90 shadow-[0_0_6px_rgba(0,0,0,0.6)]"
        style={{ left: `${pos}%`, transform: "translateX(-50%)" }}
      >
        <div className="absolute top-1/2 left-1/2 flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-black shadow-lg">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6" />
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </div>
      </div>
      <input
        type="range"
        min={0}
        max={100}
        value={pos}
        onChange={(e) => setPos(Number(e.target.value))}
        aria-label={sp.beforeAfter.compareAria(label)}
        className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0"
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Page component                                                      */
/* ------------------------------------------------------------------ */

export default function StaticProductPipelinePage() {
  const { t } = useI18n();
  const sp = t.pipelines.staticProduct;
  const [jobs, setJobs] = useState<Job[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  // Flujo de dos fases (estilo Uwear/lencería): "setup" = elegir tipo/marca/
  // escena/extras + subir; "pipeline" = ver los step cards y resultados.
  const [phase, setPhase] = useState<"setup" | "pipeline">("setup");
  const [defaultType, setDefaultType] = useState<StaticProductType>("perfume");
  const [defaultBrand, setDefaultBrand] = useState<StaticBrand>("other");
  const previewUrlsRef = useRef<string[]>([]);
  // Mirror of `jobs` so handleFiles can dedupe synchronously without stale closure.
  const jobsRef = useRef<Job[]>([]);
  useEffect(() => { jobsRef.current = jobs; }, [jobs]);
  // ID of the job currently being zipped (for "Descargar las 3" button per-job spinner)
  const [zippingJobId, setZippingJobId] = useState<string | null>(null);

  // Gap 1 — Batch desde folder del inventario
  const [batchCategories, setBatchCategories] = useState<InventoryCategoryLite[] | null>(null);
  const [batchLoadingId, setBatchLoadingId] = useState<string | null>(null);
  const [batchProgress, setBatchProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);

  // Gap 5 — Per-step approval: modal para cambiar el prompt del fondo
  const [bgPromptModal, setBgPromptModal] = useState<{ job: Job; customPrompt: string } | null>(null);
  const [reRunningJobId, setReRunningJobId] = useState<string | null>(null);

  // Gap 6 — validador post-bg con Claude Haiku (default ON, costo despreciable
  // $0.0002/foto y atrapa duplicados/producto faltante que de otra manera
  // pasarían silenciosos).
  const [validateBg, setValidateBg] = useState(true);

  // Lightbox state — click on any thumbnail to view full-size in a modal.
  // Fixes the "no preview en grande" complaint: every step thumb is clickable
  // and opens the original-resolution image.
  const [lightbox, setLightbox] = useState<{ url: string; label: string; before?: string } | null>(null);

  // Read URL params from auto-mode redirect (e.g., ?productType=perfume)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const pt = params.get("productType") as StaticProductType | null;
    const br = params.get("brand") as StaticBrand | null;
    if (pt && pt in PRODUCT_TYPE_LABELS) setDefaultType(pt);
    if (br && br in BRAND_LABELS) setDefaultBrand(br);
  }, []);

  // Cleanup blob URLs on unmount
  useEffect(() => {
    return () => {
      previewUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      previewUrlsRef.current = [];
    };
  }, []);

  // Gap 1 — cargar categorías del inventario al montar la página
  const loadScan = useCallback(async () => {
    setScanError(null);
    try {
      const res = await fetch("/api/inventory/scan");
      if (!res.ok) throw new Error(`Scan falló con status ${res.status}`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Scan falló");
      const allCats = json.data.categories as InventoryCategoryLite[];
      // Solo nos interesan categorías que ruteen a static-product Y tengan imágenes
      const staticCats = allCats.filter(
        (c) => c.pipeline === "/pipelines/static-product" && c.imageCount > 0,
      );
      setBatchCategories(staticCats);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : String(err));
      setBatchCategories([]);
    }
  }, []);

  useEffect(() => {
    loadScan();
  }, [loadScan]);

  /**
   * Añade files al grid de jobs. Infiere tipo/marca del filename o de un
   * `pathHint` explícito (C2 Gap 4). Si `presetType` / `presetBrand` vienen,
   * ganan por encima de la inferencia (usado por el batch de C4 que ya conoce
   * la categoría desde el scan).
   */
  const handleFiles = useCallback(
    (
      files: File[],
      opts?: { pathHint?: (f: File) => string; presetType?: StaticProductType; presetBrand?: StaticBrand },
    ) => {
      if (files.length === 0) return;
      // Dedupe by filename + size — prevents the "duplicate cards" bug when
      // the user drops the same folder twice or hits the upload button twice.
      // Compares against existing jobs AND against duplicates in the same drop.
      const existingKeys = new Set(
        jobsRef.current.map((j) => `${j.file.name}::${j.file.size}`),
      );
      const seenInDrop = new Set<string>();
      const uniqueFiles = files.filter((f) => {
        const key = `${f.name}::${f.size}`;
        if (existingKeys.has(key) || seenInDrop.has(key)) return false;
        seenInDrop.add(key);
        return true;
      });
      const skipped = files.length - uniqueFiles.length;
      if (skipped > 0) {
        toast.warning(sp.messages.duplicatesIgnored(skipped));
      }
      if (uniqueFiles.length === 0) return;
      let ambiguousCount = 0;
      const newJobs: Job[] = uniqueFiles.map((file, i) => {
        const preview = URL.createObjectURL(file);
        previewUrlsRef.current.push(preview);

        // Gap 4: antes de usar los defaults globales, inferir tipo/marca del filename
        // o del webkitRelativePath (si viene de folder drag-drop). Previene que un
        // DORSAY.jpg del folder /desodorantes/ se procese como perfume premium Esika.
        const pathHint =
          opts?.pathHint?.(file) ??
          (file as File & { webkitRelativePath?: string }).webkitRelativePath ??
          file.name;
        const inferred = inferProductContextFromPath(pathHint);
        if (inferred.ambiguous && !opts?.presetType) ambiguousCount += 1;

        return {
          id: `job-${Date.now()}-${i}`,
          file,
          previewUrl: preview,
          productType: opts?.presetType ?? inferred.productType ?? defaultType,
          brand: opts?.presetBrand ?? inferred.brand ?? defaultBrand,
          status: "idle",
          cost: 0,
          steps: { ...INITIAL_STEPS },
        };
      });
      setJobs((prev) => [...prev, ...newJobs]);
      if (ambiguousCount > 0) {
        toast.warning(sp.messages.ambiguousNames(ambiguousCount));
      }

      // Auto-detect brand + features INMEDIATAMENTE al subir (no esperar a
      // que la usuaria pulse "Procesar"). La usuaria reportó: "auto detect
      // no funciona yo lo puse, debería auto detectar cuando hago upload".
      // Por job: subimos a /api/upload (HTTP url) → analizamos con Vision →
      // si detectamos brand del logo, cambiamos el dropdown automáticamente.
      // Hacemos esto en background para no bloquear el UI; los chips ✨
      // aparecen cuando termina (~3-5s por foto).
      newJobs.forEach((job) => {
        (async () => {
          try {
            const form = new FormData();
            form.append("file", job.file);
            const upRes = await fetch("/api/upload", { method: "POST", body: form });
            const upData = await upRes.json();
            if (!upData?.success) return;
            const httpUrl: string = upData.data.url;
            const featRes = await fetch("/api/product-features", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ imageUrl: httpUrl, category: "static-product" }),
            });
            const featData = await featRes.json();
            if (!featData?.success || !featData.data) return;
            const features = featData.data as StaticProductFeatures;
            const detectedBrand = matchBrandFromText(features.marca_legible);
            setJobs((prev) =>
              prev.map((j) => {
                if (j.id !== job.id) return j;
                const patch: Partial<Job> = { productFeatures: features };
                // Solo overrideamos brand si la usuaria todavía tiene el
                // default. Si ya cambió manualmente, respetamos su elección.
                if (detectedBrand && j.brand === defaultBrand) {
                  patch.brand = detectedBrand;
                }
                return { ...j, ...patch };
              }),
            );
          } catch (err) {
            console.warn("[static-product] eager features failed:", err);
          }
        })();
      });
    },
    [defaultType, defaultBrand],
  );

  const updateJob = (id: string, patch: Partial<Job>) => {
    setJobs((prev) => prev.map((j) => (j.id === id ? { ...j, ...patch } : j)));
  };

  const updateStep = (id: string, key: StepKey, patch: Partial<StepSnapshot>) => {
    setJobs((prev) =>
      prev.map((j) =>
        j.id === id
          ? { ...j, steps: { ...j.steps, [key]: { ...j.steps[key], ...patch } } }
          : j,
      ),
    );
  };

  /**
   * Busca en internet la foto oficial del MISMO producto. Sube la foto actual,
   * manda como pistas lo que Vision ya leyó en la etiqueta y muestra las
   * candidatas verificadas. Cuesta ~$0.20–0.65 (Claude Opus + búsquedas web).
   */
  const searchOfficialPhoto = async (job: Job) => {
    updateJob(job.id, { officialSearch: { status: "running" } });
    try {
      const form = new FormData();
      form.append("file", job.file);
      const upRes = await fetch("/api/upload", { method: "POST", body: form });
      const upData = await safeJson(upRes);
      if (!upData.success) throw new Error(upData.error || "Upload failed");
      const f = job.productFeatures;
      const res = await fetch("/api/product-image-search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(310_000),
        body: JSON.stringify({
          imageUrl: upData.data.url,
          hints: {
            brand: f?.marca_legible || (job.brand !== "other" ? BRAND_LABELS[job.brand] : null),
            productName: f?.nombre_producto ?? null,
            labelText: f?.texto_etiqueta ?? null,
            productType: PRODUCT_TYPE_LABELS[job.productType],
          },
        }),
      });
      const d = await safeJson(res);
      if (!d.success) throw new Error(d.error || sp.official.failed);
      const candidates = (d.data?.candidates ?? []) as VerifiedProductImage[];
      updateJob(job.id, {
        officialSearch: {
          status: "done",
          candidates,
          rejectedNotes: d.data?.rejectedNotes ?? [],
          pagesFound: Array.isArray(d.data?.pages) ? d.data.pages.length : 0,
          cost: d.cost ?? 0,
        },
      });
      if (candidates.length === 0) toast.info(sp.official.noneFound);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      updateJob(job.id, { officialSearch: { status: "error", error: message } });
      toast.error(message);
    }
  };

  /**
   * Reemplaza la foto fuente del trabajo por la candidata oficial elegida y
   * deja el trabajo listo para procesar de nuevo (pasos en cero).
   */
  const applyOfficialPhoto = async (job: Job, candidate: VerifiedProductImage) => {
    try {
      const res = await fetch(candidate.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const base = job.file.name.replace(/\.[^.]+$/, "");
      const file = new File([blob], `${base}-oficial.png`, { type: blob.type || "image/png" });
      const preview = URL.createObjectURL(file);
      previewUrlsRef.current.push(preview);
      updateJob(job.id, {
        file,
        previewUrl: preview,
        sourceWidth: candidate.width,
        sourceHeight: candidate.height,
        status: "idle",
        resultUrl: undefined,
        error: undefined,
        steps: { ...INITIAL_STEPS },
        sourceOrigin: { domain: candidate.domain, pageUrl: candidate.pageUrl, sourceUrl: candidate.sourceUrl },
        officialSearch: { ...job.officialSearch, status: "done", candidates: [] },
      });
      toast.success(sp.official.replaced(candidate.domain));
    } catch (err) {
      toast.error(sp.official.loadFailed(err instanceof Error ? err.message : String(err)));
    }
  };

  const removeJob = (id: string) => {
    setJobs((prev) => prev.filter((j) => j.id !== id));
  };

  /**
   * Gap 1 del audit — carga todas las imágenes de una categoría del inventario
   * (paginado 10×10 vía /api/inventory/load), las convierte en File y las
   * añade al grid. Después el usuario hace click en "Procesar todas" como
   * con upload normal. Seed compartido por marca (Gap 2) garantiza catálogo
   * cohesivo sin requerir cambios aquí.
   */
  const loadBatchFromCategory = useCallback(
    async (cat: InventoryCategoryLite) => {
      if (isRunning || batchLoadingId) return;
      if (cat.folders.length === 0) {
        toast.error(sp.messages.catNoFolders(cat.name));
        return;
      }

      setBatchLoadingId(cat.id);
      setBatchProgress({ loaded: 0, total: cat.imageCount });
      const loadedFiles: File[] = [];

      try {
        for (const folder of cat.folders) {
          const images = await loadAllFromFolder(folder, (loaded) => {
            setBatchProgress({ loaded: loadedFiles.length + loaded, total: cat.imageCount });
          });
          for (const img of images) {
            loadedFiles.push(dataUrlToFile(img.dataUrl, img.filename));
          }
        }
        if (loadedFiles.length === 0) {
          toast.info(sp.messages.noImagesFound(cat.name));
          return;
        }
        // Preset el productType desde el scan para esquivar la inferencia por filename
        // (que solo ve el nombre, no el folder — resultaría menos precisa).
        const presetType = cat.pipelineParams?.productType as StaticProductType | undefined;
        handleFiles(loadedFiles, { presetType });
        toast.success(sp.messages.photosLoadedFrom(loadedFiles.length, cat.name));
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        toast.error(sp.messages.errorLoadingCategory(cat.name, msg));
      } finally {
        setBatchLoadingId(null);
        setBatchProgress(null);
      }
    },
    [isRunning, batchLoadingId, handleFiles],
  );

  /**
   * Generate ONE of the 3 outputs (white | adaptive | vertical) using the
   * given input URL (the normalized transparent product). Composite-first:
   * for the adaptive/vertical outputs we use `mode: 'fast'` which calls
   * `generateBgFast` server-side, which does bg-remove + Flux Schnell bg +
   * Sharp composite — the original product pixels are NEVER modified by Flux.
   * For white we use `style: 'pure-white'` which goes straight to Sharp.
   */
  const generateOneOutput = async (
    inputUrl: string,
    key: StepKey,
    config: ReturnType<typeof getAdaptiveBgConfig>,
    overridePrompt?: string,
    usePhotoroom?: boolean,
  ): Promise<{ url: string; cost: number }> => {
    // Timeout del lado del cliente, para no dejar un spinner infinito si la
    // request se cuelga. Va POR ENCIMA del limite de la funcion (300s, declarado
    // en bg-generate/route.ts) mas un margen: si el cliente corta primero, se
    // pierde un resultado que el servidor si iba a devolver. Antes estaba en 90s
    // con el comentario "la ruta corta a los 60s", que ya no es cierto.
    const timeoutSignal = AbortSignal.timeout(310_000);

    if (key === "white") {
      // Blanco e-commerce SIEMPRE con Sharp puro (#FFFFFF exacto, gratis, sin
      // marca de agua). Photoroom se quitó: quedamos en que NO sirve para HD y su
      // sandbox mete marca de agua. El HD lo da el paso 1 (SUPIR), no Photoroom.
      void usePhotoroom;
      // whiteLayout (perfumes): la base apoya en y=0.87 en vez de centrar.
      const whiteBody = {
        imageUrl: inputUrl,
        mode: "fast",
        style: "pure-white",
        aspectRatio: "1:1",
        ...(config.whiteLayout ? { layout: config.whiteLayout } : {}),
      };
      const r = await fetch("/api/bg-generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: timeoutSignal,
        body: JSON.stringify(whiteBody),
      });
      const d = await safeJson(r);
      if (!d.success) throw new Error(d.error || "Falló blanco e-commerce");
      return { url: d.data.url || d.data.imageUrl, cost: d.cost ?? 0 };
    }

    // Si la categoría tiene recetas por formato (perfumes → Unistyles), cada
    // output usa SU escena + SU layout (anclaje en el piso + sombra). Si no,
    // los 3 comparten prompt + seed como antes. Siempre mode:'fast' → el
    // producto se compone pixel-perfect, nunca lo re-imagina un modelo.
    const aspectRatio = key === "vertical" ? "9:16" : key === "hero" ? "4:5" : "1:1";
    const fmt =
      key === "adaptive" || key === "hero" || key === "vertical" ? config.formats?.[key] : undefined;
    const customOverride = overridePrompt?.trim();
    // Con prompt editado a mano la escena ya no es la de la receta: se mantiene
    // anclaje + sombra, pero el hero vuelve al centro (no hay hueco para texto
    // garantizado a la izquierda).
    const layout = fmt
      ? customOverride && key === "hero"
        ? { ...fmt.layout, x: 0.5 }
        : fmt.layout
      : undefined;
    const r = await fetch("/api/bg-generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: timeoutSignal,
      body: JSON.stringify({
        imageUrl: inputUrl,
        mode: "fast",
        style: "custom",
        customPrompt: customOverride || fmt?.prompt || config.prompt,
        aspectRatio,
        seed: config.seed,
        ...(layout ? { layout } : {}),
      }),
    });
    const d = await safeJson(r);
    if (!d.success) throw new Error(d.error || `Falló generar ${key}`);
    return { url: d.data.url || d.data.imageUrl, cost: d.cost ?? 0.003 };
  };

  const runOutputStep = async (
    jobId: string,
    key: StepKey,
    inputUrl: string,
    config: ReturnType<typeof getAdaptiveBgConfig>,
    overridePrompt?: string,
    usePhotoroom?: boolean,
  ): Promise<{ url?: string; cost: number }> => {
    updateStep(jobId, key, { status: "running", error: undefined });
    try {
      const { url, cost } = await generateOneOutput(inputUrl, key, config, overridePrompt, usePhotoroom);
      updateStep(jobId, key, { status: "done", resultUrl: url, cost });
      return { url, cost };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      updateStep(jobId, key, { status: "error", error: message });
      return { cost: 0 };
    }
  };

  const processJob = async (job: Job): Promise<void> => {
    // Escena de la guía elegida a mano (P01–P06): manda en los 3 formatos.
    const sceneFor = (tone?: ProductTone) => sceneForJob(job.productType, job.sceneOverride, job.file.name, tone);
    const config = getAdaptiveBgConfig(job.productType, job.brand, undefined, sceneFor());
    let currentUrl: string;
    let totalCost = 0;

    try {
      // 1. Upload
      updateJob(job.id, { status: "uploading" });
      const form = new FormData();
      form.append("file", job.file);
      const upRes = await fetch("/api/upload", { method: "POST", body: form });
      const upData = await safeJson(upRes);
      if (!upData.success) throw new Error(upData.error || "Upload failed");
      currentUrl = upData.data.url;

      // 1b. Analyze the uploaded photo features in parallel — ~$0.001, ~3s.
      // The result is injected into the bg-generate prompts so the background
      // is built around THIS specific bottle (real shape, color, label) instead
      // of a generic brand+type template. Fire-and-forget: if it fails the
      // pipeline keeps going with the legacy template-only prompt.
      const featuresPromise = fetch("/api/product-features", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageUrl: currentUrl, category: "static-product" }),
      })
        .then((r) => r.json())
        .then((d) => (d?.success ? (d.data as StaticProductFeatures) : null))
        .catch(() => null);

      // PASO 1 — SUBIR A HD (lo PRIMERO de todo). Arreglamos la resolución de la
      // foto CRUDA antes de quitar fondo o generar nada. Si la foto entra mala,
      // TODO sale mal — por eso va de primero.
      //
      // PROVEEDOR: real-esrgan (FIEL), NO SUPIR. SUPIR reconstruye/INVENTA detalle
      // — en productos con etiqueta minúscula (fotos de 204px de la vendedora)
      // inventaba TEXTO FALSO en el envase (bug reportado: "no invente"). Real-
      // ESRGAN agranda de forma fiel: mantiene el texto REAL, solo lo escala. Es
      // menos "mágicamente nítido" pero NUNCA inventa letras falsas. scale:4 para
      // sacar el máximo de las fotos diminutas. softFail: si falla, sigue con la
      // original — nunca rompe.
      updateJob(job.id, { status: "isolating" });
      updateStep(job.id, "restore", { status: "running" });
      try {
        const hdRes = await fetch("/api/upscale", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          // noGenerativeFallback: si Real-ESRGAN se queda sin capacidad, el paso se
          // SALTA en vez de caer a Clarity, que redibuja la etiqueta.
          body: JSON.stringify({ imageUrl: currentUrl, provider: "real-esrgan", scale: 4, softFail: true, noGenerativeFallback: true }),
        });
        const hdData = await safeJson(hdRes);
        if (hdData.success && hdData.data?.url) {
          currentUrl = hdData.data.url;
          const restoreCost = hdData.cost ?? 0.1;
          totalCost += restoreCost;
          updateStep(job.id, "restore", { status: "done", resultUrl: currentUrl, cost: restoreCost });
        } else {
          updateStep(job.id, "restore", { status: "skipped", error: hdData.error });
        }
      } catch (hdErr) {
        console.warn("[static-product] PASO 1 HD/SUPIR falló, sigo con la foto original:", hdErr);
        updateStep(job.id, "restore", { status: "skipped", error: hdErr instanceof Error ? hdErr.message : String(hdErr) });
      }

      // 2. Remove background → step "isolate"
      updateJob(job.id, { status: "isolating" });
      updateStep(job.id, "isolate", { status: "running" });
      const bgRes = await fetch("/api/bg-remove", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageUrl: currentUrl, provider: "replicate" }),
      });
      const bgData = await safeJson(bgRes);
      if (!bgData.success) {
        updateStep(job.id, "isolate", { status: "error", error: bgData.error || "Falló quitar fondo" });
        throw new Error(bgData.error || "Background removal failed");
      }
      currentUrl = bgData.data.url || bgData.data.imageUrl;
      const isolateCost = bgData.cost ?? 0.01;
      totalCost += isolateCost;
      updateStep(job.id, "isolate", { status: "done", resultUrl: currentUrl, cost: isolateCost });

      // 3. Normalize canvas → step "normalize"
      updateJob(job.id, { status: "normalizing" });
      updateStep(job.id, "normalize", { status: "running" });
      const normRes = await fetch("/api/enhance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageUrl: currentUrl,
          preset: STATIC_PRODUCT_ENHANCE_NORMALIZE.preset,
          canvas: STATIC_PRODUCT_ENHANCE_NORMALIZE.canvas,
        }),
      });
      const normData = await safeJson(normRes);
      if (!normData.success) {
        console.warn("[static-product] normalize step soft-failed:", normData.error);
        updateStep(job.id, "normalize", { status: "skipped", error: normData.error });
      } else {
        currentUrl = normData.data.url || normData.data.imageUrl || currentUrl;
        updateStep(job.id, "normalize", { status: "done", resultUrl: currentUrl, cost: 0 });
      }

      // 3b. Tono del envase (sin IA, en el navegador): decide qué escena de color
      // de la guía va en cada formato (un frasco negro nunca sobre Noir Gold).
      const tone = await measureProductTone(currentUrl);
      if (tone) {
        Object.assign(config, getAdaptiveBgConfig(job.productType, job.brand, tone, sceneFor(tone)));
        updateJob(job.id, { productTone: tone });
      }

      // 4. Generate the 3 outputs in parallel from the same normalized input.
      //    All 3 share the EXACT same product pixels (composite-first).
      // Wait for productFeatures (started in step 1b) so we can inject the
      // per-photo descriptor into the prompt. Cap at 5s so the pipeline never
      // stalls on a slow Vision call.
      updateJob(job.id, { status: "generating" });
      const features = await Promise.race([
        featuresPromise,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000)),
      ]);
      if (features) {
        // Auto-detect brand from logo/text en la foto. Si Vision detecta
        // "ésika" en el frasco pero la usuaria dejó "Yanbal" como default,
        // sobreescribimos al brand correcto. Resuelve queja directa: subir
        // ésika y que aparezca como Yanbal por default es confuso.
        const detectedBrand = matchBrandFromText(features.marca_legible);
        const brandUpdate: Partial<Job> = { productFeatures: features };
        if (detectedBrand && detectedBrand !== job.brand) {
          brandUpdate.brand = detectedBrand;
          // Re-derivar config porque cambió la marca
          const newConfig = getAdaptiveBgConfig(job.productType, detectedBrand, tone ?? undefined, sceneFor(tone ?? undefined));
          // Actualizar el config local también para que el resto del flow lo vea
          Object.assign(config, newConfig);
        }
        updateJob(job.id, brandUpdate);
      }

      // Build the effective prompt:
      // 1. Si la usuaria eligió escena manual (mesa elegante, vanity, playa,
      //    manos, etc) usar ESA en vez del default por brand. Esto es el
      //    pedido directo: "tipo una mesa elegante o una persona con la
      //    colonia en la mano". El config.prompt se sustituye por el
      //    preset.prompt.
      // 2. Sumar el feature descriptor para que el frasco real se preserve.
      const manualScene = findScenePreset(job.sceneOverride);
      if (manualScene) {
        config.prompt = manualScene.prompt;
        config.label = manualScene.label;
        // La escena manual manda en los 3 formatos: sin recetas por formato.
        config.formats = undefined;
      }
      // FIX (diagnóstico Vision #1 — frasco fantasma): NO describir el producto
      // en el prompt del FONDO. El producto real se compone encima (composite-
      // first), así que describirlo contradecía el "escena VACÍA, sin frascos" de
      // los presets → Flux pintaba un frasco borroso duplicado detrás. Ahora solo
      // REFORZAMOS la escena vacía; la fidelidad del producto la garantiza el
      // composite, no el texto. (features se sigue usando para marca y video.)
      void features;
      // CORTO a propósito: el prompt total no debe superar ~400 chars o Flux
      // Schnell revienta con "Unable to extract URL" (verificado). El "escena
      // vacía" ya viene reforzado en NO_DUP del config.
      // NO nombrar "products/bottles" ni con "no" — Flux Schnell los dibuja.
      // Solo reforzar el vacío abstracto en positivo.
      const featureSuffix = ". Pure empty abstract backdrop, wide open negative space.";
      const enrichedConfig = { ...config, prompt: config.prompt + featureSuffix };

      // El HD ya se hizo en el PASO 1 (restore/SUPIR, antes de quitar fondo), así
      // que aquí currentUrl ya viene en alta calidad. No se re-escala.
      const sharedInput = currentUrl;
      // SECUENCIAL (no en paralelo): correr los 4 outputs a la vez saturaba
      // Replicate (429 en bg-remove + Flux al tiempo) y cada llamada se colgaba
      // hasta el FUNCTION_INVOCATION_TIMEOUT de Vercel. Uno por uno es un poco más
      // lento pero NO se cae. Este es el fix del "ni siquiera corre".
      const whiteRes = await runOutputStep(job.id, "white", sharedInput, enrichedConfig, undefined, job.usePhotoroom);
      const adaptiveRes = await runOutputStep(job.id, "adaptive", sharedInput, enrichedConfig);
      const heroRes = await runOutputStep(job.id, "hero", sharedInput, enrichedConfig);
      const verticalRes = await runOutputStep(job.id, "vertical", sharedInput, enrichedConfig);
      totalCost += whiteRes.cost + adaptiveRes.cost + heroRes.cost + verticalRes.cost;

      // Los 3 pasos opcionales (upscale, sombra, video) son INDEPENDIENTES entre
      // sí: upscale trabaja sobre adaptive, sombra sobre white, video sobre
      // adaptive. Antes corrían en SECUENCIA con await, así que la sombra y el
      // video "esperaban" a que el upscale (lento, y con OOM en joyería)
      // terminara. Ahora se lanzan EN PARALELO — ninguno bloquea a los otros.
      const optionalTasks: Array<Promise<void>> = [];

      // Optional: upscale the adaptive output (or white if adaptive failed) —
      // opt-in. Real-ESRGAN (fiel), NO Clarity: Clarity es generativo y
      // redibujaba la etiqueta ("ésika" → "6Biko", 2026-12-21). Sin caída a
      // Clarity; softFail para que un fallo de GPU no rompa el output.
      if (job.upscaleOutput) optionalTasks.push((async () => {
        const upscaleSrc = adaptiveRes.url || whiteRes.url;
        if (upscaleSrc) {
          updateStep(job.id, "upscale", { status: "running" });
          try {
            const uRes = await fetch("/api/upscale", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                imageUrl: upscaleSrc,
                provider: "real-esrgan",
                scale: 2,
                softFail: true,
                noGenerativeFallback: true,
              }),
            });
            const uData = await safeJson(uRes);
            if (uData.success && uData.data?.url) {
              const upscaleCost = uData.cost ?? 0.02;
              totalCost += upscaleCost;
              updateStep(job.id, "upscale", { status: "done", resultUrl: uData.data.url, cost: upscaleCost });
            } else {
              updateStep(job.id, "upscale", { status: "error", error: uData.error || "Falló alta resolución" });
            }
          } catch (uErr) {
            updateStep(job.id, "upscale", {
              status: "error",
              error: uErr instanceof Error ? uErr.message : String(uErr),
            });
          }
        } else {
          updateStep(job.id, "upscale", { status: "skipped", error: "Sin base para escalar (adaptive/white fallaron)." });
        }
      })());

      // Optional: contact shadow on the white e-commerce output — opt-in (free,
      // Sharp-only). Grounds the product so it doesn't look cut out and pasted.
      if (job.addShadow) optionalTasks.push((async () => {
        const shadowSrc = whiteRes.url;
        if (shadowSrc) {
          updateStep(job.id, "shadow", { status: "running" });
          try {
            const sRes = await fetch("/api/shadows", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ imageUrl: shadowSrc, type: "contact" }),
            });
            const sData = await safeJson(sRes);
            if (sData.success && sData.data?.url) {
              const shadowCost = sData.cost ?? 0;
              totalCost += shadowCost;
              updateStep(job.id, "shadow", { status: "done", resultUrl: sData.data.url, cost: shadowCost });
            } else {
              updateStep(job.id, "shadow", { status: "error", error: sData.error || "Falló sombra de contacto" });
            }
          } catch (sErr) {
            updateStep(job.id, "shadow", {
              status: "error",
              error: sErr instanceof Error ? sErr.message : String(sErr),
            });
          }
        } else {
          updateStep(job.id, "shadow", { status: "skipped", error: "Sin blanco e-commerce sobre el cual aplicar sombra." });
        }
      })());

      // Optional: video lifestyle 5s 9:16 (opt-in, costs $0.05). Solo se
      // ejecuta si la usuaria activó el toggle generateVideo en el job.
      // Toma el frame del adaptive como starting image y lo anima con
      // wan-2.2-fast según la acción elegida (spray, mist, rotación...).
      // El modelo devuelve la proporción de la imagen de partida: con el
      // adaptativo 1:1 el video salía cuadrado (medido 2026-12-28, 624×624).
      // Se parte del vertical 9:16; el adaptativo queda de respaldo.
      const videoFrame = verticalRes.url || adaptiveRes.url;
      if (job.generateVideo && videoFrame) optionalTasks.push((async () => {
        updateStep(job.id, "lifestyleVideo", { status: "running" });
        try {
          const action = LIFESTYLE_VIDEO_ACTIONS.find((a) => a.value === (job.videoAction ?? "auto")) ?? LIFESTYLE_VIDEO_ACTIONS[0];
          // FIX (video fallaba "prompt no puede superar 1000 caracteres"): NO meter
          // el descriptor largo del producto — el video anima el frame adaptativo
          // que YA tiene el producto. Prompt corto + cap de seguridad a 1000.
          // Los hints nacieron para perfumes; en cremas y demás no deben decir "fragrance bottle".
          const isPerfume = job.productType === "perfume";
          const hint = isPerfume
            ? action.promptHint
            : action.promptHint.replace(/fragrance bottle/g, "product").replace(/\b(fragrance|aromatic) /g, "");
          const videoPrompt = `${hint}. Premium ${isPerfume ? "fragrance" : "beauty"} commercial video, elegant cinematic motion, vertical 9:16 format, professional studio lighting.`.slice(0, 1000);
          const vRes = await fetch("/api/video", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              imageUrl: videoFrame,
              provider: "wan-2.2-fast",
              duration: 5,
              aspectRatio: "9:16",
              prompt: videoPrompt,
              // wan-2.2-fast DUPLICABA el producto (frasco fantasma detrás). El
              // negative_prompt es la palanca documentada para evitarlo.
              negativePrompt:
                "duplicate product, second bottle, two bottles, extra bottle, cloned product, multiple products, reflection of product, mirror copy, deformed product, warped bottle, text artifacts, watermark",
            }),
          });
          const vData = await safeJson(vRes);
          if (vData.success && vData.data?.url) {
            const videoCost = vData.cost ?? 0.05;
            totalCost += videoCost;
            updateStep(job.id, "lifestyleVideo", {
              status: "done",
              resultUrl: vData.data.url,
              cost: videoCost,
            });
          } else {
            updateStep(job.id, "lifestyleVideo", {
              status: "error",
              error: vData.error || "Falló video lifestyle",
            });
          }
        } catch (vErr) {
          updateStep(job.id, "lifestyleVideo", {
            status: "error",
            error: vErr instanceof Error ? vErr.message : String(vErr),
          });
        }
      })());

      // Correr upscale + sombra + video en paralelo (no en fila).
      await Promise.all(optionalTasks);

      // Optional Gap-6 validator on the adaptive output only (the most likely to
      // surface a "missing product" or "duplicate" issue from Flux).
      if (validateBg && adaptiveRes.url) {
        try {
          const vRes = await fetch("/api/validate-bg", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ imageUrl: adaptiveRes.url }),
          });
          const vData = await safeJson(vRes);
          if (vData.success && vData.data) {
            const v = vData.data as { productCount: number; looksLikeDuplicate: boolean; productMissing: boolean; reason: string };
            const validateCost = (vData.cost as number) ?? 0.0002;
            totalCost += validateCost;
            if (v.productMissing) {
              updateStep(job.id, "adaptive", { warning: sp.messages.productNotVisible(v.reason) });
            } else if (v.looksLikeDuplicate || v.productCount > 1) {
              updateStep(job.id, "adaptive", { warning: sp.messages.duplicateDetected(v.productCount, v.reason) });
            }
          }
        } catch (vErr) {
          console.warn("[static-product] validate-bg failed:", vErr);
        }
      }

      // Identity check: ensure the bottle in the adaptive output is the SAME
      // product as the input. Detects when the AI hallucinated a different
      // bottle. Soft-fail: only adds a warning chip, doesn't block the output.
      if (adaptiveRes.url) {
        fetch("/api/identity-check", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            inputUrl: sharedInput,
            outputUrl: adaptiveRes.url,
            category: "static-product",
          }),
        })
          .then((r) => r.json())
          .then((d) => {
            if (d?.success && d.data && !d.data.same && d.data.confidence > 0.6) {
              const changes = (d.data.changes ?? []).slice(0, 2).join("; ");
              updateStep(job.id, "adaptive", {
                warning: sp.messages.productChanged(changes || d.data.reason),
              });
            }
          })
          .catch((err) => console.warn("[static-product] identity-check failed:", err));
      }

      // The "main" thumbnail uses the adaptive 1:1 output (most visually rich).
      // If adaptive failed, fall back to white, then vertical, then the
      // normalize result, so the user always sees something useful.
      const main = adaptiveRes.url || whiteRes.url || heroRes.url || verticalRes.url || currentUrl;
      const anyOutputSucceeded = !!(whiteRes.url || adaptiveRes.url || heroRes.url || verticalRes.url);
      updateJob(job.id, {
        status: anyOutputSucceeded ? "done" : "error",
        resultUrl: main,
        cost: totalCost,
        error: anyOutputSucceeded ? undefined : sp.messages.allOutputsFailed,
      });

      // Save each successful output to the gallery so it's not lost. The
      // gallery shows them as separate entries with distinct suffixes.
      if (anyOutputSucceeded) {
        const addToGallery = useGalleryStore.getState().addImage;
        const stem = job.file.name.replace(/\.[^.]+$/, "");
        const outs: Array<[StepKey, string | undefined]> = [
          ["white", whiteRes.url],
          ["adaptive", adaptiveRes.url],
          ["hero", heroRes.url],
          ["vertical", verticalRes.url],
        ];
        for (const [key, url] of outs) {
          if (!url) continue;
          addToGallery({
            id: `static-${Date.now()}-${job.id}-${key}`,
            filename: `${stem}-${key}.jpg`,
            resultUrl: url,
            originalUrl: job.previewUrl,
            date: new Date().toISOString(),
            operations: ["bg-remove", "enhance", "bg-generate"],
            project: `static-${job.productType}-${job.brand}`,
          });
        }
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      updateJob(job.id, { status: "error", error: message });
      toast.error(sp.messages.jobError(job.file.name, message));
    }
  };

  /**
   * Re-generate ONE of the 3 outputs (or all of adaptive+vertical when called
   * from the "Cambiar fondo" modal). Uses the existing normalize result as
   * input, so we don't pay isolate+normalize again.
   */
  const reRunOutputs = async (
    jobId: string,
    keys: StepKey[],
    overridePrompt?: string,
  ) => {
    if (isRunning || reRunningJobId) return;
    const job = jobs.find((j) => j.id === jobId);
    if (!job) return;
    const inputUrl = job.steps.normalize.resultUrl || job.steps.isolate.resultUrl;
    if (!inputUrl) {
      toast.error(sp.messages.noImageAvailable);
      return;
    }
    const config = getAdaptiveBgConfig(
      job.productType,
      job.brand,
      job.productTone,
      sceneForJob(job.productType, job.sceneOverride, job.file.name, job.productTone),
    );
    // Igual que en processJob: si hay escena manual, esa escena manda.
    const manualScene = findScenePreset(job.sceneOverride);
    if (manualScene) {
      config.prompt = manualScene.prompt;
      config.label = manualScene.label;
      config.formats = undefined;
    }
    setReRunningJobId(jobId);
    updateJob(jobId, { status: "generating", error: undefined });
    try {
      const results = await Promise.all(
        keys.map((key) =>
          runOutputStep(jobId, key, inputUrl, config, overridePrompt, key === "white" ? job.usePhotoroom : undefined),
        ),
      );
      const addedCost = results.reduce((s, r) => s + r.cost, 0);
      const adaptive = job.steps.adaptive.resultUrl;
      const next = results.find((r) => r.url)?.url || adaptive || job.resultUrl;
      updateJob(jobId, {
        status: "done",
        resultUrl: next,
        cost: job.cost + addedCost,
      });
      toast.success(sp.messages.regenerated(keys.join(", ")));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      updateJob(jobId, { status: "error", error: message });
      toast.error(sp.messages.errorRerunning(message));
    } finally {
      setReRunningJobId(null);
    }
  };

  const handleProcessAll = async () => {
    if (isRunning) return;
    const pending = jobs.filter((j) => j.status === "idle" || j.status === "error");
    if (pending.length === 0) {
      toast.info(sp.messages.noPending);
      return;
    }
    setIsRunning(true);
    try {
      for (const job of pending) {
        await processJob(job);
      }
      toast.success(sp.messages.processed(pending.length));
    } finally {
      setIsRunning(false);
    }
  };

  /**
   * Transición setup → pipeline: cambia de fase y arranca el procesamiento.
   * NO cambia la lógica de procesamiento — solo envuelve handleProcessAll con
   * el salto de fase para replicar el flujo de dos pantallas de lencería.
   */
  const startPipeline = async () => {
    if (isRunning || jobs.length === 0) return;
    setPhase("pipeline");
    await handleProcessAll();
  };

  const totalCost = jobs.reduce((sum, j) => sum + j.cost, 0);
  const doneCount = jobs.filter((j) => j.status === "done").length;
  const pendingCount = jobs.filter((j) => j.status === "idle" || j.status === "error").length;
  // Estimación de costo por foto para el resumen de setup (presentación): base
  // isolate ($0.01) + adaptive/hero/vertical (3×$0.003) + opt-ins activados.
  const estimatedCost = jobs.reduce((sum, j) => {
    let c = 0.01 + 3 * 0.003; // isolate + adaptive + hero + vertical (white es gratis)
    if (j.upscaleOutput) c += 0.05;
    if (j.generateVideo) c += 0.05;
    if (validateBg) c += 0.0002;
    return sum + c;
  }, 0);

  /* ------------------------------------------------------------------ */
  /*  Render                                                              */
  /* ------------------------------------------------------------------ */

  return (
    <div className="min-h-screen bg-surface text-heading overflow-x-hidden">
      {/* Masthead — breadcrumb estilo Uwear. En pipeline, la miga izquierda
          vuelve a la fase de configuración (como lencería) en vez de a Inicio. */}
      <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-[var(--border-default)] bg-[rgba(12,12,14,0.85)] px-4 md:px-6 py-3 backdrop-blur">
        {phase === "pipeline" ? (
          <button
            onClick={() => { if (!isRunning) setPhase("setup"); }}
            className={cn(
              "flex items-center gap-2 text-sm font-medium transition-default",
              isRunning ? "cursor-not-allowed text-disabled" : "text-muted hover:text-[var(--accent)]",
            )}
          >
            <ChevronLeft className="h-4 w-4" />
            <span className="hidden sm:inline">{sp.phase.backToSetup}</span>
          </button>
        ) : (
          <Link href="/" className="flex items-center gap-2 text-sm font-medium text-muted transition-default hover:text-[var(--accent)]">
            <ChevronLeft className="h-4 w-4" />
            <span className="hidden sm:inline">{sp.header.home}</span>
          </Link>
        )}
        <span className="text-[var(--border-default)]">/</span>
        <div className="flex items-center gap-2 min-w-0">
          <Package className="h-4 w-4 text-[var(--accent)] shrink-0" />
          <span className="text-sm font-semibold text-heading truncate">{sp.header.name}</span>
        </div>
        <div className="ml-auto flex items-center gap-3">
          {phase === "pipeline" ? (
            <>
              {isRunning && (
                <span className="flex items-center gap-2 text-sm text-[var(--text-secondary)]">
                  <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
                  {sp.phase.processingLabel(doneCount, jobs.length)}
                </span>
              )}
              {!isRunning && doneCount > 0 && (
                <span className="text-sm font-medium text-[var(--accent)]">
                  {sp.phase.completedLabel(doneCount, jobs.length)}
                </span>
              )}
              {totalCost > 0 && (
                <span className="hidden text-xs text-[var(--text-secondary)] sm:inline">
                  ${totalCost.toFixed(3)} {sp.review.spent}
                </span>
              )}
            </>
          ) : (
            <span className="hidden rounded-full bg-[var(--accent-dim)] px-3 py-1 text-xs font-medium text-[var(--accent)] md:inline">
              {sp.header.categories}
            </span>
          )}
        </div>
      </header>

      <div className="mx-auto max-w-6xl px-4 md:px-6 py-6 md:py-8">
        {phase === "setup" && (
          <div className="mb-6 md:mb-8">
            <h1 className="text-2xl md:text-3xl font-bold text-heading">{t.pages.staticProduct.title}</h1>
            <p className="mt-1 text-sm text-body leading-relaxed">
              {t.pages.staticProduct.subtitle}
            </p>
          </div>
        )}

        {/* SETUP: batch + defaults + upload. Se ocultan en la fase pipeline
            para que la pantalla de resultados quede limpia (flujo Uwear). */}
        {phase === "setup" && (
        <>
        {/* Gap 1 — Batch desde inventario local */}
        <section className="mb-6 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.03] p-5">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold uppercase tracking-wider text-emerald-300">
                <FolderOpen className="mr-2 inline h-4 w-4" />
                {sp.batch.heading}
              </h2>
              <p className="mt-1 text-xs text-gray-400">
                {sp.batch.hintPre}<code className="rounded bg-black/40 px-1">docs/inventory-final/images/</code>{sp.batch.hintPost}
              </p>
            </div>
            <button
              onClick={loadScan}
              disabled={batchLoadingId !== null}
              className="flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.03] px-2 py-1 text-xs text-gray-400 hover:border-white/20 hover:text-white disabled:opacity-50"
              title={sp.batch.refreshTitle}
            >
              <RefreshCw className="h-3 w-3" />
              {sp.batch.refresh}
            </button>
          </div>

          {scanError && (
            <div className="mb-2 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {sp.batch.errorLoading(scanError)}
            </div>
          )}

          {batchCategories === null ? (
            <div className="flex items-center gap-2 text-xs text-gray-500">
              <Loader2 className="h-3 w-3 animate-spin" /> {sp.batch.scanning}
            </div>
          ) : batchCategories.length === 0 ? (
            <p className="text-xs text-gray-500">
              {sp.batch.emptyPre}<code className="rounded bg-black/40 px-1">docs/inventory-final/images/</code>{sp.batch.emptyPost}
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {batchCategories.map((cat) => {
                const isLoading = batchLoadingId === cat.id;
                const pt = cat.pipelineParams?.productType ?? "other";
                return (
                  <button
                    key={cat.id}
                    onClick={() => loadBatchFromCategory(cat)}
                    disabled={batchLoadingId !== null || isRunning}
                    className={cn(
                      "group relative flex flex-col items-start gap-1 rounded-lg border bg-black/30 px-3 py-2.5 text-left transition",
                      isLoading
                        ? "border-amber-500/40 bg-amber-500/10"
                        : "border-white/10 hover:border-emerald-500/40 hover:bg-emerald-500/5 disabled:opacity-40 disabled:hover:border-white/10 disabled:hover:bg-black/30",
                    )}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold text-gray-200">{cat.name}</span>
                      {isLoading ? (
                        <Loader2 className="h-3.5 w-3.5 flex-shrink-0 animate-spin text-amber-300" />
                      ) : (
                        <Package className="h-3.5 w-3.5 flex-shrink-0 text-gray-500 group-hover:text-emerald-400" />
                      )}
                    </div>
                    <div className="flex items-center gap-2 text-[10px] text-gray-500">
                      <span className="rounded bg-white/5 px-1.5 py-0.5 font-mono">{pt}</span>
                      <span>{sp.batch.photos(cat.imageCount)}</span>
                    </div>
                    {isLoading && batchProgress && (
                      <div className="mt-1 w-full">
                        <div className="h-1 w-full overflow-hidden rounded-full bg-black/40">
                          <div
                            className="h-full bg-amber-400 transition-all"
                            style={{
                              width: `${batchProgress.total > 0 ? Math.round((batchProgress.loaded / batchProgress.total) * 100) : 0}%`,
                            }}
                          />
                        </div>
                        <p className="mt-0.5 text-[9px] text-amber-300">
                          {sp.batch.loading(batchProgress.loaded, batchProgress.total)}
                        </p>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Defaults + upload */}
        <section className="mb-6 rounded-xl border border-white/8 bg-white/[0.02] p-5">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-gray-400">
            {sp.upload.heading} <span className="font-normal normal-case text-gray-500">{sp.upload.headingHint}</span>
          </h2>

          <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs text-gray-400">{sp.upload.defaultType}</label>
              <select
                value={defaultType}
                onChange={(e) => setDefaultType(e.target.value as StaticProductType)}
                className="w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-white"
              >
                {Object.entries(PRODUCT_TYPE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-gray-400">{sp.upload.defaultBrand}</label>
              <select
                value={defaultBrand}
                onChange={(e) => setDefaultBrand(e.target.value as StaticBrand)}
                className="w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-white"
              >
                {Object.entries(BRAND_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </div>
          </div>

          <UploadZone onFiles={handleFiles} />
        </section>
        </>
        )}

        {/* Jobs list — en setup muestra la config editable por foto (los jobs
            están idle, así que el timeline queda oculto); en pipeline muestra el
            timeline de pasos + las tarjetas de output con antes/después. */}
        {jobs.length > 0 && (
          <section className="mb-6 rounded-xl border border-white/8 bg-white/[0.02] p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-gray-400">
                {phase === "setup" ? sp.phase.configHeading : sp.phase.resultsHeading}
                {phase === "setup" && (
                  <span className="ml-2 font-normal normal-case text-gray-500">{sp.phase.configHint}</span>
                )}
              </h2>
              <div className="flex items-center gap-3 text-xs text-gray-400">
                <span>${totalCost.toFixed(3)} {sp.review.spent}</span>
                <span>{doneCount}/{jobs.length} {sp.review.done}</span>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3">
              {jobs.map((job) => {
                const cfg = getAdaptiveBgConfig(
                  job.productType,
                  job.brand,
                  job.productTone,
                  sceneForJob(job.productType, job.sceneOverride, job.file.name, job.productTone),
                );
                return (
                  <div
                    key={job.id}
                    className="rounded-lg border border-white/8 bg-black/30 p-3"
                  ><div className="flex gap-3">
                    {/* Preview */}
                    <div className="relative h-24 w-24 flex-shrink-0 overflow-hidden rounded border border-white/10 bg-black">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={job.resultUrl ?? job.previewUrl}
                        alt={job.file.name}
                        className="h-full w-full object-contain"
                      />
                      {job.status === "done" && job.resultUrl && (
                        <a
                          href={job.resultUrl}
                          download={`${job.file.name.replace(/\.[^.]+$/, "")}-static.jpg`}
                          className="absolute bottom-1 right-1 rounded bg-black/70 p-1 text-white transition hover:bg-black"
                          title={sp.job.downloadResult}
                        >
                          <Download className="h-3 w-3" />
                        </a>
                      )}
                    </div>

                    {/* Metadata */}
                    <div className="flex flex-1 flex-col gap-2">
                      <div className="flex items-start justify-between gap-2">
                        <p className="truncate text-sm font-medium text-gray-200" title={job.file.name}>
                          {job.file.name}
                        </p>
                        <div className="flex items-center gap-1">
                          {(() => {
                            const doneOutputs = OUTPUT_STEPS.filter((k) => job.steps[k].status === "done" && job.steps[k].resultUrl);
                            if (doneOutputs.length === 0) return null;
                            return (
                              <button
                                type="button"
                                disabled={zippingJobId === job.id}
                                onClick={async () => {
                                  setZippingJobId(job.id);
                                  try {
                                    const zip = new JSZip();
                                    const baseName = job.file.name.replace(/\.[^.]+$/, "");
                                    let added = 0;
                                    for (const k of doneOutputs) {
                                      const url = job.steps[k].resultUrl!;
                                      try {
                                        const res = await fetch(url);
                                        if (!res.ok) continue;
                                        const blob = await res.blob();
                                        zip.file(`${baseName}-${k}.jpg`, blob);
                                        added++;
                                      } catch { /* skip individual failure */ }
                                    }
                                    if (added === 0) {
                                      toast.error(sp.messages.noneDownloaded);
                                      return;
                                    }
                                    const zipBlob = await zip.generateAsync({ type: "blob" });
                                    saveAs(zipBlob, `${baseName}-versiones.zip`);
                                    toast.success(sp.messages.zipReady(added));
                                  } catch (err) {
                                    toast.error(err instanceof Error ? err.message : sp.messages.zipError);
                                  } finally {
                                    setZippingJobId(null);
                                  }
                                }}
                                className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-1 text-[10px] font-medium text-emerald-300 transition hover:bg-emerald-500/25 disabled:opacity-50"
                                title={sp.job.downloadNOfNTitle(doneOutputs.length, OUTPUT_STEPS.length)}
                              >
                                {zippingJobId === job.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Download className="h-3 w-3" />
                                )}
                                {doneOutputs.length === OUTPUT_STEPS.length
                                  ? sp.job.downloadAllN(OUTPUT_STEPS.length)
                                  : sp.job.downloadNOfN(doneOutputs.length, OUTPUT_STEPS.length)}
                              </button>
                            );
                          })()}
                          <button
                            onClick={() => removeJob(job.id)}
                            disabled={isRunning}
                            className="text-gray-500 hover:text-red-400 disabled:opacity-30"
                            title={sp.job.remove}
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <label className="flex flex-col gap-1">
                        <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-gray-500">{sp.job.typeLabel}</span>
                        <select
                          value={job.productType}
                          onChange={(e) => updateJob(job.id, { productType: e.target.value as StaticProductType })}
                          disabled={isRunning || job.status !== "idle"}
                          className="rounded-md border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-xs text-white disabled:opacity-50"
                        >
                          {Object.entries(PRODUCT_TYPE_LABELS).map(([k, v]) => (
                            <option key={k} value={k}>{v}</option>
                          ))}
                        </select>
                        </label>
                        <label className="flex flex-col gap-1">
                        <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-gray-500">{sp.job.brandLabel}</span>
                        <select
                          value={job.brand}
                          onChange={(e) => updateJob(job.id, { brand: e.target.value as StaticBrand })}
                          disabled={isRunning || job.status !== "idle"}
                          className="rounded-md border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-xs text-white disabled:opacity-50"
                        >
                          {Object.entries(BRAND_LABELS).map(([k, v]) => (
                            <option key={k} value={k}>{v}</option>
                          ))}
                        </select>
                        </label>
                      </div>

                      {/* Foto oficial: busca en internet la misma foto en alta
                          resolución (la de la vendedora suele ser diminuta y
                          ningún upscaler recupera letras que no existen). */}
                      <div className="rounded-lg border border-white/10 bg-white/[0.02] p-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.12em] text-gray-400">
                              <Search className="h-3 w-3" strokeWidth={1.75} />
                              {sp.official.title}
                            </p>
                            <p className="text-[10px] text-gray-500">
                              {job.sourceOrigin
                                ? sp.official.usingFrom(job.sourceOrigin.domain)
                                : sp.official.hint}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => searchOfficialPhoto(job)}
                            disabled={isRunning || job.officialSearch?.status === "running" || (job.status !== "idle" && job.status !== "done" && job.status !== "error")}
                            className="inline-flex flex-shrink-0 items-center gap-1.5 rounded border border-[var(--border-default)] px-2 py-1 text-[11px] text-[var(--text-secondary)] transition hover:border-[var(--accent)]/40 hover:text-[var(--accent-light)] disabled:opacity-40"
                            title={sp.official.buttonTitle}
                          >
                            {job.officialSearch?.status === "running" ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Search className="h-3 w-3" />
                            )}
                            {job.officialSearch?.status === "running" ? sp.official.searching : sp.official.button}
                          </button>
                        </div>
                        {job.officialSearch?.status === "error" && (
                          <p className="mt-1 text-[10px] text-red-400">{job.officialSearch.error}</p>
                        )}
                        {job.officialSearch?.status === "done" && (job.officialSearch.candidates?.length ?? 0) === 0 && (
                          <div className="mt-2 space-y-1 text-[11px] leading-snug text-gray-400">
                            <p>{sp.official.noneSummary(job.officialSearch.pagesFound ?? 0, job.officialSearch.rejectedNotes?.length ?? 0)}</p>
                            {(job.officialSearch.rejectedNotes ?? []).map((r, i) => (
                              <p key={i} className="text-gray-500">
                                <span className="text-gray-300">{r.domain}:</span> {r.note}
                              </p>
                            ))}
                          </div>
                        )}
                        {job.officialSearch?.candidates && job.officialSearch.candidates.length > 0 && (
                          <div className="mt-2 grid grid-cols-3 gap-2">
                            {job.officialSearch.candidates.map((c) => (
                              <div key={c.url} className="rounded border border-white/10 bg-black/30 p-1">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={c.url} alt={c.domain} className="aspect-square w-full rounded bg-white object-contain" />
                                <p className="mt-1 truncate text-[10px] text-gray-300" title={c.pageUrl ?? c.sourceUrl}>
                                  {c.domain}
                                </p>
                                <p className="text-[10px] text-gray-500">
                                  {c.width}×{c.height} · {c.confidence === "high" ? sp.official.confHigh : sp.official.confMedium}
                                </p>
                                <p className="line-clamp-2 text-[10px] text-gray-500" title={c.note}>{c.note}</p>
                                <button
                                  type="button"
                                  onClick={() => applyOfficialPhoto(job, c)}
                                  disabled={isRunning}
                                  className="mt-1 w-full rounded bg-[var(--accent)]/80 px-1 py-0.5 text-[10px] font-medium text-white hover:bg-[var(--accent)] disabled:opacity-40"
                                >
                                  {sp.official.use}
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Escena del fondo. Todas las categorías: tarjetas con la paleta de
                          cada escena de la guía (se elige viendo el color, no
                          leyendo un código). Otras escenas ambientadas quedan en
                          un selector secundario. */}
                      {(() => {
                        const locked = (isRunning || (job.status !== "idle" && job.status !== "done" && job.status !== "error"));
                        const general = (["lujo", "natural", "lifestyle", "romantico", "editorial", "studio"] as SceneCategory[])
                          .map((cat) => ({ cat, presets: getScenePresetsForType(job.productType).filter((p) => p.category === cat) }))
                          .filter((g) => g.presets.length > 0);
                        const guideIds = GUIDE_SCENE_IDS_BY_TYPE[job.productType];
                        const autoPlan = STILL_LIFE_BY_TONE.mid;
                        const selected = job.sceneOverride ?? null;
                        const selectedGuide = guideSceneFor(job.productType, selected);
                        const rec = recommendShoot(job.file.name, job.productTone);
                        const tile = (active: boolean) =>
                          cn(
                            "group flex flex-col gap-1.5 rounded-lg border p-2 text-left transition disabled:cursor-not-allowed disabled:opacity-50",
                            active
                              ? "border-[var(--accent)] bg-[var(--accent)]/[0.06]"
                              : "border-white/10 bg-white/[0.02] hover:border-white/25",
                          );
                        return (
                          <div className="space-y-2">
                            <p className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.12em] text-gray-400">
                              <Palette className="h-3 w-3" strokeWidth={1.75} />
                              {sp.job.sceneLabel}
                            </p>
                            <div className="rounded-lg border border-[var(--accent)]/30 bg-[var(--accent)]/[0.05] p-2.5">
                              <p className="text-[11px] font-medium text-gray-100">{sp.job.recTitle}</p>
                              <ul className="mt-1 space-y-0.5 text-[11px] leading-snug text-gray-400">
                                <li>
                                  {selectedGuide
                                    ? sp.job.recBgManual(GUIDE_SCENES[selectedGuide].name)
                                    : rec.sceneId && rec.matched
                                      ? sp.job.recBgCharacter(GUIDE_SCENES[rec.sceneId].name, rec.matched)
                                      : sp.job.recBgNeutral}
                                </li>
                                <li>{sp.job.recVideo}</li>
                                <li>{sp.job.recModel}</li>
                              </ul>
                            </div>
                            <details className="group/more" open={selected !== null}>
                              <summary className="cursor-pointer text-[11px] text-gray-400 hover:text-gray-200">{sp.job.sceneMore}</summary>
                              <div className="mt-2 space-y-2">
                            {(
                              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 xl:grid-cols-7">
                                <button
                                  type="button"
                                  disabled={locked}
                                  onClick={() => updateJob(job.id, { sceneOverride: null })}
                                  className={tile(selected === null)}
                                  title={sp.job.sceneAutoHint}
                                >
                                  <span className="flex h-6 overflow-hidden rounded">
                                    {[autoPlan.adaptive, autoPlan.hero, autoPlan.vertical].map((id) => GUIDE_SCENES[id].palette[0]).map((hex, i) => (
                                      <span key={`${hex}-${i}`} className="flex-1" style={{ backgroundColor: hex }} />
                                    ))}
                                  </span>
                                  <span className="text-[11px] font-medium text-gray-100">{sp.job.sceneAuto}</span>
                                  <span className="text-[10px] leading-tight text-gray-500">{sp.job.sceneAutoHint}</span>
                                </button>
                                {guideIds.map((id) => {
                                  const scene = GUIDE_SCENES[id];
                                  return (
                                    <button
                                      key={id}
                                      type="button"
                                      disabled={locked}
                                      onClick={() => updateJob(job.id, { sceneOverride: id })}
                                      className={tile(selected === id)}
                                      title={scene.bestFor}
                                    >
                                      <span className="flex h-6 overflow-hidden rounded border border-white/10">
                                        {scene.palette.map((hex) => (
                                          <span key={hex} className="flex-1" style={{ backgroundColor: hex }} />
                                        ))}
                                      </span>
                                      <span className="text-[11px] font-medium text-gray-100">
                                        <span className="mr-1 font-mono text-[10px] text-gray-500">{id}</span>
                                        {scene.name}
                                      </span>
                                      <span className="line-clamp-2 text-[10px] leading-tight text-gray-500">{scene.bestFor}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                            <select
                              value={selected && !selectedGuide ? selected : ""}
                              onChange={(e) => updateJob(job.id, { sceneOverride: e.target.value || null })}
                              disabled={locked}
                              className="w-full rounded-md border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-xs text-white disabled:opacity-50"
                            >
                              <option value="">{sp.job.sceneOther}</option>
                              {general.map(({ cat, presets }) => (
                                <optgroup key={cat} label={SCENE_CATEGORY_LABELS[cat]}>
                                  {presets.map((p) => (
                                    <option key={p.id} value={p.id}>{p.label}</option>
                                  ))}
                                </optgroup>
                              ))}
                            </select>
                            {selected && !selectedGuide && (
                              <p className="text-[10px] leading-tight text-gray-500">{findScenePreset(selected)?.description}</p>
                            )}
                              </div>
                            </details>
                          </div>
                        );
                      })()}

                      {/* Extras opcionales: cada uno con interruptor, qué hace y
                          cuánto cuesta a la derecha (el precio decide, no debe
                          ir escondido en el título). */}
                      {(() => {
                        const locked = (isRunning || (job.status !== "idle" && job.status !== "done" && job.status !== "error"));
                        const rows: {
                          key: "video" | "upscale" | "shadow";
                          icon: LucideIcon;
                          title: string;
                          desc: string;
                          cost: string;
                          checked: boolean;
                          set: (v: boolean) => void;
                        }[] = [
                          { key: "video", icon: Clapperboard, title: sp.job.videoToggle, desc: sp.job.videoDesc, cost: "+$0.05", checked: job.generateVideo ?? false, set: (v) => updateJob(job.id, { generateVideo: v }) },
                          { key: "upscale", icon: ZoomIn, title: sp.job.upscaleToggle, desc: sp.job.upscaleDesc, cost: "+$0.02", checked: job.upscaleOutput ?? false, set: (v) => updateJob(job.id, { upscaleOutput: v }) },
                          { key: "shadow", icon: Layers, title: sp.job.shadowToggle, desc: sp.job.shadowDesc, cost: sp.job.free, checked: job.addShadow ?? false, set: (v) => updateJob(job.id, { addShadow: v }) },
                        ];
                        return (
                          <div className="space-y-2">
                            <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-gray-400">{sp.job.extrasLabel}</p>
                            <div className="divide-y divide-white/[0.06] rounded-lg border border-white/10 bg-white/[0.02]">
                              {rows.map((r) => (
                                <div key={r.key} className="px-3 py-2.5">
                                  <div className="flex items-start gap-3">
                                    <r.icon className={cn("mt-0.5 h-4 w-4 flex-shrink-0", r.checked ? "text-[var(--accent)]" : "text-gray-500")} strokeWidth={1.5} />
                                    <div className="min-w-0 flex-1">
                                      <p className="text-xs font-medium text-gray-100">{r.title}</p>
                                      <p className="mt-0.5 text-[11px] leading-snug text-gray-500">{r.desc}</p>
                                    </div>
                                    <span className="mt-0.5 flex-shrink-0 font-mono text-[11px] text-gray-400">{r.cost}</span>
                                    <Switch checked={r.checked} onCheckedChange={r.set} disabled={locked} />
                                  </div>
                                  {r.key === "video" && r.checked && (
                                    <label className="mt-2 flex items-center gap-2 pl-7">
                                      <span className="flex-shrink-0 text-[10px] uppercase tracking-[0.12em] text-gray-500">{sp.job.videoAction}</span>
                                      <select
                                        value={job.videoAction ?? "auto"}
                                        onChange={(e) => updateJob(job.id, { videoAction: e.target.value as LifestyleVideoAction })}
                                        disabled={locked}
                                        className="w-full rounded-md border border-white/10 bg-white/[0.04] px-2 py-1 text-xs text-white disabled:opacity-50"
                                      >
                                        {LIFESTYLE_VIDEO_ACTIONS.map((a) => (
                                          <option key={a.value} value={a.value}>{sp.job.videoActions[a.value]}</option>
                                        ))}
                                      </select>
                                    </label>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        );
                      })()}

                      {/* Lo que Vision detectó: demuestra que el pipeline usa ESTE
                          frasco, no una plantilla genérica. */}
                      {job.productFeatures && (
                        <div className="space-y-1.5">
                          <p className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.12em] text-gray-400">
                            <Eye className="h-3 w-3" strokeWidth={1.75} />
                            {sp.job.featuresTitle}
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {[
                              `${job.productFeatures.tipo_envase} ${job.productFeatures.forma}`,
                              job.productFeatures.material_aparente,
                              job.productFeatures.color_envase,
                              job.productFeatures.tapa ? sp.job.cap(job.productFeatures.tapa) : null,
                            ]
                              .filter(Boolean)
                              .map((t) => (
                                <span key={t as string} className="rounded-full border border-white/10 px-2 py-0.5 text-[11px] text-gray-300">
                                  {t}
                                </span>
                              ))}
                            {job.productFeatures.marca_legible && (
                              <span className="rounded-full border border-[var(--accent)]/40 px-2 py-0.5 text-[11px] text-[var(--accent)]">
                                {job.productFeatures.marca_legible}
                              </span>
                            )}
                          </div>
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="flex items-center gap-1 truncate text-[11px] text-[var(--accent)]"
                          title={cfg.prompt}
                        >
                          <Wand2 className="h-3 w-3" />
                          {cfg.label}
                        </span>
                        <StatusPill status={job.status} />
                      </div>

                      {job.error && (
                        <p className="text-[11px] text-red-400" title={job.error}>
                          {job.error.length > 80 ? job.error.slice(0, 80) + "..." : job.error}
                        </p>
                      )}
                    </div>
                    </div>

                    {/* Step timeline — split into 2 prep steps (compact) + 3 outputs (big) */}
                    {job.status !== "idle" && (
                      <div className="mt-3 space-y-3">
                        {/* Prep — compact thumbnails. restore = PASO 1 (HD). */}
                        <div className="grid grid-cols-3 gap-1.5">
                          {(["restore", "isolate", "normalize"] as StepKey[]).map((key) => {
                            const step = job.steps[key];
                            const meta = STEP_META[key];
                            const spMeta = sp.steps.items[key];
                            // Mismo mapa de estado→color que lencería (StepCard):
                            // dorado de marca en vez de verde/ámbar/rojo crudos.
                            const activeClass =
                              step.status === "running" ? "border-[var(--accent)]/35 bg-gradient-to-b from-[var(--accent-glow)] to-transparent lz-glow" :
                              step.status === "done" ? "border-[var(--border-accent)] bg-[var(--accent)]/[0.02]" :
                              step.status === "error" ? "border-[var(--error)]/30 bg-[var(--error-dim)]" :
                              step.status === "skipped" ? "border-white/5 bg-white/[0.01] opacity-60" :
                              "border-[var(--border-subtle)] bg-[var(--bg-surface)]";
                            return (
                              <div
                                key={key}
                                className={cn("lz-rise flex items-center gap-2 rounded-xl border p-2 text-[11px] transition-all duration-300", activeClass)}
                                title={step.error ?? spMeta.description}
                              >
                                <meta.icon className="h-4 w-4 flex-shrink-0 text-[var(--text-secondary)]" strokeWidth={1.5} />
                                {step.resultUrl ? (
                                  <button
                                    type="button"
                                    onClick={() => setLightbox({ url: step.resultUrl!, label: spMeta.label })}
                                    className="relative h-12 w-12 flex-shrink-0 overflow-hidden rounded bg-black hover:ring-2 hover:ring-violet-400/60"
                                    title={sp.job.zoomSmall}
                                  >
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img src={step.resultUrl} alt={spMeta.label} className="h-full w-full object-contain" />
                                  </button>
                                ) : (
                                  <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded bg-black/40 text-gray-600">
                                    {step.status === "running" ? <Loader2 className="h-3 w-3 animate-spin" /> : "—"}
                                  </div>
                                )}
                                <div className="flex flex-1 flex-col text-[10px]">
                                  <span className="truncate font-medium text-gray-200">{spMeta.label}</span>
                                  <span className="text-gray-400">
                                    {step.status === "done" && <><CheckCircle2 className="inline h-2.5 w-2.5 text-emerald-400" /> {step.cost > 0 && <span className="font-mono text-[var(--accent)]">${step.cost.toFixed(3)}</span>}</>}
                                    {step.status === "error" && <span className="text-red-400"><AlertCircle className="inline h-2.5 w-2.5" /> {sp.steps.failedLower}</span>}
                                    {step.status === "skipped" && sp.steps.skipped}
                                    {step.status === "running" && sp.steps.processingLower}
                                    {step.status === "idle" && spMeta.costHint}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {/* Outputs — el set completo a la vista (2 columnas en pantallas anchas) */}
                        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                          {outputStepsFor(job).map((key) => {
                            const step = job.steps[key];
                            const meta = STEP_META[key];
                            const spMeta = sp.steps.items[key];
                            const isVideo = key === "lifestyleVideo";
                            // Mismo mapa de estado→color que lencería (StepCard):
                            // dorado de marca en vez de verde/ámbar/rojo crudos.
                            const activeClass =
                              step.status === "running" ? "border-[var(--accent)]/35 bg-gradient-to-b from-[var(--accent-glow)] to-transparent lz-glow" :
                              step.status === "done" ? "border-[var(--border-accent)] bg-[var(--accent)]/[0.02]" :
                              step.status === "error" ? "border-[var(--error)]/30 bg-[var(--error-dim)]" :
                              step.status === "skipped" ? "border-white/5 bg-white/[0.01] opacity-60" :
                              "border-[var(--border-subtle)] bg-[var(--bg-surface)]";
                            const downloadName = `${job.file.name.replace(/\.[^.]+$/, "")}-${key}.${isVideo ? "mp4" : "jpg"}`;
                            const canRerun =
                              (job.status === "done" || job.status === "error") &&
                              !isRunning &&
                              reRunningJobId !== job.id;
                            return (
                              <div
                                key={key}
                                className={cn("lz-rise flex flex-col rounded-2xl border p-3 transition-all duration-300", activeClass)}
                                title={step.error ?? spMeta.description}
                              >
                                <div className="mb-1.5 flex items-center justify-between gap-1 text-[11px]">
                                  <span className="flex items-center gap-1 truncate font-semibold text-gray-100">
                                    <meta.icon className="h-4 w-4 flex-shrink-0 text-[var(--accent)]" strokeWidth={1.5} />
                                    {spMeta.label}
                                    {spMeta.what && (
                                      <details className="relative ml-1">
                                        <summary
                                          className="flex cursor-pointer list-none items-center rounded p-0.5 text-gray-500 hover:bg-white/10 hover:text-gray-200"
                                          title={sp.steps.infoTitle}
                                        >
                                          <Info className="h-3 w-3" />
                                        </summary>
                                        <div className="absolute left-0 top-5 z-10 w-64 rounded-lg border border-white/10 bg-zinc-900 p-2.5 shadow-xl">
                                          <p className="mb-1 text-[10px] leading-tight text-gray-200">{spMeta.what}</p>
                                          {spMeta.provider && (
                                            <p className="mt-1.5 text-[9px] text-gray-400">
                                              <span className="font-semibold text-[var(--accent)]">{sp.steps.providerLabel}</span> {spMeta.provider}
                                            </p>
                                          )}
                                          {spMeta.duration && (
                                            <p className="text-[9px] text-gray-400">
                                              <span className="font-semibold text-[var(--accent)]">{sp.steps.durationLabel}</span> {spMeta.duration}
                                            </p>
                                          )}
                                          {spMeta.tips && spMeta.tips.length > 0 && (
                                            <div className="mt-1.5 border-t border-white/10 pt-1.5">
                                              <p className="text-[9px] font-semibold text-amber-300">{sp.steps.tipsLabel}</p>
                                              <ul className="mt-0.5 list-disc pl-3 text-[9px] text-gray-300">
                                                {spMeta.tips.map((t, i) => (
                                                  <li key={i} className="leading-tight">{t}</li>
                                                ))}
                                              </ul>
                                            </div>
                                          )}
                                        </div>
                                      </details>
                                    )}
                                  </span>
                                  <span className="flex items-center gap-1.5">
                                    {(() => {
                                      const prov = step.status === "done" ? outputProvider(job, key) : null;
                                      if (!prov) return null;
                                      return (
                                        <span
                                          className={cn(
                                            "rounded border px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider",
                                            prov.faithful
                                              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                                              : "border-[var(--accent)]/30 bg-[var(--accent-dim)] text-[var(--accent)]",
                                          )}
                                          title={`${sp.steps.ranWith} ${prov.label}`}
                                        >
                                          {prov.label}
                                        </span>
                                      );
                                    })()}
                                    <span
                                      className={cn(
                                        "font-mono text-[10px]",
                                        step.status === "error" ? "text-red-400" : "text-[var(--accent)]",
                                      )}
                                    >
                                      {step.status === "error"
                                        ? sp.steps.failedCap
                                        : step.status === "done" && step.cost > 0
                                          ? `$${step.cost.toFixed(3)}`
                                          : spMeta.costHint}
                                    </span>
                                  </span>
                                </div>

                                {step.resultUrl ? (
                                  isVideo ? (
                                    <video
                                      src={step.resultUrl}
                                      className="h-72 w-full rounded bg-black object-contain"
                                      controls
                                      loop
                                      muted
                                      playsInline
                                    />
                                  ) : (
                                  // Un solo panel: el RESULTADO manda. El original queda como
                                  // miniatura de referencia (abajo a la izquierda). Antes eran dos
                                  // paneles iguales con encuadres distintos y se veía desalineado
                                  // (queja 2026-12-21: "no es intuitivo ni apetecible").
                                  <button
                                    type="button"
                                    onClick={() => setLightbox({ url: step.resultUrl!, before: job.previewUrl, label: `${job.file.name} — ${spMeta.label}` })}
                                    className="group/img relative block h-80 w-full overflow-hidden rounded-lg bg-[#141416] ring-1 ring-white/10 transition hover:ring-[var(--accent)]"
                                    title={sp.steps.zoomBig}
                                  >
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img src={step.resultUrl} alt={spMeta.label} className="h-full w-full object-contain transition duration-300 group-hover/img:scale-[1.02]" />
                                    {job.previewUrl && (
                                      <span className="absolute bottom-2 left-2 z-10 flex flex-col items-center gap-0.5 rounded-md bg-black/60 p-1 backdrop-blur-sm" title={sp.lightbox.original}>
                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                        <img src={job.previewUrl} alt={sp.lightbox.original} className="h-12 w-12 rounded bg-white object-contain" />
                                        <span className="text-[8px] font-semibold uppercase tracking-wider text-gray-300">{sp.lightbox.original}</span>
                                      </span>
                                    )}
                                    <span className="absolute inset-x-0 bottom-0 z-[5] flex h-9 items-center justify-end gap-1.5 bg-gradient-to-t from-black/80 to-transparent px-3 text-[10px] font-semibold text-white opacity-0 transition group-hover/img:opacity-100">
                                      <Maximize2 className="h-3.5 w-3.5 text-[var(--accent)]" /> {sp.steps.zoomBig}
                                    </span>
                                    {step.warning && (
                                      <span className="absolute left-1/2 top-2 z-10 -translate-x-1/2 rounded bg-amber-500/90 px-1.5 py-0.5 text-[10px] font-semibold text-black shadow" title={step.warning}>
                                        {sp.steps.reviewBadge}
                                      </span>
                                    )}
                                  </button>
                                  )
                                ) : (
                                  <div className="flex h-72 w-full flex-col items-center justify-center gap-1.5 rounded bg-black/40 px-2 text-gray-600">
                                    {step.status === "running" ? (
                                      <>
                                        <Loader2 className="h-6 w-6 animate-spin text-amber-300" />
                                        <span className="text-[10px] text-amber-300">{sp.steps.generating}</span>
                                      </>
                                    ) : step.status === "error" ? (
                                      <>
                                        <AlertCircle className="h-6 w-6 flex-shrink-0 text-red-400" />
                                        <span className="line-clamp-3 text-center text-[10px] leading-tight text-red-300" title={step.error}>
                                          {step.error || sp.steps.unknownError}
                                        </span>
                                      </>
                                    ) : (
                                      <span className="text-xs">{sp.steps.waiting}</span>
                                    )}
                                  </div>
                                )}

                                <p className="mt-1.5 line-clamp-2 text-[10px] text-gray-500">{spMeta.description}</p>

                                {/* Per-output controls */}
                                <div className="mt-2 flex items-center justify-end gap-1">
                                  {step.resultUrl && (
                                    <a
                                      href={step.resultUrl}
                                      download={downloadName}
                                      className="lz-lift inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-default)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] transition hover:border-[var(--accent)]/40 hover:bg-[var(--accent)]/10 hover:text-[var(--accent-light)]"
                                      title={sp.steps.downloadStep(spMeta.label)}
                                    >
                                      <Download className="h-3.5 w-3.5" />
                                      {sp.steps.download}
                                    </a>
                                  )}
                                  {canRerun && key === "adaptive" && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setBgPromptModal({
                                          job,
                                          customPrompt: getAdaptiveBgConfig(job.productType, job.brand, job.productTone).prompt,
                                        })
                                      }
                                      className="lz-lift inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-default)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] transition hover:border-[var(--accent)]/40 hover:bg-[var(--accent)]/10 hover:text-[var(--accent-light)]"
                                      title={sp.steps.changeTitle}
                                    >
                                      <Palette className="h-3.5 w-3.5" />
                                      {sp.steps.change}
                                    </button>
                                  )}
                                  {canRerun && OUTPUT_STEPS.includes(key) && (
                                    <button
                                      type="button"
                                      onClick={() => reRunOutputs(job.id, [key])}
                                      className="lz-lift inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-default)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] transition hover:border-[var(--accent)]/40 hover:bg-[var(--accent)]/10 hover:text-[var(--accent-light)]"
                                      title={sp.steps.repeatTitle}
                                    >
                                      <RotateCw className="h-3.5 w-3.5" />
                                      {sp.steps.repeat}
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* SETUP: resumen de costo + CTA primaria "Empezar" (estilo Uwear). */}
        {phase === "setup" && jobs.length > 0 && (
          <section className="rounded-xl border border-[var(--accent)]/20 bg-[var(--accent)]/[0.04] p-5">
            <h2 className="mb-4 text-sm font-semibold text-white">{sp.phase.summaryHeading}</h2>
            <div className="space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-[var(--text-secondary)]">{sp.phase.summaryImages}</span>
                <span className="font-medium text-white">{jobs.length}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-[var(--text-secondary)]">{sp.phase.summaryOutputs}</span>
                <span className="font-medium text-white">{OUTPUT_STEPS.length}</span>
              </div>
              <div className="my-3 border-t border-white/8" />
              <div className="flex justify-between">
                <span className="text-sm text-[var(--text-secondary)]">{sp.phase.estimatedCost}</span>
                <span className="text-base font-bold text-[var(--accent)]">${estimatedCost.toFixed(3)}</span>
              </div>
            </div>

            {/* Gap 6 — toggle validador de fondos (default ON, costo despreciable) */}
            <label
              className={cn(
                "mt-4 flex items-center gap-2 rounded-lg border px-3 py-2 text-xs transition cursor-pointer",
                validateBg
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
                  : "border-white/10 bg-white/[0.03] text-gray-400 hover:border-white/20",
              )}
              title={sp.actions.validateTitle}
            >
              <input
                type="checkbox"
                checked={validateBg}
                onChange={(e) => setValidateBg(e.target.checked)}
                disabled={isRunning}
                className="h-3 w-3 accent-amber-500"
              />
              <span>{sp.actions.validateLabel} <span className="text-[10px] opacity-70">{sp.actions.validateCost}</span></span>
            </label>

            <button
              onClick={startPipeline}
              disabled={jobs.length === 0 || isRunning}
              className={cn(
                "mt-5 flex w-full items-center justify-center gap-2 rounded-lg py-3 text-sm font-semibold transition-all",
                jobs.length > 0 && !isRunning
                  ? "bg-[var(--accent)] text-[var(--bg-primary)] hover:bg-[var(--accent)] active:scale-[0.98]"
                  : "cursor-not-allowed bg-white/5 text-[var(--text-secondary)]",
              )}
            >
              <Play className="h-4 w-4" />
              {sp.phase.start}
              {jobs.length > 0 && <span className="ml-1 opacity-80">{sp.phase.startPhotos(jobs.length)}</span>}
            </button>

            <button
              onClick={() => {
                jobs.forEach((j) => URL.revokeObjectURL(j.previewUrl));
                previewUrlsRef.current = [];
                setJobs([]);
              }}
              disabled={isRunning}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-4 py-2 text-sm font-medium text-gray-300 transition hover:border-white/20 hover:text-white disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4" />
              {sp.actions.clearAll}
            </button>
          </section>
        )}

        {/* PIPELINE: acciones sobre los resultados — reprocesar pendientes /
            fallidos y limpiar. La CTA principal ya se disparó al entrar. */}
        {phase === "pipeline" && jobs.length > 0 && (
          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={handleProcessAll}
              disabled={isRunning || pendingCount === 0}
              className="inline-flex items-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--bg-primary)] transition hover:bg-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isRunning ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
              {isRunning ? sp.actions.processing : sp.phase.processRemaining}
            </button>
            <button
              onClick={() => {
                jobs.forEach((j) => URL.revokeObjectURL(j.previewUrl));
                previewUrlsRef.current = [];
                setJobs([]);
                setPhase("setup");
              }}
              disabled={isRunning}
              className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-4 py-2 text-sm font-medium text-gray-300 transition hover:border-white/20 hover:text-white disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4" />
              {sp.actions.clearAll}
            </button>
          </div>
        )}
      </div>

      {/* Gap 5 — modal para cambiar el prompt del fondo y re-generar */}
      {bgPromptModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setBgPromptModal(null)}
        >
          <div
            className="w-full max-w-lg rounded-xl border border-white/10 bg-zinc-900 p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
                <Palette className="h-4 w-4 text-violet-400" />
                {sp.modal.title}
              </h3>
              <button
                onClick={() => setBgPromptModal(null)}
                className="text-gray-500 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mb-2 text-xs text-gray-400">
              {bgPromptModal.job.file.name} — {PRODUCT_TYPE_LABELS[bgPromptModal.job.productType]} / {BRAND_LABELS[bgPromptModal.job.brand]}
            </p>

            <div className="mb-2 flex flex-wrap gap-1">
              {(["perfume", "cream", "sunscreen", "deodorant", "facial", "makeup"] as StaticProductType[]).map((pt) => {
                const altConfig = getAdaptiveBgConfig(pt, bgPromptModal.job.brand);
                const isCurrent = altConfig.prompt === bgPromptModal.customPrompt;
                return (
                  <button
                    key={pt}
                    type="button"
                    onClick={() => setBgPromptModal({ ...bgPromptModal, customPrompt: altConfig.prompt })}
                    className={cn(
                      "rounded border px-2 py-1 text-[10px] transition",
                      isCurrent
                        ? "border-violet-400 bg-violet-500/20 text-violet-200"
                        : "border-white/10 bg-white/[0.03] text-gray-400 hover:border-white/20 hover:text-white",
                    )}
                    title={altConfig.prompt.slice(0, 100) + "..."}
                  >
                    {altConfig.label}
                  </button>
                );
              })}
            </div>

            <label className="mb-1 block text-xs text-gray-400">
              {sp.modal.promptLabel}
            </label>
            <textarea
              value={bgPromptModal.customPrompt}
              onChange={(e) => setBgPromptModal({ ...bgPromptModal, customPrompt: e.target.value })}
              className="mb-3 h-32 w-full rounded border border-white/10 bg-black/40 p-2 text-xs text-gray-200"
              placeholder={sp.modal.promptPlaceholder}
            />

            <div className="flex items-center justify-end gap-2">
              <button
                onClick={() => setBgPromptModal(null)}
                className="rounded border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs text-gray-300 hover:border-white/20"
              >
                {sp.modal.cancel}
              </button>
              <button
                onClick={() => {
                  const modalJob = bgPromptModal.job;
                  const prompt = bgPromptModal.customPrompt;
                  setBgPromptModal(null);
                  // Re-generate both adaptive 1:1 AND vertical 9:16 with the new
                  // prompt so the catalog square and reels formats stay coherent.
                  reRunOutputs(modalJob.id, ["adaptive", "vertical"], prompt);
                }}
                disabled={!bgPromptModal.customPrompt.trim()}
                className="inline-flex items-center gap-1.5 rounded bg-violet-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-400 disabled:opacity-50"
              >
                <RotateCw className="h-3 w-3" />
                {sp.modal.regenerate}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Lightbox — full-size preview of any thumbnail. ESC or click outside closes. */}
      {lightbox && (
        <ResultViewer
          url={lightbox.url}
          before={lightbox.before}
          label={lightbox.label}
          labels={sp.lightbox}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
}
