/**
 * Paso "En modelo" de Joyería: la persona sigue al público de la pieza y nunca
 * lleva joyas propias (2026-12-22: cadena curb de hombre salía en una modelo
 * que ya tenía cadenita, aretes y pulsera).
 */
import {
  getJewelryConfig,
  modelPromptFor,
  audienceToGender,
  NO_JEWELRY_ON_MODEL,
} from '@/lib/pipelines/jewelry';

describe('modelPromptFor', () => {
  it('una pieza de hombre no deja ninguna "woman" en el prompt', () => {
    for (const t of ['necklace', 'ring', 'bracelet', 'earrings', 'set'] as const) {
      const p = modelPromptFor(getJewelryConfig(t).modelPrompt, 'hombre');
      expect(p).not.toMatch(/woman|french-tip/i);
      expect(p).toMatch(/\bman\b/);
    }
  });

  it('siempre pide a la persona sin joyas propias', () => {
    expect(modelPromptFor('a woman', 'mujer')).toContain(NO_JEWELRY_ON_MODEL);
    expect(modelPromptFor('a woman', undefined)).toContain(NO_JEWELRY_ON_MODEL);
  });

  it('el género sigue al público; sin dato queda como antes (mujer)', () => {
    expect(audienceToGender('hombre')).toBe('male');
    expect(audienceToGender('mujer')).toBe('female');
    expect(audienceToGender(undefined)).toBe('female');
  });
});
