/**
 * Generate structured effects for all cards using Claude API.
 *
 * Usage:
 *   npx tsx tools/generate-effects/llm-generate.ts --diff     # preview changes
 *   npx tsx tools/generate-effects/llm-generate.ts --apply    # write changes
 *   npx tsx tools/generate-effects/llm-generate.ts --only-ids=id1,id2 --apply
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createHash } from 'crypto';
import Anthropic from '@anthropic-ai/sdk';
import { config } from 'dotenv';
import { buildSystemPrompt } from './schema-prompt.js';
import { validateStructuredAbilities } from './validate.js';
import { normalizeStructuredAbilities } from './normalize-effects.js';

// ── Setup ──
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

config({ path: resolve(__dirname, '../../.env') });

const CARDS_PATH = resolve(__dirname, '../../packages/cards/src/data/cards.json');
const OUTPUT_PATH = resolve(__dirname, '../../packages/cards/src/data/cards.json');
const EFFECTS_PATH = resolve(__dirname, './generated-effects.json');
const CARDS_WITH_EFFECTS_PATH = resolve(__dirname, '../../packages/cards/src/data/cards-with-effects.json');
const DIFF_REPORT_PATH = resolve(__dirname, './diff-report.json');
const CACHE_DIR = resolve(__dirname, './.cache');

// ── Parse CLI args ──
const args = process.argv.slice(2);
const isDiff = args.includes('--diff');
const isApply = args.includes('--apply');
const isNormalizeOnly = args.includes('--normalize-only');
const onlyIdsArg = args.find(a => a.startsWith('--only-ids='));
const onlyIds = onlyIdsArg ? new Set(onlyIdsArg.split('=')[1]!.split(',')) : null;
const excludeUNL = !args.includes('--include-unl');

if (!isDiff && !isApply && !isNormalizeOnly) {
  console.log('Usage:');
  console.log('  npx tsx llm-generate.ts --diff              Preview changes (no writes)');
  console.log('  npx tsx llm-generate.ts --apply             Generate and write changes');
  console.log('  npx tsx llm-generate.ts --only-ids=a,b --apply  Specific cards only');
  console.log('  npx tsx llm-generate.ts --include-unl --apply   Include UNL set');
  console.log('  npx tsx llm-generate.ts --normalize-only        Normalize existing data (no API calls)');
  process.exit(0);
}

// ── Types ──
interface CardDef {
  id: string;
  name: string;
  cardType: string;
  text: string;
  set: string;
  domains: string[];
  energyCost: number;
  powerCost: number;
  might: number | null;
  keywords: { keyword: string; value: number | null }[];
  structuredAbilities?: any[];
  [key: string]: any;
}

interface DiffEntry {
  cardId: string;
  cardName: string;
  cardType: string;
  status: 'unchanged' | 'fixed' | 'new_ability' | 'validation_failed' | 'api_error';
  oldAbilityCount: number;
  newAbilityCount: number;
  details: string;
}

// ── Cache ──
function getCacheKey(card: CardDef): string {
  const hash = createHash('sha256')
    .update(card.text + '|' + card.cardType + '|' + JSON.stringify(card.keywords))
    .digest('hex')
    .slice(0, 16);
  return `${card.id}_${hash}`;
}

function getCached(card: CardDef): any[] | null {
  const key = getCacheKey(card);
  const path = resolve(CACHE_DIR, `${key}.json`);
  if (existsSync(path)) {
    try {
      return JSON.parse(readFileSync(path, 'utf8'));
    } catch { return null; }
  }
  return null;
}

function setCache(card: CardDef, abilities: any[]) {
  if (!existsSync(CACHE_DIR)) mkdirSync(CACHE_DIR, { recursive: true });
  const key = getCacheKey(card);
  writeFileSync(resolve(CACHE_DIR, `${key}.json`), JSON.stringify(abilities, null, 2));
}

// ── API ──
const BATCH_SIZE = 10;
const MAX_RETRIES = 2;

async function callClaudeAPI(
  client: Anthropic,
  systemPrompt: string,
  cards: CardDef[],
): Promise<Record<string, any[]>> {
  const cardInputs = cards.map(c => ({
    id: c.id,
    name: c.name,
    cardType: c.cardType,
    text: c.text,
    domains: c.domains,
    keywords: c.keywords,
    energyCost: c.energyCost,
    powerCost: c.powerCost,
    might: c.might,
  }));

  const response = await client.messages.create({
    model: 'claude-sonnet-4-20250514',
    max_tokens: 16384,
    temperature: 0,
    system: [
      {
        type: 'text',
        text: systemPrompt,
        cache_control: { type: 'ephemeral' },
      },
    ],
    messages: [
      {
        role: 'user',
        content: `Convert these ${cards.length} cards to structuredAbilities. Return ONLY valid JSON mapping card IDs to their abilities arrays.\n\n${JSON.stringify(cardInputs, null, 2)}`,
      },
    ],
  });

  // Extract text from response
  const textBlock = response.content.find((b: any) => b.type === 'text');
  if (!textBlock || textBlock.type !== 'text') {
    throw new Error('No text response from Claude');
  }

  let jsonText = textBlock.text.trim();
  // Strip markdown code blocks if present
  if (jsonText.startsWith('```')) {
    jsonText = jsonText.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
  }

  return JSON.parse(jsonText);
}

// ── Deep diff ──
function deepEqual(a: any, b: any): boolean {
  if (a === b) return true;
  if (a == null || b == null) return a === b;
  if (typeof a !== typeof b) return false;
  if (typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;

  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    return a.every((v: any, i: number) => deepEqual(v, b[i]));
  }

  const keysA = Object.keys(a).sort();
  const keysB = Object.keys(b).sort();
  if (keysA.length !== keysB.length) return false;
  return keysA.every((k, i) => k === keysB[i] && deepEqual(a[k], b[k]));
}

function summarizeDiff(oldAbilities: any[], newAbilities: any[]): string {
  const oldTriggers = oldAbilities.map(a => a.trigger?.kind).join(', ');
  const newTriggers = newAbilities.map(a => a.trigger?.kind).join(', ');
  const oldEffects = oldAbilities.flatMap(a => (a.effects || []).map((e: any) => e.type)).join(', ');
  const newEffects = newAbilities.flatMap(a => (a.effects || []).map((e: any) => e.type)).join(', ');

  const parts: string[] = [];
  if (oldAbilities.length !== newAbilities.length) {
    parts.push(`ability count: ${oldAbilities.length} → ${newAbilities.length}`);
  }
  if (oldTriggers !== newTriggers) {
    parts.push(`triggers: [${oldTriggers}] → [${newTriggers}]`);
  }
  if (oldEffects !== newEffects) {
    parts.push(`effects: [${oldEffects}] → [${newEffects}]`);
  }
  return parts.join('; ') || 'minor structural changes';
}

// ── Normalize-only mode ──
function runNormalizeOnly() {
  const cards: CardDef[] = JSON.parse(readFileSync(CARDS_PATH, 'utf8'));
  let normalized = 0;
  const allLogs: any[] = [];

  const updatedCards = cards.map(card => {
    if (!card.structuredAbilities?.length) return card;
    const { abilities, log } = normalizeStructuredAbilities(card);
    if (log.length > 0) {
      normalized++;
      allLogs.push(...log);
    }
    return { ...card, structuredAbilities: abilities };
  });

  console.log(`Normalized ${normalized} cards (${allLogs.length} changes)`);
  for (const entry of allLogs) {
    console.log(`  [${entry.rule}] ${entry.cardName}: ${entry.details}`);
  }

  writeFileSync(OUTPUT_PATH, JSON.stringify(updatedCards, null, 2));
  writeFileSync(CARDS_WITH_EFFECTS_PATH, JSON.stringify(updatedCards, null, 2));
  console.log(`Written to: ${OUTPUT_PATH}`);
}

if (isNormalizeOnly) {
  runNormalizeOnly();
  process.exit(0);
}

// ── Main ──
async function main() {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error('ERROR: ANTHROPIC_API_KEY not found in .env file');
    process.exit(1);
  }

  const client = new Anthropic({ apiKey });
  const systemPrompt = buildSystemPrompt();
  const cards: CardDef[] = JSON.parse(readFileSync(CARDS_PATH, 'utf8'));

  // Filter cards to process
  let cardsToProcess = cards.filter(c => c.text && c.text.trim());
  if (excludeUNL) {
    cardsToProcess = cardsToProcess.filter(c => c.set !== 'UNL');
  }
  if (onlyIds) {
    cardsToProcess = cardsToProcess.filter(c => onlyIds.has(c.id));
  }

  // Deduplicate by name+set (alt-art cards)
  const seen = new Map<string, string>();
  const uniqueCards: CardDef[] = [];
  const dupeMap = new Map<string, string>(); // dupeId -> originalId

  for (const card of cardsToProcess) {
    const key = `${card.name}|${card.set}`;
    if (seen.has(key)) {
      dupeMap.set(card.id, seen.get(key)!);
    } else {
      seen.set(key, card.id);
      uniqueCards.push(card);
    }
  }

  console.log(`Cards to process: ${uniqueCards.length} unique (${cardsToProcess.length - uniqueCards.length} alt-art dupes)`);
  console.log(`Mode: ${isDiff ? 'DIFF (preview only)' : 'APPLY (will write changes)'}`);

  // Process in batches
  const allResults: Record<string, any[]> = {};
  const diffReport: DiffEntry[] = [];
  let processed = 0;
  let cached = 0;
  let apiCalls = 0;
  let unchanged = 0;
  let fixed = 0;
  let validationFailed = 0;

  // Check cache first
  const uncachedCards: CardDef[] = [];
  for (const card of uniqueCards) {
    const cachedResult = getCached(card);
    if (cachedResult) {
      allResults[card.id] = cachedResult;
      cached++;
    } else {
      uncachedCards.push(card);
    }
  }

  if (cached > 0) {
    console.log(`Cache hits: ${cached} cards`);
  }

  // Batch uncached cards
  const batches: CardDef[][] = [];
  for (let i = 0; i < uncachedCards.length; i += BATCH_SIZE) {
    batches.push(uncachedCards.slice(i, i + BATCH_SIZE));
  }

  console.log(`API batches needed: ${batches.length} (${uncachedCards.length} cards)`);

  for (let batchIdx = 0; batchIdx < batches.length; batchIdx++) {
    const batch = batches[batchIdx]!;
    const batchNum = batchIdx + 1;
    console.log(`\nBatch ${batchNum}/${batches.length} (${batch.length} cards: ${batch.map(c => c.name).join(', ')})`);

    let batchResults: Record<string, any[]> | null = null;
    let retries = 0;

    while (retries <= MAX_RETRIES && !batchResults) {
      try {
        batchResults = await callClaudeAPI(client, systemPrompt, batch);
        apiCalls++;
      } catch (err: any) {
        retries++;
        if (retries > MAX_RETRIES) {
          console.error(`  FAILED after ${MAX_RETRIES} retries: ${err.message}`);
          // Mark all cards in batch as api_error
          for (const card of batch) {
            diffReport.push({
              cardId: card.id,
              cardName: card.name,
              cardType: card.cardType,
              status: 'api_error',
              oldAbilityCount: card.structuredAbilities?.length || 0,
              newAbilityCount: 0,
              details: err.message,
            });
          }
        } else {
          console.warn(`  Retry ${retries}/${MAX_RETRIES}: ${err.message}`);
          await new Promise(r => setTimeout(r, 2000));
        }
      }
    }

    if (!batchResults) continue;

    // Validate and store results
    for (const card of batch) {
      const newAbilities = batchResults[card.id];
      if (!newAbilities) {
        console.warn(`  WARNING: No result for ${card.name} (${card.id})`);
        diffReport.push({
          cardId: card.id,
          cardName: card.name,
          cardType: card.cardType,
          status: 'api_error',
          oldAbilityCount: card.structuredAbilities?.length || 0,
          newAbilityCount: 0,
          details: 'Card missing from API response',
        });
        continue;
      }

      const validation = validateStructuredAbilities(newAbilities, card.id);
      if (!validation.valid) {
        console.warn(`  VALIDATION FAILED for ${card.name}: ${validation.errors.join('; ')}`);
        validationFailed++;
        diffReport.push({
          cardId: card.id,
          cardName: card.name,
          cardType: card.cardType,
          status: 'validation_failed',
          oldAbilityCount: card.structuredAbilities?.length || 0,
          newAbilityCount: newAbilities.length,
          details: validation.errors.join('; '),
        });
        continue;
      }

      if (validation.warnings.length > 0) {
        console.warn(`  WARNINGS for ${card.name}: ${validation.warnings.join('; ')}`);
      }

      // Normalize before storing
      const cardForNorm = { ...card, structuredAbilities: newAbilities };
      const { abilities: normalizedAbilities, log: normLog } = normalizeStructuredAbilities(cardForNorm);
      if (normLog.length > 0) {
        for (const entry of normLog) {
          console.log(`  [normalize] ${card.name}: ${entry.rule} — ${entry.details}`);
        }
      }

      allResults[card.id] = normalizedAbilities;
      setCache(card, normalizedAbilities);
      processed++;
    }
  }

  // Build diff report for all cards
  for (const card of uniqueCards) {
    const newAbilities = allResults[card.id];
    if (!newAbilities) continue; // Already reported as error

    const oldAbilities = card.structuredAbilities || [];

    if (deepEqual(oldAbilities, newAbilities)) {
      unchanged++;
      diffReport.push({
        cardId: card.id,
        cardName: card.name,
        cardType: card.cardType,
        status: 'unchanged',
        oldAbilityCount: oldAbilities.length,
        newAbilityCount: newAbilities.length,
        details: '',
      });
    } else {
      fixed++;
      const hadNoAbilities = oldAbilities.length === 0;
      diffReport.push({
        cardId: card.id,
        cardName: card.name,
        cardType: card.cardType,
        status: hadNoAbilities ? 'new_ability' : 'fixed',
        oldAbilityCount: oldAbilities.length,
        newAbilityCount: newAbilities.length,
        details: summarizeDiff(oldAbilities, newAbilities),
      });
    }
  }

  // Report
  console.log('\n════════════════════════════════════════');
  console.log('SUMMARY');
  console.log('════════════════════════════════════════');
  console.log(`Total cards processed: ${uniqueCards.length}`);
  console.log(`  Unchanged: ${unchanged}`);
  console.log(`  Fixed/Updated: ${fixed}`);
  console.log(`  Validation failed: ${validationFailed}`);
  console.log(`  API errors: ${diffReport.filter(d => d.status === 'api_error').length}`);
  console.log(`API calls made: ${apiCalls}`);
  console.log(`Cache hits: ${cached}`);

  // Write diff report
  const reportSorted = [...diffReport].sort((a, b) => {
    const order: Record<string, number> = { fixed: 0, new_ability: 1, validation_failed: 2, api_error: 3, unchanged: 4 };
    return (order[a.status] ?? 5) - (order[b.status] ?? 5);
  });
  writeFileSync(DIFF_REPORT_PATH, JSON.stringify(reportSorted, null, 2));
  console.log(`\nDiff report written to: ${DIFF_REPORT_PATH}`);

  // Show changed cards
  const changedCards = reportSorted.filter(d => d.status === 'fixed' || d.status === 'new_ability');
  if (changedCards.length > 0) {
    console.log(`\nCHANGED CARDS (${changedCards.length}):`);
    for (const entry of changedCards.slice(0, 50)) {
      console.log(`  [${entry.status}] ${entry.cardName} (${entry.cardType}): ${entry.details}`);
    }
    if (changedCards.length > 50) {
      console.log(`  ... and ${changedCards.length - 50} more`);
    }
  }

  // Apply changes
  if (isApply && fixed > 0) {
    console.log('\nApplying changes...');

    // Apply to all cards (including dupes)
    const updatedCards = cards.map(card => {
      // Check if this card is a dupe
      const sourceId = dupeMap.get(card.id) || card.id;
      const newAbilities = allResults[sourceId];
      if (newAbilities) {
        return { ...card, structuredAbilities: newAbilities };
      }
      return card;
    });

    writeFileSync(OUTPUT_PATH, JSON.stringify(updatedCards, null, 2));
    console.log(`Updated cards.json written to: ${OUTPUT_PATH}`);

    // Also write standalone effects file
    const effectsMap: Record<string, any[]> = {};
    for (const [id, abilities] of Object.entries(allResults)) {
      effectsMap[id] = abilities;
    }
    writeFileSync(EFFECTS_PATH, JSON.stringify(effectsMap, null, 2));
    console.log(`Effects written to: ${EFFECTS_PATH}`);

    // Write cards-with-effects.json
    writeFileSync(CARDS_WITH_EFFECTS_PATH, JSON.stringify(updatedCards, null, 2));
    console.log(`Cards with effects written to: ${CARDS_WITH_EFFECTS_PATH}`);
  } else if (isDiff) {
    console.log('\nDiff mode — no changes written. Run with --apply to write.');
  }
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
