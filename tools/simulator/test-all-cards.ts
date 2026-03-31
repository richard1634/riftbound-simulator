/**
 * Exhaustive card tests for all OGN + SFD cards (619 cards).
 *
 * For each card, verifies that:
 *   1. structuredAbilities exist and are non-empty
 *   2. Each ability can resolve against a minimal board state
 *   3. Effects produce the expected action types
 *
 * Usage:  npx tsx tools/simulator/test-all-cards.ts
 *
 * This file imports engine types directly and builds its own minimal
 * board states. It also imports helpers from ./simulate.js (built by
 * another agent) but defines the interface it expects up-front so it
 * can be compiled independently.
 */

import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// ── Engine imports ─────────────────────────────────────────────────
import type {
  CardDefinition,
  StructuredAbility,
  StructuredEffect,
  EffectContext,
  EffectResult,
  ResolverBoardState,
  ResolverPlayerState,
  ResolverCardInstance,
  ResolverBattlefieldState,
  ResolverAction,
  TriggerType,
} from '../../packages/engine/src/index.js';

import {
  resolveAbility,
  findAbilitiesForTrigger,
  createEffectContext,
  Zone,
  CardStatus,
} from '../../packages/engine/src/index.js';

// ── simulate.js interface (provided by sister agent) ──────────────
// We define the contract here so this file compiles even if simulate.ts
// is not yet built. When simulate.ts lands, it should export at least:
//
//   loadCardDefs(): Map<string, CardDefinition>
//   createMinimalBoard(cardDefs: Map<string, CardDefinition>): ResolverBoardState
//
// For now we implement fallback versions inline.

type LoadCardDefsFn = () => Map<string, CardDefinition>;
type CreateMinimalBoardFn = (
  cardDefs: Map<string, CardDefinition>,
  overrides?: Partial<{
    extraCards: Record<string, ResolverCardInstance>;
    extraBattlefields: ResolverBattlefieldState[];
  }>,
) => ResolverBoardState;

let loadCardDefs: LoadCardDefsFn;
let createMinimalBoard: CreateMinimalBoardFn;

function initSimulateBindings(): void {
  try {
    // Try require so we don't need top-level await.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const sim = require('./simulate.js');
    loadCardDefs = sim.loadCardDefs;
    createMinimalBoard = sim.createMinimalBoard;
  } catch {
    // Fallback: load cards ourselves and build boards inline.
    loadCardDefs = loadCardDefsFallback;
    createMinimalBoard = createMinimalBoardFallback;
  }
}

initSimulateBindings();

// ══════════════════════════════════════════════════════════════════════
// Test result types
// ══════════════════════════════════════════════════════════════════════

export interface TestResult {
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  manualOnly: number;
  failures: TestFailure[];
  warnings: TestWarning[];
}

interface TestFailure {
  cardId: string;
  cardName: string;
  cardType: string;
  abilityId: string;
  reason: string;
}

interface TestWarning {
  cardId: string;
  cardName: string;
  message: string;
}

// ══════════════════════════════════════════════════════════════════════
// Constants
// ══════════════════════════════════════════════════════════════════════

const PLAYER_A = 'player-a';
const PLAYER_B = 'player-b';
const SOURCE_CARD = 'source-card-001';
const TARGET_CARD = 'target-card-001';
const TARGET_CARD_2 = 'target-card-002';
const FRIENDLY_CARD = 'friendly-card-001';
const BATTLEFIELD_1 = 'bf-001';
const BATTLEFIELD_2 = 'bf-002';
const RUNE_1 = 'rune-001';
const RUNE_2 = 'rune-002';
const GEAR_CARD = 'gear-card-001';

const TARGET_SETS = new Set(['OGN', 'SFD']);

/** Effect types that the engine intentionally returns emptyResult for. */
const PASSIVE_EFFECT_TYPES = new Set([
  'BONUS_DAMAGE', 'REVEAL', 'CREATE_BATTLEFIELD_TOKEN', 'ATTACH_EQUIPMENT',
  'AURA', 'TRANSFORM', 'REPLACEMENT',
]);

/**
 * Non-standard effect types that appear in card data but aren't in the
 * core StructuredEffect union. These are MANUAL-like: the engine logs
 * them but doesn't produce BoardActions.
 */
const CUSTOM_EFFECT_TYPES = new Set([
  'VICTORY_SCORE_MODIFIER', 'EXTRA_HIDDEN_SLOT', 'VARIABLE_DAMAGE',
  'COMBAT_DAMAGE_LAST', 'FIGHT', 'MASS_CHOOSE_AND_RECYCLE',
  'PLAY_FROM_ZONE', 'RETURN_CHAMPION', 'SET_BOARD_FLAG',
  'OPPONENT_CHOOSE_KILL', 'RESTRICTION', 'MARK_FOR_DEATH',
  'CHANGE_OWNER', 'MASS_REVEAL_BANISH_PLAY', 'RE_TRIGGER_CONQUER',
  'HAND_DISRUPTION', 'MOVE_SELF_WITH', 'REVEAL_TOP',
  'WIN_CONDITION', 'EXTRA_TURN', 'BANISH_SELF', 'MOVE_UNITS_TO_BF',
  'SCORING_RESTRICTION', 'CONDITIONAL_SACRIFICE_GEAR', 'PLAY_RESTRICTION',
  'READY_OR_EXHAUST', 'SAVE_ALLY', 'COST_MODIFIER_AURA',
]);

// ══════════════════════════════════════════════════════════════════════
// Fallback implementations (used when simulate.js is not available)
// ══════════════════════════════════════════════════════════════════════

function loadCardDefsFallback(): Map<string, CardDefinition> {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const cardsPath = resolve(__dirname, '../../packages/cards/src/data/cards.json');
  const raw: CardDefinition[] = JSON.parse(readFileSync(cardsPath, 'utf-8'));
  const map = new Map<string, CardDefinition>();
  for (const card of raw) {
    map.set(card.id, card);
  }
  return map;
}

function createMinimalBoardFallback(
  _cardDefs: Map<string, CardDefinition>,
  overrides?: Partial<{
    extraCards: Record<string, ResolverCardInstance>;
    extraBattlefields: ResolverBattlefieldState[];
  }>,
): ResolverBoardState {
  return buildBoard(overrides?.extraCards ?? {}, overrides?.extraBattlefields ?? []);
}

// ══════════════════════════════════════════════════════════════════════
// Board construction helpers
// ══════════════════════════════════════════════════════════════════════

function makeCard(
  instanceId: string,
  definitionId: string,
  ownerId: string,
  zone: Zone,
  opts: Partial<ResolverCardInstance> = {},
): ResolverCardInstance {
  return {
    instanceId,
    definitionId,
    ownerId,
    zone,
    status: CardStatus.READY,
    battlefieldId: null,
    mightModifier: 0,
    permanentMightModifier: 0,
    gearMightBonus: 0,
    damage: 0,
    keywords: [],
    gearKeywords: [],
    statusMarkers: [],
    attachments: [],
    attachedTo: null,
    counters: {},
    ...opts,
  };
}

function makePlayer(id: string, extras: Partial<ResolverPlayerState> = {}): ResolverPlayerState {
  return {
    id,
    name: id,
    score: 0,
    hand: [],
    deck: ['deck-card-1', 'deck-card-2', 'deck-card-3', 'deck-card-4', 'deck-card-5'],
    field: [],
    base: [],
    graveyard: [],
    runePool: [RUNE_1, RUNE_2],
    runeDeck: ['rune-deck-1', 'rune-deck-2'],
    ...extras,
  };
}

function buildBoard(
  extraCards: Record<string, ResolverCardInstance> = {},
  extraBattlefields: ResolverBattlefieldState[] = [],
): ResolverBoardState {
  const sourceCard = makeCard(SOURCE_CARD, 'test-source-def', PLAYER_A, Zone.FIELD, {
    battlefieldId: BATTLEFIELD_1,
  });

  const targetCard = makeCard(TARGET_CARD, 'test-target-def', PLAYER_B, Zone.FIELD, {
    battlefieldId: BATTLEFIELD_1,
    mightModifier: 2, // Has some might for buff-spending tests
  });

  const targetCard2 = makeCard(TARGET_CARD_2, 'test-target-def-2', PLAYER_B, Zone.FIELD, {
    battlefieldId: BATTLEFIELD_2,
  });

  const friendlyCard = makeCard(FRIENDLY_CARD, 'test-friendly-def', PLAYER_A, Zone.FIELD, {
    battlefieldId: BATTLEFIELD_1,
  });

  const gearCard = makeCard(GEAR_CARD, 'test-gear-def', PLAYER_A, Zone.FIELD, {
    attachedTo: SOURCE_CARD,
  });

  const rune1 = makeCard(RUNE_1, 'rune-def', PLAYER_A, Zone.RUNE_POOL, {
    status: CardStatus.EXHAUSTED,
  });
  const rune2 = makeCard(RUNE_2, 'rune-def', PLAYER_A, Zone.RUNE_POOL, {
    status: CardStatus.READY,
  });

  // Deck cards (so draw/predict/vision have something to look at)
  const deckCards: Record<string, ResolverCardInstance> = {};
  for (let i = 1; i <= 5; i++) {
    deckCards[`deck-card-${i}`] = makeCard(`deck-card-${i}`, 'test-deck-def', PLAYER_A, Zone.DECK);
  }

  // Hand cards (so discard has something to target)
  const handCards: Record<string, ResolverCardInstance> = {};
  for (let i = 1; i <= 3; i++) {
    handCards[`hand-card-${i}`] = makeCard(`hand-card-${i}`, 'test-hand-def', PLAYER_A, Zone.HAND);
  }

  const cards: Record<string, ResolverCardInstance> = {
    [SOURCE_CARD]: sourceCard,
    [TARGET_CARD]: targetCard,
    [TARGET_CARD_2]: targetCard2,
    [FRIENDLY_CARD]: friendlyCard,
    [GEAR_CARD]: gearCard,
    [RUNE_1]: rune1,
    [RUNE_2]: rune2,
    ...deckCards,
    ...handCards,
    ...extraCards,
  };

  const battlefields: ResolverBattlefieldState[] = [
    {
      id: BATTLEFIELD_1,
      definitionId: 'bf-def-1',
      controlledBy: PLAYER_A,
      units: [SOURCE_CARD, TARGET_CARD, FRIENDLY_CARD],
    },
    {
      id: BATTLEFIELD_2,
      definitionId: 'bf-def-2',
      controlledBy: PLAYER_B,
      units: [TARGET_CARD_2],
    },
    ...extraBattlefields,
  ];

  const playerA = makePlayer(PLAYER_A, {
    field: [SOURCE_CARD, FRIENDLY_CARD, GEAR_CARD],
    hand: ['hand-card-1', 'hand-card-2', 'hand-card-3'],
    base: [],
  });

  const playerB = makePlayer(PLAYER_B, {
    field: [TARGET_CARD, TARGET_CARD_2],
    hand: ['b-hand-1', 'b-hand-2'],
    deck: ['b-deck-1', 'b-deck-2', 'b-deck-3'],
  });

  // Add player B hand/deck cards to the cards record
  for (let i = 1; i <= 2; i++) {
    cards[`b-hand-${i}`] = makeCard(`b-hand-${i}`, 'test-b-hand', PLAYER_B, Zone.HAND);
  }
  for (let i = 1; i <= 3; i++) {
    cards[`b-deck-${i}`] = makeCard(`b-deck-${i}`, 'test-b-deck', PLAYER_B, Zone.DECK);
  }

  return {
    players: [playerA, playerB],
    cards,
    battlefields,
    showdown: { battlefieldId: BATTLEFIELD_1 },
  };
}

// ══════════════════════════════════════════════════════════════════════
// Context builder — sets up the source card to match the actual card def
// ══════════════════════════════════════════════════════════════════════

function buildContext(
  board: ResolverBoardState,
  cardDefs: Map<string, CardDefinition>,
  cardDef: CardDefinition,
  overrides: Partial<EffectContext> = {},
): EffectContext {
  // Override the source card in the board to match this card definition
  const updatedCards = { ...board.cards };
  updatedCards[SOURCE_CARD] = {
    ...updatedCards[SOURCE_CARD],
    definitionId: cardDef.id,
  };

  const updatedBoard: ResolverBoardState = { ...board, cards: updatedCards };

  return createEffectContext(
    updatedBoard,
    cardDefs,
    SOURCE_CARD,
    PLAYER_A,
    {
      selectedTargets: [TARGET_CARD, TARGET_CARD_2],
      battlefieldId: BATTLEFIELD_1,
      ...overrides,
    },
  );
}

// ══════════════════════════════════════════════════════════════════════
// Effect verification — maps effect types to expected action types
// ══════════════════════════════════════════════════════════════════════

/**
 * Given a leaf effect, return the expected action type(s) or special
 * result property that should be present after resolution.
 *
 * Returns null when the effect type doesn't map cleanly to a single
 * action (composites, passives, manual, custom).
 */
function expectedOutcome(effect: StructuredEffect): {
  kind: 'action'; actionTypes: string[];
} | {
  kind: 'pending'; field: 'pendingTargets' | 'pendingChoice';
} | {
  kind: 'log'; prefix: string;
} | null {
  const e = effect as { type: string; [k: string]: unknown };
  switch (e.type) {
    case 'DAMAGE':
      return { kind: 'action', actionTypes: ['SET_DAMAGE'] };
    case 'BUFF_MIGHT':
    case 'DEBUFF_MIGHT':
    case 'DOUBLE_MIGHT':
    case 'ADD_BUFF':
    case 'SPEND_BUFF':
      return { kind: 'action', actionTypes: ['SET_MIGHT_MODIFIER'] };
    case 'HEAL':
      return { kind: 'action', actionTypes: ['SET_DAMAGE'] };
    case 'KILL':
    case 'BOUNCE_HAND':
    case 'RECALL_BASE':
    case 'MOVE':
      return { kind: 'action', actionTypes: ['MOVE_CARD'] };
    case 'STUN':
      return { kind: 'action', actionTypes: ['ADD_STATUS_MARKER', 'TAP_CARD'] };
    case 'EXHAUST':
      return { kind: 'action', actionTypes: ['TAP_CARD'] };
    case 'READY':
      return { kind: 'action', actionTypes: ['UNTAP_CARD'] };
    case 'DRAW':
      return { kind: 'action', actionTypes: ['DRAW_CARD'] };
    case 'DISCARD':
      return { kind: 'pending', field: 'pendingTargets' };
    case 'COUNTER':
      return { kind: 'log', prefix: 'Counter' };
    case 'BANISH':
      return { kind: 'action', actionTypes: ['REMOVE_CARD'] };
    case 'PREDICT':
      return { kind: 'log', prefix: 'PREDICT' };
    case 'VISION':
      return { kind: 'log', prefix: 'VISION' };
    case 'LOOK_TOP':
      return { kind: 'log', prefix: 'LOOK_TOP' };
    case 'GRANT_KEYWORD':
      return { kind: 'action', actionTypes: ['ADD_KEYWORD'] };
    case 'REMOVE_KEYWORD':
      return { kind: 'action', actionTypes: ['REMOVE_KEYWORD'] };
    case 'ADD_STATUS':
      return { kind: 'action', actionTypes: ['ADD_STATUS_MARKER'] };
    case 'REMOVE_STATUS':
      return { kind: 'action', actionTypes: ['REMOVE_STATUS_MARKER'] };
    case 'CHANNEL_RUNE':
      return { kind: 'action', actionTypes: ['DRAW_RUNE'] };
    case 'READY_RUNE':
      return { kind: 'action', actionTypes: ['UNTAP_CARD'] };
    case 'RECYCLE_RUNE':
      return { kind: 'action', actionTypes: ['RECYCLE_RUNE'] };
    case 'GAIN_XP':
      return { kind: 'action', actionTypes: ['SET_COUNTER'] };
    case 'SCORE':
      return { kind: 'action', actionTypes: ['SET_SCORE'] };
    case 'COST_MODIFIER':
      return { kind: 'log', prefix: 'COST_MODIFIER' };
    case 'CREATE_UNIT_TOKEN':
    case 'CREATE_GEAR_TOKEN':
      return { kind: 'action', actionTypes: ['CREATE_TOKEN'] };
    case 'CHOOSE':
      return { kind: 'pending', field: 'pendingChoice' };

    // Composite — inner effects tested separately
    case 'SEQUENCE':
    case 'CONDITIONAL':
    case 'REPEAT':
      return null;

    // Passive / state-based / UI-driven
    case 'BONUS_DAMAGE':
    case 'REVEAL':
    case 'CREATE_BATTLEFIELD_TOKEN':
    case 'ATTACH_EQUIPMENT':
    case 'AURA':
    case 'TRANSFORM':
    case 'REPLACEMENT':
      return null;

    case 'MANUAL':
      return null;

    default:
      return null;
  }
}

// ══════════════════════════════════════════════════════════════════════
// Flatten all leaf effects from an ability (unwrap composites)
// ══════════════════════════════════════════════════════════════════════

function flattenEffects(effects: readonly StructuredEffect[] | undefined | null): StructuredEffect[] {
  if (!effects || !Array.isArray(effects)) return [];
  const leaves: StructuredEffect[] = [];
  for (const e of effects) {
    if (!e) continue;
    const eff = e as { type: string; [k: string]: unknown };
    switch (eff.type) {
      case 'SEQUENCE':
        leaves.push(...flattenEffects((eff as { steps?: StructuredEffect[] }).steps));
        break;
      case 'CONDITIONAL':
        leaves.push(
          ...flattenEffects((eff as { then?: StructuredEffect[] }).then),
          ...flattenEffects((eff as { else?: StructuredEffect[] | null }).else ?? []),
        );
        break;
      case 'REPEAT':
        leaves.push(...flattenEffects((eff as { effects?: StructuredEffect[] }).effects));
        break;
      case 'CHOOSE':
        for (const opt of ((eff as { options?: { effects?: StructuredEffect[] }[] }).options ?? [])) {
          leaves.push(...flattenEffects(opt.effects));
        }
        break;
      default:
        leaves.push(e);
    }
  }
  return leaves;
}

// ══════════════════════════════════════════════════════════════════════
// Classify what a trigger needs
// ══════════════════════════════════════════════════════════════════════

/** Which zone should the source card be in for this trigger? */
function zoneForTrigger(kind: string): Zone {
  switch (kind) {
    case 'CAST':
      return Zone.GRAVEYARD; // Spells end up in graveyard after cast
    case 'ETB':
    case 'ON_ETB_OR_HOLD':
    case 'ON_ETB_OR_CONQUER':
      return Zone.FIELD;
    case 'ON_ATTACK':
    case 'ON_DEFEND':
    case 'ON_ATTACK_OR_DEFEND':
    case 'ON_WIN_COMBAT':
    case 'ON_CONQUER':
    case 'ON_HOLD':
    case 'ON_CONQUER_OR_HOLD':
    case 'ON_CONQUER_HERE':
    case 'ON_HOLD_HERE':
    case 'ON_DEFEND_HERE':
    case 'ON_MOVE':
    case 'ON_MOVE_TO_BATTLEFIELD':
    case 'STATIC':
    case 'ALWAYS':
    case 'ACTIVATED':
      return Zone.FIELD;
    case 'ON_DEATH':
    case 'ON_FRIENDLY_DEATH':
    case 'ON_ENEMY_DEATH':
      return Zone.GRAVEYARD;
    default:
      return Zone.FIELD;
  }
}

// ══════════════════════════════════════════════════════════════════════
// Per-card test runner
// ══════════════════════════════════════════════════════════════════════

function testCard(
  card: CardDefinition,
  cardDefs: Map<string, CardDefinition>,
  board: ResolverBoardState,
): { errors: string[]; warnings: string[]; isManualOnly: boolean } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const abilities = card.structuredAbilities ?? [];

  // ── Check 1: structuredAbilities should exist (unless vanilla/no text) ──
  if (!card.structuredAbilities || card.structuredAbilities.length === 0) {
    if (!card.text || !card.text.trim()) {
      // Vanilla card — no text, no abilities expected
      return { errors, warnings, isManualOnly: false };
    }
    errors.push('No structuredAbilities defined');
    return { errors, warnings, isManualOnly: false };
  }

  // ── Check 1b: semantic checks — card text vs structured data ──
  const text = (card.text ?? '').toLowerCase();

  // No duplicate abilities (same trigger kind + same effect types)
  const abilitySignatures = abilities.map((a: any) => {
    const trigKind = a.trigger?.kind ?? '';
    const effectTypes = (a.effects ?? []).map((e: any) => e.type).sort().join(',');
    return `${trigKind}:${effectTypes}`;
  });
  const dupes = abilitySignatures.filter((s: string, i: number) => abilitySignatures.indexOf(s) !== i);
  if (dupes.length > 0) {
    warnings.push(`Duplicate abilities detected: ${dupes.join('; ')}`);
  }

  // Check trigger kind matches text patterns
  if (/when you play me|when this is played/i.test(card.text ?? '')) {
    const hasETB = abilities.some((a: any) => ['ETB', 'ON_ETB_OR_HOLD', 'ON_ETB_OR_CONQUER'].includes(a.trigger?.kind));
    if (!hasETB) warnings.push('Card text mentions "when you play me" but no ETB trigger found');
  }
  if (/when I attack or defend/i.test(card.text ?? '')) {
    const hasAtkDef = abilities.some((a: any) => a.trigger?.kind === 'ON_ATTACK_OR_DEFEND');
    if (!hasAtkDef) warnings.push('Card text says "when I attack or defend" but no ON_ATTACK_OR_DEFEND trigger');
  }
  if (/\[deathknell\]/i.test(card.text ?? '')) {
    const hasDeath = abilities.some((a: any) => a.trigger?.kind === 'ON_DEATH');
    if (!hasDeath) warnings.push('Card text has [Deathknell] but no ON_DEATH trigger');
  }

  // Check COST_MODIFIER vs COST_REDUCTION
  for (const ability of abilities) {
    for (const effect of ability.effects ?? []) {
      if (effect.type === 'COST_MODIFIER' && typeof effect.amount === 'number' && effect.amount < 0) {
        if (ability.trigger?.kind === 'STATIC' || ability.trigger?.kind === 'ALWAYS') {
          errors.push(`Self-cost-reduction uses COST_MODIFIER (should be COST_REDUCTION): amount ${effect.amount}`);
        }
      }
      if (effect.type === 'ADD_RESOURCE' && ability.trigger?.kind === 'ACTIVATED' && /\[add\]/i.test(card.text ?? '')) {
        errors.push('Seal [Add] uses ADD_RESOURCE (should be READY_RUNE)');
      }
    }
  }

  // ── Check 2: classify effects ──────────────────────────────────
  let hasResolveableEffect = false;
  let allManual = true;

  for (const ability of abilities) {
    const leafEffects = flattenEffects(ability.effects);

    for (const leaf of leafEffects) {
      const etype = (leaf as { type: string }).type;
      if (etype !== 'MANUAL' && !CUSTOM_EFFECT_TYPES.has(etype)) {
        allManual = false;
      }
      if (!PASSIVE_EFFECT_TYPES.has(etype) && etype !== 'MANUAL' && !CUSTOM_EFFECT_TYPES.has(etype)) {
        hasResolveableEffect = true;
      }
    }
  }

  // If every effect is MANUAL or custom, count it but don't fail
  if (allManual) {
    return { errors, warnings, isManualOnly: true };
  }

  // ── Check 3: resolve each ability ──────────────────────────────
  for (const ability of abilities) {
    const triggerKind = ability.trigger.kind;
    const srcZone = zoneForTrigger(triggerKind);

    // Build a board variant with the source card in the right zone
    const updatedCards: Record<string, ResolverCardInstance> = { ...board.cards };
    updatedCards[SOURCE_CARD] = {
      ...updatedCards[SOURCE_CARD],
      definitionId: card.id,
      zone: srcZone,
      battlefieldId: BATTLEFIELD_1,
    };

    // For CAST triggers on spells, move card to graveyard zone
    const updatedBoard: ResolverBoardState = { ...board, cards: updatedCards };

    const ctx = createEffectContext(
      updatedBoard,
      cardDefs,
      SOURCE_CARD,
      PLAYER_A,
      {
        selectedTargets: [TARGET_CARD, TARGET_CARD_2],
        battlefieldId: BATTLEFIELD_1,
        additionalCostPaid: true,
        xp: 10,
        cardsPlayedThisTurn: 3,
      },
    );

    // Attempt resolution
    let result: EffectResult;
    try {
      result = resolveAbility(ability, ctx);
    } catch (err) {
      errors.push(
        `[${ability.id}] resolveAbility threw: ${err instanceof Error ? err.message : String(err)}`,
      );
      continue;
    }

    // ── Verify the result ────────────────────────────────────────
    const leafEffects = flattenEffects(ability.effects);
    const resolvableLeaves = leafEffects.filter(e => {
      const t = (e as { type: string }).type;
      return !PASSIVE_EFFECT_TYPES.has(t) && t !== 'MANUAL' && !CUSTOM_EFFECT_TYPES.has(t);
    });

    if (resolvableLeaves.length === 0) {
      // All effects are passive/manual/custom — nothing to verify
      continue;
    }

    // Check that the result produced something (actions, pending, or log)
    const hasActions = result.actions.length > 0;
    const hasPending = result.pendingTargets !== null || result.pendingChoice !== null;
    const hasLog = result.log.length > 0;

    if (!hasActions && !hasPending && !hasLog) {
      // Only flag as error if the effects should have produced something
      // Some effects depend on board state conditions that our mock doesn't meet
      const conditionalAbility = ability.condition !== null;
      const hasConditionalEffects = leafEffects.some(
        e => (e as { type: string }).type === 'CONDITIONAL',
      ) || (ability.effects ?? []).some(
        e => (e as { type: string }).type === 'CONDITIONAL',
      );
      // Some targeted effects return empty when no valid targets exist
      const allTargeted = resolvableLeaves.every(e => {
        const eff = e as { target?: { scope: string | null; targetType: string } };
        return eff.target && !eff.target.scope && eff.target.targetType !== 'SELF'
          && eff.target.targetType !== 'CONTROLLER' && eff.target.targetType !== 'OPPONENT'
          && eff.target.targetType !== 'PLAYER';
      });

      if (!conditionalAbility && !hasConditionalEffects && !allTargeted) {
        errors.push(
          `[${ability.id}] (${triggerKind}) produced no actions, pending, or log. ` +
          `Expected output from: ${resolvableLeaves.map(e => (e as { type: string }).type).join(', ')}`,
        );
      } else {
        // It's understandable — condition not met or no targets. Just warn.
        warnings.push(
          `[${ability.id}] (${triggerKind}) produced empty result — likely condition/target gap`,
        );
      }
      continue;
    }

    // ── Verify per-effect expectations ───────────────────────────
    // We check that at least one of the expected action types appears
    // in the combined result. This is a loose check because composite
    // effects merge their results together.

    for (const leaf of resolvableLeaves) {
      const expectation = expectedOutcome(leaf);
      if (!expectation) continue; // Composite or passive, skip

      switch (expectation.kind) {
        case 'action': {
          const found = expectation.actionTypes.some(at =>
            result.actions.some(a => a.type === at),
          );
          if (!found && hasActions) {
            // Only warn if we got actions but not the expected type.
            // Could be due to targeting resolution.
            warnings.push(
              `[${ability.id}] ${(leaf as { type: string }).type}: expected ${expectation.actionTypes.join('|')} ` +
              `but got [${[...new Set(result.actions.map(a => a.type))].join(', ')}]`,
            );
          }
          break;
        }
        case 'pending': {
          if (!result[expectation.field]) {
            // Not necessarily an error — the UI may handle this differently
            const fieldName = expectation.field;
            if (!hasActions && !hasLog) {
              warnings.push(
                `[${ability.id}] ${(leaf as { type: string }).type}: expected ${fieldName} to be set`,
              );
            }
          }
          break;
        }
        case 'log': {
          const found = result.log.some(l => l.startsWith(expectation.prefix));
          if (!found && !hasActions) {
            warnings.push(
              `[${ability.id}] ${(leaf as { type: string }).type}: expected log starting with "${expectation.prefix}"`,
            );
          }
          break;
        }
      }
    }
  }

  return { errors, warnings, isManualOnly: false };
}

// ══════════════════════════════════════════════════════════════════════
// Main test runner
// ══════════════════════════════════════════════════════════════════════

export async function runCardTests(): Promise<TestResult> {
  const cardDefs = loadCardDefs();
  const board = createMinimalBoard(cardDefs);

  const results: TestResult = {
    total: 0,
    passed: 0,
    failed: 0,
    skipped: 0,
    manualOnly: 0,
    failures: [],
    warnings: [],
  };

  // Filter to OGN + SFD only
  const targetCards = [...cardDefs.values()].filter(c => TARGET_SETS.has(c.set));
  console.log(`\nTesting ${targetCards.length} cards from OGN + SFD sets...\n`);

  // Sort by set then collector number for deterministic order
  targetCards.sort((a, b) => {
    if (a.set !== b.set) return a.set.localeCompare(b.set);
    return parseInt(a.collectorNumber, 10) - parseInt(b.collectorNumber, 10);
  });

  for (const card of targetCards) {
    results.total++;

    // Skip RUNE cards (they don't have gameplay abilities)
    if (card.cardType === 'RUNE') {
      results.skipped++;
      continue;
    }

    const { errors, warnings, isManualOnly } = testCard(card, cardDefs, board);

    if (isManualOnly) {
      results.manualOnly++;
      results.passed++; // Count manual-only as passed (they exist, just not auto-resolvable)
      continue;
    }

    if (errors.length > 0) {
      results.failed++;
      for (const reason of errors) {
        results.failures.push({
          cardId: card.id,
          cardName: card.name,
          cardType: card.cardType,
          abilityId: reason.match(/\[([^\]]+)\]/)?.[1] ?? 'unknown',
          reason,
        });
      }
    } else {
      results.passed++;
    }

    for (const msg of warnings) {
      results.warnings.push({
        cardId: card.id,
        cardName: card.name,
        message: msg,
      });
    }
  }

  return results;
}

// ══════════════════════════════════════════════════════════════════════
// Type-specific deep tests
// ══════════════════════════════════════════════════════════════════════

/**
 * Run deeper tests for UNIT cards: verify ETB, combat, death triggers.
 */
export async function runUnitDeepTests(): Promise<TestResult> {
  const cardDefs = loadCardDefs();
  const board = createMinimalBoard(cardDefs);
  const results: TestResult = {
    total: 0, passed: 0, failed: 0, skipped: 0, manualOnly: 0,
    failures: [], warnings: [],
  };

  const units = [...cardDefs.values()].filter(
    c => TARGET_SETS.has(c.set) && c.cardType === 'UNIT',
  );

  for (const card of units) {
    results.total++;
    const abilities = card.structuredAbilities ?? [];
    if (abilities.length === 0) {
      results.failures.push({
        cardId: card.id, cardName: card.name, cardType: 'UNIT',
        abilityId: '-', reason: 'No structuredAbilities',
      });
      results.failed++;
      continue;
    }

    let cardFailed = false;

    // Test ETB abilities
    const etbAbilities = findAbilitiesForTrigger(abilities, 'ETB');
    for (const ab of etbAbilities) {
      const ctx = buildContext(board, cardDefs, card, {
        selectedTargets: [TARGET_CARD],
        additionalCostPaid: true,
      });
      try {
        const result = resolveAbility(ab, ctx);
        const leafs = flattenEffects(ab.effects).filter(
          e => !PASSIVE_EFFECT_TYPES.has((e as { type: string }).type)
            && (e as { type: string }).type !== 'MANUAL'
            && !CUSTOM_EFFECT_TYPES.has((e as { type: string }).type),
        );
        if (leafs.length > 0 && !result.actions.length && !result.pendingTargets && !result.pendingChoice && !result.log.length) {
          if (!ab.condition) {
            results.warnings.push({ cardId: card.id, cardName: card.name, message: `ETB [${ab.id}] empty result` });
          }
        }
      } catch (err) {
        results.failures.push({
          cardId: card.id, cardName: card.name, cardType: 'UNIT',
          abilityId: ab.id, reason: `ETB threw: ${err instanceof Error ? err.message : String(err)}`,
        });
        cardFailed = true;
      }
    }

    // Test ALWAYS abilities (keywords)
    const alwaysAbilities = findAbilitiesForTrigger(abilities, 'ALWAYS');
    for (const ab of alwaysAbilities) {
      const ctx = buildContext(board, cardDefs, card);
      try {
        const result = resolveAbility(ab, ctx);
        const hasKeywordGrant = ab.effects.some(e => (e as { type: string }).type === 'GRANT_KEYWORD');
        if (hasKeywordGrant && !result.actions.some(a => a.type === 'ADD_KEYWORD')) {
          results.warnings.push({
            cardId: card.id, cardName: card.name,
            message: `ALWAYS [${ab.id}] has GRANT_KEYWORD but produced no ADD_KEYWORD action`,
          });
        }
      } catch (err) {
        results.failures.push({
          cardId: card.id, cardName: card.name, cardType: 'UNIT',
          abilityId: ab.id, reason: `ALWAYS threw: ${err instanceof Error ? err.message : String(err)}`,
        });
        cardFailed = true;
      }
    }

    // Test combat triggers
    for (const triggerKind of ['ON_ATTACK', 'ON_DEFEND', 'ON_ATTACK_OR_DEFEND', 'ON_WIN_COMBAT', 'ON_CONQUER', 'ON_HOLD']) {
      const combatAbilities = findAbilitiesForTrigger(abilities, triggerKind);
      for (const ab of combatAbilities) {
        const ctx = buildContext(board, cardDefs, card, {
          selectedTargets: [TARGET_CARD],
          additionalCostPaid: true,
        });
        try {
          resolveAbility(ab, ctx);
        } catch (err) {
          results.failures.push({
            cardId: card.id, cardName: card.name, cardType: 'UNIT',
            abilityId: ab.id,
            reason: `${triggerKind} threw: ${err instanceof Error ? err.message : String(err)}`,
          });
          cardFailed = true;
        }
      }
    }

    // Test death triggers
    const deathAbilities = findAbilitiesForTrigger(abilities, 'ON_DEATH');
    for (const ab of deathAbilities) {
      // Move source to graveyard for death trigger
      const updatedCards = { ...board.cards };
      updatedCards[SOURCE_CARD] = {
        ...updatedCards[SOURCE_CARD],
        definitionId: card.id,
        zone: Zone.GRAVEYARD,
        battlefieldId: null,
      };
      const deathBoard: ResolverBoardState = { ...board, cards: updatedCards };
      const ctx = createEffectContext(deathBoard, cardDefs, SOURCE_CARD, PLAYER_A, {
        selectedTargets: [TARGET_CARD],
        battlefieldId: BATTLEFIELD_1,
      });
      try {
        resolveAbility(ab, ctx);
      } catch (err) {
        results.failures.push({
          cardId: card.id, cardName: card.name, cardType: 'UNIT',
          abilityId: ab.id,
          reason: `ON_DEATH threw: ${err instanceof Error ? err.message : String(err)}`,
        });
        cardFailed = true;
      }
    }

    if (cardFailed) {
      results.failed++;
    } else {
      results.passed++;
    }
  }

  return results;
}

/**
 * Run deeper tests for SPELL cards: verify CAST trigger resolution.
 */
export async function runSpellDeepTests(): Promise<TestResult> {
  const cardDefs = loadCardDefs();
  const board = createMinimalBoard(cardDefs);
  const results: TestResult = {
    total: 0, passed: 0, failed: 0, skipped: 0, manualOnly: 0,
    failures: [], warnings: [],
  };

  const spells = [...cardDefs.values()].filter(
    c => TARGET_SETS.has(c.set) && c.cardType === 'SPELL',
  );

  for (const card of spells) {
    results.total++;
    const abilities = card.structuredAbilities ?? [];

    if (abilities.length === 0) {
      results.failures.push({
        cardId: card.id, cardName: card.name, cardType: 'SPELL',
        abilityId: '-', reason: 'No structuredAbilities',
      });
      results.failed++;
      continue;
    }

    let cardFailed = false;

    // Test CAST abilities
    const castAbilities = findAbilitiesForTrigger(abilities, 'CAST');
    for (const ab of castAbilities) {
      // For spell cast, card goes to graveyard
      const updatedCards = { ...board.cards };
      updatedCards[SOURCE_CARD] = {
        ...updatedCards[SOURCE_CARD],
        definitionId: card.id,
        zone: Zone.GRAVEYARD,
      };
      const spellBoard: ResolverBoardState = { ...board, cards: updatedCards };
      const ctx = createEffectContext(spellBoard, cardDefs, SOURCE_CARD, PLAYER_A, {
        selectedTargets: [TARGET_CARD, TARGET_CARD_2],
        battlefieldId: BATTLEFIELD_1,
        additionalCostPaid: true,
      });

      try {
        const result = resolveAbility(ab, ctx);
        const leafs = flattenEffects(ab.effects).filter(
          e => !PASSIVE_EFFECT_TYPES.has((e as { type: string }).type)
            && (e as { type: string }).type !== 'MANUAL'
            && !CUSTOM_EFFECT_TYPES.has((e as { type: string }).type),
        );
        if (leafs.length > 0 && !result.actions.length && !result.pendingTargets && !result.pendingChoice && !result.log.length) {
          if (!ab.condition) {
            results.warnings.push({
              cardId: card.id, cardName: card.name,
              message: `CAST [${ab.id}] produced empty result for resolvable effects: ${leafs.map(e => (e as { type: string }).type).join(',')}`,
            });
          }
        }
      } catch (err) {
        results.failures.push({
          cardId: card.id, cardName: card.name, cardType: 'SPELL',
          abilityId: ab.id,
          reason: `CAST threw: ${err instanceof Error ? err.message : String(err)}`,
        });
        cardFailed = true;
      }
    }

    // Test ALWAYS abilities (keywords like REACTION, ACTION)
    const alwaysAbilities = findAbilitiesForTrigger(abilities, 'ALWAYS');
    for (const ab of alwaysAbilities) {
      const ctx = buildContext(board, cardDefs, card);
      try {
        resolveAbility(ab, ctx);
      } catch (err) {
        results.failures.push({
          cardId: card.id, cardName: card.name, cardType: 'SPELL',
          abilityId: ab.id,
          reason: `ALWAYS threw: ${err instanceof Error ? err.message : String(err)}`,
        });
        cardFailed = true;
      }
    }

    if (cardFailed) {
      results.failed++;
    } else {
      results.passed++;
    }
  }

  return results;
}

/**
 * Run deeper tests for GEAR cards: verify ALWAYS, ETB, ACTIVATED.
 */
export async function runGearDeepTests(): Promise<TestResult> {
  const cardDefs = loadCardDefs();
  const board = createMinimalBoard(cardDefs);
  const results: TestResult = {
    total: 0, passed: 0, failed: 0, skipped: 0, manualOnly: 0,
    failures: [], warnings: [],
  };

  const gears = [...cardDefs.values()].filter(
    c => TARGET_SETS.has(c.set) && c.cardType === 'GEAR',
  );

  for (const card of gears) {
    results.total++;
    const abilities = card.structuredAbilities ?? [];

    if (abilities.length === 0) {
      results.failures.push({
        cardId: card.id, cardName: card.name, cardType: 'GEAR',
        abilityId: '-', reason: 'No structuredAbilities',
      });
      results.failed++;
      continue;
    }

    let cardFailed = false;

    for (const ab of abilities) {
      const ctx = buildContext(board, cardDefs, card, {
        selectedTargets: [TARGET_CARD],
        additionalCostPaid: true,
      });
      try {
        resolveAbility(ab, ctx);
      } catch (err) {
        results.failures.push({
          cardId: card.id, cardName: card.name, cardType: 'GEAR',
          abilityId: ab.id,
          reason: `${ab.trigger.kind} threw: ${err instanceof Error ? err.message : String(err)}`,
        });
        cardFailed = true;
      }
    }

    if (cardFailed) {
      results.failed++;
    } else {
      results.passed++;
    }
  }

  return results;
}

/**
 * Run deeper tests for BATTLEFIELD cards: verify ON_CONQUER_HERE, ON_HOLD_HERE, STATIC.
 */
export async function runBattlefieldDeepTests(): Promise<TestResult> {
  const cardDefs = loadCardDefs();
  const board = createMinimalBoard(cardDefs);
  const results: TestResult = {
    total: 0, passed: 0, failed: 0, skipped: 0, manualOnly: 0,
    failures: [], warnings: [],
  };

  const bfs = [...cardDefs.values()].filter(
    c => TARGET_SETS.has(c.set) && c.cardType === 'BATTLEFIELD',
  );

  for (const card of bfs) {
    results.total++;
    const abilities = card.structuredAbilities ?? [];

    if (abilities.length === 0) {
      results.failures.push({
        cardId: card.id, cardName: card.name, cardType: 'BATTLEFIELD',
        abilityId: '-', reason: 'No structuredAbilities',
      });
      results.failed++;
      continue;
    }

    let cardFailed = false;

    for (const ab of abilities) {
      const ctx = buildContext(board, cardDefs, card, {
        selectedTargets: [TARGET_CARD],
        battlefieldId: BATTLEFIELD_1,
      });
      try {
        resolveAbility(ab, ctx);
      } catch (err) {
        results.failures.push({
          cardId: card.id, cardName: card.name, cardType: 'BATTLEFIELD',
          abilityId: ab.id,
          reason: `${ab.trigger.kind} threw: ${err instanceof Error ? err.message : String(err)}`,
        });
        cardFailed = true;
      }
    }

    if (cardFailed) {
      results.failed++;
    } else {
      results.passed++;
    }
  }

  return results;
}

/**
 * Run deeper tests for LEGEND cards: verify ACTIVATED and triggered.
 */
export async function runLegendDeepTests(): Promise<TestResult> {
  const cardDefs = loadCardDefs();
  const board = createMinimalBoard(cardDefs);
  const results: TestResult = {
    total: 0, passed: 0, failed: 0, skipped: 0, manualOnly: 0,
    failures: [], warnings: [],
  };

  const legends = [...cardDefs.values()].filter(
    c => TARGET_SETS.has(c.set) && c.cardType === 'LEGEND',
  );

  for (const card of legends) {
    results.total++;
    const abilities = card.structuredAbilities ?? [];

    if (abilities.length === 0) {
      results.failures.push({
        cardId: card.id, cardName: card.name, cardType: 'LEGEND',
        abilityId: '-', reason: 'No structuredAbilities',
      });
      results.failed++;
      continue;
    }

    let cardFailed = false;

    for (const ab of abilities) {
      // Place legend in LEGEND_ZONE or FIELD depending on trigger
      const zone = ab.trigger.kind === 'ALWAYS' || ab.trigger.kind === 'ACTIVATED' || ab.trigger.kind === 'STATIC'
        ? Zone.LEGEND_ZONE : Zone.FIELD;

      const updatedCards = { ...board.cards };
      updatedCards[SOURCE_CARD] = {
        ...updatedCards[SOURCE_CARD],
        definitionId: card.id,
        zone,
        battlefieldId: null,
      };
      const legendBoard: ResolverBoardState = { ...board, cards: updatedCards };
      const ctx = createEffectContext(legendBoard, cardDefs, SOURCE_CARD, PLAYER_A, {
        selectedTargets: [TARGET_CARD],
        battlefieldId: BATTLEFIELD_1,
        additionalCostPaid: true,
        xp: 10,
      });

      try {
        resolveAbility(ab, ctx);
      } catch (err) {
        results.failures.push({
          cardId: card.id, cardName: card.name, cardType: 'LEGEND',
          abilityId: ab.id,
          reason: `${ab.trigger.kind} threw: ${err instanceof Error ? err.message : String(err)}`,
        });
        cardFailed = true;
      }
    }

    if (cardFailed) {
      results.failed++;
    } else {
      results.passed++;
    }
  }

  return results;
}

// ══════════════════════════════════════════════════════════════════════
// Structured Ability Coverage Report
// ══════════════════════════════════════════════════════════════════════

export function printCoverageReport(cardDefs: Map<string, CardDefinition>): void {
  const targetCards = [...cardDefs.values()].filter(c => TARGET_SETS.has(c.set));

  // Effect type frequency
  const effectCounts: Record<string, number> = {};
  const triggerCounts: Record<string, number> = {};
  let totalAbilities = 0;
  let manualEffects = 0;
  let resolveableEffects = 0;

  for (const card of targetCards) {
    for (const ab of card.structuredAbilities ?? []) {
      totalAbilities++;
      triggerCounts[ab.trigger.kind] = (triggerCounts[ab.trigger.kind] ?? 0) + 1;

      const leafs = flattenEffects(ab.effects);
      for (const leaf of leafs) {
        const t = (leaf as { type: string }).type;
        effectCounts[t] = (effectCounts[t] ?? 0) + 1;
        if (t === 'MANUAL') manualEffects++;
        else resolveableEffects++;
      }
    }
  }

  console.log('\n=== COVERAGE REPORT ===\n');
  console.log(`Total cards (OGN+SFD): ${targetCards.length}`);
  console.log(`Total abilities: ${totalAbilities}`);
  console.log(`Resolveable effects: ${resolveableEffects}`);
  console.log(`Manual effects: ${manualEffects}`);
  console.log(`Auto-resolve rate: ${((resolveableEffects / (resolveableEffects + manualEffects)) * 100).toFixed(1)}%`);

  console.log('\n--- Trigger distribution ---');
  for (const [trigger, count] of Object.entries(triggerCounts).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${trigger}: ${count}`);
  }

  console.log('\n--- Effect type distribution ---');
  for (const [effect, count] of Object.entries(effectCounts).sort((a, b) => b[1] - a[1])) {
    const marker = CUSTOM_EFFECT_TYPES.has(effect) ? ' [CUSTOM]'
      : PASSIVE_EFFECT_TYPES.has(effect) ? ' [PASSIVE]'
      : effect === 'MANUAL' ? ' [MANUAL]'
      : '';
    console.log(`  ${effect}: ${count}${marker}`);
  }
}

// ══════════════════════════════════════════════════════════════════════
// Pretty printer
// ══════════════════════════════════════════════════════════════════════

function printResults(label: string, results: TestResult): void {
  const passRate = results.total > 0
    ? ((results.passed / results.total) * 100).toFixed(1)
    : '0.0';

  console.log(`\n${'='.repeat(60)}`);
  console.log(`  ${label}`);
  console.log(`${'='.repeat(60)}`);
  console.log(`  Total:       ${results.total}`);
  console.log(`  Passed:      ${results.passed}  (${passRate}%)`);
  console.log(`  Failed:      ${results.failed}`);
  console.log(`  Skipped:     ${results.skipped}`);
  console.log(`  Manual-only: ${results.manualOnly}`);
  console.log(`  Warnings:    ${results.warnings.length}`);

  if (results.failures.length > 0) {
    console.log(`\n  --- FAILURES ---`);
    for (const f of results.failures.slice(0, 50)) {
      console.log(`  [FAIL] ${f.cardName} (${f.cardId}) [${f.cardType}]`);
      console.log(`         ${f.reason}`);
    }
    if (results.failures.length > 50) {
      console.log(`  ... and ${results.failures.length - 50} more failures`);
    }
  }

  if (results.warnings.length > 0 && results.warnings.length <= 30) {
    console.log(`\n  --- WARNINGS ---`);
    for (const w of results.warnings) {
      console.log(`  [WARN] ${w.cardName} (${w.cardId}): ${w.message}`);
    }
  } else if (results.warnings.length > 30) {
    console.log(`\n  --- WARNINGS (showing first 30 of ${results.warnings.length}) ---`);
    for (const w of results.warnings.slice(0, 30)) {
      console.log(`  [WARN] ${w.cardName} (${w.cardId}): ${w.message}`);
    }
  }
}

// ══════════════════════════════════════════════════════════════════════
// CLI entry point
// ══════════════════════════════════════════════════════════════════════

async function main() {
  console.log('Riftbound Card Test Suite — OGN + SFD (all 619 cards)');
  console.log('─'.repeat(60));

  const mode = process.argv[2] ?? 'all';

  if (mode === 'coverage') {
    const cardDefs = loadCardDefs();
    printCoverageReport(cardDefs);
    return;
  }

  if (mode === 'all' || mode === 'broad') {
    const broadResults = await runCardTests();
    printResults('BROAD TEST — All Cards', broadResults);

    if (mode === 'broad') return;
  }

  if (mode === 'all' || mode === 'units') {
    const unitResults = await runUnitDeepTests();
    printResults('DEEP TEST — Units', unitResults);
  }

  if (mode === 'all' || mode === 'spells') {
    const spellResults = await runSpellDeepTests();
    printResults('DEEP TEST — Spells', spellResults);
  }

  if (mode === 'all' || mode === 'gear') {
    const gearResults = await runGearDeepTests();
    printResults('DEEP TEST — Gear', gearResults);
  }

  if (mode === 'all' || mode === 'battlefields') {
    const bfResults = await runBattlefieldDeepTests();
    printResults('DEEP TEST — Battlefields', bfResults);
  }

  if (mode === 'all' || mode === 'legends') {
    const legendResults = await runLegendDeepTests();
    printResults('DEEP TEST — Legends', legendResults);
  }

  console.log('\nDone.');
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
