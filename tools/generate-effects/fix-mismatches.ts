/**
 * Fix cards flagged by semantic validation.
 * Sends each error card's text + current abilities + specific mismatches to Claude,
 * asks for corrected abilities.
 *
 * Usage:
 *   npx tsx tools/generate-effects/fix-mismatches.ts --diff     # preview
 *   npx tsx tools/generate-effects/fix-mismatches.ts --apply    # write fixes
 */

import { readFileSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import Anthropic from '@anthropic-ai/sdk';
import { config } from 'dotenv';
import { validateStructuredAbilities } from './validate.js';
import { normalizeStructuredAbilities } from './normalize-effects.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

config({ path: resolve(__dirname, '../../.env') });

const CARDS_PATH = resolve(__dirname, '../../packages/cards/src/data/cards.json');
const TYPES_PATH = resolve(__dirname, '../../packages/engine/src/effects/types.ts');
const REPORT_PATH = resolve(__dirname, './semantic-report.json');
const FIX_REPORT_PATH = resolve(__dirname, './fix-report.json');

const args = process.argv.slice(2);
const isDiff = args.includes('--diff');
const isApply = args.includes('--apply');

if (!isDiff && !isApply) {
  console.log('Usage:');
  console.log('  npx tsx fix-mismatches.ts --diff    Preview fixes');
  console.log('  npx tsx fix-mismatches.ts --apply   Apply fixes');
  process.exit(0);
}

const BATCH_SIZE = 5; // Smaller batches since each card has context

function buildSystemPrompt(typesSource: string): string {
  return `You are a Riftbound card game rules expert. You will be given cards whose structuredAbilities have specific issues identified by a validator. Fix ONLY the issues listed — do not change anything else.

## SCHEMA

\`\`\`typescript
${typesSource}
\`\`\`

## KEY RULES

1. COST_REDUCTION = static cost reduction on the card itself ("I cost N less"). Has reductionSource.kind field.
2. COST_MODIFIER = runtime effect applied to OTHER cards ("your next spell costs N less"). Has appliesTo field.
3. [Add] on gear = READY_RUNE, not ADD_RESOURCE.
4. [Equip] — with dash = equip has power cost 1 (symbol stripped).
5. "Recycle N cards from your trash" in equip = additional cost kind RECYCLE_FROM_TRASH, not RECYCLE_RUNE.
6. ON_ATTACK_OR_DEFEND = ONE ability, not two separate ON_ATTACK + ON_DEFEND.
7. [Deathknell] = separate ON_DEATH trigger ability. NOT a keyword grant.
8. Parenthetical text = reminder text, not a separate ability.
9. "another unit" / "another friendly unit" = target must exclude self (use filter field: 'instanceId', op: 'NEQ', value: 'SELF').
10. condition.kind: 'CUSTOM' should be avoided when a more specific condition type exists.
11. MANUAL should only be used as absolute last resort.

## OUTPUT

Return a JSON object mapping card IDs to their COMPLETE corrected structuredAbilities arrays.
Return ONLY valid JSON. No markdown, no explanation.`;
}

async function fixBatch(
  client: Anthropic,
  systemPrompt: string,
  cards: { card: any; mismatches: string[] }[],
): Promise<Record<string, any[]>> {
  const cardInputs = cards.map(({ card, mismatches }) => ({
    id: card.id,
    name: card.name,
    cardType: card.cardType,
    text: card.text,
    domains: card.domains,
    keywords: card.keywords,
    energyCost: card.energyCost,
    powerCost: card.powerCost,
    might: card.might,
    currentStructuredAbilities: card.structuredAbilities,
    issues: mismatches,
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
        content: `Fix these ${cards.length} cards. Each has "issues" listing what's wrong with "currentStructuredAbilities". Return corrected structuredAbilities.\n\n${JSON.stringify(cardInputs, null, 2)}`,
      },
    ],
  });

  const textBlock = response.content.find((b: any) => b.type === 'text');
  if (!textBlock || textBlock.type !== 'text') throw new Error('No text response');

  let jsonText = textBlock.text.trim();
  if (jsonText.startsWith('```')) {
    jsonText = jsonText.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
  }

  return JSON.parse(jsonText);
}

// ── Auto-repair common LLM hallucinations ──
const VALID_TRIGGERS = new Set([
  'CAST', 'ETB', 'ON_ATTACK', 'ON_DEFEND', 'ON_ATTACK_OR_DEFEND', 'ON_WIN_COMBAT',
  'ON_CONQUER', 'ON_HOLD', 'ON_CONQUER_OR_HOLD', 'ON_CONQUER_HERE', 'ON_HOLD_HERE', 'ON_DEFEND_HERE',
  'ON_MOVE', 'ON_MOVE_TO_BATTLEFIELD', 'ON_DEATH', 'ON_FRIENDLY_DEATH', 'ON_ENEMY_DEATH',
  'ON_PLAY_SPELL', 'ON_PLAY_UNIT', 'ON_RECYCLE', 'ON_DISCARD', 'ON_ATTACH_EQUIPMENT',
  'ON_STUN_ENEMY', 'ON_BECOME_MIGHTY', 'ON_PLAYED_FROM_HIDDEN',
  'AT_START_OF_BEGINNING_PHASE', 'ON_SHOWDOWN_BEGIN', 'ON_SHOWDOWN_BEGIN_HERE',
  'ACTIVATED', 'STATIC', 'ALWAYS', 'ON_ETB_OR_HOLD', 'ON_ETB_OR_CONQUER', 'FIRST_TIME_EACH_TURN',
]);

const VALID_EFFECTS = new Set([
  'DAMAGE', 'BUFF_MIGHT', 'DEBUFF_MIGHT', 'DOUBLE_MIGHT', 'HEAL', 'KILL', 'STUN', 'EXHAUST', 'READY',
  'BONUS_DAMAGE', 'BOUNCE_HAND', 'RECALL_BASE', 'MOVE', 'DRAW', 'DISCARD', 'COUNTER', 'BANISH',
  'PREDICT', 'VISION', 'LOOK_TOP', 'REVEAL', 'GRANT_KEYWORD', 'REMOVE_KEYWORD', 'ADD_STATUS',
  'REMOVE_STATUS', 'ADD_BUFF', 'SPEND_BUFF', 'CHANNEL_RUNE', 'READY_RUNE', 'RECYCLE_RUNE',
  'GAIN_XP', 'SCORE', 'COST_MODIFIER', 'CREATE_UNIT_TOKEN', 'CREATE_GEAR_TOKEN',
  'CREATE_BATTLEFIELD_TOKEN', 'ATTACH_EQUIPMENT', 'AURA', 'TRANSFORM', 'SEQUENCE', 'CONDITIONAL',
  'REPEAT', 'CHOOSE', 'REPLACEMENT', 'FIGHT', 'REVEAL_TOP', 'READY_OR_EXHAUST',
  'RETURN_CHAMPION', 'COMBAT_DAMAGE_LAST', 'PLAY_FROM_ZONE', 'MOVE_UNIT', 'ENTER_READY',
  'RETURN_FROM_TRASH', 'PLAY_FROM_TRASH', 'BANISH_AND_REPLAY', 'SWAP_POSITIONS', 'MILL',
  'RECYCLE_FROM_TRASH', 'RECYCLE_SELF', 'MASS_DISCARD_AND_DRAW', 'TUCK_TO_DECK',
  'DETACH_EQUIPMENT', 'SWAP_MIGHT', 'EACH_PLAYER_CHANNEL', 'EACH_PLAYER_KILLS',
  'BANISH_SELF', 'CHANGE_OWNER', 'EXTRA_TURN', 'VARIABLE_DAMAGE', 'HAND_DISRUPTION',
  'ATTACH_TO_UNIT', 'ADD_RESOURCE', 'ADDITIONAL_PLAY_COST', 'COST_REDUCTION',
  'PLAY_RESTRICTION_OVERRIDE', 'OPTIONAL_ADDITIONAL_COST', 'DYNAMIC_MIGHT',
  'OPTIONAL_PAY_TO_SCORE', 'COPY_ALL_ABILITIES', 'DEATHKNELL_EXTRA_TRIGGER',
  'OPTIONAL_SELF_SACRIFICE', 'BONUS_DAMAGE_ZONE', 'REPLACE_BATTLEFIELD', 'PLAY_FROM_HAND',
  'OPPONENT_REVEAL_AND_BANISH', 'REVEAL_UNTIL', 'PLAY_BANISHED_UNITS', 'MANUAL',
  // LogOnly types
  'RE_TRIGGER_CONQUER', 'WIN_CONDITION', 'SAVE_ALLY', 'SET_BOARD_FLAG', 'RESTRICTION',
  'EXTRA_HIDDEN_SLOT', 'MASS_CHOOSE_AND_RECYCLE', 'SCORING_RESTRICTION',
  'CONDITIONAL_SACRIFICE_GEAR', 'OPPONENT_CHOOSE_KILL', 'MARK_FOR_DEATH', 'PLAY_RESTRICTION',
  'MASS_REVEAL_BANISH_PLAY', 'MOVE_SELF_WITH', 'COST_MODIFIER_AURA', 'VICTORY_SCORE_MODIFIER',
  'MOVE_UNITS_TO_BF', 'PLAY_LOCATION_OVERRIDE', 'PLAY_UNIT_TO_BATTLEFIELD',
  'PLAY_AND_ATTACH_EQUIPMENT', 'RECYCLE_UNIT_TO_PLAY_FROM_TRASH', 'COPY_STATS_TO_ALLY',
  'EXCESS_DAMAGE_TO_TARGET', 'PLAY_RESTRICTION_OVERRIDE', 'PLAY_FROM_DECK_TOP',
]);

function autoRepairAbilities(abilities: any[], card: any): any[] {
  const repaired = JSON.parse(JSON.stringify(abilities));

  for (const ability of repaired) {
    // Fix invalid trigger kinds
    if (ability.trigger && !VALID_TRIGGERS.has(ability.trigger.kind)) {
      const old = ability.trigger.kind;
      // Map common hallucinations to valid triggers
      if (old === 'CUSTOM' || old === 'PASSIVE') {
        ability.trigger.kind = 'STATIC';
      } else if (old === 'MANUAL') {
        // Check if it has a cost (activated) or is passive
        ability.trigger.kind = ability.cost ? 'ACTIVATED' : 'STATIC';
      } else if (old === 'AT_END_OF_TURN') {
        ability.trigger.kind = 'AT_START_OF_BEGINNING_PHASE';
      } else if (old === 'ON_UNIT_MOVE_FROM_HERE') {
        ability.trigger.kind = 'ON_MOVE';
      } else if (old === 'ON_PLAY_FROM_HIDDEN') {
        ability.trigger.kind = 'ON_PLAYED_FROM_HIDDEN';
      } else if (old === 'ON_RECYCLE_RUNE') {
        ability.trigger.kind = 'ON_RECYCLE';
      } else {
        ability.trigger.kind = 'STATIC'; // fallback
      }
      console.log(`    trigger repair: ${old} → ${ability.trigger.kind}`);
    }

    // Fix invalid effect types
    repairEffects(ability.effects ?? []);
  }

  return repaired;
}

function repairEffects(effects: any[]) {
  for (let i = 0; i < effects.length; i++) {
    const effect = effects[i];
    if (!effect || !effect.type) continue;

    if (!VALID_EFFECTS.has(effect.type)) {
      const old = effect.type;
      // Map common hallucinations
      if (old.includes('TOKEN') && old.includes('EXHAUSTED')) {
        // CREATE_GEAR_TOKEN_EXHAUSTED → CREATE_GEAR_TOKEN
        effects[i] = { ...effect, type: old.replace('_EXHAUSTED', '') };
        if (!VALID_EFFECTS.has(effects[i].type)) {
          effects[i] = { type: 'MANUAL', description: effect.description ?? old };
        }
      } else if (old === 'LOG_ONLY') {
        effects[i] = { type: 'MANUAL', description: effect.description ?? '' };
      } else if (old === 'READY_TRIGGER_BUFF') {
        effects[i] = { type: 'MANUAL', description: effect.description ?? old };
      } else if (old === 'PLAY_GEAR_READY_SELF') {
        effects[i] = { type: 'MANUAL', description: effect.description ?? old };
      } else {
        effects[i] = { type: 'MANUAL', description: effect.description ?? old };
      }
      console.log(`    effect repair: ${old} → ${effects[i].type}`);
    }

    // Recurse into nested effects
    if (effect.type === 'SEQUENCE' && effect.steps) repairEffects(effect.steps);
    if (effect.type === 'CONDITIONAL') {
      if (effect.then) repairEffects(effect.then);
      if (effect.else) repairEffects(effect.else);
    }
    if (effect.type === 'REPEAT' && effect.effects) repairEffects(effect.effects);
    if (effect.type === 'CHOOSE' && effect.options) {
      for (const opt of effect.options) if (opt.effects) repairEffects(opt.effects);
    }
    if (effect.type === 'REPLACEMENT' && effect.instead) repairEffects(effect.instead);
  }
}

async function main() {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) { console.error('ERROR: No API key'); process.exit(1); }

  const client = new Anthropic({ apiKey });
  const typesSource = readFileSync(TYPES_PATH, 'utf8');
  const systemPrompt = buildSystemPrompt(typesSource);
  const cards: any[] = JSON.parse(readFileSync(CARDS_PATH, 'utf8'));
  const report: any[] = JSON.parse(readFileSync(REPORT_PATH, 'utf8'));

  // Get error cards
  const errorEntries = report.filter((r: any) => r.severity === 'error');
  console.log(`Fixing ${errorEntries.length} cards with semantic errors...`);
  console.log(`Mode: ${isDiff ? 'DIFF (preview)' : 'APPLY (write)'}`);

  // Build card+mismatch pairs
  const cardsById = new Map(cards.map(c => [c.id, c]));
  const fixTargets = errorEntries
    .filter((e: any) => cardsById.has(e.cardId))
    .map((e: any) => ({
      card: cardsById.get(e.cardId)!,
      mismatches: e.mismatches,
    }));

  // Deduplicate by name+set
  const seen = new Set<string>();
  const uniqueTargets = fixTargets.filter(t => {
    const key = `${t.card.name}|${t.card.set}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  console.log(`Unique cards to fix: ${uniqueTargets.length}`);

  // Batch and process
  const batches: typeof uniqueTargets[] = [];
  for (let i = 0; i < uniqueTargets.length; i += BATCH_SIZE) {
    batches.push(uniqueTargets.slice(i, i + BATCH_SIZE));
  }

  const allFixes: Record<string, any[]> = {};
  const fixReport: any[] = [];
  let fixed = 0;
  let failed = 0;

  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i]!;
    console.log(`Batch ${i + 1}/${batches.length} (${batch.map(t => t.card.name).join(', ')})`);

    try {
      const results = await fixBatch(client, systemPrompt, batch);

      for (const target of batch) {
        const newAbilities = results[target.card.id];
        if (!newAbilities) {
          console.warn(`  No fix for ${target.card.name}`);
          failed++;
          fixReport.push({ cardId: target.card.id, cardName: target.card.name, status: 'missing' });
          continue;
        }

        // Validate — and auto-repair common hallucinations before giving up
        let abilitiesToUse = newAbilities;
        let validation = validateStructuredAbilities(abilitiesToUse, target.card.id);
        if (!validation.valid) {
          // Auto-repair: fix known LLM hallucinations
          const repaired = autoRepairAbilities(abilitiesToUse, target.card);
          const revalidation = validateStructuredAbilities(repaired, target.card.id);
          if (revalidation.valid) {
            console.log(`  Auto-repaired ${target.card.name}`);
            abilitiesToUse = repaired;
            validation = revalidation;
          } else {
            console.warn(`  Validation failed for ${target.card.name}: ${revalidation.errors[0]}`);
            failed++;
            fixReport.push({ cardId: target.card.id, cardName: target.card.name, status: 'validation_failed', errors: revalidation.errors });
            continue;
          }
        }

        // Normalize
        const cardForNorm = { ...target.card, structuredAbilities: abilitiesToUse };
        const { abilities: normalized } = normalizeStructuredAbilities(cardForNorm);

        allFixes[target.card.id] = normalized;
        fixed++;
        fixReport.push({ cardId: target.card.id, cardName: target.card.name, status: 'fixed' });
      }
    } catch (err: any) {
      console.error(`  Batch failed: ${err.message}`);
      for (const t of batch) {
        failed++;
        fixReport.push({ cardId: t.card.id, cardName: t.card.name, status: 'api_error', error: err.message });
      }
    }
  }

  console.log(`\n════════════════════════════════════════`);
  console.log(`Fixed: ${fixed}, Failed: ${failed}`);

  writeFileSync(FIX_REPORT_PATH, JSON.stringify(fixReport, null, 2));
  console.log(`Fix report: ${FIX_REPORT_PATH}`);

  if (isApply && fixed > 0) {
    // Build dupe map
    const nameSetMap = new Map<string, string>();
    for (const card of cards) {
      const key = `${card.name}|${card.set}`;
      if (!nameSetMap.has(key)) nameSetMap.set(key, card.id);
    }

    const updatedCards = cards.map(card => {
      const key = `${card.name}|${card.set}`;
      const sourceId = nameSetMap.get(key) ?? card.id;
      const fix = allFixes[sourceId] ?? allFixes[card.id];
      if (fix) return { ...card, structuredAbilities: fix };
      return card;
    });

    writeFileSync(CARDS_PATH, JSON.stringify(updatedCards, null, 2));
    console.log(`Updated ${fixed} cards in cards.json`);

    // Also update cards-with-effects.json
    const EFFECTS_PATH = resolve(__dirname, '../../packages/cards/src/data/cards-with-effects.json');
    writeFileSync(EFFECTS_PATH, JSON.stringify(updatedCards, null, 2));
    console.log('Updated cards-with-effects.json');
  } else if (isDiff) {
    console.log('Diff mode — no changes written. Run with --apply to write.');
  }
}

main().catch(err => { console.error('Fatal:', err); process.exit(1); });
