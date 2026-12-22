# ADR-0016 — La Foto Frontal vuelve a Uwear, esperando desde el navegador

- **Estado:** Aceptado
- **Fecha:** 2026-12-22
- **Decide:** Paula Salazar
- **Afecta a:** Pipeline Lencería, paso `tryon`; nueva ruta `/api/tryon/uwear-async`; `src/lib/api/uwear-tryon.ts`. Reemplaza a [ADR-0015](0015-foto-frontal-fashn-avatar.md) como default; FASHN queda como opción rápida.

## Contexto

[ADR-0015](0015-foto-frontal-fashn-avatar.md) pasó la Foto Frontal a FASHN porque Uwear no entregaba. Más tarde, el mismo día, Uwear **sí entregó** las generaciones atascadas, con el bra `011473` fiel (ganchos, malla, satén), pero 20 a 40 minutos después de pedirlas. FASHN funciona, pero pierde textura. La usuaria decidió que Uwear es el proveedor que da la calidad. El problema no era Uwear: era que `/api/tryon` lo esperaba dentro de una función de Vercel con tope de 300 s.

## Decisión

"Recomendado" usa Uwear por cola: `POST /api/tryon/uwear-async` registra la prenda y pide la generación (unos segundos), y el navegador consulta `GET /api/tryon/uwear-async?id=` cada 6 s, hasta 45 min. La creación del pedido vive en `src/lib/api/uwear-tryon.ts`, compartida con `/api/tryon` para no duplicar el paso.

## Alternativas consideradas

| Alternativa | Por qué no |
|---|---|
| Quedarse con FASHN (ADR-0015) | Pierde textura; la usuaria eligió calidad sobre velocidad |
| Subir `maxDuration` | El plan no admite más de 300 s; Uwear tardaba hasta 40 min |
| `seedream-v4-5` dentro de Uwear | `400 Model 'seedream-v4-5' is not active` (2026-12-22) |

## Consecuencias

**Positivas:** se recupera la calidad de Uwear y ninguna función de Vercel espera más de unos segundos.

**Negativas / costo asumido:** si la cola de Uwear está lenta, la usuaria espera minutos con el paso abierto. Cerrar la pestaña corta la espera (la foto igual aparece en platform.uwear.ai → Results).

## Evidencia

2026-12-22: generaciones 1292203–1292218 en `Queued`/`Created` según `GET /generations`; la foto de la 1292207 apareció terminada en platform.uwear.ai, fiel al producto, mucho después del corte de 270 s.
