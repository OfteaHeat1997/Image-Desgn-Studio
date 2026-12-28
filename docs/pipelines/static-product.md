# Pipeline Estáticos

> Para: Unistyles (Curaçao) — **240 productos** (146 perfumes + 49 cremas + 28 desodorantes + 11 bloqueador + 6 facial + maquillaje futuro)

**Última actualización:** 2026-12-21
**Estado:** Implementado + composite-first + 3 outputs en paralelo. Producto pixel-perfect garantizado (no pasa por modelo generativo).
**Ruta API:** No tiene ruta propia — la página llama a `/api/bg-remove`, `/api/enhance`, `/api/bg-generate` (con `style: 'pure-white'` o `style: 'custom'` + `mode: 'fast'`).
**Página UI:** `/pipelines/static-product`

## Garantía clave: producto pixel-perfect

A partir del 2026-04-29, el pipeline **nunca** pasa el producto por un modelo de edición tipo Kontext Pro. Siempre usa el flujo composite-first: `bg-remove` aísla el producto sobre transparente → `bg-generate` (modo fast / pure-white) genera SOLO el fondo → Sharp compositea los pixeles originales del producto encima. Resultado: forma, etiqueta, vidrio, color del envase quedan idénticos al input. Lo único que cambia es el fondo.

## 3 outputs por foto

Cada job genera 3 imágenes en paralelo desde el mismo input normalizado:

| Output | Fondo | Aspect | Costo | Para qué |
|---|---|---|---|---|
| ⬜ `white` | #FFFFFF puro vía Sharp (no Flux) | 1:1 | $0 | Amazon, MercadoLibre, Shopify listings que requieren blanco verdadero |
| 🎨 `adaptive` | Decidido por (productType, brand) — mármol, gradient, playa | 1:1 | $0.003 | Catálogo web, Instagram feed, look Sephora/MAC |
| 🖼️ `hero` | Mismo fondo adaptativo, mismo seed | 4:5 | $0.003 | Feed de Instagram/Facebook |
| 📱 `vertical` | Mismo fondo adaptativo, mismo seed | 9:16 | $0.003 | Reels, Stories, TikTok |

Los formatos de color comparten el SKU/seed. **Excepción, perfumes (2026-12-21):** cada formato tiene su propia escena y su layout (ver abajo).

## Revisar los resultados (UI, 2026-12-21)

- Cada formato se muestra en **un solo panel con el resultado**. La foto original queda como miniatura de referencia abajo a la izquierda. Antes había dos paneles iguales con encuadres distintos y se veían desalineados.
- En pantallas anchas los formatos van en 2 columnas, para ver el set completo junto.
- El visor a pantalla completa (`src/components/pipeline/result-viewer.tsx`) tiene:
  - **Comparar** (tecla C): el original aparece más chico al costado, como referencia;
  - **Ver etiqueta al 100 %** (click en la imagen o tecla Z): lupa 2.5× que sigue al mouse, para revisar la etiqueta y el logo;
  - Esc para cerrar.

**Tarjeta del producto (2026-12-22).** Sin emojis, por pedido de la usuaria ("más profesional"):
- Iconos de línea (lucide) y títulos de sección en mayúsculas pequeñas.
- La escena se elige con tarjetas que muestran la paleta de cada escena P01–P06, más "Automático". Las escenas ambientadas generales quedan en un selector secundario.
- Los extras (video, alta resolución, sombra) son interruptores, con el precio alineado a la derecha.
- Tipo y marca tienen etiqueta.

Sin probar en el navegador: la extensión de Chrome no estaba conectada.

## Foto oficial en alta resolución (opcional, antes de procesar)

> Decisión: [ADR-0013](../decisions/0013-foto-oficial-antes-que-upscale.md) (Propuesto). Medición: `docs/providers.md` §3.8.

**Cuándo usarla:** cuando la foto de la vendedora es chica o la etiqueta no se lee. Ningún upscaler recupera letras que no están en los píxeles; los generativos (Clarity, SUPIR) las inventan.

**Cómo:** en la tarjeta del producto, botón **Buscar** (sección Foto oficial).
1. `/api/product-image-search` sube la foto y busca la ficha con Claude Opus 5.5 + búsqueda web, usando como pistas lo que Vision leyó en la etiqueta (`marca_legible`, `nombre_producto`, `texto_etiqueta`).
2. El código extrae las imágenes de cada ficha (`og:image`, JSON-LD) y descarta las de menos de 500 px.
3. Claude Vision compara cada candidata con la original. Solo pasan las de **la misma edición del envase**: mismo logo, frasco y tapa, foto derecha y sin textos encima.
4. Se muestran las candidatas con dominio, tamaño y una nota. **"Usar esta foto"** reemplaza la foto fuente y deja el producto listo para **Procesar** de nuevo.

5. Si ninguna pasa, la tarjeta dice cuántas páginas encontró y **por qué** rechazó cada foto (`rejectedNotes`).

**Prueba del 2026-12-22 (Vibranza Addiction, foto de 204 px):**
- Encontró 6 páginas del producto (Belcorp MX y CO, Amazon MX y US, Mercado Libre, Fragrantica).
- Solo 2 fotos de al menos 500 px, ambas de Belcorp.
- El verificador rechazó las 2 por la razón correcta: frasco inclinado y logo rediseñado «ÉSIKA» en mayúsculas, distinto del «ésika» de la referencia. Era el caso pendiente: ✅.
- Resultado: 0 candidatas, $0.51–0.56 por búsqueda, unos 40 s.
- Limitación: de Amazon y Mercado Libre no salió ninguna imagen. Sus fichas no la exponen en `og:image`/JSON-LD de forma utilizable, o bloquean la descarga. SIN VERIFICAR cuál de las dos.

**Costo:** $0.20–0.65 por búsqueda, unos 50 s. Las fotos oficiales son del fabricante: confirmar que la tienda puede usarlas.

**HD sin inventar:** el paso 1 (Real-ESRGAN 4×) y "Alta resolución + QC" (Real-ESRGAN 2×, antes Clarity) van con `noGenerativeFallback: true`: si Real-ESRGAN se queda sin capacidad, el paso se salta en vez de caer a Clarity.

## Identidad Unistyles (perfumes)

> Decisión: [ADR-0012](../decisions/0012-fondos-perfume-identidad-unistyles.md) (Propuesto). Fuente: dossier *"Dossier del pipeline estático de producto"*, 2026-12-21.

Paleta **verificada el 2026-12-21** contra el código de la web de Unistyles (`services/frontend/src/styles/main.css`, rama `fix/auditoria-oct2026`): carbón `#1A1A1A`, oro `#C5A55A` (solo acento), blanco cálido `#FAF8F5`, crema arena `#F3EDE6`, azul marino `#1F3347`. Tipografías de la web: Playfair Display (títulos) e Inter (texto). La provisional del dossier (`#0B0B0B` / `#C9A24D` / `#F5F1EA`) era casi idéntica. Vive en `UNISTYLES_BRAND_PROFILE` (`src/lib/pipelines/static-product.ts`). Solo dirige el fondo: nunca recolorea el producto.

**Escenas de color de la guía (2026-12-22).** Fuente: *"Branded product photography — AI Background Guide"* (UniStudio, 2026-12), pp. 6–11 y 54–58. Antes los tres formatos salían en marfil/beige. Ahora cada formato usa una escena distinta de la guía (`PERFUME_SCENES` en `src/lib/pipelines/static-product.ts`):

| Escena | Paleta | Materiales | Para qué envases (guía) |
|---|---|---|---|
| P01 Signature Travertine | `#FAF8F5` `#E6DED8` `#DDD4CB` | Plataforma de travertino, pared de yeso | Frascos rojos o de color intenso |
| P02 Noir Gold | `#1A1A1A` `#3A3F45` `#C5A55A` | Fondo carbón, mesa de basalto, filo champán | Frascos ámbar, claros o transparentes |
| P03 Caribbean Emerald | `#1B4D4F` `#F3EDE6` `#C5A55A` | Pared teal, piso de piedra caliza crema | Rosados, ámbar, crema; campaña |
| P04 Champagne Silk | `#FAF8F5` `#F3EDE6` `#EDD9A3` | Mesa crema, tela champán al fondo | Perlados, rosa pálido |
| P05 Island Light | `#FAF8F5` `#DDD4CB` `#24635F` | Yeso marfil, repisa de piedra, sombra de palmera teal | Fragancias frescas |
| P06 Sculptural Gallery | `#E6DED8` `#F3EDE6` `#6B6560` | Arcos taupe, plinto bajo | Frascos cuadrados o escultóricos |

Reparto automático según el tono del envase (`classifyProductTone`, sin IA; regla de la guía p.54: oscuro → fondo claro cálido, claro → carbón o teal):

| Tono | Catálogo 1:1 | Hero 4:5 | Vertical 9:16 |
|---|---|---|---|
| Oscuro (ej. Vibranza) | P01 | P03 | P05 |
| Claro / transparente | P01 | P02 | P03 |
| Medio o no medible | P01 | P03 | P06 |

En el selector "Escena del fondo" (todas las categorías desde 2026-12-28, cada una con sus seis escenas) se puede elegir una de las seis a mano; entonces esa escena manda en los tres formatos, cada uno con su layout. El blanco `white` 1:1 sigue siendo `#FFFFFF` exacto con Sharp, sin IA.

Cambios respecto al texto de la guía, medidos el 2026-12-22 con Vibranza Addiction (Flux Schnell, seed 10000):
- P03 dice "floor" en vez de "ledge": con "ledge" Flux dibujó una repisa flotante angosta y el frasco quedó apoyado en ella.
- P04 dice "linen" en vez de "satin", y no va en el vertical por defecto: P04 en 9:16 falló dos veces ("Unable to extract URL", también con seed 10001). En 1:1, o con seed 777, salió bien. El reintento ahora usa otro seed.
- Sin "no text" ni hex (reglas de prompt de abajo).

Layouts (x · base y de respaldo · máx. ancho × alto): catálogo 0.50 · 0.80 · 0.76 × 0.66; hero 0.64 · 0.82 · 0.46 × 0.58 (x 0.08–0.40 libre para texto); vertical 0.50 · 0.80 · 0.63 × 0.42. Los tres usan `anchor: 'detect'`.

**Cómo se coloca el producto** (`composeWithLayout` en `src/lib/processing/bg-generate.ts`):
1. Recorta al alfa visible: una fila o columna con menos de ~0.2 % de píxeles opacos no cuenta, así que las motas sueltas de la máscara no agrandan la caja.
2. Escala uniforme hasta tocar el primer límite.
3. Mide la huella de la base (el 3 % inferior) y la centra en `x`.
4. **Busca el piso en el fondo generado** (`findSupportLine`, con `anchor: 'detect'`): en un sondeo de 256 filas, mira la franja de columnas donde irá el producto y busca aristas horizontales (pared→piso, cantos de una plataforma). Con dos aristas (canto trasero y delantero), la base va sobre la superficie; con una sola (horizonte), va un tercio del piso por delante. Si no hay arista clara (barrido continuo), usa `supportY` fijo. Motivo: Flux no respeta una altura de piso fija. Medido el 2026-12-21: en el 9:16 la base quedaba en 0.73 y el piso dibujado en 0.88, con el frasco flotando. El 2026-12-22, con la detección, el frasco quedó apoyado en los 3 formatos de Vibranza (plinto P01, piso P03, repisa P05).
5. Compone en orden: fondo → reflejo de la base (copia volteada que se desvanece; más fuerte en superficies oscuras) → sombra proyectada (del lado contrario a la luz del fondo) → sombra de contacto → línea de oclusión bajo la base → producto. Desde 2026-12-28: sin reflejo ni oclusión el producto se leía "flotando" sobre superficies oscuras ([providers.md §3.12](../providers.md), ronda 8).

**Reglas de prompt:** solo lenguaje positivo y tonos en palabras, nunca hex. Flux Schnell dibuja lo que se nombra, aunque sea con "no", y no respeta códigos hex.

**Escena manual / prompt editado:** si la usuaria elige una de las escenas generales (no P01–P06), esa escena manda en los 3 formatos y no se usan las recetas. Si edita el prompt en "Cambiar", se mantienen el anclaje y la sombra, pero el hero vuelve al centro.

**Pendiente (Fases 2–3 del dossier):** biblioteca de escenarios aprobados guardada en Blob (coste de fondo $0 por SKU); Vision que elija la escena clara u oscura según el contraste del frasco; verificar la paleta contra la web oficial.

---

## Qué hace

Toma una foto de un producto estático (envase sobre una superficie), lo aísla, decide un fondo apropiado según el tipo y marca del producto, lo recompone con fondo + sombra + enhance, y genera outputs consistentes entre todos los productos de la misma categoría/marca para un catálogo cohesivo.

**Qué no hace:** No crea modelos IA. No hace try-on. El producto es el único sujeto de la foto.

---

## Diferenciador crítico: fondo adaptativo

A diferencia de un pipeline genérico "bg-remove + white bg", este pipeline **decide el fondo según el producto** usando Claude Haiku con una matriz de defaults si no hay API key.

### Matriz de decisión de fondo

| Categoría | Marca (si aplica) | Fondo base | Sombra | Estética |
|---|---|---|---|---|
| Perfume | **Todas** (la escena es de la tienda, no del fabricante) | Escenas de color P01–P06 de la guía, una por formato según el tono — ver [Identidad Unistyles](#identidad-unistyles-perfumes) | Contacto + proyectada suave (Sharp) | P01 / P03 / P05 (envase oscuro) — [ADR-0012](../decisions/0012-fondos-perfume-identidad-unistyles.md) |
| Crema / loción | **Todas** | Escenas B01–B06 de la guía, una por formato según el tono | Contacto suave (Sharp) | Identidad Unistyles |
| Limpieza facial | **Todas** | Escenas F01–F06 | Contacto suave (Sharp) | Identidad Unistyles |
| Bloqueador | **Todas** | Escenas S01–S06 | Contacto suave (Sharp) | Identidad Unistyles |
| Desodorante / talco | **Todas** | Escenas D01–D06 | Contacto suave (Sharp) | Identidad Unistyles |
| Maquillaje | **Todas** | Escenas M01–M06 | Contacto suave (Sharp) | Identidad Unistyles |

**Desde 2026-12-28 ([ADR-0018](../decisions/0018-escenas-de-la-guia-para-toda-belleza.md)) las seis categorías usan las escenas de la guía**; la marca del fabricante ya no decide el fondo, solo fija el seed. Antes de esa fecha cremas, bloqueador, desodorante, facial y maquillaje usaban fondos por marca (mármol "La Mer", playa "Coppertone", negro "MAC"). Las 36 escenas, la tabla tono → escena por formato y el encuadre viven en `src/lib/pipelines/static-product.ts` (`GUIDE_SCENES`, `GUIDE_SCENES_BY_TONE`, `SET_PREFIX`).

**Recomendación por nombre (desde 2026-12-28, [ADR-0020](../decisions/0020-recomendacion-de-escena-por-nombre.md)).** Si no se elige escena a mano, `recommendShoot` lee el nombre del archivo y propone un bodegón de carácter (floral L04, cítrico L05, fresco L07, amaderado L06); la pantalla lo muestra con su motivo. Sin palabra reconocida, o con envase oscuro y L06, aplica el reparto neutro de abajo.

**Fondo automático = bodegón de lujo (desde 2026-12-28, [ADR-0019](../decisions/0019-bodegones-de-lujo-por-defecto.md)).** La tabla de arriba describe las escenas de la guía, que ahora se eligen a mano. Si no se elige nada, los seis tipos usan un bodegón según el tono del envase (`STILL_LIFE_BY_TONE`):

| Tono del envase | Catálogo 1:1 | Hero 4:5 | Social 9:16 |
|---|---|---|---|
| Oscuro | L02 Ivory Marble Salon | L02 | L02 |
| Claro | L01 Walnut Library | L03 Black Marble & Gold | L01 |
| Medio / sin medir | L02 | L01 | L03 |

El selector de escena muestra primero los siete bodegones (L01–L03 neutros; L04 Floral, L05 Cítrico, L06 Amaderado, L07 Fresco marino, que siguen el carácter del producto y solo se eligen a mano) y después las seis escenas de la guía del tipo. En un bodegón el producto va centrado y más pequeño (`UNISTYLES_LAYOUTS.still*`) porque la utilería ocupa los bordes. Medido en [providers.md §3.12](../providers.md).

**Encuadre (medido 2026-12-28).** Todas las escenas piden una mesa en primer plano a la altura del ojo, con la superficie llegando al borde inferior de la foto. Con el texto anterior ("front-view luxury studio", "floor") Flux dibujaba un cuarto entero y el producto se veía gigante o en el piso. Resultado y casos abiertos en [providers.md §3.11](../providers.md).

### Cómo decide el pipeline

```
FOTO + path/filename
        |
        v
[folder-routing.ts] inferProductContextFromPath(path)
        → { productType?, brand?, ambiguous, reason }
   Prioridad: SKU pattern (BLQ-004 etc.) > folder path > brand keyword.
   Si `productType` y `brand` vienen resueltos aquí, no se llama Claude Vision.
   Si `ambiguous:true` (nombre compartido DORSAY/GAIA/OHM/OSADIA/ZENTRO
   sin resolución de folder), la UI muestra warning y pide confirmación manual.
        |
        v
analyze-image (Claude Vision) — SOLO si folder-routing no resolvió
        retorna: { productType, brand, packaging, colorDominant }
         |
         v
Claude Haiku con la matriz + el análisis
        retorna: { bgPrompt, shadowType, enhancePreset, aspectRatios, seed }
         |
         v
bg-generate usa bgPrompt + seed
shadows usa shadowType
enhance usa enhancePreset
```

Si `ANTHROPIC_API_KEY` no está disponible, el pipeline cae a la matriz hardcoded (categoría+marca → preset directo), sin Claude. El helper `folder-routing` es pure-TS y siempre funciona.

---

## Flow técnico (5 steps)

```
FOTO ORIGINAL (producto con fondo raw / o ya aislado)
         |
         v
[PASO 0] /api/upload → URL pública
         |
         v
[PASO 1] /api/analyze-image
  Detecta: productType, brand, packaging (spray/bottle/tube/jar/compact), colorDominant
         |
         v
[PASO 2] /api/bg-remove (browser WASM o Replicate según calidad)
  Producto aislado sobre transparente
         |
         v
[PASO 3] /api/enhance (normalizar)
  - Resize a canvas 1:1 estándar (2000x2000)
  - Centrar con padding consistente entre fotos del mismo SKU
  - Corregir rotación si el envase está torcido
         |
         v
[PASO 4] /api/bg-generate con prompt decidido por matriz o Claude
  Fast mode (Flux Schnell, $0.003) para desodorantes/talcos
  Precise mode (Flux Pro, $0.05) para cremas anti-age / perfumes premium
         |
         v
[PASO 5] /api/shadows + /api/enhance (final)
  Contact shadow o drop shadow según matriz
  Enhance color pop por categoría
         |
         v
OUTPUTS: main.jpg (1:1 2000x2000), wide.jpg (16:9), vertical.jpg (9:16 Instagram Stories)
```

---

## Proveedores elegidos

| Step | Proveedor | Por qué |
|---|---|---|
| analyze-image | Claude Vision (Sonnet) | Clasificación de producto + detección de marca fiable |
| bg-remove | Browser WASM (@imgly/background-removal) o Replicate rembg | Productos rígidos con bordes definidos son fáciles — WASM es gratis |
| enhance (normalizar) | Sharp local | Resize/crop/center — gratis |
| bg-generate | Flux Schnell (fast) o Flux Pro (precise) via Replicate | Schnell es 10x más barato y suficiente para fondos simples |
| shadows | Sharp local (contact/drop) o Replicate AI relight (Flux) | Sharp gratis para fondos simples; AI relight para premium (mármol con reflejo real) |

**Proveedores prohibidos para este pipeline:**
- Cualquier modelo que espere humano como input (SeedDream modo foto, Kolors, FASHN, IDM-VTON). Aquí NO hay humanos.
- Modelos con content filter innecesariamente estricto — los productos son inofensivos.

---

## Consistencia entre fotos del mismo catálogo

Problema conocido del inventory: DORSAY.jpg, GAIA.jpg, OHM.jpg, ZENTRO.jpg se comparten entre perfumes y desodorantes. El pipeline resuelve esto:

1. **Naming por SKU único:** `output/static/{productType}/{brand}/{sku}.jpg` — nunca por nombre de producto, siempre por SKU.
2. **Seed compartido por marca** *(Gap 2 — IMPLEMENTADO 2026-04-23)*: `getAdaptiveBgConfig(productType, brand)` devuelve un `seed` determinista calculado con `brandSeed()` (fórmula `10000 + ti*1000 + bi*100` donde `ti`/`bi` son índices estables en arrays ordenados). La página lo envía a `/api/bg-generate` como `body.seed`, que lo propaga a los modelos Flux (`flux-kontext-pro`, `flux-schnell`, `flux-dev`). Resultado: todos los SKUs de `perfume+yanbal` comparten **exactamente el mismo mármol dorado**. Sin esto, los 20 perfumes Yanbal salían con 20 mármoles distintos → catálogo incoherente.
3. **Template de canvas compartido:** mismo 2000x2000, mismo padding, mismo punto de sombra. El producto cambia, el resto es idéntico.

### Seeds asignados por (productType, brand)

Fórmula: `10000 + ti*1000 + bi*100` — los rangos quedan bien separados para que un cambio de marca dé un fondo claramente distinto, no una variación sutil.

| productType \ brand | esika | yanbal | lbel | cyzone | avon | salome | other |
|---|---:|---:|---:|---:|---:|---:|---:|
| perfume | 10000 | 10100 | 10200 | 10300 | 10400 | 10500 | 10600 |
| cream | 11000 | 11100 | 11200 | 11300 | 11400 | 11500 | 11600 |
| sunscreen | 12000 | 12100 | 12200 | 12300 | 12400 | 12500 | 12600 |
| deodorant | 13000 | 13100 | 13200 | 13300 | 13400 | 13500 | 13600 |
| facial | 14000 | 14100 | 14200 | 14300 | 14400 | 14500 | 14600 |
| makeup | 15000 | 15100 | 15200 | 15300 | 15400 | 15500 | 15600 |

Cambiar un seed requiere cambiar `brandSeed()` en `src/lib/pipelines/static-product.ts` — al hacerlo, todos los catálogos vuelven a generarse distintos, **así que no cambiar salvo que sea deliberado**.

---

## Costos estimados

| Step | Costo |
|---|---|
| `/api/upload` | $0 |
| `/api/analyze-image` | $0.001 (Claude Vision) |
| `/api/bg-remove` (WASM browser) | $0 |
| `/api/enhance` (resize/center) | $0 |
| `/api/bg-generate` (Flux Schnell) | $0.003 |
| `/api/bg-generate` (Flux Pro, premium) | $0.05 |
| `/api/shadows` (Sharp) | $0 |
| `/api/enhance` (final) | $0 |
| **Total por producto estándar** | **~$0.004** |
| **Total por producto premium (mármol, reflejo real)** | **~$0.051** |

---

## Batch desde folder de inventario

El pipeline lee folders estructurados:

```
images/perfumes/               → productType:perfume, bgPreset:premium-gradient
images/catalogo  cremas/       → productType:cream, bgPreset según marca
images/CATALOGO BLOQUEADOR/    → productType:sunscreen, bgPreset:beach
images/DESODORANTES_HD/        → productType:deodorant, bgPreset:neutral-gradient
images/limpieza facial/        → productType:facial, bgPreset:spa-blue
images/makeup/ (futuro)        → productType:makeup, bgPreset:dramatic-matte
```

Output naming: `output/static/{productType}/{brand}/{sku}.jpg`.

---

## Troubleshooting

| Síntoma | Causa | Fix |
|---|---|---|
| Fondo se ve genérico/plano | Matriz no matchea bien la marca | Agregar regla en matriz o mejorar prompt Claude Haiku |
| Producto descentrado entre fotos del mismo SKU | `enhance` no normaliza padding | Forzar canvas 2000x2000 con centro del producto calculado vía bbox |
| Mismo producto da fondos distintos entre runs | No se está usando `seed` compartido en `bg-generate` | Agrupar por marca y forzar seed estable |
| Desodorantes salen con vibe de perfume | La matriz defaultea a "premium" para marcas como Esika | Rama explícita por `productType:deodorant` ANTES de la marca |
| Bloqueador queda en fondo blanco, no playa | Fast mode de bg-generate no maneja escenarios complejos | Forzar Precise mode para `productType:sunscreen` |

---

## Módulos que este pipeline orquesta

| Módulo | Ruta | Uso |
|---|---|---|
| `upload` | `/api/upload` | Pre-upload |
| `analyze-image` | `/api/analyze-image` | Detectar productType + brand + packaging |
| `bg-remove` | `/api/bg-remove` | Aislar envase (browser WASM por defecto) |
| `enhance` | `/api/enhance` | Normalizar canvas + centrar + final color pop |
| `bg-generate` | `/api/bg-generate` | Fondo según matriz / Claude Haiku |
| `shadows` | `/api/shadows` | Contact o drop según matriz |

Ningún módulo se llama "pipeline-static-product" — se reusa lo que ya existe. Si falta un preset en `bg-generate`, se agrega al módulo, no al pipeline.
