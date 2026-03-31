/**
 * Generate structured effects for all cards.
 *
 * Usage: npx tsx tools/generate-effects/generate.ts
 *
 * This script reads cards.json and outputs cards-with-effects.json
 * with structuredAbilities populated for each card.
 *
 * The actual effect generation is done by the Claude API or manually.
 * This script handles the scaffolding, validation, and merging.
 */

import { readFileSync, writeFileSync } from 'fs';
import { resolve } from 'path';

const CARDS_PATH = resolve(import.meta.dirname ?? '.', '../../packages/cards/src/data/cards.json');
const OUTPUT_PATH = resolve(import.meta.dirname ?? '.', '../../packages/cards/src/data/cards-with-effects.json');
const EFFECTS_PATH = resolve(import.meta.dirname ?? '.', './generated-effects.json');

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

  // Load generated effects if they exist
  let effects: Record<string, any[]> = {};
  try {
    effects = JSON.parse(readFileSync(EFFECTS_PATH, 'utf8'));
  } catch {
    console.log('No generated-effects.json found. Creating empty template.');
  }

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

  // If no effects file exists, generate a template showing what's needed
  if (Object.keys(effects).length === 0) {
    const template: Record<string, string> = {};
    const seen = new Set<string>();
    for (const card of cards) {
      if (!card.text || !card.text.trim()) continue;
      const key = card.name + '|' + card.set;
      if (seen.has(key)) continue;
      seen.add(key);
      template[card.id] = card.text;
    }
    writeFileSync(
      resolve(import.meta.dirname ?? '.', './cards-needing-effects.json'),
      JSON.stringify(template, null, 2),
    );
    console.log(`Template written with ${Object.keys(template).length} cards needing effects.`);
  }
}

main();
