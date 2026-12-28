# UniStudio — Proveedores de IA

> **Para qué sirve este doc:** responder en un solo lugar *"¿qué proveedor uso en cada paso, cuánto cuesta, y por qué ese y no otro?"*. Todo lo de aquí sale de pruebas reales registradas en `CHANGELOG.md` y del código. Nada está supuesto.

**Última actualización:** 2026-08-14

---

## Cómo leer este doc

Cada afirmación lleva una etiqueta. Si no tiene etiqueta, no está verificado:

| Etiqueta | Significa |
|---|---|
| ✅ **PROBADO** | Se corrió contra una foto real del inventario y funcionó. Hay fecha y resultado |
| ❌ **DESCARTADO** | Se probó y falló. **No volver a intentarlo** sin leer por qué falló |
| ⚠️ **SIN VERIFICAR** | Está en el código pero nadie lo midió end-to-end |
| 💡 **HIPÓTESIS** | Idea razonable, sin probar |

---

## 1. Resumen — qué corre hoy en cada paso

### Pipeline Lencería

| Paso | Proveedor real hoy | Costo | Estado |
|---|---|---|---|
| 1. Aislar producto | Photoroom ghost (`auto`) → Grounded SAM → rembg | $0.10 / $0.01 / $0 | ✅ funciona, pero **avisa mal** (ver §5.1) |
| 2. Foto frontal (try-on) | **Uwear · Seedream 5.5** (`seedream-v5-5-edit`, `lingerieRank: 1` en `GET /models` de Uwear) por cola ([ADR-0016](decisions/0016-uwear-por-cola-foto-frontal.md)). Qwen Intimate elegible con `UWEAR_MODEL_SLUG`. FASHN como opción rápida | ~$0.20 / $0.075 | ✅ PROBADO 2026-12-22: Seedream 5.5 en Uwear, bra `011473` fiel en **47 s** (Qwen: ~20 min de cola) |
| 3. Foto lateral | **FASHN v1.6** maskless (`segmentation_free: true`) sobre el perfil del avatar — antes Leffa, **retirado por fal.ai** (404, 2026-12-21, [ADR-0014](decisions/0014-leffa-retirado-lateral-fashn.md)) | $0.075 | ❌ **DESCARTADO** 2026-12-22: FASHN responde `Failed to detect body pose` con el perfil. Paso apagado por defecto |
| 4. Foto espalda | **Uwear · Seedream 5.5** por cola, vista trasera con la foto real de espalda (2026-12-22, pedido de la usuaria). Antes FASHN: espalda más baja, conector perdido y mangas inventadas en un Rehacer | ~$0.20 | ⚠️ SIN VERIFICAR la vista trasera con Uwear |
| 5. Detalle macro | Uwear + `macro-crop` (Sharp, sin IA) | ~$0.20 + $0 | ✅ |
| Cuerpo completo | flux-fill-pro (outpaint) → **SeedDream** si NSFW | $0.05 | ✅ |
| Textura (post try-on) | flux-fill-pro (inpaint) | $0.04 | ⚠️ |
| Video 360° producto | **wan-2.2-fast** | $0.05 | ✅ |
| Video modelo | **Kling 2.6** | $0.35 | ⚠️ filtro de contenido de fal marcó prompt e imagen como `sexual` (2026-12-21); se quitó "lingerie" del prompt, SIN VERIFICAR (ver §3.9) |

**Costo verificado end-to-end** (2026-08-08, bra `011473`): **~$0.15 solo fotos, ~$0.55 con los dos videos.**

### Pipeline Estáticos

| Paso | Proveedor | Costo |
|---|---|---|
| Foto oficial (opcional, botón "Buscar") | **Claude Opus 5.5** + `web_search`/`web_fetch` encuentra la ficha → código extrae `og:image`/JSON-LD → Claude Vision verifica que sea la misma edición del envase ([ADR-0013](decisions/0013-foto-oficial-antes-que-upscale.md), §3.8) | $0.20–0.65 por búsqueda |
| 1. HD | **Real-ESRGAN** 4× — **sin caída a Clarity** (`noGenerativeFallback`) | $0.02 |
| Aislar | `bg-remove` | $0.01 |
| Fondo blanco | **Sharp** (no IA) | $0 |
| Fondo catálogo + hero + vertical | Flux Schnell (modo fast) + composite Sharp. Todas las categorías (desde 2026-12-28, [ADR-0018](decisions/0018-escenas-de-la-guia-para-toda-belleza.md)): una escena Unistyles por formato + anclaje y sombra en Sharp ([ADR-0012](decisions/0012-fondos-perfume-identidad-unistyles.md), SIN VERIFICAR con fondos reales) | $0.003 c/u |
| Alternativa todo-en-uno | **Photoroom Plus** (recorte + fondo + sombra en 1 llamada) | $0.10 |
| Alta resolución + QC (opcional) | **Real-ESRGAN** 2× (antes Clarity — DESCARTADO, §3.8) | $0.02 |

**Garantía del pipeline:** el producto **nunca** pasa por un modelo generativo. Se compositea el pixel original sobre el fondo generado. Etiqueta, vidrio y color quedan idénticos.

### Pipeline Joyería

| Paso | Proveedor | Costo |
|---|---|---|
| 1. Limpiar foto (borrar texto) | Flux Kontext Pro (`photo-clean`) | $0.04 |
| 2. Aislar | **BiRefNet** ✅ ganador medido | ~$0.01 |
| 3. Upscale | Real-ESRGAN → Clarity (`softFail`) | $0.02 |
| 4-5. Packshot + escena de lujo | `bg-generate` (Flux) | $0.05 c/u |
| 6. Detalle macro | Sharp | $0 |
| 7. En modelo + Foto de escala | **nano-banana** (`fal-ai/nano-banana/edit`, Gemini 2.5 Flash Image) con la foto real como referencia, una sola llamada; respaldo **Seedream 4 edit** ([ADR-0017](decisions/0017-joyeria-en-modelo-por-referencia.md)) | $0.039 c/u | ✅ PROBADO 2026-12-22 (§3.10) |
| 8. Video | wan-2.2-fast | $0.05 |
| 9. Kit Instagram | Sharp + **ffmpeg** | $0 |

---

## 2. Las cuentas que tienes (y qué env var las activa)

| Proveedor | Env var | Cliente | Qué te da |
|---|---|---|---|
| **fal.ai** | `FAL_KEY` | `src/lib/api/fal.ts` | SeedDream, Kolors, Leffa, FASHN, wan, Kling, BiRefNet + **el storage de todas las imágenes intermedias** |
| **Replicate** | `REPLICATE_API_TOKEN` | `src/lib/api/replicate.ts` | Flux (Kontext/Fill/Schnell), rembg, Grounded SAM, Real-ESRGAN, Clarity |
| **Photoroom** | `PHOTOROOM_API_KEY` | `src/lib/api/photoroom.ts` | Ghost mannequin, recorte+fondo+sombra, Virtual Model |
| **Uwear.ai** | `UWEAR_API_KEY` | `src/lib/api/uwear.ts` | Try-on de lencería (permite íntimos), flat-lay, avatares |
| **FASHN** | `FASHN_API_KEY` | `src/lib/api/fashn.ts` | Try-on v1.6 (también accesible vía fal) |
| **Anthropic** | `ANTHROPIC_API_KEY` | — | Claude Vision (ficha de producto) + Haiku (decidir fondos) |
| **WithoutBG** | `WITHOUTBG_API_KEY` | `src/lib/api/withoutbg.ts` | Quitar fondo — ❌ en la práctica cae a rembg |
| **Vercel Blob** | auto | `src/lib/api/blob.ts` | Almacenamiento durable de resultados |

> ⚠️ **Trampa que ya te costó una sesión entera:** si la cuenta de **fal.ai se queda sin saldo**, *todos* los pasos salen en rojo — porque fal no es solo un modelo, es también el storage. No es un bug de código. Se recarga en `fal.ai/dashboard/billing`.

> ⚠️ **Trampa de env vars:** `vercel env pull` deja un `\n` al final de la key. **Todos** los clientes hacen `.trim()`. No lo quites nunca.

---

## 3. Registro de pruebas — qué se midió y qué salió

### 3.1 Aislar producto / quitar fondo — benchmark medido (Joyería, 2026-08-09)

Corrido sobre la **misma foto** de un rosario:

| Proveedor | Tiempo | Resultado | Veredicto |
|---|---|---|---|
| **BiRefNet** | **1.8 s** | Rosario completo, crucifijo y medalla con textura | 🏆 **✅ GANADOR — es el proveedor del paso** |
| Grounded SAM | 78.9 s | Blanquea el crucifijo | ❌ |
| Bria RMBG 2.0 | 4.0 s | No aísla | ❌ |
| rembg | 8.4 s | No aísla | ❌ |
| WithoutBG | — | Cae a rembg | ❌ |
| remove.bg | — | HTTP 400 | ❌ |

> **Lección transferible:** Bria gana el benchmark *general* de la industria (90% vs 85%), pero perdió aquí. **La calidad del borde depende del tipo de imagen, no del promedio.** Mide con TU foto, no con el ranking de un blog.

### 3.2 Photoroom — probado a fondo (2026-08-08)

| Función | Resultado |
|---|---|
| **Ghost Mannequin** (`/v2/edit` + `ghostMannequin.mode=ai.auto`) | ✅ **PROBADO — funciona.** Devuelve el producto flotando 3D sobre blanco. Es el único paso que recibe bien la ficha de Claude Vision |
| **Recorte + fondo + sombra** (estáticos) | ✅ Una sola llamada de $0.10 reemplaza 2-3 pasos de Sharp/Flux |
| **Virtual Model** | ❌ **DESCARTADO CON PRUEBA — NO VOLVER A INTENTARLO** |
| **Video** | ❌ No existe. Confirmado en su documentación |

**Detalle del descarte de Virtual Model** — se probaron 4 variables antes de decidir si pagar Plus:

| Variable | Valores probados | Resultado |
|---|---|---|
| Color del producto | negro, beige | **500** en los dos |
| Pose | standing, random | **500** en las dos |
| Presets | `ava`+`studio`, `avery`+`street` (los del ejemplo **oficial**) | **500** en los dos |
| Modo | sandbox y cuota real | **500** en los dos |

Error siempre igual y genérico: `500 {"error":{"message":"An error occurred during Virtual Model processing"}}`. **Test de control:** ghost-mannequin en el MISMO sandbox devolvió imagen OK → el sandbox no era el problema.

> 💡 **Única hipótesis viva:** la API documenta `virtualModel.additionalProductImages[]` (ángulos extra del producto) y `virtualModel.prompt`, que la prueba **no** incluyó. Pero como falló incluso con los presets del ejemplo oficial, la explicación más probable es que la *feature* estaba caída o bloqueada para esta cuenta, no que faltara un parámetro. **Prioridad baja.** Si algún día se reintenta: sandbox primero, y máximo 3 llamadas.

**Conclusión: Photoroom cubre el Paso 1 y los estáticos. Nada más.**

### 3.3 Try-on de lencería — la historia completa

Esta es la decisión más difícil del proyecto y ya tienes 4 rondas de evidencia:

**Ronda 1 — el hallazgo estructural (2026-06-13):**

> **Ningún motor generativo clona un bra de soporte atípico.** Se probaron SeedDream, Kolors y FASHN "alta calidad" sobre un bra sin aro, tirantes anchos y cierre frontal (REF 189307/212624). **Ninguno** lo preserva: todos lo "normalizan" a un push-up genérico con aro y tirantes finos. **No es la calidad de la foto** — las de entrada eran buenas. Es el enfoque generativo.

**Implicación que te ahorra dinero:** cambiar de un API generativo a **otro** generativo no arregla la fidelidad. Los únicos caminos 100% fieles son:
1. **Segmentación** (recorte pixel-real de la prenda sola)
2. **Face-swap** sobre tu foto real on-model (producto, pose y luz intactos; solo cambia la cara)

**Ronda 2 — comparativa de proveedores:**

| Proveedor | Permite lencería | Enfoque | Costo | Veredicto |
|---|---|---|---|---|
| **Uwear.ai** | ✅ **Sí, explícitamente** | Generativo dedicado a moda (Qwen Intimate / SeedDream 4.5) | ~$0.20 | ✅ **Elegido como default.** Único que acepta **foto de frente Y de espalda** del mismo producto |
| **SeedDream v4 edit** | ✅ Sí (`enable_safety_checker: false`) | Editor multi-imagen | $0.03 | ✅ Backup. Edita en vez de sintetizar → preserva mejor que Kolors |
| **Leffa** | ✅ Sí | **Warp** (deforma la prenda real, no la re-dibuja) | $0.04 | ✅ Sirve para lateral. ❌ **Imposible para la espalda** (ver abajo) |
| **FASHN v1.6** | ✅ Sí — `moderation_level: "permissive"` **es el default** y permite ropa interior y swimwear | Warp maskless | $0.075 | ⚠️ En uso para la espalda |
| **Kolors** | ⚠️ Sí pero re-pinta genérico | Generativo | $0.02 | ❌ Solo último recurso |
| **Camclo3D** | ❓ No publica | — | — | ❌ Descartado: sin API documentada |

> 🔴 **Corrección de una creencia vieja del repo:** durante meses el código asumió que *"FASHN bloquea lencería"*. **Es falso hoy** — `moderation_level: "permissive"` es el valor por defecto y admite ropa interior. La creencia venía de una prueba antigua. Verificado en la doc de FASHN, 2026-08.

**Ronda 3 — por qué Leffa NUNCA va a poder con la espalda (2026-08-09):**

No es un parámetro mal puesto, es estructural:
- La máscara de Leffa es el `AutoMasker` de CatVTON, que trata **el pelo como región protegida**
- En una modelo de espaldas, el pelo cae **justo sobre el cruce de tirantes**
- Esa zona se copia del original → **nunca puede recibir tela**
- Encima, VITON-HD y DressCode (sus datasets) son **solo frontales**
- El endpoint de fal **no expone** `mask`, `vt_repaint` ni `vt_model_type`: **no hay perilla que girar**

**Ronda 4 — FASHN maskless para la espalda (2026-08-10):**

| Configuración | Resultado |
|---|---|
| `segmentation_free: true` | ✅ Devuelve imagen, pero deja una **mancha blanca** |
| `segmentation_free: false` | ❌ **El paso dejó de devolver nada** → revertido |

> **La mancha blanca NO es una alucinación de la IA.** Es el **top blanco del avatar** de Uwear, que viene vestido. Con `segmentation_free: true` FASHN hace lo que promete: viste *encima* sin quitar la ropa existente. Como tu foto de espalda suele ser un 3/4 girado y el avatar está de espaldas rectas, la silueta no calza y asoma el top del avatar por un costado.
>
> **El arreglo correcto NO pasa por esa bandera** → hay que **recortar el cutout al bounding box de la prenda** antes del warp.

### 3.4 Aislar producto en lencería — la regresión que ya pasó dos veces

| Fecha | Qué pasó |
|---|---|
| 2026-05-18 (`f1e4a59`) | Se **quitó** el ghost de SeedDream del cascade porque **inventaba el bra** |
| 2026-06-10 (`595c2df`) | Se **re-agregó** ("volvió a funcionar" = dejó de morir, pero inventando la prenda otra vez) |
| 2026-06-13 | Se **volvió a quitar** |

> **Regla que sale de aquí:** *segmentación* recorta los píxeles reales de TU prenda. *Regeneración* dibuja un producto nuevo que **no es el tuyo**. Cuando un fallback "arregla" un paso que fallaba, revisa si lo arregló **inventando**.

### 3.5 Hallazgo de oro sobre fidelidad (2026-08-08)

> El `garmentDescription` que genera **Claude Vision automáticamente** (`cierre frontal: múltiples ganchos centrales verticales`) da **MEJOR resultado que una descripción escrita a mano**. Sin ese anclaje el try-on inventa una cremallera; con él salen los ganchos reales y hasta el panel de malla lateral.
>
> **No toques ese camino.**

### 3.6 Real-ESRGAN mancha los PNG con transparencia (Estáticos, 2026-09-23)

**PROBADO.** Foto: ésika "Triple Acción Max FPS 100" (PNG 473×911 **RGBA**, fuente limpia). El blanco e-commerce salía con manchas oscuras rayadas a la izquierda de "SOLAR" y "acción antiedad". Se aisló paso por paso con la misma foto:

| Entrada a Real-ESRGAN (×4) | Resultado |
|---|---|
| PNG RGBA tal cual (como hacía la ruta) | ❌ Manchas — ya salen del upscale, rembg solo las hereda |
| Mismo PNG aplanado sobre blanco (RGB) | ✅ Limpio |
| PNG RGBA a ×2 sin reducir | ✅ Limpio (no sirve de regla: el caso ×4 sí falla) |

**Arreglo en `/api/upscale`:** si la entrada tiene alfa, el modelo recibe solo el RGB aplanado sobre blanco y el alfa original se reescala con Sharp y se vuelve a pegar. Verificado por la ruta real: 1440×2772, 4 canales, sin manchas, recorte intacto. Afecta a todo el que llame a Real-ESRGAN (Estáticos, Joyería, panel Upscale, Agente).

### 3.7 Foto Espalda (Paso 4): la mancha blanca era el recorte demasiado chico (Lencería, 2026-11-11)

**PROBADO.** Ref 011473 (bra negro de soporte, foto de espalda 3/4). Producción, mismo avatar de Uwear (`full_body_back`), FASHN v1.6 `segmentation_free:true`. El aislado de grounded-sam deja la prenda en su lugar original: 241×226 px dentro de un lienzo de 486×596 (~19% del cuadro).

| Prenda que recibe FASHN | Mancha blanca (top del avatar asomando) | Prenda fiel (tirantes + malla) |
|---|---|---|
| Aislado tal cual (como hacía la ruta) | ❌ 3/3 | ❌ 0/3 — además manchas en la piel |
| Aislado ajustado al bounding box + 6% de margen blanco | ✅ 0/4 | ⚠️ 2/4 — las otras 2 inventan "mangas" caídas |

**Arreglo en `/api/tryon/async`** (solo `engine:'fashn'`): se recorta la prenda a su bounding box con Sharp antes del warp. Quita la mancha siempre; la forma sigue variando entre corridas (variabilidad propia de FASHN, no del recorte) — por eso conviene el modo multi-muestra del Paso 4 para elegir.

**DESCARTADO en la misma sesión:** volver al camino de junio (foto de espalda como prenda → Uwear). Con el avatar fijo 21663 Uwear devuelve a la modelo **de frente** (1/1). El buen resultado de junio dependía de `avatar_id: null`.

### 3.8 Etiqueta redibujada y foto oficial (Estáticos, 2026-12-21)

**PROBADO (síntoma).** Perfume ésika Vibranza Addiction, foto de la vendedora de unos 200 px de ancho. En el resultado, "ésika" salió como "6Biko" y apareció un parche oscuro detrás de "VIBRANZA addiction". El compositor solo mueve píxeles, así que el texto lo redibujó un modelo generativo. En el camino del producto, el único generativo era **Clarity** (`creativity 0.25`), que entra de dos formas: el paso opcional "Alta resolución + QC" y la caída automática de Real-ESRGAN cuando se queda sin capacidad. **DESCARTADO Clarity en Estáticos:** los dos caminos pasan a Real-ESRGAN sin caída (`noGenerativeFallback`); si falla, el paso se salta. *No se reprodujo cuál de los dos caminos produjo esa imagen concreta.*

**PROBADO (foto oficial), mismo producto, Claude Opus 5.5 + `web_search_20260318`/`web_fetch_20260318`:**

| Configuración de la búsqueda | Tiempo | Costo | Candidatas verificadas |
|---|---:|---:|---|
| `effort: medium`, páginas completas | 50 s | $0.64 | 3 (1200×1200 belcorp CO/MX, 1000×1000 plazavea) |
| `effort: low`, `max_content_tokens: 6000` | 19 s | $0.20 | **0**: abandona antes de dar con la ficha. DESCARTADO |

**Hallazgo:** con el primer prompt de verificación, la candidata de Belcorp (logo **rediseñado** "ÉSIKA" en mayúsculas y frasco inclinado) salió como "high", aunque la propia nota decía que el logo cambiaba. Se endureció el prompt: un logo distinto es otra edición del envase, y una foto inclinada no sirve como packshot; en los dos casos `same_product=false`. **SIN VERIFICAR:** el prompt endurecido no se pudo volver a correr; la cuenta de Anthropic se quedó sin crédito en la tercera prueba (`credit balance is too low`). Configuración actual: `effort: medium` + `max_content_tokens: 6000` en web fetch, también SIN VERIFICAR.

---

### 3.9 Lencería: casi todos los pasos fallaban (2026-12-21)

Reporte: solo el Paso 1 funcionaba. Tres causas distintas, medidas el mismo día:

| Síntoma en pantalla | Causa | Cómo se midió | Estado |
|---|---|---|---|
| `Unexpected token 'A', "An error o"... is not valid JSON` | El glob `src/app/api/**/*.ts` → 60 s de `vercel.json` le ganaba al override de 300 s de `/api/tryon` | `POST /api/tryon` (Uwear forzado) en producción → `504 FUNCTION_INVOCATION_TIMEOUT` a los **62 s** | **PROBADO y arreglado** (`bfa43ea`): sin el glob, la misma llamada corrió 274 s y devolvió JSON |
| (después del arreglo) `Uwear: la generación no completó dentro del tiempo límite.` | **Cuenta de Uwear sin créditos** (confirmado 2026-12-22). En `auto` eso además dejaba al respaldo SeedDream sin tiempo antes de los 300 s | Misma llamada, 274 s | Créditos recargados. En `auto` Uwear espera como máximo 170 s y cae a SeedDream → Kolors |
| `fal.ai API returned 404: Application "leffa" not found` | fal.ai **retiró** `fal-ai/leffa/virtual-tryon` | `api.fal.ai/v1/models?endpoint_id=fal-ai/leffa/virtual-tryon` → `Endpoint(s) not found`. En el catálogo siguen `fal-ai/fashn/tryon/v1.6`; Kolors (`fal-ai/kling/v1-5/kolors-virtual-try-on`) figura **deprecated** | Foto Lateral → FASHN v1.6 maskless ([ADR-0014](decisions/0014-leffa-retirado-lateral-fashn.md)). **DESCARTADO** 2026-12-22: `422 Failed to detect body pose in model image` con el perfil del avatar. Paso apagado por defecto. Leffa fuera del selector |
| Video modelo: `content_policy_violation` (`categories: ["sexual"]`) | El checker de fal marca el prompt, el negative prompt **y la imagen** de la modelo en lencería | Error devuelto por fal al pipeline | Decisión de la usuaria: quitar "lingerie" del prompt (ahora: "wearing the outfit shown in the photo"). **HIPÓTESIS**: puede seguir fallando porque la imagen también se marca |

**Actualización 2026-12-22 — la causa era la cuenta de Uwear sin créditos.** `GET /api/uwear-check` (ahora lista `GET /generations` de Uwear) mostró generaciones `qwen-rapid-aio-v23` en `Created`/`Queued` más de 10 min y una en `Error: Generation provider could not complete the request` a los 24 min. La usuaria confirmó que la cuenta **no tenía créditos** y los recargó. Uwear **no devuelve error** en ese caso: acepta la generación y la deja sin arrancar, así que desde UniStudio se ve igual que un servicio lento.

Probado y **DESCARTADO** el mismo día: usar `seedream-v4-5` dentro de Uwear como respaldo de Qwen → `400 Model 'seedream-v4-5' is not active` (commit `5ad35c4`, revertido).

**Decisión de la usuaria (2026-12-22):** en `auto`, lencería corre **solo Uwear**. El respaldo SeedDream → Kolors se quitó: SeedDream inventó una cremallera sobre el cierre de ganchos del bra `011473`. Un error que dice qué hacer es mejor que una foto con el producto cambiado.

**Diagnóstico rápido para la próxima vez:** si la Foto Frontal tarda más de 2 min y termina en SeedDream, abrir `https://unistudio.vercel.app/api/uwear-check` y mirar `generations[].status`. Si están en `Created`, revisar créditos en Uwear antes que el código.

### 3.10 Joyería en modelo: Kontext inventaba la pieza (2026-12-22)

**Antes:** `model-create` generaba una modelo (siempre mujer) y `jewelry-tryon` con Kontext Pro le "ponía" la joya desde un compuesto lado a lado. Medido en producción el mismo día con tres piezas de la usuaria:
- **Cadena curb gruesa de hombre:** salió en una mujer, como cadenita fina con dije. La modelo venía de fábrica con aretes y pulsera.
- **Pulsera de cadena dorada:** salió con grabados inventados, un anillo y aretes. El chequeo de identidad la marcó: "grabados agregados; anillo de oro con piedra".

Pedir "sin joyas" por prompt a `model-create` **no alcanzó** (segunda vuelta, commit `911bd4a`).

**Prueba** con fotos del catálogo (`unistyles-archive/images/Accesorrios`), la foto real como referencia y la persona generada **en la misma llamada**:

| Pieza | nano-banana edit | Seedream 4 edit | Seedream 4.5 edit |
|---|---|---|---|
| Cadena fina eslabón plano (`20250627_102433`) | ✅ fiel, hombre, sin otras joyas | ✅ cerca | ❌ inventó una curb gruesa |
| Pulsera plata malla + placa (`20250627_101911`) | ✅ fiel en grosor y placa | ⚠️ malla más gruesa | — |
| Cadena con dije de ángel (`20250627_100253`) | ⚠️ dije suavizado | ✅ dije claro | — |

Tiempo: 13–17 s (nano-banana y Seedream 4), 28–36 s (Seedream 4.5).

Por la ruta real (`applyJewelryByReference`): pulsera en muñeca, pulsera sostenida (escala), cadena de ángel sostenida, candongas en mujer. **Todas con la pieza correcta, la persona del género correcto y sin joyas de más.** Dos defectos encontrados y corregidos:
- Rellenar la referencia hasta 3:4 con blanco → nano-banana **conserva** el relleno (bandas blancas). Ahora se manda recortada y se pide `aspect_ratio: '3:4'`.
- Aun así, una foto de escala salió con marco blanco fino. `removeWhiteFrame` lo recorta (solo si el borde es casi blanco puro y ocupa <25 %).

**SIN VERIFICAR:** fotos de la usuaria en producción; piezas con piedras de color y sets.

### 3.11 Escenas de la guía para toda belleza y encuadre de mesa (Estáticos, 2026-12-28)

**PROBADO** en local con fotos reales del inventario (loción Gaia, bloqueador Total Block 80 g, desodorante Cielo) y el perfume Ainnara que subió la dueña. Flux Schnell, $0.003 por imagen, 23 imágenes en total (~$0.07). Imágenes en [`research/img/2026-12-28-beauty-scenes/`](research/img/2026-12-28-beauty-scenes/).

| Ronda | Cambio en el prompt | Resultado |
|---|---|---|
| 1 | Escenas B/S/D con "Empty front-view luxury studio" | ❌ 3 de 3: Flux dibuja un cuarto entero (ventanas, arcos, techo); el producto se ve gigante dentro (`r1-*`) |
| 2 | "close-up tabletop set at eye level" | ✅ 2 de 2 revisadas: escala creíble, producto sobre la mesa (`r2-*`) |
| — | Perfume Ainnara en la app con las escenas P de antes | ❌ mismo defecto: cuarto con luces de techo; vertical P03 = frasco en el piso de un cuarto verde. La dueña: "no tiene nada de lujoso" |
| 3 | Perfumes con el mismo encuadre; "floor" → "tabletop" | ❌ P03 vertical: el frasco cuelga del borde frontal de la mesa (`r3-P03-edge`) |
| 4 | "the surface fills the lower half down to the bottom edge of the frame" | ✅ 4 de 5 apoyados y a escala (P01, P02, B03, D03). ❌ P03 vertical sigue mostrando el canto de la mesa bajo el frasco (`r4-P03-edge`) |

**Abierto (ya no es el fondo automático desde §3.12, sigue elegible a mano):** P03 en 9:16. Van tres rondas de prompt sobre ese caso; lo siguiente es medir, no otro prompt: (a) si `findSupportLine` está eligiendo el canto frontal en vez de la superficie, (b) otro generador de fondos. **SIN VERIFICAR:** las otras 31 escenas (solo se probaron B01, B03, S01, D03, P01, P02, P03) y si el resultado ya se lee como "lujo" — eso lo juzga la dueña.

### 3.12 Bodegones de lujo: el lujo lo da la utilería, no el set vacío (Estáticos, 2026-12-28)

Mismo proveedor y mismo costo que §3.11 (Flux Schnell, $0.003, producto real compuesto con Sharp). Lo que cambió es la escena. La dueña rechazó el set vacío de la ronda 4 ("no tiene nada de lujoso"); las rondas siguientes copian la composición de fotos de campaña de Jo Malone London (bodegón cerrado, utilería en los bordes, luz cálida lateral). Decisión en [ADR-0019](decisions/0019-bodegones-de-lujo-por-defecto.md). Imágenes en `docs/research/img/2026-12-28-beauty-scenes/`.

| Ronda | Qué se probó | Resultado |
|---|---|---|
| 5 | Tres bodegones neutros (nogal + libros + vela, mármol marfil + flores, mármol negro + oro), prompts de prueba; perfume, loción y desodorante | ✅ PROBADO 5 de 5 apoyados (`r5-*`). ❌ En 1:1 el frasco se ve demasiado grande junto a la vela |
| 6 | Cuatro bodegones por carácter (floral, cítrico, amaderado, fresco), 4:5, mismo perfume | ✅ PROBADO 4 de 4 apoyados (`r6-*`). Solo ilustración: no se verificaron las notas reales del perfume |
| 7 | Recetas ya en el código (`STILL_LIFE_SCENES`, layouts `still*`): automático para envase claro (L01 1:1, L03 4:5, L01 9:16) y oscuro (L02 1:1, L02 9:16) | ✅ PROBADO 5 de 5 apoyados y a escala (`r7-*`). El layout nuevo corrige el tamaño del 1:1 |
| 8 | Tanda en vivo en la app (perfume Vanilla y loción Ccori, 6 imágenes): la dueña dijo "el producto se ve como volando". Causa medida: la sombra negra no se ve sobre nogal ni mármol negro, no había reflejo y la sombra proyectada iba siempre a la derecha. Cambio en `composeWithLayout` (Sharp, $0): reflejo de la base que se desvanece, línea de oclusión fina bajo la base, sombra del lado contrario a la luz del fondo; producto más angosto en bodegones | ✅ PROBADO 8 de 8 regeneradas con reflejo y apoyo visibles (`r8-before-after-grounding`). ❌ Sigue abierto: el producto conserva la luz plana de su foto de catálogo, no la luz cálida lateral de la escena |

Gasto de las rondas 5 a 8: 22 imágenes de prueba ≈ $0.07, más $0.078 de la tanda en vivo. **SIN VERIFICAR (ronda 8):** aprobación de la dueña; un relighting del producto (IC-Light v2 en fal existe; no se midió si conserva el texto de la etiqueta, y redibujar el producto va contra ADR-0004).

Rondas 5 a 7 — nota original: 14 imágenes ≈ $0.04. **SIN VERIFICAR:** aprobación de la dueña sobre la ronda 7; bodegones con crema, bloqueador, facial y maquillaje dentro de la app; L04–L07 en 1:1 y 9:16; productos anchos frente a la utilería. **HIPÓTESIS:** un generador más caro daría más realismo en la utilería; no se midió.


### 3.13 Video de Estáticos: proporción y cámara (2026-12-28)

Proveedor sin cambios: `wan-2.2-fast` (Replicate), $0.05 por video. Dos corridas en local con `vanilla para hombre.jpg`:

| Corrida | Imagen de partida | Prompt | Resultado medido | Estado |
|---|---|---|---|---|
| 1 | adaptativo 1:1 | acercamiento (dolly-in) | 624×624, 5 s. "VANILLA" legible; "FOR MEN" ilegible y "ésika" alterada | DESCARTADO como formato para Reels |
| 2 | vertical 9:16 | cámara fija, solo se mueve la luz | 464×832, 5 s. "VANILLA" legible; la letra pequeña sigue borrosa a esta resolución | PROBADO: sale vertical |

- El modelo devuelve la proporción de la imagen de partida; el parámetro `aspectRatio` de la ruta no se le envía.
- SIN VERIFICAR: si la letra pequeña mejora a 720p o con otro proveedor; si la cámara queda realmente fija en todo el clip (se revisó un fotograma, no el video entero).
- Gasto de la prueba: unos $0.18 (dos corridas completas con video).

## 4. Precios verificados (2026-08-14)

### Photoroom

| Plan | Suscripción | Por llamada | Incluye |
|---|---|---|---|
| **Basic** | €20/mes | **$0.02/img** | **Solo** Remove Background. ❌ NO incluye ghost mannequin |
| **Plus** | €100/mes | **$0.10 plana** | Image Editing API: ghost mannequin, Virtual Model, flat lay, fondos IA, sombras IA, relighting… |
| Enterprise | Anual | Volumen | Mínimo 200.000 img/año |

**Dos cosas que importan:**
1. **$0.10 es por LLAMADA, no por operación.** Recorte + fondo + sombra en una sola llamada = $0.10 total. Por eso conviene para estáticos.
2. **Sandbox: 1.000 llamadas/mes GRATIS** (máx 100/día) con marca de agua. Misma key con prefijo `sandbox_`. **Es la forma de iterar sin gastar.**

> 🔴 **Corrección a un comentario del código:** `photoroom.ts` dice *"el plan de la usuaria es una prueba de 10 imágenes/mes"*. Las **10 llamadas gratis de producción son solo del Remove Background API**, no del Image Editing API donde vive ghost mannequin. Sin plan Plus, ghost mannequin en producción **no existe** — solo sandbox con marca de agua. **No hay rollover:** lo no usado se pierde cada mes.

### Costo por operación (los demás)

| Operación | Proveedor | Costo |
|---|---|---|
| Try-on | Kolors | $0.02 |
| Try-on | SeedDream v4 edit | $0.03 |
| Try-on | ~~Leffa~~ (retirado 2026-12-21) | ~~$0.04~~ |
| Try-on | **FASHN v1.6** | **$0.075** |
| Try-on | **Uwear** | **~$0.20** ($0.10/crédito, pay-as-you-go, sin suscripción) |
| Crear modelo IA | SeedDream | $0.055 |
| Joyería en modelo (por referencia) | nano-banana edit (fal) | $0.039 (tarifa de fal, SIN VERIFICAR contra factura) |
| Aislar | Grounded SAM | $0.01 |
| Aislar | BiRefNet | ~$0.01 |
| Fondo (estáticos, fast) | Flux | $0.003 |
| Fondo (joyería) | Flux | $0.05 |
| Upscale | Real-ESRGAN / Clarity | $0.02 |
| Foto oficial (búsqueda + verificación) | Claude Opus 5.5 ($4/$20 por M tokens) + web search ($10 / 1000) | $0.20–0.65 medido (§3.8) |
| Video 360° | wan-2.2-fast | $0.05 |
| Video modelo | Kling 2.6 | $0.35 |
| Macro crop, kit social, fondo blanco | Sharp / ffmpeg | **$0** |

> 💡 **Uwear regala 100 créditos** al crear cuenta.

---

## 5. Problemas abiertos de proveedor

### 5.1 El Paso 1 no avisa cuando genera en vez de recortar

Photoroom **reconstruye el interior y re-ilumina** — es tan generativo como SeedDream. Pero el aviso *"se generó con IA, revísalo"* solo se dispara con `regenerated === true`, que solo se marca en el camino SeedDream. **El camino Photoroom entrega sin avisar.** Peor: el guardia de fidelidad corre, falla, y **solo lo loguea**.

**Arreglo:** marcar `regenerated = true` también en Photoroom y propagar el veredicto del guardia al cliente.

### 5.2 El badge de proveedor miente en el Paso 4

`tryon/async/route.ts:208` devuelve `provider: 'leffa'` **hardcodeado**, incluso cuando el motor que corrió fue FASHN. Es exactamente el patrón de *sustitución silenciosa de proveedor* que el resto del proyecto combate.

**Arreglo:** `provider: useFashn ? 'fashn' : 'leffa'`.

### 5.3 Errores de proveedor que se tragan

Cuando Uwear falla, el `catch` solo hace `console.warn` → cae a SeedDream y **nunca ves por qué falló Uwear**. Igual en `getUwearAvatarAsset` (`catch { return null }`): no distingue "no hay avatar" de "la API respondió 401".

---

## 6. Reglas de decisión — qué elegir cuando

| Si necesitas… | Usa | Nunca uses |
|---|---|---|
| Recorte **100% fiel** al producto real | BiRefNet o Grounded SAM (segmentación) | Cualquier modelo generativo como fallback silencioso |
| Producto flotando 3D (ghost mannequin) | Photoroom (sandbox para iterar) | SeedDream ghost — inventa la prenda |
| Try-on de **lencería** | Uwear (default) → SeedDream (backup) | Kolors solo — re-pinta genérico |
| Try-on de **vista trasera** | FASHN maskless | Leffa — **estructuralmente imposible** |
| Fondo + sombra de un producto rígido | Photoroom Plus (1 llamada) o composite Sharp+Flux | Kontext Pro sobre el producto — lo re-dibuja |
| Fidelidad **absoluta** con la modelo real | Face-swap sobre tu foto original | Cualquier try-on |
| Cualquier cosa que no requiera IA | **Sharp o ffmpeg** ($0, determinista) | Un modelo de video para hacer un reel de fotos |

**Regla transversal:** todo proveedor que acepte texto **debe** recibir el `garmentDescription` de Claude Vision. Es la palanca de fidelidad más barata que existe.

---

## 7. Lo que NO hay que volver a probar

| Idea | Por qué no |
|---|---|
| Photoroom **Virtual Model** para lencería | ❌ 500 en las 4 variables probadas, incluidos los presets del ejemplo oficial |
| Cambiar un generativo por **otro generativo** para ganar fidelidad | ❌ SeedDream, Kolors y FASHN fallan igual: todos re-dibujan |
| Subir `guidance_scale` / `num_inference_steps` en Leffa para la espalda | ❌ El problema es **qué región puede pintar**, no con cuánta fuerza |
| Prompt engineering para el Paso 4 con Leffa | ❌ Leffa **no recibe texto**. Solo dos URLs y `garment_type` |
| Volver a usar Leffa | ❌ fal.ai retiró `fal-ai/leffa/virtual-tryon` (404, 2026-12-21) |
| `segmentation_free: false` en FASHN | ❌ El paso dejó de devolver imagen (2026-08-10) |
| IDM-VTON / CatVTON para vista trasera | ❌ Mismo linaje VITON-HD → mismo fallo. CatVTON además es research-only |
| Photoroom **Basic** para habilitar el Paso 1 | ❌ Ghost mannequin está en Plus. Basic no lo habilita |
| Photoroom para **video** | ❌ No lo ofrece |
| remove.bg / WithoutBG / Bria para joyería | ❌ Medidos y perdieron contra BiRefNet |
| Clarity (o cualquier upscaler generativo) sobre un producto con etiqueta | ❌ Redibuja el texto ("ésika" → "6Biko", 2026-12-21). Para ganar detalle: foto oficial (§3.8) |
| Joyería en modelo: crear una modelo y después ponerle la joya con Kontext Pro | ❌ La modelo trae joyas propias y Kontext adelgaza/inventa la pieza (§3.10, 2026-12-22) |
| Seedream 4.5 edit para joyería en modelo | ❌ Convirtió una cadena fina en una curb gruesa (§3.10) |
| Rellenar la referencia de nano-banana con blanco hasta la proporción | ❌ Devuelve la foto con bandas blancas (§3.10) |
| Búsqueda de foto oficial con `effort: low` | ❌ 0 candidatas, frente a 3 con `medium` (2026-12-21) |

---

## 8. Docs relacionados

- [`pipelines/README.md`](pipelines/README.md) — los 3 pipelines canónicos y sus reglas
- [`pipelines/lingerie-root-cause.md`](pipelines/lingerie-root-cause.md) — las 15 causas raíz del pipeline de lencería
- [`modules/README.md`](modules/README.md) — los 18 módulos
- [`../CHANGELOG.md`](../CHANGELOG.md) — historia completa por deploy

---

## 9. Cómo mantener este doc

Cuando cambies un proveedor en cualquier paso, **en el mismo commit**:

1. Actualiza la tabla de §1 (qué corre hoy)
2. Si fue una **prueba**, agrega la fila a §3 con **fecha y resultado medido**
3. Si algo **falló**, agrégalo a §7 con el porqué — eso es lo que evita repetir la prueba dentro de tres meses
4. Si cambió un **precio**, actualiza §4 con la fecha de verificación

> Un proveedor descartado sin explicación se vuelve a probar. Un proveedor descartado **con la razón escrita** no.
