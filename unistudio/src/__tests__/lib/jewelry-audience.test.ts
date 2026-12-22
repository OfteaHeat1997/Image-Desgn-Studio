/**
 * Paso "En modelo" de Joyería (ADR-0017). Medido 2026-12-22: una cadena curb de
 * hombre salía en una modelo que ya traía cadenita, aretes y pulsera.
 */
import { genderizePrompt } from '@/lib/pipelines/jewelry';
import { buildReferencePrompt } from '@/lib/processing/jewelry';

describe('buildReferencePrompt', () => {
  it('pieza de hombre → un hombre con camisa, sin ninguna "woman"', () => {
    const p = buildReferencePrompt({ type: 'necklace', publico: 'hombre' });
    expect(p).toMatch(/a man\b/);
    expect(p).toMatch(/shirt/);
    expect(p).not.toMatch(/woman/i);
  });

  it('siempre prohíbe otras joyas y exige el mismo grosor', () => {
    for (const publico of ['hombre', 'mujer', undefined] as const) {
      const p = buildReferencePrompt({ type: 'bracelet', publico });
      expect(p).toMatch(/NO other jewelry/);
      expect(p).toMatch(/THICKNESS/);
    }
  });

  it('cada tipo va a su parte del cuerpo', () => {
    expect(buildReferencePrompt({ type: 'bracelet' })).toMatch(/wrist/);
    expect(buildReferencePrompt({ type: 'ring' })).toMatch(/ring finger/);
    expect(buildReferencePrompt({ type: 'hoops' })).toMatch(/ear/);
    expect(buildReferencePrompt({ type: 'necklace' })).toMatch(/neck/);
  });

  it('la foto de escala sostiene la pieza y no usa la dirección de colocación', () => {
    const p = buildReferencePrompt({
      type: 'necklace',
      scale: true,
      placementDirection: 'the chain rests on the collarbone',
    });
    expect(p).toMatch(/holding/);
    expect(p).toMatch(/NOT wearing/);
    expect(p).not.toMatch(/collarbone/);
  });
});

describe('genderizePrompt', () => {
  it('la dirección vieja de Vision ("woman") se adapta a una pieza de hombre', () => {
    const p = genderizePrompt('the chain rests on her collarbone, the woman looks at camera', 'hombre');
    expect(p).not.toMatch(/woman|\bher\b/i);
    expect(genderizePrompt('the woman', 'mujer')).toBe('the woman');
  });
});

describe('removeWhiteFrame', () => {
  const mk = async (frame: number) => {
    const sharp = (await import('sharp')).default;
    const inner = await sharp({ create: { width: 300 - 2 * frame, height: 400 - 2 * frame, channels: 3, background: '#bfbfbf' } }).png().toBuffer();
    const img = await sharp({ create: { width: 300, height: 400, channels: 3, background: '#ffffff' } })
      .composite([{ input: inner, left: frame, top: frame }]).png().toBuffer();
    return `data:image/png;base64,${img.toString('base64')}`;
  };

  it('sin marco devuelve la misma URL (no sube nada)', async () => {
    const { removeWhiteFrame } = await import('@/lib/processing/jewelry');
    const url = await mk(0);
    await expect(removeWhiteFrame(url)).resolves.toBe(url);
  });
});
