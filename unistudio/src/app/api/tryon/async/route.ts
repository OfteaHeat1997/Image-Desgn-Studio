// =============================================================================
// Try-on ASÍNCRONO — para proveedores que tardan más que el límite de Vercel
//
// POR QUÉ EXISTE: Leffa es el único proveedor verificado que RESPETA la silueta
// real del producto (escote, cobertura, paneles de malla) en vez de redibujarla
// como hace SeedDream. Pero tarda ~236s medidos, y la ruta /api/tryon corre
// dentro de una función de Vercel limitada a 300s: con arranque en frío + red se
// pasaba y devolvía FUNCTION_INVOCATION_TIMEOUT. Subir maxDuration no sirve — el
// plan de esta cuenta no admite más de 300s (probado: con 800 Vercel descarta el
// valor y aplica el default de 60s, que rompe TODO el Paso 2).
//
// La solución correcta es no esperar dentro de la función:
//   POST /api/tryon/async  → encola en fal y devuelve request_id al instante
//   GET  /api/tryon/async  → consulta estado; cuando termina devuelve la imagen
// El cliente consulta cada pocos segundos. Ninguna llamada dura más de unos
// segundos, así que el límite de Vercel deja de importar.
// =============================================================================

import { NextRequest, NextResponse } from 'next/server';
import sharp from 'sharp';
import { submitFal, getFalStatus, ensureFalAccessibleUrl, uploadToFalStorage } from '@/lib/api/fal';
import { getUwearAvatarAsset } from '@/lib/api/uwear';
import { withApiErrorHandler, requireFields } from '@/lib/api/route-helpers';

/** Mapea nuestras categorías a las de Leffa. */
function leffaGarmentType(category: string): string {
  if (category === 'bottoms') return 'lower_body';
  if (category === 'one-pieces' || category === 'dresses') return 'dresses';
  return 'upper_body';
}

export const POST = withApiErrorHandler('tryon-async', async (request: NextRequest) => {
  const body = (await request.json()) as {
    modelImage?: string;
    garmentImage?: string;
    category?: string;
    /** true = Foto Espalda: usar la vista trasera real del avatar como modelo. */
    backView?: boolean;
    /** true = Foto Lateral: usar la vista de perfil real del avatar como modelo. */
    sideView?: boolean;
    /** Motor de try-on: 'fashn' (maskless, para la espalda) o Leffa por defecto. */
    engine?: 'leffa' | 'fashn';
  };
  // La lateral usa el MISMO mecanismo que la espalda. El prompt no alcanza:
  // pedirle a Uwear "girate 90 grados" devolvia siempre una foto de frente,
  // porque un try-on no puede rotar a nadie — si la modelo de entrada esta de
  // frente, la salida esta de frente. El avatar de Uwear ya trae el perfil real
  // (asset_role "full_body_side"), asi que se usa esa foto como entrada y el
  // giro deja de depender de convencer al modelo.
  const avatarRole = body.backView
    ? ('full_body_back' as const)
    : body.sideView
      ? ('full_body_side' as const)
      : null;
  // Con backView la modelo la pone el servidor (asset full_body_back del avatar
  // de Uwear), asi que modelImage no solo es opcional: es que la que mande el
  // cliente se DESCARTA. Exigirla obligaba a la pagina a generar una modelo de
  // $0.055 y ~40s para tirarla a la basura en la linea siguiente.
  const required = avatarRole ? ['garmentImage'] : ['modelImage', 'garmentImage'];
  const missing = requireFields(body as Record<string, unknown>, required);
  if (missing) return missing;

  // FOTO ESPALDA. El paso estaba mal disenado de raiz: pedia a model-create una
  // modelo "de espaldas" y le pegaba la prenda con un try-on. Pero SeedDream
  // ignora el back-view y devuelve OTRA persona DE FRENTE, y un try-on no puede
  // rotar a nadie — si recibe una modelo de frente, devuelve una foto de frente.
  // Por eso fallaba igual con Leffa y con Uwear: el proveedor nunca fue el
  // problema, la imagen de entrada lo era.
  //
  // Los avatares de Uwear ya traen la vista trasera lista (asset_role
  // "full_body_back") del MISMO avatar. Usarla como imagen de la modelo vuelve el
  // paso determinista: misma mujer, espalda real, sin generar nada. Combinada con
  // la foto REAL de la espalda del producto que sube la usuaria, el try-on por fin
  // tiene las dos entradas correctas.
  let modelImage = body.modelImage ?? '';
  if (avatarRole) {
    const avatarId = Number(process.env.UWEAR_AVATAR_ID?.trim() || 21663);
    const backUrl = await getUwearAvatarAsset(avatarId, avatarRole);
    if (backUrl) {
      // El avatar SOLO tiene la espalda en 'full_body_back' (no existe un
      // 'upper_body_back'), asi que la modelo salia de cuerpo entero y lejos: el
      // broche y la banda —que son el motivo de esta foto— quedaban ilegibles.
      // Recortamos al torso ANTES del try-on para que Leffa trabaje sobre un
      // encuadre cercano y el resultado sea un 3/4 de espalda con el detalle
      // visible. Si el recorte falla, seguimos con la foto entera.
      try {
        const buf = Buffer.from(await (await fetch(backUrl)).arrayBuffer());
        const meta = await sharp(buf).metadata();
        const w = meta.width ?? 0;
        const h = meta.height ?? 0;
        if (w && h) {
          // ENCUADRE VERTICAL, NO SOLO RECORTE SUPERIOR.
          //
          // Antes se tomaba el 42% superior a ANCHO COMPLETO. El limite vertical
          // es correcto y hay que conservarlo: con 55% el encuadre llegaba a la
          // cadera y salia la modelo desnuda de la cintura para abajo, porque el
          // avatar de espalda no siempre trae prenda inferior y el warp de Leffa
          // termina de borrarla. Eso no puede llegar a un catalogo.
          //
          // El problema era el ANCHO. Un recorte ancho y bajo deja a la modelo
          // chiquita en el centro, y Leffa lo devuelve con bandas blancas arriba
          // y abajo al encajarlo en su aspecto de salida. El broche y la banda
          // —el motivo entero de esta foto— quedaban ilegibles.
          //
          // Ahora se recorta una ventana VERTICAL 3:4 centrada en el torso: mismo
          // techo de seguridad, pero la espalda ocupa el cuadro.
          const top = Math.round(h * 0.06); // apenas por encima de la cabeza
          const cropH = Math.min(Math.round(h * 0.40), h - top);
          const cropW = Math.min(w, Math.round(cropH * 0.75)); // retrato 3:4
          const left = Math.max(0, Math.round((w - cropW) / 2));
          const cropped = await sharp(buf)
            .extract({ left, top, width: cropW, height: cropH })
            .png()
            .toBuffer();
          modelImage = await uploadToFalStorage(cropped, 'image/png', 'avatar-back-torso.png');
          console.log(`[tryon-async] Foto Espalda: full_body_back del avatar ${avatarId} recortado a ventana 3:4 del torso`);
        } else {
          modelImage = backUrl;
        }
      } catch (e) {
        console.warn('[tryon-async] no se pudo recortar la espalda del avatar, uso la foto entera:', e instanceof Error ? e.message : e);
        modelImage = backUrl;
      }
    } else {
      console.warn('[tryon-async] no se pudo leer full_body_back del avatar — sigo con la modelo recibida');
    }
  }

  // Sin backView el cliente ya no manda modelImage, asi que si el asset del
  // avatar no se pudo leer nos quedamos sin nada. Fallar con un mensaje que diga
  // que hacer es mejor que mandar una cadena vacia a fal y recibir un 422 opaco.
  if (!modelImage) {
    return NextResponse.json(
      {
        success: false,
        error: 'No se pudo obtener la vista trasera del avatar de Uwear. Revisá UWEAR_API_KEY y UWEAR_AVATAR_ID.',
      },
      { status: 502 },
    );
  }

  const humanImageUrl = await ensureFalAccessibleUrl(modelImage);
  let garmentImageUrl = await ensureFalAccessibleUrl(body.garmentImage!);

  // AJUSTAR EL RECORTE A LA PRENDA ANTES DEL WARP (Foto Espalda / FASHN).
  //
  // El aislado de grounded-sam devuelve la prenda en su lugar original dentro
  // del lienzo entero de la foto: en la ref 011473 la prenda ocupaba 241x226 px
  // de 486x596 (~19% del cuadro), descentrada. FASHN la escalaba mal, el bra
  // quedaba corto sobre la espalda del avatar y por el hueco asomaba el top
  // BLANCO del avatar (la "mancha blanca") y salian parches en la piel.
  //
  // Medido 2026-11-11 en produccion, mismo avatar, misma prenda: recorte tal
  // cual → mancha blanca + piel manchada; recorte ajustado al bounding box con
  // 6% de margen blanco → sin mancha, piel limpia, malla y banda en su lugar.
  // Es el arreglo que quedo anotado en el revert b9c6a36.
  //
  // Solo para FASHN (hoy solo lo usa la Foto Espalda). Si algo falla seguimos
  // con la prenda original: un resultado imperfecto es mejor que ninguno.
  if (body.engine === 'fashn') {
    try {
      const gRes = await fetch(garmentImageUrl);
      if (gRes.ok) {
        const raw = Buffer.from(await gRes.arrayBuffer());
        // Fondo blanco: el aislado viene sobre blanco opaco (o transparente,
        // que flatten convierte a blanco) — trim corta todo lo uniforme.
        const flat = await sharp(raw).flatten({ background: '#ffffff' }).png().toBuffer();
        const before = await sharp(flat).metadata();
        const t = await sharp(flat).trim({ threshold: 12 }).toBuffer({ resolveWithObject: true });
        const shrunk = t.info.width < (before.width ?? 0) || t.info.height < (before.height ?? 0);
        if (shrunk) {
          const pad = Math.round(Math.max(t.info.width, t.info.height) * 0.06);
          const fitted = await sharp(t.data)
            .extend({ top: pad, bottom: pad, left: pad, right: pad, background: '#ffffff' })
            .png()
            .toBuffer();
          garmentImageUrl = await uploadToFalStorage(fitted, 'image/png', 'garment-fitted.png');
          console.log(
            `[tryon-async] prenda ajustada al bounding box: ${before.width}x${before.height} → ${t.info.width + 2 * pad}x${t.info.height + 2 * pad}`,
          );
        }
        // SIEMPRE MANDAR LA VERSION APLANADA SOBRE BLANCO. Antes solo se subia
        // si el trim recortaba algo; un recorte ya ajustado (Photoroom ghost)
        // llegaba a FASHN como PNG transparente y FASHN devolvio el bra negro
        // 011473 en BLANCO (2026-12-22, Foto Frontal). Con fondo blanco opaco
        // sale con su color real (medido el mismo dia con la foto sobre blanco).
        else {
          garmentImageUrl = await uploadToFalStorage(flat, 'image/png', 'garment-flat.png');
          console.log('[tryon-async] prenda aplanada sobre blanco (sin recorte)');
        }
      }
    } catch (e) {
      console.warn('[tryon-async] no se pudo ajustar la prenda, sigo con la original:', e instanceof Error ? e.message : e);
    }
  }

  // MOTOR: FASHN MASKLESS PARA LA ESPALDA.
  //
  // Leffa perdia los tirantes por una razon estructural, no por un parametro mal
  // puesto: su mascara es el AutoMasker de CatVTON, que trata el PELO como region
  // protegida. En una modelo de espaldas el pelo cae justo sobre el cruce de
  // tirantes, asi que esa zona nunca puede recibir tela. Ningun parametro del
  // endpoint de fal toca la mascara — no hay perilla que girar.
  //
  // FASHN v1.6 con segmentation_free trabaja en espacio de pixeles SIN mascara,
  // asi que la causa desaparece de raiz. Ademas moderation_level 'permissive' es
  // el default y nunca se seteaba: la creencia de que "FASHN bloquea lenceria"
  // venia de una prueba vieja.
  //
  // Solo la espalda cambia de motor. El perfil y el resto siguen con Leffa, que
  // ahi funciona.
  const useFashn = body.engine === 'fashn';
  const queued = useFashn
    ? await submitFal('fal-ai/fashn/tryon/v1.6', {
        model_image: humanImageUrl,
        garment_image: garmentImageUrl,
        category: body.category === 'bottoms' ? 'bottoms' : body.category === 'one-pieces' ? 'one-pieces' : 'tops',
        mode: 'quality',
        // LA MANCHA BLANCA ERA LA ROPA DEL AVATAR, NO UN ERROR DE LA IA.
        //
        // Con segmentation_free:true FASHN hace exactamente lo que dice su doc:
        // "ajustar la prenda SIN segmentar la ropa existente, permitiendo capas
        // encima". O sea: NO le saca al avatar lo que ya tiene puesto. El avatar
        // full_body_back de Uwear viene vestido — se ve en el resultado: el
        // pantalon blanco queda intacto porque nadie se lo toco.
        //
        // Como la foto de espalda que sube la usuaria suele ser un 3/4 girado y
        // el avatar esta de espaldas rectas, la silueta no calza: por un costado
        // el bra negro queda corto y asoma el top BLANCO del avatar. Eso era la
        // "copa blanca" con borde de encaje sobre el omoplato — el borde del top
        // del avatar, no una alucinacion.
        //
        // SE PROBO false Y EL PASO DEJO DE DAR RESULTADO — REVERTIDO.
        // En false FASHN segmenta y QUITA la prenda del avatar antes de vestirla,
        // que en teoria es lo correcto. En la practica el paso dejo de devolver
        // imagen (2026-08-10, reportado por la usuaria minutos despues del deploy),
        // asi que volvemos a true: la mancha blanca es un defecto visible, pero un
        // paso que no entrega nada es peor.
        //
        // Queda escrito el hallazgo para no volver a diagnosticarlo de cero: la
        // mancha NO es una alucinacion, es el top del avatar. El arreglo correcto
        // NO pasa por esta bandera, sino por que la silueta de entrada calce:
        // recortar el cutout al bounding box de la prenda antes del warp.
        // HECHO 2026-11-11 (bloque "AJUSTAR EL RECORTE" mas arriba), medido:
        // con la prenda ajustada la mancha desaparece sin tocar esta bandera.
        segmentation_free: true,
        moderation_level: 'permissive',
        garment_photo_type: 'flat-lay',
      })
    : await submitFal('fal-ai/leffa/virtual-tryon', {
        human_image_url: humanImageUrl,
        garment_image_url: garmentImageUrl,
        garment_type: leffaGarmentType(body.category ?? 'tops'),
      });

  return NextResponse.json({
    success: true,
    data: {
      requestId: queued.request_id,
      statusUrl: queued.status_url,
      responseUrl: queued.response_url,
      provider: useFashn ? 'fashn' : 'leffa',
    },
  });
});

export const GET = withApiErrorHandler('tryon-async', async (request: NextRequest) => {
  const statusUrl = request.nextUrl.searchParams.get('statusUrl');
  const responseUrl = request.nextUrl.searchParams.get('responseUrl');
  if (!statusUrl) {
    return NextResponse.json({ success: false, error: 'Falta statusUrl.' }, { status: 400 });
  }

  const status = await getFalStatus(statusUrl);

  if (status.status === 'COMPLETED') {
    const target = status.response_url ?? responseUrl;
    if (!target) {
      return NextResponse.json({ success: false, error: 'Trabajo completado pero sin URL de resultado.' });
    }
    const res = await fetch(target, {
      headers: { Authorization: `Key ${process.env.FAL_KEY?.trim() ?? ''}` },
    });
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      return NextResponse.json({ success: false, error: `No se pudo leer el resultado (${res.status}): ${t.slice(0, 200)}` });
    }
    const result = (await res.json()) as { images?: Array<{ url?: string }>; image?: { url?: string } };
    const url = result?.images?.[0]?.url ?? result?.image?.url;
    if (!url) {
      return NextResponse.json({ success: false, error: 'El proveedor terminó pero no devolvió imagen.' });
    }

    // QUITAR EL ACOLCHADO BLANCO DE LEFFA.
    //
    // Leffa encaja su salida en un aspecto fijo y rellena el sobrante con BLANCO
    // SOLIDO. Esas bandas quedan DENTRO del archivo, asi que la Foto Espalda se
    // veia distinta a todas las demas: franja blanca arriba, la foto real (fondo
    // gris de estudio) en una banda del medio, franja blanca abajo. Al lado de
    // las fotos de Uwear —gris parejo de borde a borde— cantaba.
    //
    // Recortar el borde uniforme es determinista: sharp mide el color de los
    // bordes y corta solo lo que es macizo. Si no hay acolchado no hace nada, y
    // si el recorte falla devolvemos la imagen tal cual — nunca perdemos el
    // resultado por intentar emprolijarlo.
    let finalUrl = url;
    try {
      const imgRes = await fetch(url);
      if (imgRes.ok) {
        const raw = Buffer.from(await imgRes.arrayBuffer());
        const trimmed = await sharp(raw).trim({ threshold: 12 }).png().toBuffer();
        const before = await sharp(raw).metadata();
        const after = await sharp(trimmed).metadata();
        // Solo subimos si realmente se recorto algo; asi evitamos una subida
        // inutil en el caso normal.
        if (after.height && before.height && after.height < before.height - 8) {
          finalUrl = await uploadToFalStorage(trimmed, 'image/png', 'back-trimmed.png');
          console.log(`[tryon-async] acolchado blanco recortado: ${before.width}x${before.height} → ${after.width}x${after.height}`);
        }
      }
    } catch (e) {
      console.warn('[tryon-async] no se pudo recortar el acolchado, devuelvo la imagen original:', e instanceof Error ? e.message : e);
    }

    return NextResponse.json({
      success: true,
      data: { done: true, url: finalUrl, provider: 'leffa', cost: 0.04 },
    });
  }

  return NextResponse.json({
    success: true,
    data: { done: false, status: status.status, provider: 'leffa' },
  });
});
