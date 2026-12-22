# Pipeline Joyería

> Para: Unistyles (Curaçao) — **82 productos** (aretes, cadenas, anillos, pulseras, topos, candongas, sets)

**Última actualización:** 2026-08-09
**Estado:** Funcional. Reescrito para arreglar dos bugs que lo dejaban sin producir nada, y rediseñado con la UX por pasos del pipeline de lencería.
**Ruta API:** No tiene ruta propia — la página orquesta módulos desde el cliente.
**Página UI:** `/pipelines/jewelry`
**Config y prompts:** `unistudio/src/lib/pipelines/jewelry.ts`

---

## Qué produce

Cinco entregables por pieza, de una sola foto de celular:

| # | Salida | Para qué sirve | Obligatorio |
|---|---|---|---|
| 1 | **Foto de catálogo** (packshot fondo blanco + sombra de contacto) | Publicar en Mercado Libre, Shopify, ficha de producto | Sí |
| 2 | **Escena de lujo** (terciopelo, mármol, seda, luz cálida) | Instagram, web, campañas | Sí |
| 3 | **Detalle macro** (zoom al eslabón, la piedra, el broche) | Prueba del acabado; la foto que el cliente amplía antes de pagar | Sí |
| 4 | **En modelo** (la pieza puesta sobre una modelo IA) | Contexto de uso y escala | Opcional |
| 5 | **Video** (cámara girando sobre la escena de lujo) | Reels, Stories | Opcional |

El recorte transparente y el paso de nitidez son intermedios: alimentan a los cinco de arriba y no se guardan en la galería.

---

## Los dos bugs que estaban rompiendo todo

### 1. El upscale calculaba el presupuesto de píxeles al revés

`/api/upscale` limitaba la imagen de **entrada** a 2M píxeles. Real-ESRGAN no revienta por la entrada sino por el tensor de **salida**: 2M × escala 2 = 8M píxeles, y el modelo intenta reservar ~5.7 GiB de una sola vez en las GPU compartidas de Replicate (14.6 GiB). Resultado en producción:

```
Failed to run model "nightmareai/real-esrgan:f121d640…"
Prediction failed: CUDA out of memory.
```

Y como el paso hacía *hard fail*, una sola caída de GPU dejaba a la usuaria sin packshot, sin estante, sin detalle, sin modelo y sin video.

**Arreglo:**
- El presupuesto ahora es sobre la **salida** (`MAX_OUTPUT_PIXELS = 4_000_000`); la entrada se deriva de la escala (escala 2 → 1M px).
- Hasta 3 reintentos, cada uno con el presupuesto a la mitad.
- Si Real-ESRGAN se agota → caída automática a **Clarity** (otro backend, aguanta cuadros mayores).
- Si todo falla y el llamador pasó `softFail: true`, la ruta devuelve **200 con la imagen original** y `data.skipped = true`. El pipeline de joyería lo usa siempre.

### 2. `/api/jewelry-tryon` rechazaba 3 de los 7 sub-tipos

`VALID_TYPES` no incluía `studs`, `hoops` ni `set`, así que **topos, candongas y sets fallaban siempre el paso "En modelo" con HTTP 400**. Collar y anillo pasaban, por eso el bug estaba oculto. Se agregaron los 3 sub-tipos a `VALID_TYPES`, a `PLACEMENT_PROMPTS`, a `EXHIBIDOR_BG_PROMPTS` y a `JEWELRY_COSTS` en `src/lib/processing/jewelry.ts`.

---

## Flujo técnico

```
FOTO ORIGINAL
      │
      ├─ /api/upload ──────────────► URL pública
      └─ /api/product-features ────► ficha Vision (material, acabado, piedras)
                                     nunca bloquea: si falla, se usa la plantilla del sub-tipo
      │
      ▼
[1] /api/bg-remove ..................... recorte transparente        $0.01
      ▼
[2] /api/upscale (softFail: true) ...... 2x resolución               $0.02
      │                                  si falla → sigue con la original
      ▼
      ├──[3] /api/bg-generate ......... packshot fondo blanco        $0.05
      ├──[4] /api/bg-generate ......... escena de lujo               $0.05
      ├──[5] /api/macro-crop .......... detalle macro (sharp, sin IA)   $0
      └──[6] /api/jewelry-tryon
             mode 'referencia' ........ en modelo (opcional)         $0.04
             nano-banana edit con la foto real; respaldo Seedream 4 (ADR-0017)
      ▼
[7] /api/video (wan-2.2-fast) .......... video sobre [4] (opcional)  $0.05
```

Los pasos 3–6 corren en secuencia pero son **independientes entre sí**: cada uno decide si tiene con qué correr mirando el resultado de los anteriores. Ninguno aborta la cadena.

**Chequeo de identidad.** Después del packshot, la escena de lujo y el on-model, se dispara `/api/identity-check` en segundo plano. Si detecta que la joya cambió (oro → plata, otra piedra), pinta un aviso ámbar en la tarjeta. No bloquea el resultado.

---

## Por qué el detalle macro NO usa IA

Es la decisión de diseño más importante del pipeline. Una foto de detalle existe para **probarle al comprador** que el broche, los eslabones y el engaste son de verdad así. Un macro generado por IA inventa ese detalle — que es el peor modo de falla posible en joyería, porque es justo la foto que el cliente amplía antes de pagar.

`/api/macro-crop` (módulo nuevo, `src/lib/processing/macro-crop.ts`) recorta **píxeles reales** del PNG ya aislado, con `sharp`:

1. Una **máscara del producto**: el canal alpha si el recorte lo trae, o —si llegó aplanado sobre blanco, porque el proxy reencodea— la distancia al color de fondo medido en las esquinas.
2. Si Vision eligió una zona (`/api/jewelry-prompts`, modo `macro-region`), se acepta solo si tiene ≥6 % de producto, y se **recentra sobre el centro de masa de la pieza dentro de esa zona**. Vision suele acertar el área pero dejar la cadena rozando un borde.
3. Si no, una **imagen integral** sobre la máscara (64×64) encuentra la ventana con más producto; los empates se rompen hacia el centro de masa.
4. **Tope de ampliación 2.5×.** Si el recorte es chico, se agranda el recorte (macro menos cerrado) y, si la foto fuente es chica, la salida sale más chica. Nunca se estiran píxeles 7×.
5. `extract()` + `lanczos3` + `sharpen()` y compuesto sobre un fondo sobrio.

Medido el 2026-12-22 con una cadena curb: la pieza llegó aplanada, Vision eligió una zona casi vacía y el recorte de ~200 px se amplió a 1400 px. Salió pixelado y con la cadena en el borde. La compuerta anterior (desviación estándar del gris) aceptaba cualquier zona con un poco de cadena, y el respaldo sin alpha recortaba el centro de la imagen, que en una cadena está vacío. Cubierto por `src/__tests__/lib/macro-crop.test.ts`.

Costo: $0. Alucinación: cero.

---

## Sub-tipos y prompts

| subType | Escena de lujo | Modelo IA muestra | Zoom del macro |
|---|---|---|---|
| `earrings` | Terciopelo negro, luz cálida lateral | Orejas visibles, pelo recogido | 2.6× |
| `studs` | Terciopelo con macro de facetas | Close-up de lóbulo | 3.4× (pieza diminuta) |
| `hoops` | Terciopelo, luz siguiendo la curva | Oreja y mandíbula | 2.4× |
| `necklace` | **Ghost neckline** — ver abajo | Clavícula y escote | 2.2× |
| `ring` | Cojín de seda crema | Mano en pose, dedo anular | 3.0× |
| `bracelet` | Rampa acrílica sobre nogal | Muñeca relajada | 2.8× |
| `set` | Mármol Carrara, piezas coordinadas | Torso con orejas y escote | 2.0× |

### Ghost neckline (collares)

La referencia de fotografía de joyería para collares **no** es un busto de cuero: es la pieza colgando de un cuello invisible, con la caída que le da la gravedad. Un collar fotografiado plano se ve muerto en la ficha; colgado se lee el largo real y cómo cae el dije, que es exactamente lo que la compradora quiere saber. El `estantePrompt` de `necklace` pide explícitamente el efecto ghost mannequin sin busto ni persona.

### El guard `PRESERVE`

Todos los prompts de escena pasan por `withJewelryPreserve()`, que agrega:

> *preserve the EXACT jewelry piece from the input image — same shape, same metal color, same gems, same engravings, same proportions. Only modify the background/scene around it.*

Sin esto, un prompt que describe el ambiente puede disparar que Kontext reinterprete la joya y un collar dorado salga plateado.

---

## Costos por pieza

| Configuración | Costo |
|---|---|
| Solo las 3 fotos obligatorias (catálogo + lujo + detalle) | **$0.13** |
| Con foto en modelo | **$0.17** |
| Con foto en modelo y video | **$0.22** |

El detalle macro es gratis. El paso de nitidez cuesta $0.05 en vez de $0.02 si tiene que usar el respaldo Clarity, y $0 si se salta.

---

## UX

La página replica el patrón del pipeline de lencería: fase de configuración → fase de pipeline con una tarjeta vertical por paso. Cada tarjeta trae ícono, número, badge de estado, costo, botón "i" con documentación desplegable (qué hace / proveedor / tiempo / costo / qué puede fallar / qué podés hacer), comparador antes-después deslizable, vista grande al pasar el mouse (hover-intent de 180 ms) y **Aceptar / Rehacer / Saltar** por paso.

Las primitivas de UI viven en `unistudio/src/components/pipeline/primitives.tsx`, parametrizadas por props en vez de leer el i18n de lencería. **Pendiente:** migrar lencería a esas primitivas — hoy tiene sus propias copias inline, y ese archivo es zona activa de otra terminal (ver `COORDINATION.md`).

Todo el texto sale de `unistudio/src/lib/i18n/pipelines/jewelry.ts`, ES y EN con el mismo shape.

---

## Troubleshooting

| Síntoma | Causa | Qué hacer |
|---|---|---|
| `CUDA out of memory` en el paso de nitidez | La GPU compartida de Replicate se saturó | Ya no frena nada: el paso queda en "Saltado" con aviso ámbar y el resto corre igual |
| "En modelo" da HTTP 400 | Sub-tipo no soportado | Ya arreglado para los 7. Si vuelve a pasar, revisá que `VALID_TYPES` en `/api/jewelry-tryon` siga sincronizado con `JewelrySubType` |
| La joya cambia de color en la escena de lujo | Kontext reinterpretó la pieza (pasa con fotos de bajo contraste) | El aviso ámbar del chequeo de identidad lo señala. Rehacé el paso — varía entre intentos |
| El detalle macro apunta al lugar equivocado | El paso 1 dejó fondo pegado a la pieza | Rehacé el paso 1; el macro se recalcula solo |
| "En modelo" o "Escala" muestran otra pieza, o joyas de más | Era el diseño en dos tiempos: una modelo inventada (con joyas propias) + Kontext poniendo la pieza | Desde 2026-12-22 ([ADR-0017](../decisions/0017-joyeria-en-modelo-por-referencia.md)) la persona se genera **ya llevando la pieza**, con la foto real como referencia (nano-banana). El género lo decide Vision (`publico`; si la ficha no lo trae, `/api/jewelry-prompts` modo `audience`). Si un dije chico sale suavizado, el chequeo de identidad (`onModel`) lo marca en rojo: rehacé el paso |
| Toda la serie muestra una pieza algo distinta a la foto | El paso "Limpiar foto" (Kontext) regenera la imagen entera aunque no haya texto | Desde 2026-12-22 se salta si Vision dice `texto_superpuesto: false`. Si la ficha es vieja, tocá "Reanalizar" |
| El video falla | La escena de lujo no salió | Aceptá primero el paso 4; el video se arma sobre esa foto |
| El recorte se come parte de la cadena | Fondo cargado o poca luz | Foto sobre fondo liso y contrastante |

---

## Módulos que orquesta

| Módulo | Ruta | Uso |
|---|---|---|
| `upload` | `/api/upload` | Pre-upload |
| `product-features` | `/api/product-features` | Ficha Vision de ESTA pieza |
| `bg-remove` | `/api/bg-remove` | Aislar la pieza |
| `upscale` | `/api/upscale` | 2x con `softFail` y respaldo Clarity |
| `bg-generate` | `/api/bg-generate` | Packshot y escena de lujo |
| `macro-crop` | `/api/macro-crop` | Detalle macro con píxeles reales |
| `jewelry-tryon` | `/api/jewelry-tryon` | `mode: 'referencia'`: persona generada llevando la pieza (nano-banana → Seedream 4) |
| `identity-check` | `/api/identity-check` | Aviso si la joya cambió |
| `video` | `/api/video` | wan-2.2-fast sobre la escena de lujo |

---

## Experimento pendiente

La investigación de 2026 apunta a que **Seedream 4.5** gana en "hero shot" de metal y materiales, que es exactamente joyería, mientras que **Flux Kontext** sigue siendo el mejor preservando un producto real en una edición. Hoy usamos Kontext para las dos escenas porque preservar la pieza pesa más que el brillo. Vale medir Seedream para la escena de lujo (donde la fidelidad importa un poco menos que el impacto) — **no cambiado en este ciclo**, para no mover dos variables a la vez.
