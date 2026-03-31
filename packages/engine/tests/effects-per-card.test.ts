/**
 * Auto-generated per-card property tests.
 *
 * Loads all OGN/SFD cards from cards-with-effects.json and generates test cases
 * verifying each card's structured ability data produces the correct engine output.
 */
import { describe, it, expect } from 'vitest';
import { Zone, CardStatus, CardType, Domain, Rarity } from '../src/index.js';
import type { TargetSpec } from '../src/index.js';
import type { EffectContext } from '../src/effects/context.js';
import type { ResolverBoardState, ResolverCardInstance, ResolverPlayerState, ResolverBattlefieldState } from '../src/effects/board-types.js';
import type { CardDefinition } from '../src/cards/types.js';
import { resolveEffect } from '../src/effects/handlers.js';
import { createEffectContext } from '../src/effects/context.js';
import { getCostReduction, getBattlefieldMight } from '../../shared/src/freeplay/legalMoves.js';
import type { BoardState } from '../../shared/src/freeplay/boardState.js';
import cardsData from '../../cards/src/data/cards-with-effects.json';

// ════════════════════════════════════════════════════════════════════
// Helpers
// ════════════════════════════════════════════════════════════════════

let idCounter = 5000;

function makeCard(overrides: Partial<ResolverCardInstance> & { instanceId: string; definitionId: string; ownerId: string }): ResolverCardInstance {
  return {
    zone: Zone.FIELD, status: CardStatus.READY, battlefieldId: null,
    mightModifier: 0, permanentMightModifier: 0, gearMightBonus: 0, damage: 0,
    keywords: [], gearKeywords: [], statusMarkers: [],
    attachments: [], attachedTo: null, counters: {},
    ...overrides,
  };
}

function makeDef(overrides: Partial<CardDefinition> & { id: string }): CardDefinition {
  return {
    name: overrides.id, set: 'TEST', collectorNumber: '001',
    cardType: CardType.UNIT, domains: [Domain.FURY], rarity: Rarity.COMMON,
    energyCost: 1, powerCost: 0, might: 3,
    keywords: [], abilities: [], text: '', flavorText: '',
    spellSpeed: null, imageUrl: '', thumbnailUrl: '', artist: '',
    championName: null, isSignature: false,
    ...overrides,
  };
}

function makePlayer(id: string, overrides?: Partial<ResolverPlayerState>): ResolverPlayerState {
  return { id, name: id, score: 0, hand: [], deck: [], field: [], base: [], graveyard: [], runePool: [], runeDeck: [], ...overrides };
}

interface Setup {
  boardState: ResolverBoardState;
  cardDefs: Map<string, CardDefinition>;
  sourceCardId: string;
  sourceOwnerId: string;
}

function makeSetup(opts?: {
  sourceCard?: Partial<ResolverCardInstance>;
  sourceDef?: Partial<CardDefinition>;
  targetCards?: Array<{ card: Partial<ResolverCardInstance>; def?: Partial<CardDefinition> }>;
  battlefieldId?: string;
  opponentCards?: Array<{ card: Partial<ResolverCardInstance>; def?: Partial<CardDefinition> }>;
  player1?: Partial<ResolverPlayerState>;
}): Setup {
  const srcId = `src-${idCounter++}`;
  const srcDefId = `srcdef-${idCounter++}`;
  const bfId = opts?.battlefieldId ?? null;
  const cardDefs = new Map<string, CardDefinition>();
  const cards: Record<string, ResolverCardInstance> = {};
  const bfUnits: string[] = [];
  const p1Field: string[] = [];
  const p2Field: string[] = [];

  cardDefs.set(srcDefId, makeDef({ id: srcDefId, ...opts?.sourceDef }));
  cards[srcId] = makeCard({ instanceId: srcId, definitionId: srcDefId, ownerId: 'p1', battlefieldId: bfId, ...opts?.sourceCard });
  p1Field.push(srcId);
  if (bfId) bfUnits.push(srcId);

  for (const t of opts?.targetCards ?? []) {
    const tId = `tgt-${idCounter++}`;
    const tDefId = `tgtdef-${idCounter++}`;
    cardDefs.set(tDefId, makeDef({ id: tDefId, ...t.def }));
    cards[tId] = makeCard({ instanceId: tId, definitionId: tDefId, ownerId: 'p1', battlefieldId: bfId, ...t.card });
    p1Field.push(tId);
    if (bfId) bfUnits.push(tId);
  }

  for (const t of opts?.opponentCards ?? []) {
    const tId = `opp-${idCounter++}`;
    const tDefId = `oppdef-${idCounter++}`;
    cardDefs.set(tDefId, makeDef({ id: tDefId, ...t.def }));
    cards[tId] = makeCard({ instanceId: tId, definitionId: tDefId, ownerId: 'p2', battlefieldId: bfId, ...t.card });
    p2Field.push(tId);
    if (bfId) bfUnits.push(tId);
  }

  const battlefields: ResolverBattlefieldState[] = bfId
    ? [{ id: bfId, definitionId: 'bf-def', controlledBy: null, units: bfUnits }]
    : [];

  return {
    boardState: {
      players: [makePlayer('p1', { field: p1Field, ...opts?.player1 }), makePlayer('p2', { field: p2Field })],
      cards, battlefields, showdown: null,
    },
    cardDefs, sourceCardId: srcId, sourceOwnerId: 'p1',
  };
}

function makeCtx(setup: Setup, overrides?: Partial<EffectContext>): EffectContext {
  return createEffectContext(setup.boardState, setup.cardDefs, setup.sourceCardId, setup.sourceOwnerId, overrides);
}

function singleTarget(type: TargetSpec['targetType'] = 'UNIT'): TargetSpec {
  return { targetType: type, location: 'ANY', count: 1, upTo: false, scope: null, filters: [] };
}

function makeBoardState(overrides?: Partial<BoardState>): BoardState {
  return {
    activePlayerIndex: 0, priorityPlayerIndex: 0, turnNumber: 1,
    phase: 'PLAYING' as any, gameStarted: true, mulligansComplete: true, battlefieldsChosen: true,
    players: [
      { id: 'p1', name: 'P1', score: 0, hand: [], deck: [], field: [], base: [], graveyard: [], runePool: [], runeDeck: [], championInstanceId: null },
      { id: 'p2', name: 'P2', score: 0, hand: [], deck: [], field: [], base: [], graveyard: [], runePool: [], runeDeck: [], championInstanceId: null },
    ] as any,
    cards: {}, battlefields: [], chain: [], log: [], actionHistory: [],
    nextInstanceId: 1, showdown: null, retreat: null,
    ...overrides,
  };
}

// ════════════════════════════════════════════════════════════════════
// Card data loading
// ════════════════════════════════════════════════════════════════════

interface CardEntry {
  id: string; name: string; set: string; cardType: string;
  might: number | null; energyCost: number; powerCost: number;
  structuredAbilities?: Array<{ id: string; trigger: { kind: string }; effects: any[]; text?: string }>;
}

const allCards = (cardsData as CardEntry[]).filter(c => c.set === 'OGN' || c.set === 'SFD');

function getEffects(type: string): Array<{ card: CardEntry; effect: any; trigger: string }> {
  const results: Array<{ card: CardEntry; effect: any; trigger: string }> = [];
  const seen = new Set<string>();
  for (const card of allCards) {
    for (const ability of card.structuredAbilities ?? []) {
      for (let i = 0; i < ability.effects.length; i++) {
        const effect = ability.effects[i];
        if (effect.type !== type) continue;
        const key = `${card.id}:${ability.id}:${i}`;
        if (seen.has(key)) continue;
        seen.add(key);
        results.push({ card, effect, trigger: ability.trigger.kind });
      }
    }
  }
  return results;
}

// ════════════════════════════════════════════════════════════════════
// 1. DAMAGE
// ════════════════════════════════════════════════════════════════════

describe('Per-card: DAMAGE', () => {
  for (const { card, effect } of getEffects('DAMAGE')) {
    if (typeof effect.amount !== 'number') continue;

    it(`${card.name} (${card.id}) deals ${effect.amount} damage`, () => {
      const setup = makeSetup({ targetCards: [{ card: { damage: 0 } }] });
      const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
      const ctx = makeCtx(setup, { selectedTargets: [targetId] });

      const result = resolveEffect({ ...effect, target: singleTarget(), splitAmong: false }, ctx);
      const action = result.actions.find((a: any) => a.type === 'SET_DAMAGE');
      expect(action).toBeDefined();
      expect((action as any).damage).toBe(effect.amount);
    });
  }
});

// ════════════════════════════════════════════════════════════════════
// 2. BUFF_MIGHT
// ════════════════════════════════════════════════════════════════════

describe('Per-card: BUFF_MIGHT', () => {
  for (const { card, effect } of getEffects('BUFF_MIGHT')) {
    if (typeof effect.amount !== 'number') continue;

    const isTemp = effect.temporary !== false;
    const expectedType = isTemp ? 'SET_MIGHT_MODIFIER' : 'SET_PERMANENT_MIGHT_MODIFIER';

    it(`${card.name} (${card.id}) buffs +${effect.amount} (${isTemp ? 'temp' : 'perm'})`, () => {
      const setup = makeSetup({ targetCards: [{ card: { mightModifier: 0, permanentMightModifier: 0 } }] });
      const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
      const ctx = makeCtx(setup, { selectedTargets: [targetId] });

      const result = resolveEffect({ ...effect, target: singleTarget() }, ctx);
      const action = result.actions.find((a: any) => a.type === expectedType);
      expect(action).toBeDefined();
      expect((action as any).modifier).toBe(effect.amount);
    });
  }
});

// ════════════════════════════════════════════════════════════════════
// 3. DEBUFF_MIGHT
// ════════════════════════════════════════════════════════════════════

describe('Per-card: DEBUFF_MIGHT', () => {
  for (const { card, effect } of getEffects('DEBUFF_MIGHT')) {
    if (typeof effect.amount !== 'number') continue;

    it(`${card.name} (${card.id}) debuffs -${effect.amount}`, () => {
      // Use high might target so minimumMight cap doesn't interfere
      const targetMight = effect.amount + 5;
      const setup = makeSetup({ targetCards: [{ card: { mightModifier: 0 }, def: { might: targetMight } }] });
      const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
      const ctx = makeCtx(setup, { selectedTargets: [targetId] });

      const result = resolveEffect({ ...effect, target: singleTarget() }, ctx);
      const action = result.actions.find((a: any) =>
        a.type === 'SET_MIGHT_MODIFIER' || a.type === 'SET_PERMANENT_MIGHT_MODIFIER');
      expect(action).toBeDefined();
      expect((action as any).modifier).toBe(-effect.amount);
    });

    if (effect.minimumMight != null) {
      it(`${card.name} (${card.id}) respects min might ${effect.minimumMight}`, () => {
        const targetMight = 2;
        const setup = makeSetup({ targetCards: [{ card: { mightModifier: 0 }, def: { might: targetMight } }] });
        const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
        const ctx = makeCtx(setup, { selectedTargets: [targetId] });

        const result = resolveEffect({ ...effect, target: singleTarget() }, ctx);
        const action = result.actions.find((a: any) =>
          a.type === 'SET_MIGHT_MODIFIER' || a.type === 'SET_PERMANENT_MIGHT_MODIFIER');
        if (action) {
          expect(targetMight + (action as any).modifier).toBeGreaterThanOrEqual(effect.minimumMight);
        }
      });
    }
  }
});

// ════════════════════════════════════════════════════════════════════
// 4. DRAW
// ════════════════════════════════════════════════════════════════════

describe('Per-card: DRAW', () => {
  for (const { card, effect } of getEffects('DRAW')) {
    const count = effect.count ?? 1;
    if (typeof count !== 'number') continue;

    it(`${card.name} (${card.id}) draws ${count}`, () => {
      const deck: string[] = [];
      const deckCards: Record<string, ResolverCardInstance> = {};
      for (let i = 0; i < 10; i++) {
        const dId = `deck-${idCounter++}`;
        const dDefId = `deckdef-${idCounter++}`;
        deck.push(dId);
        deckCards[dId] = makeCard({ instanceId: dId, definitionId: dDefId, ownerId: 'p1', zone: Zone.DECK });
      }

      const setup = makeSetup({ player1: { deck } });
      Object.assign(setup.boardState.cards, deckCards);
      const ctx = makeCtx(setup);

      const result = resolveEffect(effect, ctx);
      const drawActions = result.actions.filter((a: any) => a.type === 'DRAW_CARD');
      expect(drawActions.length).toBeGreaterThanOrEqual(1);
      // Engine produces a single DRAW_CARD action with count field
      const totalDrawn = drawActions.reduce((sum: number, a: any) => sum + (a.count ?? 1), 0);
      expect(totalDrawn).toBe(count);
    });
  }
});

// ════════════════════════════════════════════════════════════════════
// 5. KILL
// ════════════════════════════════════════════════════════════════════

describe('Per-card: KILL', () => {
  for (const { card, effect } of getEffects('KILL')) {
    it(`${card.name} (${card.id}) kills target`, () => {
      const setup = makeSetup({ targetCards: [{ card: {} }] });
      const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
      const ctx = makeCtx(setup, { selectedTargets: [targetId] });

      const result = resolveEffect({ ...effect, target: singleTarget() }, ctx);
      const killAction = result.actions.find((a: any) =>
        a.type === 'MOVE_CARD' && a.toZone?.zone === Zone.GRAVEYARD);
      expect(killAction).toBeDefined();
    });
  }
});

// ════════════════════════════════════════════════════════════════════
// 6. GRANT_KEYWORD (triggered, not innate)
// ════════════════════════════════════════════════════════════════════

describe('Per-card: GRANT_KEYWORD (triggered)', () => {
  const kwCards = getEffects('GRANT_KEYWORD').filter(c => c.trigger !== 'ALWAYS');

  for (const { card, effect } of kwCards) {
    if (!effect.keyword) continue;

    const expectedKw = effect.value ? `${effect.keyword} ${effect.value}` : effect.keyword;

    it(`${card.name} (${card.id}) grants ${expectedKw}`, () => {
      const setup = makeSetup({ targetCards: [{ card: { keywords: [] } }] });
      const targetId = Object.keys(setup.boardState.cards).find(k => k.startsWith('tgt-'))!;
      const ctx = makeCtx(setup, { selectedTargets: [targetId] });

      const result = resolveEffect({ ...effect, target: singleTarget() }, ctx);
      const kwAction = result.actions.find((a: any) => a.type === 'ADD_KEYWORD');
      expect(kwAction).toBeDefined();
      expect((kwAction as any).keyword).toBe(expectedKw);
    });
  }
});

// ════════════════════════════════════════════════════════════════════
// 7. CHANNEL_RUNE
// ════════════════════════════════════════════════════════════════════

describe('Per-card: CHANNEL_RUNE', () => {
  for (const { card, effect } of getEffects('CHANNEL_RUNE')) {
    const count = effect.count ?? 1;
    if (typeof count !== 'number') continue;

    it(`${card.name} (${card.id}) channels ${count} rune(s)`, () => {
      const runeDeck: string[] = [];
      const runeCards: Record<string, ResolverCardInstance> = {};
      for (let i = 0; i < 12; i++) {
        const rId = `rune-${idCounter++}`;
        runeDeck.push(rId);
        runeCards[rId] = makeCard({ instanceId: rId, definitionId: 'rune-def', ownerId: 'p1', zone: Zone.RUNE_DECK });
      }

      const setup = makeSetup({ player1: { runeDeck } });
      setup.cardDefs.set('rune-def', makeDef({ id: 'rune-def', cardType: CardType.RUNE }));
      Object.assign(setup.boardState.cards, runeCards);
      const ctx = makeCtx(setup);

      const result = resolveEffect(effect, ctx);
      const channelAction = result.actions.find((a: any) => a.type === 'DRAW_RUNE');
      expect(channelAction).toBeDefined();
      expect((channelAction as any).count).toBe(count);
    });
  }
});

// ════════════════════════════════════════════════════════════════════
// 8. SCORE
// ════════════════════════════════════════════════════════════════════

describe('Per-card: SCORE', () => {
  for (const { card, effect } of getEffects('SCORE')) {
    const amount = effect.amount ?? 1;
    if (typeof amount !== 'number') continue;

    it(`${card.name} (${card.id}) scores ${amount} point(s)`, () => {
      const setup = makeSetup();
      const ctx = makeCtx(setup);

      const result = resolveEffect(effect, ctx);
      const scoreAction = result.actions.find((a: any) => a.type === 'SET_SCORE');
      expect(scoreAction).toBeDefined();
      expect((scoreAction as any).score).toBe(amount);
    });
  }
});

// ════════════════════════════════════════════════════════════════════
// 9. COST_REDUCTION via getCostReduction()
// ════════════════════════════════════════════════════════════════════

describe('Per-card: COST_REDUCTION', () => {
  for (const { card, effect } of getEffects('COST_REDUCTION')) {
    const amount = effect.amount ?? 1;
    const source = effect.reductionSource?.kind;
    if (!source || source === 'PAID_ADDITIONAL_COST') continue;

    const def = makeDef({
      id: card.id, name: card.name, energyCost: card.energyCost,
      might: card.might, structuredAbilities: card.structuredAbilities,
    } as any);
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(card.id, def);

    if (source === 'CARDS_PLAYED_THIS_TURN') {
      it(`${card.name} (${card.id}) reduces by ${amount}/card played`, () => {
        const board = makeBoardState();
        expect(getCostReduction(def, board, 'p1', cardDefs, { cardsPlayedThisTurn: { p1: 0 } })).toBe(0);
        expect(getCostReduction(def, board, 'p1', cardDefs, { cardsPlayedThisTurn: { p1: 1 } })).toBe(amount);

        const raw3 = getCostReduction(def, board, 'p1', cardDefs, { cardsPlayedThisTurn: { p1: 3 } });
        if (effect.minimumCost != null) {
          expect(raw3).toBeLessThanOrEqual(Math.max(0, card.energyCost - effect.minimumCost));
        } else {
          expect(raw3).toBe(amount * 3);
        }
      });
    }

    if (source === 'CARDS_IN_TRASH') {
      it(`${card.name} (${card.id}) reduces by ${amount}/card in trash`, () => {
        const board0 = makeBoardState();
        expect(getCostReduction(def, board0, 'p1', cardDefs)).toBe(0);

        const board5 = makeBoardState();
        (board5.players[0] as any).graveyard = ['g1', 'g2', 'g3', 'g4', 'g5'];
        expect(getCostReduction(def, board5, 'p1', cardDefs)).toBe(amount * 5);
      });
    }

    if (source === 'LEGION') {
      it(`${card.name} (${card.id}) reduces by ${amount} with Legion`, () => {
        const board = makeBoardState();
        expect(getCostReduction(def, board, 'p1', cardDefs, { cardsPlayedThisTurn: { p1: 0 } })).toBe(0);
        expect(getCostReduction(def, board, 'p1', cardDefs, { cardsPlayedThisTurn: { p1: 1 } })).toBe(amount);
      });
    }

    if (source === 'HOLDING_SCORE_THIS_TURN') {
      it(`${card.name} (${card.id}) reduces by ${amount}/hold point`, () => {
        const board = makeBoardState();
        expect(getCostReduction(def, board, 'p1', cardDefs, { holdingScoreThisTurn: { p1: 0 } })).toBe(0);
        expect(getCostReduction(def, board, 'p1', cardDefs, { holdingScoreThisTurn: { p1: 2 } })).toBe(amount * 2);
      });
    }

    if (source === 'ENEMY_DIED_THIS_TURN') {
      it(`${card.name} (${card.id}) reduces by ${amount} when enemy died`, () => {
        const board = makeBoardState();
        expect(getCostReduction(def, board, 'p1', cardDefs, { enemyDiedThisTurn: false })).toBe(0);
        expect(getCostReduction(def, board, 'p1', cardDefs, { enemyDiedThisTurn: true })).toBe(amount);
      });
    }

    if (source === 'OPPONENT_SCORE_WITHIN') {
      it(`${card.name} (${card.id}) reduces by ${amount} when opponent near victory`, () => {
        const threshold = effect.reductionSource.points ?? 3;

        const boardFar = makeBoardState();
        (boardFar.players[1] as any).score = 0;
        expect(getCostReduction(def, boardFar, 'p1', cardDefs)).toBe(0);

        const boardNear = makeBoardState();
        (boardNear.players[1] as any).score = 8 - threshold;
        expect(getCostReduction(def, boardNear, 'p1', cardDefs)).toBe(amount);
      });
    }

    if (source === 'MIGHTY_UNIT_COUNT') {
      it(`${card.name} (${card.id}) reduces by ${amount}/mighty unit`, () => {
        const unitId = `mighty-${idCounter++}`;
        const unitDefId = `mightydef-${idCounter++}`;
        const mightyDef = makeDef({ id: unitDefId, might: 6 });
        cardDefs.set(unitDefId, mightyDef);

        const board = makeBoardState({
          cards: {
            [unitId]: {
              definitionId: unitDefId, ownerId: 'p1', zone: Zone.FIELD, status: CardStatus.READY,
              battlefieldId: null, mightModifier: 0, permanentMightModifier: 0, gearMightBonus: 0,
              damage: 0, keywords: [], gearKeywords: [], statusMarkers: [],
              attachments: [], attachedTo: null, counters: {},
            } as any,
          },
        });
        (board.players[0] as any).field = [unitId];

        expect(getCostReduction(def, board, 'p1', cardDefs)).toBe(amount);
      });
    }

    if (source === 'CONTROLS_UNIT_TYPE') {
      it(`${card.name} (${card.id}) reduces by ${amount} when controlling unit type`, () => {
        const unitType = effect.reductionSource.unitType ?? 'Mech';
        const unitId = `type-${idCounter++}`;
        const unitDefId = `typedef-${idCounter++}`;
        const typeDef = makeDef({ id: unitDefId, name: unitType, might: 3 });
        cardDefs.set(unitDefId, typeDef);

        const board = makeBoardState({
          cards: {
            [unitId]: {
              definitionId: unitDefId, ownerId: 'p1', zone: Zone.FIELD, status: CardStatus.READY,
              battlefieldId: null, mightModifier: 0, permanentMightModifier: 0, gearMightBonus: 0,
              damage: 0, keywords: [], gearKeywords: [], statusMarkers: [],
              attachments: [], attachedTo: null, counters: {},
            } as any,
          },
        });
        (board.players[0] as any).field = [unitId];

        expect(getCostReduction(def, board, 'p1', cardDefs)).toBe(amount);
      });
    }

    if (source === 'CONDITIONAL') {
      it(`${card.name} (${card.id}) reduces by ${amount} (conditional)`, () => {
        const board = makeBoardState();
        expect(getCostReduction(def, board, 'p1', cardDefs)).toBe(amount);
      });
    }
  }
});

// ════════════════════════════════════════════════════════════════════
// 10. ASSAULT keyword via getBattlefieldMight()
// ════════════════════════════════════════════════════════════════════

describe('Per-card: ASSAULT keyword', () => {
  const assaultCards = getEffects('GRANT_KEYWORD')
    .filter(c => c.effect.keyword === 'ASSAULT' && c.trigger === 'ALWAYS' && c.card.might != null);

  // Dedupe by card id (some cards appear multiple times for alt art)
  const seen = new Set<string>();
  for (const { card, effect } of assaultCards) {
    if (seen.has(card.id)) continue;
    seen.add(card.id);

    const assaultValue = effect.value ?? 1;

    it(`${card.name} (${card.id}) Assault ${assaultValue}: +${assaultValue} only when attacking`, () => {
      const defId = card.id;
      const instanceId = `assault-${idCounter++}`;
      const kw = assaultValue === 1 ? 'ASSAULT' : `ASSAULT ${assaultValue}`;
      const cardDefs = new Map<string, CardDefinition>();
      cardDefs.set(defId, makeDef({ id: defId, might: card.might!, name: card.name }));

      const board = makeBoardState({
        cards: {
          [instanceId]: {
            definitionId: defId, ownerId: 'p1', zone: Zone.FIELD, status: CardStatus.READY,
            battlefieldId: 'bf_0', mightModifier: 0, permanentMightModifier: 0, gearMightBonus: 0,
            damage: 0, keywords: [kw], gearKeywords: [], statusMarkers: [],
            attachments: [], attachedTo: null, counters: {},
          } as any,
        },
        battlefields: [{ id: 'bf_0', definitionId: 'bf-def', controlledBy: null, units: [instanceId] }] as any,
      });

      const mightAtk = getBattlefieldMight(board, 'bf_0', 'p1', cardDefs, true);
      const mightDef = getBattlefieldMight(board, 'bf_0', 'p1', cardDefs, false);

      expect(mightDef).toBe(card.might!);
      expect(mightAtk).toBe(card.might! + assaultValue);
      expect(mightAtk - mightDef).toBe(assaultValue);
    });
  }
});

// ════════════════════════════════════════════════════════════════════
// 11. PLAY_FROM_TRASH maxEnergyCost
// ════════════════════════════════════════════════════════════════════

describe('Per-card: PLAY_FROM_TRASH maxEnergyCost', () => {
  for (const { card, effect } of getEffects('PLAY_FROM_TRASH')) {
    if (effect.maxEnergyCost == null) continue;

    it(`${card.name} (${card.id}) limits to maxEnergyCost ${effect.maxEnergyCost}`, () => {
      const setup = makeSetup();
      const ctx = makeCtx(setup);

      const result = resolveEffect(effect, ctx);
      const logEntry = result.log.find((l: string) => l.startsWith('PLAY_FROM_TRASH:'));
      expect(logEntry).toBeDefined();
      const maxCost = parseInt(logEntry!.split(':')[3]!, 10);
      expect(maxCost).toBe(effect.maxEnergyCost);
    });
  }
});

// ════════════════════════════════════════════════════════════════════
// 12. COUNTER cost restrictions
// ════════════════════════════════════════════════════════════════════

describe('Per-card: COUNTER cost restrictions', () => {
  for (const { card, effect } of getEffects('COUNTER')) {
    if (effect.maxEnergyCost == null && effect.maxPowerCost == null && effect.unlessPayAmount == null) continue;

    it(`${card.name} (${card.id}) includes cost restrictions`, () => {
      const setup = makeSetup();
      const ctx = makeCtx(setup);

      const result = resolveEffect(effect, ctx);
      const logEntry = result.log.find((l: string) => l.startsWith('Counter'));
      expect(logEntry).toBeDefined();

      if (effect.maxEnergyCost != null) expect(logEntry).toContain(`maxEnergy:${effect.maxEnergyCost}`);
      if (effect.maxPowerCost != null) expect(logEntry).toContain(`maxPower:${effect.maxPowerCost}`);
      if (effect.unlessPayAmount != null) expect(logEntry).toContain(`unlessPay:${effect.unlessPayAmount}`);
    });
  }
});

// ════════════════════════════════════════════════════════════════════
// 13. SET_BOARD_FLAG amount
// ════════════════════════════════════════════════════════════════════

describe('Per-card: SET_BOARD_FLAG amount', () => {
  const flagEffects = getEffects('SET_BOARD_FLAG').filter(({ effect }) => effect.amount && effect.flag);
  if (flagEffects.length === 0) {
    it.skip('no SET_BOARD_FLAG effects with amount found', () => {});
  }
  for (const { card, effect } of flagEffects) {
    it(`${card.name} (${card.id}) sets ${effect.flag} with amount ${effect.amount}`, () => {
      const setup = makeSetup();
      const ctx = makeCtx(setup);

      const result = resolveEffect(effect, ctx);
      const logEntry = result.log.find((l: string) => l.startsWith('SET_BOARD_FLAG:'));
      expect(logEntry).toBeDefined();
      const parts = logEntry!.split(':');
      expect(parts[2]).toBe(effect.flag);
      expect(parseInt(parts[4]!, 10)).toBe(effect.amount);
    });
  }
});
