# Referencia — rutas API

> **Tipo Diátaxis:** *Reference*. Describe **qué existe**, sin enseñar ni argumentar.
> Para el porqué del diseño, ver [`../architecture.md`](../architecture.md). Para qué proveedor corre cada paso y cuánto cuesta, ver [`../providers.md`](../providers.md).
>
> **53 rutas** en `unistudio/src/app/api/`. Verificado contra el código y `vercel.json` el **2026-08-26**; timeouts corregidos el **2026-12-21**; `/api/web-banner` añadida el **2026-12-28**.
> `maxDuration` en segundos. Autoridad: override en `unistudio/vercel.json` → si no hay, `export const maxDuration` del `route.ts` → si no hay, el default de Vercel (300 s). El glob `src/app/api/**/*.ts` → 60 s se **quitó el 2026-12-21**: le ganaba a los overrides (medido: `/api/tryon` cortado a los 62 s con `FUNCTION_INVOCATION_TIMEOUT` pese a su override de 300 s).

---

## Procesamiento de imagen

| Ruta | Método | maxDuration | Qué hace |
|---|---|---:|---|
| `/api/bg-remove` | POST | 300 | Quita el fondo. Cascade de proveedores según categoría |
| `/api/bg-generate` | POST | 300 | Genera fondo nuevo. 3 modos (fast / precise / creative), 27 presets |
| `/api/enhance` | POST | 300 | Color, brillo y contraste con Sharp. 10 presets. $0 |
| `/api/shadows` | POST | 300 | Sombras drop / contact / reflection (Sharp) + AI relight |
| `/api/inpaint` | POST | 120 | Borra marcas de agua, etiquetas y manchas; cambia colores |
| `/api/outpaint` | POST | 120 | Extiende la imagen a 14 formatos de plataforma |
| `/api/upscale` | POST | 300 | Real-ESRGAN → Clarity → Aura SR |
| `/api/macro-crop` | POST | 300 | Recorte macro con Sharp, sin IA. $0 |
| `/api/web-banner` | POST | 300 | Archivo para un espacio de la web de Unistyles con Sharp, sin IA. Hoy: `slot: hero` → 1920×1080. `fill: extend` continúa el fondo a los lados, `crop` recorta. $0 |
| `/api/photo-clean` | POST | 120 | Limpia texto y ruido de la foto (Flux Kontext Pro) |
| `/api/validate-bg` | POST | 300 | Valida que el fondo generado cumpla los requisitos |

## Modelos y try-on

| Ruta | Método | maxDuration | Qué hace |
|---|---|---:|---|
| `/api/tryon` | POST | 300 | Try-on virtual. Cascade Uwear → SeedDream → Kolors |
| `/api/tryon/async` | POST, GET | 300 | Try-on por cola: POST encola, GET consulta estado |
| `/api/model-create` | POST | 300 | Genera modelo de IA (género, edad, tono de piel, pose) |
| `/api/ghost-mannequin` | POST | 300 | `model-to-ghost`, `remove-mannequin`, `flat-to-model`, `model-to-flat` |
| `/api/jewelry-tryon` | POST | 300 | Aplica joyería sobre el cuerpo. 7 sub-tipos |
| `/api/jewelry-scene` | POST | 300 | Construye la escena de lujo para el packshot de joyería |
| `/api/jewelry-prompts` | POST | 120 | Genera prompts específicos por sub-tipo de joya |
| `/api/face-swap` | POST | 120 | Sustituye la cara preservando producto, pose y luz |
| `/api/ai-models` | GET, PATCH | 300 | Registro de modelos de IA guardados |

## Uwear.ai

| Ruta | Método | maxDuration | Qué hace |
|---|---|---:|---|
| `/api/uwear-check` | GET | 300 | Verifica credenciales y saldo |
| `/api/uwear-models` | GET | 300 | Lista los avatares disponibles |
| `/api/uwear-options` | GET | 300 | Opciones de generación admitidas |
| `/api/uwear-art-directions` | GET | 300 | Direcciones de arte disponibles |
| `/api/uwear-presign` | GET | 300 | URL prefirmada para subir el producto |

## Photoroom

| Ruta | Método | maxDuration | Qué hace |
|---|---|---:|---|
| `/api/photoroom-check` | GET | 300 | Verifica credenciales, plan y cuota |
| `/api/photoroom-virtualmodel` | GET | 300 | Virtual Model. **Descartado** — ver [ADR-0008](../decisions/0008-photoroom-virtual-model-descartado.md) |

## Video y audio

| Ruta | Método | maxDuration | Qué hace |
|---|---|---:|---|
| `/api/video` | POST | 300 | Generación de video. 7 proveedores |
| `/api/video/async` | POST, GET | 300 (default) | Kling 2.6 Pro por cola: POST encola en fal, GET consulta una vez. Lo usa el Video de la Modelo de lencería desde 2026-12-22, cuando la cola de Kling superó los 300 s |
| `/api/video-enhance` | POST | 300 | Post-proceso del video generado |
| `/api/avatar` | POST | 300 | Avatar que habla. 5 proveedores |
| `/api/tts` | POST | 300 | Texto a voz. Edge TTS ($0) y Google Cloud |

## Inteligencia (Claude)

| Ruta | Método | maxDuration | Qué hace |
|---|---|---:|---|
| `/api/analyze-image` | POST | 120 | Análisis con Sharp + Claude Vision (marca de agua, luz, resolución) |
| `/api/analyze-product` | POST | 60 | Análisis de producto para los pipelines |
| `/api/product-features` | POST | 60 | **Ficha de fidelidad.** Ver [ADR-0009](../decisions/0009-claude-vision-anclaje-fidelidad.md) |
| `/api/identity-check` | POST | 60 | Compara entrada y salida: ¿sigue siendo el mismo producto? |
| `/api/product-image-search` | POST | 300 | Busca en internet la foto oficial del mismo producto (Claude + web search) y devuelve candidatas verificadas, subidas a Blob. Ver [ADR-0013](../decisions/0013-foto-oficial-antes-que-upscale.md) |
| `/api/ai-agent/plan` | POST | 300 | Planificación del pipeline con Claude Haiku |
| `/api/prompt` | POST | 300 | Genera 4 conceptos fotográficos por producto |
| `/api/prompt-templates` | GET, POST | 300 | Biblioteca de plantillas de prompt |

## Marketing y salida

| Ruta | Método | maxDuration | Qué hace |
|---|---|---:|---|
| `/api/ad-create` | POST | 300 | 7 plantillas de anuncio (IG, TikTok, FB, YT, Pinterest) |
| `/api/social-kit` | POST | 300 | Kit de Instagram con Sharp + ffmpeg. $0 |
| `/api/infographic` | POST | 300 | Infografía de producto |
| `/api/brand-kit` | GET, PUT | 300 | Colores, tipografías, logo y marca de agua |

## Datos y almacenamiento

| Ruta | Método | maxDuration | Qué hace |
|---|---|---:|---|
| `/api/upload` | POST | 300 | Subida de imagen |
| `/api/save-result` | POST | 300 | Guarda el resultado en Vercel Blob + DB |
| `/api/proxy-image` | GET, POST | 300 | Proxy de imágenes remotas (evita CORS) |
| `/api/db/history` | GET | 300 | Historial de procesamiento. Requiere `DATABASE_URL` |
| `/api/batch` | POST | 300 | Procesa varias imágenes por un pipeline configurable |
| `/api/health` | GET | 300 | Estado de los proveedores conectados |

## Inventario

| Ruta | Método | maxDuration | Qué hace |
|---|---|---:|---|
| `/api/inventory/scan` | GET | 300 | Escanea el catálogo completo |
| `/api/inventory/scan-bras` | GET | 300 | Escaneo filtrado a bras |
| `/api/inventory/scan-lingerie` | GET | 300 | Escaneo filtrado a lencería |
| `/api/inventory/load` | POST | 300 | Carga productos al espacio de trabajo |

---

## Notas de uso

**Rutas que NO existen.** No hay `/api/pipelines/lingerie`, `/api/pipelines/static-product` ni `/api/pipelines/jewelry`. Los pipelines se orquestan **desde el cliente**, encadenando `fetch` a las rutas de módulo desde `src/app/pipelines/<nombre>/page.tsx`. Ver [`../architecture.md`](../architecture.md) §5.3.

**Timeouts.** Una ruta nueva sin configuración corre con el default de Vercel (300 s). **No vuelvas a poner un glob general en `vercel.json`**: hasta el 2026-12-21 había uno (`src/app/api/**/*.ts` → 60 s) y le ganaba a los overrides específicos — `/api/tryon` moría a los 62 s (medido) y con él la Foto Frontal, Lateral y Detalle de lencería, que devolvían la página de error de Vercel en texto (`Unexpected token 'A', "An error o"... is not valid JSON`). Si una ruta necesita un límite propio, va como override de esa ruta. Algunas rutas declaran además `export const maxDuration` en su propio archivo; cuando las dos existen, la de `vercel.json` es la que se despliega.

**Claves de API.** Solo los adapters de `src/lib/api/` leen credenciales, y todos hacen `.trim()` sobre la clave. `vercel env pull` deja un `\n` final que provoca 401 silenciosos.

**Modelos de Replicate.** Los community models exigen el hash de versión (`owner/name:sha256…`); los oficiales van sin él.
