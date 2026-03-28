/**
 * Generate structured effects for all cards.
 *
 * Usage: npx tsx tools/generate-effects/generate.ts
 *
 * This script reads cards.json and uses the text-to-effects parser
 * to generate structuredAbilities for each card. It writes both:
 * - generated-effects.json (the effects data)
 * - cards-with-effects.json (cards merged with effects)
 */

import { readFileSync, writeFileSync } from 'fs';
import { resolve } from 'path';
import { generateAllEffects } from './text-to-effects.js';

const CARDS_PATH = resolve(import.meta.dirname ?? __dirname ?? '.', '../../packages/cards/src/data/cards.json');
const OUTPUT_PATH = resolve(import.meta.dirname ?? __dirname ?? '.', '../../packages/cards/src/data/cards-with-effects.json');
const EFFECTS_PATH = resolve(import.meta.dirname ?? __dirname ?? '.', './generated-effects.json');

interface CardDef {
  id: string;
  name: string;
  cardType: string;
  text: string;
  domains: string[];
  energyCost: number;
  powerCost: number;
  might: number | null;
  keywords: { keyword: string; value: number | null }[];
  structuredAbilities?: any[];
  [key: string]: any;
}

function main() {
  const cards: CardDef[] = JSON.parse(readFileSync(CARDS_PATH, 'utf8'));

  // Generate effects from card text using the parser
  const effects = generateAllEffects(cards);

  // Write the generated effects
  writeFileSync(EFFECTS_PATH, JSON.stringify(effects, null, 2));

  // Count stats
  let withEffects = 0;
  let withoutEffects = 0;
  let noText = 0;

  // Merge effects into cards
  const output = cards.map(card => {
    if (!card.text || !card.text.trim()) {
      noText++;
      return card;
    }

    const cardEffects = effects[card.id];
    if (cardEffects) {
      withEffects++;
      return { ...card, structuredAbilities: cardEffects };
    }

    withoutEffects++;
    return card;
  });

  // Write output
  writeFileSync(OUTPUT_PATH, JSON.stringify(output, null, 2));

  console.log(`Cards processed: ${cards.length}`);
  console.log(`With effects: ${withEffects}`);
  console.log(`Without effects: ${withoutEffects}`);
  console.log(`No text (runes etc): ${noText}`);
  console.log(`Output written to: ${OUTPUT_PATH}`);
}

main();
