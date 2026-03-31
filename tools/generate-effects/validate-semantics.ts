/**
 * Semantic validation: use Claude API to verify each card's structured data
 * actually matches its card text.
 *
 * Usage:
 *   npx tsx tools/generate-effects/validate-semantics.ts
 *   npx tsx tools/generate-effects/validate-semantics.ts --only-ids=id1,id2
 */

import { readFileSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import Anthropic from '@anthropic-ai/sdk';
import { config } from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

config({ path: resolve(__dirname, '../../.env') });

const CARDS_PATH = resolve(__dirname, '../../packages/cards/src/data/cards.json');
const TYPES_PATH = resolve(__dirname, '../../packages/engine/src/effects/types.ts');
const REPORT_PATH = resolve(__dirname, './semantic-report.json');

const args = process.argv.slice(2);
const onlyIdsArg = args.find(a => a.startsWith('--only-ids='));
const onlyIds = onlyIdsArg ? new Set(onlyIdsArg.split('=')[1]!.split(',')) : null;
const excludeUNL = !args.includes('--include-unl');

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
}

interface CardMismatch {
  cardId: string;
  cardName: string;
  cardType: string;
  severity: 'error' | 'warning' | 'ok';
  mismatches: string[];
}

const BATCH_SIZE = 15;

function buildSystemPrompt(typesSource: string): string {
  return `You are a Riftbound card game rules expert. Your job is to validate whether a card's structuredAbilities JSON correctly represents its card text.

## SCHEMA REFERENCE (key types only)

\`\`\`typescript
${typesSource}
\`\`\`

## VALIDATION RULES

For each card, check:

1. **Trigger correctness**: Does each ability use the right trigger kind?
   - "When you play me" → ETB
   - "When I attack" → ON_ATTACK (not ON_ATTACK_OR_DEFEND)
   - "When I attack or defend" → ON_ATTACK_OR_DEFEND (ONE ability, not two)
   - "[Deathknell]" → ON_DEATH
   - Spells → CAST
   - Static effects → STATIC or ALWAYS

2. **Effect type correctness**: Does each effect use the right type?
   - "+N Might this turn" → BUFF_MIGHT with temporary: true
   - "draw N" → DRAW with count: N
   - "deal N damage" → DAMAGE with amount: N
   - Keywords like [Tank], [Shield N] → GRANT_KEYWORD
   - "costs N less" on the card itself → COST_REDUCTION (NOT COST_MODIFIER)
   - [Add] on gear → READY_RUNE (NOT ADD_RESOURCE)

3. **Numeric accuracy**: Do amounts match the card text?
   - "+2 Might" → amount: 2
   - "draw 1" → count: 1
   - "deal 3 damage" → amount: 3

4. **Completeness**: Are ALL abilities from the card text represented?
   - No missing triggers
   - No missing effects within an ability

5. **No duplicates**: Each distinct ability should appear exactly once.

6. **Keyword correctness**: Parenthetical text after keywords is reminder text, not a separate ability.

## IMPORTANT DISTINCTIONS
- COST_REDUCTION = static, read by getCostReduction() for legal moves. Used for "I cost N less" on the card itself.
- COST_MODIFIER = runtime effect, applied by spells/abilities to OTHER cards. "Your next spell costs N less."
- ADD_RESOURCE = wrong for Seal [Add] abilities. Should be READY_RUNE.
- COST_MODIFIER with negative amount on a unit/gear reducing its OWN cost → should be COST_REDUCTION.

## OUTPUT FORMAT

Return a JSON array. For each card, return:
\`\`\`json
{
  "cardId": "card-id",
  "severity": "error" | "warning" | "ok",
  "mismatches": ["description of issue 1", "description of issue 2"]
}
\`\`\`

- "error": Wrong effect type, missing ability, wrong amount, wrong trigger — things that would cause bugs
- "warning": Minor issues like slightly different text descriptions, optional field differences
- "ok": Card looks correct (empty mismatches array)

Return ONLY valid JSON array. No markdown, no explanation.`;
}

async function validateBatch(
  client: Anthropic,
  systemPrompt: string,
  cards: CardDef[],
): Promise<CardMismatch[]> {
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
    structuredAbilities: c.structuredAbilities,
  }));

  const response = await client.messages.create({
    model: 'claude-sonnet-4-20250514',
    max_tokens: 8192,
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
        content: `Validate these ${cards.length} cards. For each, check if structuredAbilities correctly matches the card text. Return JSON array.\n\n${JSON.stringify(cardInputs, null, 2)}`,
      },
    ],
  });

  const textBlock = response.content.find((b: any) => b.type === 'text');
  if (!textBlock || textBlock.type !== 'text') throw new Error('No text response');

  let jsonText = textBlock.text.trim();
  if (jsonText.startsWith('```')) {
    jsonText = jsonText.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
  }

  const results: any[] = JSON.parse(jsonText);

  return results.map((r: any) => {
    const card = cards.find(c => c.id === r.cardId);
    return {
      cardId: r.cardId,
      cardName: card?.name ?? r.cardId,
      cardType: card?.cardType ?? 'UNKNOWN',
      severity: r.severity ?? 'ok',
      mismatches: r.mismatches ?? [],
    };
  });
}

async function main() {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error('ERROR: ANTHROPIC_API_KEY not found in .env');
    process.exit(1);
  }

  const client = new Anthropic({ apiKey });
  const typesSource = readFileSync(TYPES_PATH, 'utf8');
  const systemPrompt = buildSystemPrompt(typesSource);
  const cards: CardDef[] = JSON.parse(readFileSync(CARDS_PATH, 'utf8'));

  let cardsToValidate = cards.filter(c => c.text && c.text.trim() && c.structuredAbilities?.length);
  if (excludeUNL) {
    cardsToValidate = cardsToValidate.filter(c => c.set !== 'UNL');
  }
  if (onlyIds) {
    cardsToValidate = cardsToValidate.filter(c => onlyIds.has(c.id));
  }

  // Deduplicate by name+set
  const seen = new Set<string>();
  const uniqueCards: CardDef[] = [];
  for (const card of cardsToValidate) {
    const key = `${card.name}|${card.set}`;
    if (!seen.has(key)) {
      seen.add(key);
      uniqueCards.push(card);
    }
  }

  console.log(`Validating ${uniqueCards.length} unique cards with Claude Sonnet...`);

  const batches: CardDef[][] = [];
  for (let i = 0; i < uniqueCards.length; i += BATCH_SIZE) {
    batches.push(uniqueCards.slice(i, i + BATCH_SIZE));
  }

  const allResults: CardMismatch[] = [];
  let errors = 0;
  let warnings = 0;
  let ok = 0;

  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i]!;
    console.log(`Batch ${i + 1}/${batches.length} (${batch.length} cards)...`);

    try {
      const results = await validateBatch(client, systemPrompt, batch);
      for (const r of results) {
        allResults.push(r);
        if (r.severity === 'error') errors++;
        else if (r.severity === 'warning') warnings++;
        else ok++;
      }
    } catch (err: any) {
      console.error(`  Batch ${i + 1} failed: ${err.message}`);
      for (const card of batch) {
        allResults.push({
          cardId: card.id,
          cardName: card.name,
          cardType: card.cardType,
          severity: 'error',
          mismatches: [`API error: ${err.message}`],
        });
        errors++;
      }
    }
  }

  // Sort: errors first, then warnings, then ok
  allResults.sort((a, b) => {
    const order: Record<string, number> = { error: 0, warning: 1, ok: 2 };
    return (order[a.severity] ?? 3) - (order[b.severity] ?? 3);
  });

  writeFileSync(REPORT_PATH, JSON.stringify(allResults, null, 2));

  console.log('\n════════════════════════════════════════');
  console.log('SEMANTIC VALIDATION REPORT');
  console.log('════════════════════════════════════════');
  console.log(`Total cards: ${allResults.length}`);
  console.log(`  Errors: ${errors}`);
  console.log(`  Warnings: ${warnings}`);
  console.log(`  OK: ${ok}`);
  console.log(`\nReport: ${REPORT_PATH}`);

  if (errors > 0) {
    console.log(`\nERRORS (${errors}):`);
    for (const r of allResults.filter(r => r.severity === 'error').slice(0, 30)) {
      console.log(`  [${r.cardType}] ${r.cardName} (${r.cardId}):`);
      for (const m of r.mismatches) {
        console.log(`    - ${m}`);
      }
    }
    if (errors > 30) console.log(`  ... and ${errors - 30} more`);
  }

  if (warnings > 0) {
    console.log(`\nWARNINGS (${warnings}):`);
    for (const r of allResults.filter(r => r.severity === 'warning').slice(0, 20)) {
      console.log(`  [${r.cardType}] ${r.cardName}: ${r.mismatches.join('; ')}`);
    }
    if (warnings > 20) console.log(`  ... and ${warnings - 20} more`);
  }
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
