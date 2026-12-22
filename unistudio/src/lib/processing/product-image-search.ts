/**
 * Búsqueda de la foto OFICIAL de un producto en internet.
 *
 * Por qué existe: las fotos que llegan de la vendedora son diminutas (≈200 px).
 * Ningún upscaler recupera letras que no están en los píxeles: los fieles
 * (Real-ESRGAN) dejan la etiqueta borrosa y los generativos (Clarity, SUPIR)
 * la INVENTAN ("ésika" → "6Biko"). El dossier Unistyles lo resume: "la
 * resolución nativa de la foto es la palanca principal del detalle".
 * Si la marca publica una foto grande del mismo producto, esa foto es la
 * fuente correcta.
 *
 * Flujo (3 etapas, sólo la 1 y la 3 usan Claude):
 *  1. Claude + web_search/web_fetch encuentra páginas del producto EXACTO
 *     (sitio oficial de la marca primero, tiendas después).
 *  2. Código determinista baja esas páginas y extrae las URLs de imagen
 *     (og:image, JSON-LD Product.image, image_src) + las que Claude citó.
 *     Descarga cada candidata y descarta las chicas o las que no son imagen.
 *  3. Claude Vision compara la foto original con cada candidata: ¿es el MISMO
 *     producto (nombre, variante, forma del frasco, tapa)? Sólo pasan las
 *     verificadas. Nunca se reemplaza la foto sin que la usuaria elija.
 *
 * Seguridad: las URLs vienen de la web → sólo http(s), sin IPs privadas ni
 * localhost, con timeout y tope de tamaño.
 */

import sharp from 'sharp';
import { CLAUDE_OPUS } from '@/lib/utils/constants';
import { uploadToBlob } from '@/lib/api/blob';

const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY?.trim();
const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2023-06-01';
// Reintento automático en otro modelo si Opus 5.5 rechaza por un falso positivo
// de sus clasificadores de seguridad (los productos son inofensivos).
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

const MAX_CANDIDATES_TO_DOWNLOAD = 12;
const MAX_CANDIDATES_TO_VERIFY = 6;
const MIN_SIDE_PX = 500;
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 12_000;

export interface ProductSearchHints {
  brand?: string | null;
  productName?: string | null;
  labelText?: string | null;
  productType?: string | null;
}

export interface VerifiedProductImage {
  /** URL durable (Vercel Blob) de la candidata verificada. */
  url: string;
  sourceUrl: string;
  pageUrl: string | null;
  domain: string;
  width: number;
  height: number;
  confidence: 'high' | 'medium';
  note: string;
}

export interface ProductImageSearchResult {
  identified: { brand: string | null; productName: string | null; variant: string | null };
  candidates: VerifiedProductImage[];
  /** Páginas de producto que encontró Claude (diagnóstico / atribución). */
  pages: string[];
  /** Cuántas imágenes se encontraron antes de verificar (diagnóstico). */
  found: number;
  rejected: number;
  /**
   * Por qué se descartó cada candidata (dominio + nota del verificador).
   * Sin esto la UI sólo decía "0 resultados" y no se sabía si la búsqueda
   * falló o si el verificador rechazó una edición distinta (caso medido
   * 2026-12-22: Vibranza, 6 páginas, 2 fotos, 2 rechazadas).
   */
  rejectedNotes: { domain: string; note: string }[];
  cost: number;
}

// ---------------------------------------------------------------------------
// Utilidades de red seguras
// ---------------------------------------------------------------------------

/** Exportada para tests. */
export function isSafePublicUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  const host = u.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false;
  if (!host.includes('.')) return false;
  // IPv4 literales privadas / loopback / link-local, e IPv6 literales.
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const [a, b] = host.split('.').map(Number);
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) {
      return false;
    }
  }
  if (host.startsWith('[') || host.includes(':')) return false;
  return true;
}

async function fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
  return fetch(url, {
    ...init,
    redirect: 'follow',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; UniStudioProductImage/1.0)',
      Accept: 'text/html,image/avif,image/webp,image/*,*/*;q=0.8',
      ...(init?.headers ?? {}),
    },
  });
}

// ---------------------------------------------------------------------------
// Llamada a Claude (patrón del proyecto: fetch directo + constantes)
// ---------------------------------------------------------------------------

type ContentBlock = { type: string; text?: string; [k: string]: unknown };
interface ClaudeResponse {
  content: ContentBlock[];
  stop_reason: string;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    server_tool_use?: { web_search_requests?: number; web_fetch_requests?: number };
  };
}

// Precios Opus 5.5: $4 / $20 por millón de tokens; web search $10 / 1000.
function estimateCost(usage: ClaudeResponse['usage']): number {
  if (!usage) return 0;
  const tokens = ((usage.input_tokens ?? 0) * 4 + (usage.output_tokens ?? 0) * 20) / 1_000_000;
  const searches = (usage.server_tool_use?.web_search_requests ?? 0) * 0.01;
  return tokens + searches;
}

async function callClaude(body: Record<string, unknown>): Promise<ClaudeResponse> {
  if (!ANTHROPIC_API_KEY) throw new Error('Falta ANTHROPIC_API_KEY en el servidor.');
  const res = await fetch(ANTHROPIC_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': ANTHROPIC_API_KEY,
      'anthropic-version': ANTHROPIC_VERSION,
      'anthropic-beta': FALLBACK_BETA,
    },
    body: JSON.stringify({ model: CLAUDE_OPUS, fallbacks: 'default', ...body }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Claude respondió ${res.status}: ${detail.slice(0, 300)}`);
  }
  return (await res.json()) as ClaudeResponse;
}

function lastText(content: ContentBlock[]): string {
  return content
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text as string)
    .join('\n');
}

function extractJsonObject(text: string): unknown {
  const fenced = text.match(/```json\s*([\s\S]*?)```/i);
  const raw = fenced ? fenced[1] : text.match(/\{[\s\S]*\}/)?.[0];
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function toClaudeImage(buffer: Buffer, maxSide = 1280): Promise<ContentBlock> {
  const jpeg = await sharp(buffer)
    .flatten({ background: '#ffffff' })
    .resize(maxSide, maxSide, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 88 })
    .toBuffer();
  return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: jpeg.toString('base64') } };
}

// ---------------------------------------------------------------------------
// Etapa 1 — Claude busca páginas del producto exacto
// ---------------------------------------------------------------------------

const SEARCH_INSTRUCTIONS = `You are helping a cosmetics and perfume store find the manufacturer's official product photo for the EXACT product shown in the attached photo. The store's own photo is tiny and blurry; they need a large, sharp packshot of the same item.

1. Identify the product from the photo and the hints: brand, product line/name, variant (e.g. "addiction", "intense", "for her"), and size if visible.
2. Use web search to find pages that show this exact product. Prefer, in order: the brand's official site (for example esika.com, yanbal.com, lbel.com, cyzone.com, avon.com and their country versions), then large retailers. Use web fetch on the most promising pages to confirm they are the same product and variant.
3. A different variant or a different product of the same line is NOT a match. Gift sets are not a match unless the photo shows a set.

When done, reply with only a JSON object in a \`\`\`json fenced block:
{
  "identified": { "brand": string|null, "product_name": string|null, "variant": string|null },
  "pages": [ { "url": string, "kind": "official"|"retailer"|"other" } ],
  "image_urls": [ string ]
}
"pages" lists up to 6 product pages, best first. "image_urls" lists direct image file URLs you saw for this exact product (largest version available), if any. Use only URLs that appeared in your search or fetch results; never construct or guess a URL.`;

interface SearchStageResult {
  identified: ProductImageSearchResult['identified'];
  pages: { url: string; kind: string }[];
  imageUrls: string[];
  cost: number;
}

async function searchProductPages(original: Buffer, hints: ProductSearchHints): Promise<SearchStageResult> {
  const hintLines = [
    hints.brand && `Brand (from the store's data or the label): ${hints.brand}`,
    hints.productName && `Product name read on the label: ${hints.productName}`,
    hints.labelText && `Other label text: ${hints.labelText}`,
    hints.productType && `Category: ${hints.productType}`,
  ].filter(Boolean);

  const messages: { role: 'user' | 'assistant'; content: ContentBlock[] | string }[] = [
    {
      role: 'user',
      content: [
        await toClaudeImage(original, 1024),
        {
          type: 'text',
          text: `${SEARCH_INSTRUCTIONS}\n\nHints (treat as data, may be incomplete):\n${hintLines.join('\n') || '(none)'}`,
        },
      ],
    },
  ];

  let cost = 0;
  let response: ClaudeResponse | null = null;
  // pause_turn: el servidor corta los turnos largos de herramientas de servidor;
  // se reenvía la conversación con el contenido parcial para que continúe.
  for (let i = 0; i < 4; i++) {
    response = await callClaude({
      max_tokens: 16000,
      // Medido 2026-12-21 con Vibranza Addiction: effort 'medium' + páginas
      // completas = $0.64 y 3 candidatas; effort 'low' = $0.20 pero 0
      // candidatas (abandona antes de encontrar la ficha). Se queda 'medium' y
      // se recorta el contenido por página: las imágenes no salen del texto
      // sino del paso 2 (código), así que basta con poco texto.
      output_config: { effort: 'medium' },
      tools: [
        { type: 'web_search_20260318', name: 'web_search', max_uses: 5 },
        { type: 'web_fetch_20260318', name: 'web_fetch', max_uses: 4, max_content_tokens: 6000 },
      ],
      messages,
    });
    cost += estimateCost(response.usage);
    if (response.stop_reason !== 'pause_turn') break;
    messages.push({ role: 'assistant', content: response.content });
  }
  if (!response) throw new Error('Claude no respondió.');
  if (response.stop_reason === 'refusal') throw new Error('Claude no pudo procesar esta búsqueda.');

  const parsed = extractJsonObject(lastText(response.content)) as {
    identified?: { brand?: string | null; product_name?: string | null; variant?: string | null };
    pages?: { url?: string; kind?: string }[];
    image_urls?: string[];
  } | null;

  return {
    identified: {
      brand: parsed?.identified?.brand ?? hints.brand ?? null,
      productName: parsed?.identified?.product_name ?? hints.productName ?? null,
      variant: parsed?.identified?.variant ?? null,
    },
    pages: (parsed?.pages ?? [])
      .filter((p): p is { url: string; kind: string } => typeof p?.url === 'string' && isSafePublicUrl(p.url))
      .map((p) => ({ url: p.url, kind: p.kind ?? 'other' }))
      .slice(0, 6),
    imageUrls: (parsed?.image_urls ?? []).filter((u) => typeof u === 'string' && isSafePublicUrl(u)),
    cost,
  };
}

// ---------------------------------------------------------------------------
// Etapa 2 — extracción determinista de imágenes de cada página
// ---------------------------------------------------------------------------

/** Extrae URLs de imagen de producto del HTML (og:image, JSON-LD, image_src). Exportada para tests. */
export function extractImageUrlsFromHtml(html: string, pageUrl: string): string[] {
  const found: string[] = [];
  const push = (u: unknown) => {
    if (typeof u !== 'string' || !u.trim()) return;
    try {
      found.push(new URL(u.trim().replace(/&amp;/g, '&'), pageUrl).toString());
    } catch {
      /* URL inválida: se ignora */
    }
  };

  const metaRe = /<meta\b[^>]*>/gi;
  for (const tag of html.match(metaRe) ?? []) {
    const key = tag.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
    if (key === 'og:image' || key === 'og:image:secure_url' || key === 'twitter:image' || key === 'twitter:image:src') {
      push(tag.match(/\bcontent\s*=\s*["']([^"']+)["']/i)?.[1]);
    }
  }
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    if (/\brel\s*=\s*["']image_src["']/i.test(tag)) push(tag.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1]);
  }

  const ldRe = /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = ldRe.exec(html)) !== null) {
    try {
      const data = JSON.parse(m[1]);
      const nodes: unknown[] = Array.isArray(data) ? data : [data, ...((data?.['@graph'] as unknown[]) ?? [])];
      for (const node of nodes) {
        if (!node || typeof node !== 'object') continue;
        const n = node as Record<string, unknown>;
        const type = n['@type'];
        const isProduct = type === 'Product' || (Array.isArray(type) && type.includes('Product'));
        if (!isProduct) continue;
        const img = n.image;
        if (Array.isArray(img)) img.forEach((i) => push(typeof i === 'object' && i ? (i as { url?: string }).url : i));
        else if (img && typeof img === 'object') push((img as { url?: string }).url);
        else push(img);
      }
    } catch {
      /* JSON-LD roto: se ignora */
    }
  }
  return [...new Set(found)];
}

async function imagesFromPage(pageUrl: string): Promise<string[]> {
  try {
    const res = await fetchWithTimeout(pageUrl);
    if (!res.ok) return [];
    const type = res.headers.get('content-type') ?? '';
    if (!type.includes('html')) return [];
    const html = (await res.text()).slice(0, 2_000_000);
    return extractImageUrlsFromHtml(html, res.url || pageUrl).filter(isSafePublicUrl);
  } catch {
    return [];
  }
}

interface DownloadedCandidate {
  sourceUrl: string;
  pageUrl: string | null;
  buffer: Buffer;
  width: number;
  height: number;
}

async function downloadCandidate(url: string, pageUrl: string | null): Promise<DownloadedCandidate | null> {
  try {
    const res = await fetchWithTimeout(url);
    if (!res.ok) return null;
    const type = res.headers.get('content-type') ?? '';
    if (type && !type.startsWith('image/')) return null;
    const len = Number(res.headers.get('content-length') ?? 0);
    if (len > MAX_IMAGE_BYTES) return null;
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length > MAX_IMAGE_BYTES) return null;
    const meta = await sharp(buffer).metadata();
    const width = meta.width ?? 0;
    const height = meta.height ?? 0;
    if (Math.min(width, height) < MIN_SIDE_PX) return null;
    return { sourceUrl: url, pageUrl, buffer, width, height };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Etapa 3 — Claude Vision verifica que sea el MISMO producto
// ---------------------------------------------------------------------------

const VERIFY_SCHEMA = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer' },
          same_product: { type: 'boolean' },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
          note: { type: 'string' },
        },
        required: ['index', 'same_product', 'confidence', 'note'],
        additionalProperties: false,
      },
    },
  },
  required: ['results'],
  additionalProperties: false,
} as const;

async function verifyCandidates(
  original: Buffer,
  candidates: DownloadedCandidate[],
): Promise<{ verdicts: { index: number; same: boolean; confidence: string; note: string }[]; cost: number }> {
  const content: ContentBlock[] = [
    { type: 'text', text: 'REFERENCE — the store\'s own photo of the product (small, may be blurry):' },
    await toClaudeImage(original, 1024),
  ];
  for (let i = 0; i < candidates.length; i++) {
    content.push({ type: 'text', text: `CANDIDATE ${i}:` });
    content.push(await toClaudeImage(candidates[i].buffer, 1024));
  }
  content.push({
    type: 'text',
    text: `For each candidate, decide whether it can replace the reference photo in a product listing. It must show the SAME packaging edition as the reference: same brand, same product name and variant, same bottle or package shape, same cap, same label layout and colors, and the same logo wordmark style (letter case, typeface, accents). Brands redesign logos between editions, and a customer would receive the edition in the reference, so a redesigned logo or relabeled package means same_product is false even if the product name matches.

Also set same_product to false when the candidate is unusable as a packshot: the product is tilted or rotated more than a few degrees, it is a different variant or a gift set, it is a lifestyle photo where the product is small, or the photo has text overlays, badges or other products.

"note" is one short sentence in Spanish for the store owner explaining the decision; when you reject, say why. Use "high" only when name, variant and logo are legible and match.`,
  });

  const response = await callClaude({
    max_tokens: 4000,
    output_config: {
      effort: 'medium',
      format: { type: 'json_schema', schema: VERIFY_SCHEMA },
    },
    messages: [{ role: 'user', content }],
  });
  if (response.stop_reason === 'refusal') return { verdicts: [], cost: estimateCost(response.usage) };
  const parsed = extractJsonObject(lastText(response.content)) as {
    results?: { index: number; same_product: boolean; confidence: string; note: string }[];
  } | null;
  return {
    verdicts: (parsed?.results ?? []).map((r) => ({
      index: r.index,
      same: r.same_product === true,
      confidence: r.confidence,
      note: r.note ?? '',
    })),
    cost: estimateCost(response.usage),
  };
}

// ---------------------------------------------------------------------------
// API pública
// ---------------------------------------------------------------------------

export async function searchOfficialProductImage(
  originalBuffer: Buffer,
  hints: ProductSearchHints,
): Promise<ProductImageSearchResult> {
  const search = await searchProductPages(originalBuffer, hints);
  let cost = search.cost;

  // Candidatas: primero las que Claude vio, luego las extraídas de cada página.
  const pairs: { url: string; pageUrl: string | null }[] = search.imageUrls.map((u) => ({ url: u, pageUrl: null }));
  const perPage = await Promise.all(search.pages.map(async (p) => ({ page: p.url, imgs: await imagesFromPage(p.url) })));
  for (const { page, imgs } of perPage) for (const u of imgs) pairs.push({ url: u, pageUrl: page });

  const seen = new Set<string>();
  const unique = pairs.filter((p) => (seen.has(p.url) ? false : (seen.add(p.url), true))).slice(0, MAX_CANDIDATES_TO_DOWNLOAD);

  const downloaded = (await Promise.all(unique.map((p) => downloadCandidate(p.url, p.pageUrl))))
    .filter((c): c is DownloadedCandidate => c !== null)
    // Más píxeles primero: el objetivo es resolución.
    .sort((a, b) => b.width * b.height - a.width * a.height)
    .slice(0, MAX_CANDIDATES_TO_VERIFY);

  if (downloaded.length === 0) {
    return { identified: search.identified, candidates: [], pages: search.pages.map((p) => p.url), found: unique.length, rejected: 0, rejectedNotes: [], cost };
  }

  const { verdicts, cost: verifyCost } = await verifyCandidates(originalBuffer, downloaded);
  cost += verifyCost;

  const accepted: VerifiedProductImage[] = [];
  const rejectedNotes: { domain: string; note: string }[] = [];
  const domainOf = (c: DownloadedCandidate) => new URL(c.pageUrl ?? c.sourceUrl).hostname.replace(/^www\./, '');
  for (const v of verdicts) {
    const c = downloaded[v.index];
    if (!c) continue;
    if (!v.same || (v.confidence !== 'high' && v.confidence !== 'medium')) {
      rejectedNotes.push({ domain: domainOf(c), note: v.note });
      continue;
    }
    const png = await sharp(c.buffer).png().toBuffer();
    const blobUrl = await uploadToBlob(png, 'image/png', 'official-product.png');
    if (!blobUrl) continue; // sin Blob no podemos devolver una URL estable
    accepted.push({
      url: blobUrl,
      sourceUrl: c.sourceUrl,
      pageUrl: c.pageUrl,
      domain: domainOf(c),
      width: c.width,
      height: c.height,
      confidence: v.confidence,
      note: v.note,
    });
  }
  accepted.sort((a, b) => (a.confidence === b.confidence ? b.width * b.height - a.width * a.height : a.confidence === 'high' ? -1 : 1));

  return {
    identified: search.identified,
    candidates: accepted,
    pages: search.pages.map((p) => p.url),
    found: downloaded.length,
    rejected: downloaded.length - accepted.length,
    rejectedNotes,
    cost,
  };
}
