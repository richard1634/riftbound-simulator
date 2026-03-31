/**
 * Generate structured effects for all cards and merge into cards.json.
 *
 * Usage: npx tsx tools/generate-effects/run.ts
 */

import { readFileSync, writeFileSync } from 'fs';
import { resolve } from 'path';
import { generateAllEffects } from './text-to-effects.js';

import { fileURLToPath } from 'url';
import { dirname } from 'path';
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const CARDS_PATH = resolve(__dirname, '../../packages/cards/src/data/cards.json');
const OUTPUT_PATH = resolve(__dirname, './generated-effects.json');
const MERGED_PATH = resolve(__dirname, '../../packages/cards/src/data/cards.json');

const cards = JSON.parse(readFileSync(CARDS_PATH, 'utf8'));
const effects = generateAllEffects(cards);

// Write standalone effects file
writeFileSync(OUTPUT_PATH, JSON.stringify(effects, null, 2));

// Merge into cards
let withEffects = 0;
let manualOnly = 0;
let noText = 0;

const merged = cards.map((card: any) => {
  const cardEffects = effects[card.id];
  if (!cardEffects) {
    if (!card.text || !card.text.trim()) noText++;
    return card;
  }

  withEffects++;
  const hasManual = cardEffects.some((a: any) => a.effects.some((e: any) => e.type === 'MANUAL'));
  const allManual = cardEffects.every((a: any) => a.effects.every((e: any) => e.type === 'MANUAL'));
  if (allManual) manualOnly++;

  return { ...card, structuredAbilities: cardEffects };
});

writeFileSync(MERGED_PATH, JSON.stringify(merged, null, 2));

console.log(`Total cards: ${cards.length}`);
console.log(`With structured effects: ${withEffects}`);
console.log(`  Fully auto-resolved: ${withEffects - manualOnly}`);
console.log(`  Manual only: ${manualOnly}`);
console.log(`No text (runes etc): ${noText}`);
console.log(`Effects written to: ${OUTPUT_PATH}`);
console.log(`Merged cards written to: ${MERGED_PATH}`);
