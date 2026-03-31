import { z } from 'zod';
import type { NormalizedCard } from './normalize.js';

const KeywordInstanceSchema = z.object({
  keyword: z.string(),
  value: z.number().nullable(),
});

const CardSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  set: z.string(),
  collectorNumber: z.string(),
  cardType: z.enum(['UNIT', 'SPELL', 'GEAR', 'LEGEND', 'BATTLEFIELD', 'RUNE', 'LANDMARK']),
  domains: z.array(z.enum(['FURY', 'CALM', 'MIND', 'BODY', 'CHAOS', 'ORDER', 'COLORLESS'])),
  rarity: z.enum(['COMMON', 'UNCOMMON', 'RARE', 'EPIC', 'SHOWCASE']),
  energyCost: z.number().min(0),
  powerCost: z.number().min(0),
  might: z.number().nullable(),
  keywords: z.array(KeywordInstanceSchema),
  abilities: z.array(z.never()).default([]),
  text: z.string(),
  flavorText: z.string(),
  spellSpeed: z.enum(['ACTION', 'REACTION']).nullable(),
  imageUrl: z.string(),
  thumbnailUrl: z.string(),
  artist: z.string(),
  championName: z.string().nullable(),
  isSignature: z.boolean(),
});

export interface ValidationResult {
  valid: NormalizedCard[];
  errors: { card: NormalizedCard; issues: string[] }[];
}

/**
 * Validate normalized cards against the canonical schema.
 */
export function validateCards(cards: NormalizedCard[]): ValidationResult {
  const valid: NormalizedCard[] = [];
  const errors: { card: NormalizedCard; issues: string[] }[] = [];

  for (const card of cards) {
    const result = CardSchema.safeParse(card);
    if (result.success) {
      valid.push(card);
    } else {
      errors.push({
        card,
        issues: result.error.issues.map(i => `${i.path.join('.')}: ${i.message}`),
      });
    }
  }

  return { valid, errors };
}
