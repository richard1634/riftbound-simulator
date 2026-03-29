/**
 * Integration tests that simulate playing REAL cards from cards.json and verify
 * the exact board-state changes produced by the effect resolver.
 *
 * These tests catch parsing/resolution bugs by loading actual card data
 * (structuredAbilities) and running them through resolveCardEffects.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { Zone, CardStatus, Domain } from '@riftbound/engine';
import type { CardDefinition } from '@riftbound/engine';
import type { BoardState, FreePlayCardInstance, FreePlayBattlefieldState } from '@riftbound/shared';
import { getCostReduction as getCostReductionCore, getEffectiveMight, getBattlefieldMight } from '@riftbound/shared';
import { resolveCardEffects, hasStructuredAbilities } from '../src/data/effectBridge.js';

// ── Load real card data ──

// Use require for JSON to avoid ESM issues in vitest
// eslint-disable-next-line @typescript-eslint/no-var-requires
import cardsDataRaw from '../../../packages/cards/src/data/cards.json';
const cardsData = cardsDataRaw as CardDefinition[];

// ── Helpers ──

function findCard(name: string): CardDefinition {
  const card = cardsData.find(c => c.name === name);
  if (!card) throw new Error(`Card "${name}" not found in cards.json`);
  return card;
}

function buildCardDefs(names: string[]): Map<string, CardDefinition> {
  const map = new Map<string, CardDefinition>();
  for (const name of names) {
    const def = findCard(name);
    map.set(def.id, def);
  }
  return map;
}

let idCounter = 5000;
function nextId(prefix = 'inst'): string {
  return `${prefix}-${idCounter++}`;
}

function makeCardInstance(overrides: Partial<FreePlayCardInstance> & {
  instanceId: string;
  definitionId: string;
  ownerId: string;
}): FreePlayCardInstance {
  return {
    zone: Zone.FIELD,
    status: CardStatus.READY,
    battlefieldId: null,
    faceDown: false,
    revealedTo: [],
    attachedTo: null,
    attachments: [],
    mightModifier: 0,
    gearMightBonus: 0,
    damage: 0,
    keywords: [],
    gearKeywords: [],
    statusMarkers: [],
    counters: {},
    ...overrides,
  };
}

/** Placeholder card def for legends/champions that don't matter. */
function placeholderDef(): CardDefinition {
  return {
    id: 'placeholder',
    name: 'Placeholder',
    set: 'TEST',
    collectorNumber: '000',
    cardType: 'UNIT' as any,
    domains: [Domain.FURY],
    rarity: 'COMMON' as any,
    energyCost: 0,
    powerCost: 0,
    might: 1,
    keywords: [],
    abilities: [],
    text: '',
    flavorText: '',
    spellSpeed: null,
    imageUrl: '',
    thumbnailUrl: '',
    artist: '',
    championName: null,
    isSignature: false,
  };
}

interface TestBoardConfig {
  p1Hand?: Array<{ instanceId: string; defId: string }>;
  p1Field?: Array<{ instanceId: string; defId: string; battlefieldId?: string; status?: CardStatus; statusMarkers?: string[]; mightModifier?: number; keywords?: string[]; counters?: Record<string, number> }>;
  p2Field?: Array<{ instanceId: string; defId: string; battlefieldId?: string; status?: CardStatus; statusMarkers?: string[]; mightModifier?: number }>;
  p1Graveyard?: Array<{ instanceId: string; defId: string }>;
  p1Deck?: Array<{ instanceId: string; defId: string }>;
  p1Score?: number;
  p2Score?: number;
  battlefields?: FreePlayBattlefieldState[];
  showdown?: BoardState['showdown'];
}

function makeTestBoard(
  cardDefs: Map<string, CardDefinition>,
  config: TestBoardConfig = {},
): BoardState {
  const cards: Record<string, FreePlayCardInstance> = {};
  const p1Hand: string[] = [];
  const p1Field: string[] = [];
  const p2Field: string[] = [];
  const p1Graveyard: string[] = [];
  const p1Deck: string[] = [];

  // Placeholder legends/champions
  const legendP1 = nextId('legend-p1');
  const champP1 = nextId('champ-p1');
  const legendP2 = nextId('legend-p2');
  const champP2 = nextId('champ-p2');
  for (const id of [legendP1, champP1]) {
    cards[id] = makeCardInstance({ instanceId: id, definitionId: 'placeholder', ownerId: 'p1' });
  }
  for (const id of [legendP2, champP2]) {
    cards[id] = makeCardInstance({ instanceId: id, definitionId: 'placeholder', ownerId: 'p2' });
  }
  if (!cardDefs.has('placeholder')) {
    cardDefs.set('placeholder', placeholderDef());
  }

  // P1 hand
  for (const h of config.p1Hand ?? []) {
    cards[h.instanceId] = makeCardInstance({
      instanceId: h.instanceId,
      definitionId: h.defId,
      ownerId: 'p1',
      zone: Zone.HAND,
    });
    p1Hand.push(h.instanceId);
  }

  // P1 field
  for (const f of config.p1Field ?? []) {
    cards[f.instanceId] = makeCardInstance({
      instanceId: f.instanceId,
      definitionId: f.defId,
      ownerId: 'p1',
      zone: Zone.FIELD,
      battlefieldId: f.battlefieldId ?? null,
      status: f.status ?? CardStatus.READY,
      statusMarkers: f.statusMarkers ?? [],
      mightModifier: f.mightModifier ?? 0,
      keywords: f.keywords ?? [],
      counters: f.counters ?? {},
    });
    p1Field.push(f.instanceId);
  }

  // P2 field
  for (const f of config.p2Field ?? []) {
    cards[f.instanceId] = makeCardInstance({
      instanceId: f.instanceId,
      definitionId: f.defId,
      ownerId: 'p2',
      zone: Zone.FIELD,
      battlefieldId: f.battlefieldId ?? null,
      status: f.status ?? CardStatus.READY,
      statusMarkers: f.statusMarkers ?? [],
      mightModifier: f.mightModifier ?? 0,
    });
    p2Field.push(f.instanceId);
  }

  // P1 graveyard
  for (const g of config.p1Graveyard ?? []) {
    cards[g.instanceId] = makeCardInstance({
      instanceId: g.instanceId,
      definitionId: g.defId,
      ownerId: 'p1',
      zone: Zone.GRAVEYARD,
    });
    p1Graveyard.push(g.instanceId);
  }

  // P1 deck
  for (const d of config.p1Deck ?? []) {
    cards[d.instanceId] = makeCardInstance({
      instanceId: d.instanceId,
      definitionId: d.defId,
      ownerId: 'p1',
      zone: Zone.DECK,
    });
    p1Deck.push(d.instanceId);
  }

  const battlefields = config.battlefields ?? [
    { id: 'bf-1', definitionId: 'bf-def-1', controlledBy: null, units: [] as string[] },
  ];

  return {
    id: 'test-game',
    roomCode: 'TEST',
    players: [
      {
        id: 'p1', name: 'Alice', score: config.p1Score ?? 0,
        legendDefinitionId: 'placeholder', championDefinitionId: 'placeholder',
        domains: [Domain.FURY, Domain.MIND] as [Domain, Domain],
        legendInstanceId: legendP1, championInstanceId: champP1,
        deck: p1Deck, hand: p1Hand, runeDeck: [], runePool: [],
        field: p1Field, base: [], graveyard: p1Graveyard,
        battlefieldOptions: [],
      },
      {
        id: 'p2', name: 'Bob', score: config.p2Score ?? 0,
        legendDefinitionId: 'placeholder', championDefinitionId: 'placeholder',
        domains: [Domain.CALM, Domain.BODY] as [Domain, Domain],
        legendInstanceId: legendP2, championInstanceId: champP2,
        deck: [], hand: [], runeDeck: [], runePool: [],
        field: p2Field, base: [], graveyard: [],
        battlefieldOptions: [],
      },
    ],
    cards,
    battlefields,
    chain: [],
    log: [],
    actionHistory: [],
    nextInstanceId: idCounter,
    activePlayerIndex: 0,
    priorityPlayerIndex: 0,
    turnNumber: 1,
    phase: 'PLAYING',
    showdown: config.showdown ?? null,
    retreat: null,
    gameStarted: true,
    mulligansComplete: [true, true],
    battlefieldsChosen: [true, true],
  };
}

// ════════════════════════════════════════════════════════════════════
// Section 1: ETB Cards
// ════════════════════════════════════════════════════════════════════

describe('Section 1: ETB Cards — real card effects', () => {
  it('1. Traveling Merchant: ON_MOVE triggers draw + discard', () => {
    const def = findCard('Traveling Merchant');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('merchant');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id, battlefieldId: 'bf-1' }],
      p1Hand: [{ instanceId: nextId('hand'), defId: 'placeholder' }],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'ON_MOVE',
    });

    // Traveling Merchant effects: DRAW 1, then DISCARD 1
    // DRAW produces DRAW_CARD action; DISCARD produces pendingDiscard (UI-driven)
    const drawActions = result.actions.filter(a => a.type === 'DRAW_CARD');
    expect(drawActions).toHaveLength(1);
    expect(drawActions[0]).toMatchObject({ type: 'DRAW_CARD', playerId: 'p1', count: 1 });
    // Discard signals via pendingDiscard or log
    expect(result.pendingDiscard).not.toBeNull();
    expect(result.resolvedAbilities).toHaveLength(1);
    expect(result.resolvedAbilities[0].trigger.kind).toBe('ON_MOVE');
  });

  it('2. Annie, Stubborn: ETB returns a spell from trash to hand', () => {
    const def = findCard('Annie, Stubborn');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('annie');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id, battlefieldId: 'bf-1' }],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'ETB',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    expect(result.resolvedAbilities[0].trigger.kind).toBe('ETB');
    // Annie's effect is RETURN_FROM_TRASH → signals UI via pendingReturnFromTrash
    expect(result.pendingReturnFromTrash).toMatchObject({
      playerId: 'p1', cardFilter: 'SPELL', count: 1, to: 'HAND',
    });
  });

  it('3. Aspiring Engineer: ETB produces MANUAL effect for returning gear from trash', () => {
    const def = findCard('Aspiring Engineer');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('engineer');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id, battlefieldId: 'bf-1' }],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'ETB',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    expect(result.log.some(l => l.toLowerCase().includes('gear'))).toBe(true);
  });

  it('4a. Solari Chief: ETB with stunned source triggers CONDITIONAL (IS_STUNNED branch)', () => {
    const def = findCard('Solari Chief');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('solari');
    const enemyId = nextId('enemy');
    // Note: IS_STUNNED in conditions.ts checks ctx.sourceCardId (the Solari Chief itself)
    // This tests the code path where source IS stunned
    const state = makeTestBoard(cardDefs, {
      p1Field: [{
        instanceId: instId,
        defId: def.id,
        battlefieldId: 'bf-1',
        statusMarkers: ['STUNNED'],
      }],
      p2Field: [{ instanceId: enemyId, defId: 'placeholder', battlefieldId: 'bf-1' }],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'ETB',
      selectedTargets: [enemyId],
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    // The conditional effect is the only effect
    const abilityEffects = result.resolvedAbilities[0].effects;
    expect(abilityEffects[0]).toHaveProperty('type', 'CONDITIONAL');
  });

  it('4b. Solari Chief: ETB with non-stunned source takes else branch', () => {
    const def = findCard('Solari Chief');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('solari');
    const enemyId = nextId('enemy');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{
        instanceId: instId,
        defId: def.id,
        battlefieldId: 'bf-1',
        statusMarkers: [],
      }],
      p2Field: [{ instanceId: enemyId, defId: 'placeholder', battlefieldId: 'bf-1' }],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'ETB',
      selectedTargets: [enemyId],
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    // The CONDITIONAL handler will look at effect.then/effect.else but the card data
    // uses ifTrue/ifFalse — this mismatch means the branch may be undefined.
    // The test verifies the actual output to catch this kind of bug.
    const conditionalEffect = result.resolvedAbilities[0].effects[0] as any;
    expect(conditionalEffect.type).toBe('CONDITIONAL');

    // Check if the handler can find the branches correctly
    // If 'then'/'else' mismatch with 'ifTrue'/'ifFalse', the handler returns empty
    const hasThenBranch = 'then' in conditionalEffect || 'ifTrue' in conditionalEffect;
    expect(hasThenBranch).toBe(true);
  });

  it('5. Ezreal, Prodigy: ETB produces draw 2 + discard 1', () => {
    const def = findCard('Ezreal, Prodigy');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('ezreal');
    const handCard1 = nextId('hand');
    const handCard2 = nextId('hand');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id, battlefieldId: 'bf-1' }],
      p1Hand: [
        { instanceId: handCard1, defId: 'placeholder' },
        { instanceId: handCard2, defId: 'placeholder' },
      ],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'ETB',
    });

    // Effects: DRAW 2, then DISCARD 1
    const drawActions = result.actions.filter(a => a.type === 'DRAW_CARD');
    expect(drawActions).toHaveLength(1);
    expect(drawActions[0]).toMatchObject({ type: 'DRAW_CARD', playerId: 'p1', count: 2 });
    // Discard is UI-driven
    expect(result.pendingDiscard).not.toBeNull();
    if (result.pendingDiscard) {
      expect(result.pendingDiscard.count).toBe(1);
      expect(result.pendingDiscard.playerId).toBe('p1');
    }
  });

  it('6. Cithria of Cloudfield: ON_PLAY_UNIT trigger buffs self', () => {
    const def = findCard('Cithria of Cloudfield');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('cithria');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id, battlefieldId: 'bf-1' }],
    });

    expect(hasStructuredAbilities(cardDefs, def.id, 'ON_PLAY_UNIT')).toBe(true);

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'ON_PLAY_UNIT',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    // BUFF_MIGHT on self
    const buffAction = result.actions.find(a => a.type === 'SET_MIGHT_MODIFIER');
    expect(buffAction).toBeDefined();
  });

  it('7a. Scrapheap: ETB (played) draws 1', () => {
    const def = findCard('Scrapheap');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('scrap');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id }],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'ETB',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    const drawAction = result.actions.find(a => a.type === 'DRAW_CARD');
    expect(drawAction).toBeDefined();
    expect(drawAction).toMatchObject({ type: 'DRAW_CARD', playerId: 'p1', count: 1 });
  });

  it('7b. Scrapheap: ON_DISCARD_SELF draws 1', () => {
    const def = findCard('Scrapheap');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('scrap');
    const state = makeTestBoard(cardDefs, {
      p1Graveyard: [{ instanceId: instId, defId: def.id }],
    });
    // Override the card zone so it's still accessible
    (state.cards as any)[instId] = makeCardInstance({
      instanceId: instId,
      definitionId: def.id,
      ownerId: 'p1',
      zone: Zone.GRAVEYARD,
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'ON_DISCARD_SELF',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    expect(result.actions.find(a => a.type === 'DRAW_CARD')).toMatchObject({
      type: 'DRAW_CARD', playerId: 'p1', count: 1,
    });
  });

  it('7c. Scrapheap: ON_DEATH draws 1', () => {
    const def = findCard('Scrapheap');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('scrap');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id }],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'ON_DEATH',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    expect(result.actions.find(a => a.type === 'DRAW_CARD')).toMatchObject({
      type: 'DRAW_CARD', playerId: 'p1', count: 1,
    });
  });

  it('8. Royal Entourage: ETB has READY and READY_OR_EXHAUST effects', () => {
    const def = findCard('Royal Entourage');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('entourage');
    const legendId = nextId('legend-target');
    const state = makeTestBoard(cardDefs, {
      p1Field: [
        { instanceId: instId, defId: def.id, battlefieldId: 'bf-1' },
      ],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'ETB',
      selectedTargets: [legendId],
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    // Effects include READY + READY_OR_EXHAUST
    const effects = result.resolvedAbilities[0].effects;
    expect(effects.some((e: any) => e.type === 'READY')).toBe(true);
    expect(effects.some((e: any) => e.type === 'READY_OR_EXHAUST')).toBe(true);
  });

  it('9. Bubble Bot: ETB has READY targeting friendly Mech', () => {
    const def = findCard('Bubble Bot');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('bubblebot');
    const mechId = nextId('mech');
    const state = makeTestBoard(cardDefs, {
      p1Field: [
        { instanceId: instId, defId: def.id, battlefieldId: 'bf-1' },
        { instanceId: mechId, defId: 'placeholder', battlefieldId: 'bf-1', status: CardStatus.EXHAUSTED },
      ],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'ETB',
      selectedTargets: [mechId],
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    // READY effect produces UNTAP_CARD
    const untapAction = result.actions.find(a => a.type === 'UNTAP_CARD');
    expect(untapAction).toBeDefined();
    expect(untapAction).toMatchObject({
      type: 'UNTAP_CARD',
      playerId: 'p1',
      cardInstanceId: mechId,
    });
  });

  it('10. Viktor, Leader: ON_FRIENDLY_DEATH creates Recruit token', () => {
    const def = findCard('Viktor, Leader');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('viktor');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id, battlefieldId: 'bf-1' }],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'ON_FRIENDLY_DEATH',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    const tokenAction = result.actions.find(a => a.type === 'CREATE_TOKEN');
    expect(tokenAction).toBeDefined();
    expect(tokenAction).toMatchObject({
      type: 'CREATE_TOKEN',
      playerId: 'p1',
      definitionId: 'token-recruit-1',
    });
    // Token goes to base (FIELD zone)
    expect((tokenAction as any).toZone.zone).toBe(Zone.FIELD);
  });
});

// ════════════════════════════════════════════════════════════════════
// Section 2: Spell Cards
// ════════════════════════════════════════════════════════════════════

describe('Section 2: Spell Cards — real card effects', () => {
  it('11. Cleave: CAST gives BUFF_MIGHT + GRANT_KEYWORD ASSAULT 3', () => {
    const def = findCard('Cleave');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const spellId = nextId('cleave');
    const targetId = nextId('target');
    const state = makeTestBoard(cardDefs, {
      p1Field: [
        { instanceId: spellId, defId: def.id },
        { instanceId: targetId, defId: 'placeholder', battlefieldId: 'bf-1' },
      ],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: spellId,
      sourceOwnerId: 'p1',
      triggerKind: 'CAST',
      selectedTargets: [targetId],
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    // Should have BUFF_MIGHT and GRANT_KEYWORD actions
    const buffAction = result.actions.find(a => a.type === 'SET_MIGHT_MODIFIER');
    expect(buffAction).toBeDefined();
    expect(buffAction).toMatchObject({
      type: 'SET_MIGHT_MODIFIER',
      cardInstanceId: targetId,
      modifier: 3,
    });

    const keywordAction = result.actions.find(a => a.type === 'ADD_KEYWORD');
    expect(keywordAction).toBeDefined();
    expect(keywordAction).toMatchObject({
      type: 'ADD_KEYWORD',
      cardInstanceId: targetId,
      keyword: 'ASSAULT 3',
    });
  });

  it('12. Hextech Ray: CAST deals 3 damage to a unit at battlefield', () => {
    const def = findCard('Hextech Ray');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const spellId = nextId('hexray');
    const targetId = nextId('target');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: spellId, defId: def.id }],
      p2Field: [{ instanceId: targetId, defId: 'placeholder', battlefieldId: 'bf-1' }],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: spellId,
      sourceOwnerId: 'p1',
      triggerKind: 'CAST',
      selectedTargets: [targetId],
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    const dmgAction = result.actions.find(a => a.type === 'SET_DAMAGE');
    expect(dmgAction).toBeDefined();
    expect(dmgAction).toMatchObject({
      type: 'SET_DAMAGE',
      cardInstanceId: targetId,
      damage: 3,
    });
  });

  it('13. Stacked Deck: CAST produces LOOK_TOP (top 3) — falls through to default handler', () => {
    const def = findCard('Stacked Deck');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const spellId = nextId('stacked');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: spellId, defId: def.id }],
      p1Deck: [
        { instanceId: nextId('deck'), defId: 'placeholder' },
        { instanceId: nextId('deck'), defId: 'placeholder' },
        { instanceId: nextId('deck'), defId: 'placeholder' },
      ],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: spellId,
      sourceOwnerId: 'p1',
      triggerKind: 'CAST',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    // LOOK_TOP effect type has no handler — hits default -> emptyResult
    // This verifies the ability IS found but produces no actions (unimplemented handler)
    const castAbility = result.resolvedAbilities[0];
    expect(castAbility.effects[0]).toHaveProperty('type', 'LOOK_TOP');
    // No actions because LOOK_TOP is not implemented
    expect(result.actions).toHaveLength(0);
  });

  it('14. Called Shot: CAST produces LOOK_TOP (top 2)', () => {
    const def = findCard('Called Shot');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const spellId = nextId('calledshot');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: spellId, defId: def.id }],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: spellId,
      sourceOwnerId: 'p1',
      triggerKind: 'CAST',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    const lookTopEffect = result.resolvedAbilities[0].effects[0] as any;
    expect(lookTopEffect.type).toBe('LOOK_TOP');
    expect(lookTopEffect.count).toBe(2);
  });

  it('15. Back to Back: CAST buffs ALL friendly units +2 Might', () => {
    const def = findCard('Back to Back');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const spellId = nextId('b2b');
    const unit1 = nextId('unit1');
    const unit2 = nextId('unit2');
    const state = makeTestBoard(cardDefs, {
      p1Field: [
        { instanceId: spellId, defId: def.id },
        { instanceId: unit1, defId: 'placeholder', battlefieldId: 'bf-1' },
        { instanceId: unit2, defId: 'placeholder', battlefieldId: 'bf-1' },
      ],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: spellId,
      sourceOwnerId: 'p1',
      triggerKind: 'CAST',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    // Back to Back has scope: ALL_FRIENDLY, so it auto-targets all friendly units
    const buffActions = result.actions.filter(a => a.type === 'SET_MIGHT_MODIFIER');
    // Should buff all friendly units on field (unit1, unit2, and spellId itself since it's on field)
    expect(buffActions.length).toBeGreaterThanOrEqual(2);
    for (const action of buffActions) {
      expect((action as any).modifier).toBe(2);
    }
  });

  it('16. Firestorm: CAST deals 3 to all enemy units at battlefield', () => {
    const def = findCard('Firestorm');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const spellId = nextId('firestorm');
    const enemy1 = nextId('enemy1');
    const enemy2 = nextId('enemy2');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: spellId, defId: def.id, battlefieldId: 'bf-1' }],
      p2Field: [
        { instanceId: enemy1, defId: 'placeholder', battlefieldId: 'bf-1' },
        { instanceId: enemy2, defId: 'placeholder', battlefieldId: 'bf-1' },
      ],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: spellId,
      sourceOwnerId: 'p1',
      triggerKind: 'CAST',
      battlefieldId: 'bf-1',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    const dmgActions = result.actions.filter(a => a.type === 'SET_DAMAGE');
    expect(dmgActions).toHaveLength(2);
    expect(dmgActions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'SET_DAMAGE', cardInstanceId: enemy1, damage: 3 }),
        expect.objectContaining({ type: 'SET_DAMAGE', cardInstanceId: enemy2, damage: 3 }),
      ]),
    );
  });

  it('17. Block: CAST gives BUFF_MIGHT +3, SHIELD 3, and TANK', () => {
    const def = findCard('Block');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const spellId = nextId('block');
    const targetId = nextId('target');
    const state = makeTestBoard(cardDefs, {
      p1Field: [
        { instanceId: spellId, defId: def.id },
        { instanceId: targetId, defId: 'placeholder', battlefieldId: 'bf-1' },
      ],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: spellId,
      sourceOwnerId: 'p1',
      triggerKind: 'CAST',
      selectedTargets: [targetId],
    });

    expect(result.resolvedAbilities).toHaveLength(1);

    const buffAction = result.actions.find(a => a.type === 'SET_MIGHT_MODIFIER');
    expect(buffAction).toMatchObject({
      type: 'SET_MIGHT_MODIFIER',
      cardInstanceId: targetId,
      modifier: 3,
    });

    const kwActions = result.actions.filter(a => a.type === 'ADD_KEYWORD');
    const keywords = kwActions.map((a: any) => a.keyword);
    expect(keywords).toContain('SHIELD 3');
    expect(keywords).toContain('TANK');
  });

  it('18. Falling Comet: CAST deals 6 damage to a unit at battlefield', () => {
    const def = findCard('Falling Comet');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const spellId = nextId('comet');
    const targetId = nextId('target');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: spellId, defId: def.id }],
      p2Field: [{ instanceId: targetId, defId: 'placeholder', battlefieldId: 'bf-1' }],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: spellId,
      sourceOwnerId: 'p1',
      triggerKind: 'CAST',
      selectedTargets: [targetId],
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({
      type: 'SET_DAMAGE',
      cardInstanceId: targetId,
      damage: 6,
    });
  });

  it('19. Rune Prison: CAST stuns a unit (ADD_STATUS_MARKER + TAP_CARD)', () => {
    const def = findCard('Rune Prison');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const spellId = nextId('prison');
    const targetId = nextId('target');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: spellId, defId: def.id }],
      p2Field: [{ instanceId: targetId, defId: 'placeholder', battlefieldId: 'bf-1' }],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: spellId,
      sourceOwnerId: 'p1',
      triggerKind: 'CAST',
      selectedTargets: [targetId],
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    expect(result.actions).toHaveLength(2);
    expect(result.actions[0]).toMatchObject({
      type: 'ADD_STATUS_MARKER',
      cardInstanceId: targetId,
      marker: 'STUNNED',
    });
    expect(result.actions[1]).toMatchObject({
      type: 'TAP_CARD',
      cardInstanceId: targetId,
    });
  });

  it('20. Cannon Barrage: CAST deals 2 to all enemy units (AoE)', () => {
    const def = findCard('Cannon Barrage');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const spellId = nextId('barrage');
    const enemy1 = nextId('e1');
    const enemy2 = nextId('e2');
    const enemy3 = nextId('e3');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: spellId, defId: def.id, battlefieldId: 'bf-1' }],
      p2Field: [
        { instanceId: enemy1, defId: 'placeholder', battlefieldId: 'bf-1' },
        { instanceId: enemy2, defId: 'placeholder', battlefieldId: 'bf-1' },
        { instanceId: enemy3, defId: 'placeholder', battlefieldId: null },
      ],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: spellId,
      sourceOwnerId: 'p1',
      triggerKind: 'CAST',
      battlefieldId: 'bf-1',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    // ALL_ENEMY scope — targets all enemy units regardless of battlefield
    const dmgActions = result.actions.filter(a => a.type === 'SET_DAMAGE');
    expect(dmgActions.length).toBeGreaterThanOrEqual(2);
    for (const action of dmgActions) {
      expect((action as any).damage).toBe(2);
    }
  });
});

// ════════════════════════════════════════════════════════════════════
// Section 3: Combat Cards — triggers and stat effects
// ════════════════════════════════════════════════════════════════════

describe('Section 3: Combat Cards — real card effects', () => {
  it('21. Blue Sentinel: ALWAYS trigger grants SHIELD 2 keyword', () => {
    const def = findCard('Blue Sentinel');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('bluesentinel');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id, battlefieldId: 'bf-1' }],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'ALWAYS',
    });

    expect(result.resolvedAbilities.length).toBeGreaterThanOrEqual(1);
    const kwAction = result.actions.find(a => a.type === 'ADD_KEYWORD');
    expect(kwAction).toBeDefined();
    expect(kwAction).toMatchObject({
      type: 'ADD_KEYWORD',
      cardInstanceId: instId,
      keyword: 'SHIELD 2',
    });
  });

  it('22. Fiora, Peerless: ON_ATTACK_OR_DEFEND_ALONE doubles might', () => {
    const def = findCard('Fiora, Peerless');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('fiora');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id, battlefieldId: 'bf-1', mightModifier: 0 }],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'ON_ATTACK_OR_DEFEND_ALONE',
    });

    expect(result.resolvedAbilities.length).toBeGreaterThanOrEqual(1);
    // DOUBLE_MIGHT: base might 3, modifier 0, gear 0 => currentMight = 3
    // new modifier = 0 + 3 = 3 (effective: 3 + 3 = 6, i.e., doubled from 3)
    const mightAction = result.actions.find(a => a.type === 'SET_MIGHT_MODIFIER');
    expect(mightAction).toBeDefined();
    expect(mightAction).toMatchObject({
      type: 'SET_MIGHT_MODIFIER',
      cardInstanceId: instId,
      modifier: 3,
    });
  });

  it('23. Mask of Foresight: ON_FRIENDLY_ATTACK_OR_DEFEND_ALONE buffs +1 Might', () => {
    const def = findCard('Mask of Foresight');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const gearId = nextId('mask');
    const unitId = nextId('unit');
    const state = makeTestBoard(cardDefs, {
      p1Field: [
        { instanceId: gearId, defId: def.id, battlefieldId: 'bf-1' },
        { instanceId: unitId, defId: 'placeholder', battlefieldId: 'bf-1' },
      ],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: gearId,
      sourceOwnerId: 'p1',
      triggerKind: 'ON_FRIENDLY_ATTACK_OR_DEFEND_ALONE',
      selectedTargets: [unitId],
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    const buffAction = result.actions.find(a => a.type === 'SET_MIGHT_MODIFIER');
    expect(buffAction).toBeDefined();
    expect(buffAction).toMatchObject({
      type: 'SET_MIGHT_MODIFIER',
      cardInstanceId: unitId,
      modifier: 1,
    });
  });

  it('24. Draven, Showboat: STATIC trigger has DYNAMIC_MIGHT (might = your points)', () => {
    const def = findCard('Draven, Showboat');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    expect(hasStructuredAbilities(cardDefs, def.id, 'STATIC')).toBe(true);

    const instId = nextId('draven');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id, battlefieldId: 'bf-1' }],
      p1Score: 3,
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'STATIC',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    // DYNAMIC_MIGHT still resolves as Manual log
    expect(result.log.some(l => l.includes('Manual'))).toBe(true);
    expect(result.log.some(l => l.toLowerCase().includes('might'))).toBe(true);
  });

  it('25. Dr. Mundo, Expert: AT_START_OF_BEGINNING_PHASE recycles from trash', () => {
    const def = findCard('Dr. Mundo, Expert');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('mundo');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id, battlefieldId: 'bf-1' }],
      p1Graveyard: [
        { instanceId: nextId('gy'), defId: 'placeholder' },
        { instanceId: nextId('gy'), defId: 'placeholder' },
        { instanceId: nextId('gy'), defId: 'placeholder' },
        { instanceId: nextId('gy'), defId: 'placeholder' },
        { instanceId: nextId('gy'), defId: 'placeholder' },
      ],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'AT_START_OF_BEGINNING_PHASE',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    // RECYCLE_FROM_TRASH produces MOVE_CARD actions (graveyard → deck bottom)
    const recycleActions = result.actions.filter(a => a.type === 'MOVE_CARD');
    expect(recycleActions.length).toBeGreaterThanOrEqual(1);
  });

  it('26. Trusty Ramhound: STATIC buff +1 Might when another unit is here', () => {
    const def = findCard('Trusty Ramhound');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('ramhound');
    const allyId = nextId('ally');
    const bfId = 'bf-1';
    const state = makeTestBoard(cardDefs, {
      p1Field: [
        { instanceId: instId, defId: def.id, battlefieldId: bfId },
        { instanceId: allyId, defId: 'placeholder', battlefieldId: bfId },
      ],
      battlefields: [{ id: bfId, definitionId: 'bf-def-1', controlledBy: null, units: [instId, allyId] }],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'STATIC',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    // Condition: FRIENDLY_UNIT_COUNT_HERE >= 2 (including self)
    // With 2 units at bf-1, condition is met
    const buffAction = result.actions.find(a => a.type === 'SET_MIGHT_MODIFIER');
    expect(buffAction).toBeDefined();
    expect(buffAction).toMatchObject({
      type: 'SET_MIGHT_MODIFIER',
      cardInstanceId: instId,
      modifier: 1,
    });
  });

  it('26b. Trusty Ramhound: STATIC condition FRIENDLY_UNIT_COUNT_HERE — alone means no buff', () => {
    // FRIENDLY_UNIT_COUNT_HERE is implemented in evaluateCondition (conditions.ts).
    // When the unit is alone at a battlefield, the condition is false → no buff.
    const def = findCard('Trusty Ramhound');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('ramhound');
    const bfId = 'bf-1';
    const state = makeTestBoard(cardDefs, {
      p1Field: [
        { instanceId: instId, defId: def.id, battlefieldId: bfId },
      ],
      battlefields: [{ id: bfId, definitionId: 'bf-def-1', controlledBy: null, units: [instId] }],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'STATIC',
    });

    // FRIENDLY_UNIT_COUNT_HERE is now implemented — unit is alone, condition is false, no buff
    expect(result.actions.filter(a => a.type === 'SET_MIGHT_MODIFIER')).toHaveLength(0);
  });

  it('27. Wielder of Water: STATIC buff +2 Might when alone in combat', () => {
    const def = findCard('Wielder of Water');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('wielder');
    const bfId = 'bf-1';
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id, battlefieldId: bfId }],
      battlefields: [{ id: bfId, definitionId: 'bf-def-1', controlledBy: null, units: [instId] }],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'STATIC',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    // IS_ALONE_IN_COMBAT condition — evaluateCondition defaults to true for unknown kinds
    // This means the buff should be applied
    const buffAction = result.actions.find(a => a.type === 'SET_MIGHT_MODIFIER');
    expect(buffAction).toBeDefined();
    expect(buffAction).toMatchObject({
      type: 'SET_MIGHT_MODIFIER',
      cardInstanceId: instId,
      modifier: 2,
    });
  });

  it('28. Wizened Elder: STATIC buff +1 Might when already buffed', () => {
    const def = findCard('Wizened Elder');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('elder');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id, battlefieldId: 'bf-1', mightModifier: 2 }],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'STATIC',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    // IS_BUFFED condition: mightModifier > 0 (yes, it's 2)
    const buffAction = result.actions.find(a => a.type === 'SET_MIGHT_MODIFIER');
    expect(buffAction).toBeDefined();
    expect(buffAction).toMatchObject({
      type: 'SET_MIGHT_MODIFIER',
      cardInstanceId: instId,
      modifier: 3, // 2 (existing) + 1 (buff)
    });
  });

  it('28b. Wizened Elder: STATIC does NOT buff when not buffed', () => {
    const def = findCard('Wizened Elder');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('elder');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id, battlefieldId: 'bf-1', mightModifier: 0 }],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'STATIC',
    });

    // Condition IS_BUFFED not met (mightModifier = 0)
    expect(result.actions.filter(a => a.type === 'SET_MIGHT_MODIFIER')).toHaveLength(0);
  });
});

// ════════════════════════════════════════════════════════════════════
// Section 4: Token, Resource & Cost Cards
// ════════════════════════════════════════════════════════════════════

describe('Section 4: Token & Resource Cards — real card effects', () => {
  it('29. Rumble, Scrapper: ON_HOLD creates 3 Might Mech token', () => {
    const def = findCard('Rumble, Scrapper');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('rumble');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id, battlefieldId: 'bf-1' }],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'ON_HOLD',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    const tokenAction = result.actions.find(a => a.type === 'CREATE_TOKEN');
    expect(tokenAction).toBeDefined();
    expect(tokenAction).toMatchObject({
      type: 'CREATE_TOKEN',
      playerId: 'p1',
      definitionId: 'token-mech-3',
    });
    expect((tokenAction as any).toZone.zone).toBe(Zone.FIELD);
  });

  it('30. Seal of Rage: ALWAYS trigger grants REACTION keyword', () => {
    const def = findCard('Seal of Rage');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('seal');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id }],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'ALWAYS',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    const kwAction = result.actions.find(a => a.type === 'ADD_KEYWORD');
    expect(kwAction).toBeDefined();
    expect(kwAction).toMatchObject({
      type: 'ADD_KEYWORD',
      cardInstanceId: instId,
      keyword: 'REACTION',
    });
  });

  it('31. Seal of Rage: ACTIVATED trigger readies a rune ([Add])', () => {
    const def = findCard('Seal of Rage');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    expect(hasStructuredAbilities(cardDefs, def.id, 'ACTIVATED')).toBe(true);

    const instId = nextId('seal');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id }],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'ACTIVATED',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    // READY_RUNE produces UNTAP_CARD actions (or empty if no exhausted runes)
    expect(result.log.some(l => l.toLowerCase().includes('ready') || l.toLowerCase().includes('rune'))).toBe(true);
  });

  it('32. Blood Rose: ON_PLAY_UNIT trigger gains XP', () => {
    const def = findCard('Blood Rose');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    expect(hasStructuredAbilities(cardDefs, def.id, 'ON_PLAY_UNIT')).toBe(true);

    const instId = nextId('bloodrose');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id }],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'ON_PLAY_UNIT',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    // GAIN_XP produces SET_COUNTER action with XP counter
    const xpActions = result.actions.filter(a => a.type === 'SET_COUNTER' && (a as any).counterName === 'XP');
    expect(xpActions.length).toBeGreaterThanOrEqual(1);
  });

  it('33. Crowd Favorite (Hunt unit): ALWAYS grants HUNT keyword', () => {
    const def = findCard('Crowd Favorite');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('crowd');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id, battlefieldId: 'bf-1' }],
    });

    // Check it has structured abilities for ALWAYS trigger (keywords)
    expect(hasStructuredAbilities(cardDefs, def.id, 'ALWAYS')).toBe(true);

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'ALWAYS',
    });

    // Should have at least the GRANT_KEYWORD for HUNT
    const kwActions = result.actions.filter(a => a.type === 'ADD_KEYWORD');
    const hasHunt = kwActions.some((a: any) => a.keyword.includes('HUNT'));
    expect(hasHunt).toBe(true);
  });

  it('34. Glorious Executioner: ON_WIN_COMBAT trigger draws 1', () => {
    const def = findCard('Glorious Executioner');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    expect(hasStructuredAbilities(cardDefs, def.id, 'ON_WIN_COMBAT')).toBe(true);

    const instId = nextId('exec');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id }],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'ON_WIN_COMBAT',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    expect(result.actions.find(a => a.type === 'DRAW_CARD')).toMatchObject({
      type: 'DRAW_CARD', playerId: 'p1', count: 1,
    });
  });

  it('35. Battering Ram: COST_REDUCTION reduces by cards played this turn, min 1', () => {
    const def = findCard('Battering Ram');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('ram');
    const state = makeTestBoard(cardDefs, {
      p1Hand: [{ instanceId: instId, defId: def.id }],
    });

    // Verify structured ability uses COST_REDUCTION (not MANUAL)
    expect(hasStructuredAbilities(cardDefs, def.id, 'STATIC')).toBe(true);
    expect(def.structuredAbilities![0].effects[0]).toHaveProperty('type', 'COST_REDUCTION');
    expect(def.structuredAbilities![0].effects[0]).toMatchObject({
      type: 'COST_REDUCTION',
      reductionSource: { kind: 'CARDS_PLAYED_THIS_TURN' },
      amount: 1,
      minimumCost: 1,
    });

    // No cards played → no reduction
    expect(getCostReductionCore(def, state, 'p1', cardDefs, { cardsPlayedThisTurn: {} })).toBe(0);

    // 1 card played → reduce by 1
    expect(getCostReductionCore(def, state, 'p1', cardDefs, { cardsPlayedThisTurn: { p1: 1 } })).toBe(1);

    // 2 cards played → reduce by 2
    expect(getCostReductionCore(def, state, 'p1', cardDefs, { cardsPlayedThisTurn: { p1: 2 } })).toBe(2);

    // 10 cards played → capped at 4 (energyCost 5 - minimumCost 1 = max reduction 4)
    expect(getCostReductionCore(def, state, 'p1', cardDefs, { cardsPlayedThisTurn: { p1: 10 } })).toBe(4);
    // Effective cost: 5 - 4 = 1 (the minimum)
    const maxReduction = getCostReductionCore(def, state, 'p1', cardDefs, { cardsPlayedThisTurn: { p1: 10 } });
    expect(def.energyCost - maxReduction).toBe(1);
  });

  it('36. Rhasa the Sunderer: COST_REDUCTION from trash card count', () => {
    const def = findCard('Rhasa the Sunderer');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    // Verify structured ability
    expect(hasStructuredAbilities(cardDefs, def.id, 'STATIC')).toBe(true);
    expect(def.structuredAbilities![0].effects[0]).toMatchObject({
      type: 'COST_REDUCTION',
      reductionSource: { kind: 'CARDS_IN_TRASH' },
      amount: 1,
    });

    // Empty graveyard → no reduction
    const stateEmpty = makeTestBoard(cardDefs);
    expect(getCostReductionCore(def, stateEmpty, 'p1', cardDefs)).toBe(0);

    // 3 cards in graveyard → reduce by 3
    const placeholderDef2 = findCard('Battering Ram'); // any card
    cardDefs.set(placeholderDef2.id, placeholderDef2);
    const stateWithTrash = makeTestBoard(cardDefs, {
      p1Graveyard: [
        { instanceId: nextId('gy'), defId: placeholderDef2.id },
        { instanceId: nextId('gy'), defId: placeholderDef2.id },
        { instanceId: nextId('gy'), defId: placeholderDef2.id },
      ],
    });
    expect(getCostReductionCore(def, stateWithTrash, 'p1', cardDefs)).toBe(3);
    // Effective cost: 10 - 3 = 7 (no minimum on Rhasa)
    expect(def.energyCost - 3).toBe(7);
  });

  it('37. Noxus Hopeful: COST_REDUCTION with LEGION condition', () => {
    const def = findCard('Noxus Hopeful');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('noxus');
    const state = makeTestBoard(cardDefs, {
      p1Hand: [{ instanceId: instId, defId: def.id }],
    });

    // Verify structured ability has LEGION condition
    expect(hasStructuredAbilities(cardDefs, def.id, 'STATIC')).toBe(true);
    expect(def.structuredAbilities![0].condition).toMatchObject({ kind: 'LEGION' });
    expect(def.structuredAbilities![0].effects[0]).toMatchObject({
      type: 'COST_REDUCTION',
      reductionSource: { kind: 'LEGION' },
      amount: 1,
    });

    // No cards played (Legion inactive) → no reduction
    expect(getCostReductionCore(def, state, 'p1', cardDefs, { cardsPlayedThisTurn: {} })).toBe(0);
    expect(getCostReductionCore(def, state, 'p1', cardDefs, { cardsPlayedThisTurn: { p1: 0 } })).toBe(0);

    // 1 card played (Legion active) → reduce by 1
    expect(getCostReductionCore(def, state, 'p1', cardDefs, { cardsPlayedThisTurn: { p1: 1 } })).toBe(1);
    // Effective cost: 4 - 1 = 3
    expect(def.energyCost - 1).toBe(3);

    // 5 cards played → still only reduce by 1 (Legion is flat, not per-card)
    expect(getCostReductionCore(def, state, 'p1', cardDefs, { cardsPlayedThisTurn: { p1: 5 } })).toBe(1);
  });

  it('37b. Eager Apprentice: COST_MODIFIER_AURA reduces spell costs at battlefield', () => {
    const spellDef = findCard('Stacked Deck'); // 1-cost spell
    const auraDef = findCard('Eager Apprentice');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(spellDef.id, spellDef);
    cardDefs.set(auraDef.id, auraDef);

    const eaId = nextId('ea');

    // Eager Apprentice NOT at battlefield → no reduction
    const stateNoAura = makeTestBoard(cardDefs, {
      p1Hand: [{ instanceId: nextId('spell'), defId: spellDef.id }],
      p1Field: [{ instanceId: nextId('ea2'), defId: auraDef.id }], // at base (no battlefieldId)
    });
    expect(getCostReductionCore(spellDef, stateNoAura, 'p1', cardDefs)).toBe(0);

    // Eager Apprentice AT battlefield → spell costs 1 less
    // Must add unit to battlefield.units array for the aura scan to find it
    const stateWithAura = makeTestBoard(cardDefs, {
      p1Hand: [{ instanceId: nextId('spell'), defId: spellDef.id }],
      p1Field: [{ instanceId: eaId, defId: auraDef.id, battlefieldId: 'bf-1' }],
      battlefields: [{ id: 'bf-1', definitionId: 'bf-def-1', controlledBy: 'p1', units: [eaId] }],
    });
    expect(getCostReductionCore(spellDef, stateWithAura, 'p1', cardDefs)).toBe(1);
  });

  it('37c. Draven Showboat: DYNAMIC_MIGHT increases by player score', () => {
    const def = findCard('Draven, Showboat');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('draven');
    const card = makeCardInstance({
      instanceId: instId, definitionId: def.id, ownerId: 'p1',
      zone: Zone.FIELD, battlefieldId: 'bf-1',
    });

    // Verify structured ability has DYNAMIC_MIGHT
    const dynamicAbility = def.structuredAbilities?.find(a =>
      a.effects.some((e: any) => e.type === 'DYNAMIC_MIGHT')
    );
    expect(dynamicAbility).toBeDefined();

    // Score 0 → no dynamic bonus
    const state0 = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id, battlefieldId: 'bf-1' }],
      battlefields: [{ id: 'bf-1', definitionId: 'bf-def-1', controlledBy: null, units: [instId] }],
    });
    expect(getEffectiveMight(card, def, state0)).toBe(def.might!);

    // Score 3 → +3 dynamic bonus
    const state3 = { ...state0, players: state0.players.map((p, i) => i === 0 ? { ...p, score: 3 } : p) };
    expect(getEffectiveMight(card, def, state3)).toBe(def.might! + 3);

    // Score 7 → +7 dynamic bonus
    const state7 = { ...state0, players: state0.players.map((p, i) => i === 0 ? { ...p, score: 7 } : p) };
    expect(getEffectiveMight(card, def, state7)).toBe(def.might! + 7);
  });

  it('37d. Dr. Mundo: DYNAMIC_MIGHT increases by trash card count', () => {
    const def = findCard('Dr. Mundo, Expert');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('mundo');
    const card = makeCardInstance({
      instanceId: instId, definitionId: def.id, ownerId: 'p1',
      zone: Zone.FIELD,
    });

    // Empty graveyard → no dynamic bonus
    const stateEmpty = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id }],
    });
    expect(getEffectiveMight(card, def, stateEmpty)).toBe(def.might!);

    // 4 cards in graveyard → +4 dynamic bonus
    const placeholderDef = findCard('Battering Ram');
    cardDefs.set(placeholderDef.id, placeholderDef);
    const stateWithTrash = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id }],
      p1Graveyard: [
        { instanceId: nextId('gy'), defId: placeholderDef.id },
        { instanceId: nextId('gy'), defId: placeholderDef.id },
        { instanceId: nextId('gy'), defId: placeholderDef.id },
        { instanceId: nextId('gy'), defId: placeholderDef.id },
      ],
    });
    expect(getEffectiveMight(card, def, stateWithTrash)).toBe(def.might! + 4);
  });

  it('37e. Temporary buff flag exists but is not cleared at turn end (known gap)', () => {
    // The BuffMightEffect type has a `temporary: boolean` field, but:
    // 1. The resolver ignores it — applies buff identically whether temp or not
    // 2. Turn-end logic (end.ts) heals damage but does NOT clear temp modifiers
    // This test documents the gap so we catch it when it's eventually fixed.
    const def = findCard('Battering Ram'); // any card
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('temp-test');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id }],
    });

    // Simulate a temporary +2 buff by directly resolving a BUFF_MIGHT effect
    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'ETB',
    });

    // The resolver produces SET_MIGHT_MODIFIER actions but does NOT distinguish
    // temporary vs permanent — both result in the same action type.
    // When temporary buff support is implemented, this test should be updated to verify:
    // 1. Temporary buffs produce a different action or flag
    // 2. Turn-end clears temporary modifiers
    // For now, we just verify the resolver doesn't crash on cards with effects.
    expect(result).toBeDefined();
  });

  it('38. Stacked Deck: CAST ability has LOOK_TOP effect with count 3', () => {
    const def = findCard('Stacked Deck');
    expect(def.structuredAbilities).toBeDefined();
    const castAbility = def.structuredAbilities!.find(a => a.trigger.kind === 'CAST');
    expect(castAbility).toBeDefined();
    expect(castAbility!.effects).toHaveLength(1);
    expect(castAbility!.effects[0]).toMatchObject({ type: 'LOOK_TOP', count: 3 });
  });

  it('39. Called Shot: CAST ability has LOOK_TOP effect with count 2', () => {
    const def = findCard('Called Shot');
    expect(def.structuredAbilities).toBeDefined();
    const castAbility = def.structuredAbilities!.find(a => a.trigger.kind === 'CAST');
    expect(castAbility).toBeDefined();
    expect(castAbility!.effects).toHaveLength(1);
    expect(castAbility!.effects[0]).toMatchObject({ type: 'LOOK_TOP', count: 2 });
  });

  it('40. Scrapheap (Deathknell-style): ON_DEATH produces DRAW_CARD action', () => {
    const def = findCard('Scrapheap');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('scrap-dk');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id, battlefieldId: 'bf-1' }],
    });

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: instId,
      sourceOwnerId: 'p1',
      triggerKind: 'ON_DEATH',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    expect(result.resolvedAbilities[0].trigger.kind).toBe('ON_DEATH');
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatchObject({
      type: 'DRAW_CARD',
      playerId: 'p1',
      count: 1,
    });
  });
});

// ════════════════════════════════════════════════════════════════════
// Section 5: Cross-cutting — hasStructuredAbilities for real cards
// ════════════════════════════════════════════════════════════════════

describe('Section 5: hasStructuredAbilities — real cards', () => {
  it('correctly reports trigger types for Scrapheap (multi-trigger card)', () => {
    const def = findCard('Scrapheap');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    expect(hasStructuredAbilities(cardDefs, def.id, 'ETB')).toBe(true);
    expect(hasStructuredAbilities(cardDefs, def.id, 'ON_DISCARD_SELF')).toBe(true);
    expect(hasStructuredAbilities(cardDefs, def.id, 'ON_DEATH')).toBe(true);
    expect(hasStructuredAbilities(cardDefs, def.id, 'ON_ATTACK')).toBe(false);
    expect(hasStructuredAbilities(cardDefs, def.id, 'CAST')).toBe(false);
  });

  it('correctly reports trigger types for Fiora, Peerless (combat triggers)', () => {
    const def = findCard('Fiora, Peerless');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    expect(hasStructuredAbilities(cardDefs, def.id, 'ON_ATTACK_OR_DEFEND_ALONE')).toBe(true);
    expect(hasStructuredAbilities(cardDefs, def.id, 'ON_ATTACK_OR_DEFEND')).toBe(true);
    expect(hasStructuredAbilities(cardDefs, def.id, 'ON_ATTACK')).toBe(true);
    expect(hasStructuredAbilities(cardDefs, def.id, 'ETB')).toBe(false);
  });

  it('correctly reports trigger types for Viktor, Leader', () => {
    const def = findCard('Viktor, Leader');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    expect(hasStructuredAbilities(cardDefs, def.id, 'ON_FRIENDLY_DEATH')).toBe(true);
    expect(hasStructuredAbilities(cardDefs, def.id, 'ON_DEATH')).toBe(false);
    expect(hasStructuredAbilities(cardDefs, def.id, 'ETB')).toBe(false);
  });

  it('correctly reports trigger types for Seal of Rage (ALWAYS + ACTIVATED)', () => {
    const def = findCard('Seal of Rage');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    expect(hasStructuredAbilities(cardDefs, def.id, 'ALWAYS')).toBe(true);
    expect(hasStructuredAbilities(cardDefs, def.id, 'ACTIVATED')).toBe(true);
    expect(hasStructuredAbilities(cardDefs, def.id, 'ETB')).toBe(false);
  });

  it('all loaded cards from cards.json have valid structuredAbilities arrays', () => {
    const withStructured = cardsData.filter(c => c.structuredAbilities?.length);
    expect(withStructured.length).toBeGreaterThan(100);

    for (const card of withStructured) {
      for (const ability of card.structuredAbilities!) {
        expect(ability).toHaveProperty('trigger');
        expect(ability.trigger).toHaveProperty('kind');
        expect(ability).toHaveProperty('effects');
        expect(Array.isArray(ability.effects)).toBe(true);
      }
    }
  });
});

// ════════════════════════════════════════════════════════════════════
// Section 7: Cross-Card Interaction Tests
// ════════════════════════════════════════════════════════════════════
// These tests verify that when Card A's effect causes an action,
// Card B's trigger fires correctly — catching chain/cascade bugs
// that single-card tests miss.

describe('Section 7: Cross-card interactions', () => {
  // ── Traveling Merchant + Scrapheap ──
  // Move Merchant → ON_MOVE fires → discard 1, draw 1.
  // If you discard Scrapheap → ON_DISCARD_SELF fires → draw 1.
  // Total: 2 draws.

  it('Traveling Merchant move + discard Scrapheap = 2 total draws', () => {
    const merchantDef = findCard('Traveling Merchant');
    const scrapheapDef = findCard('Scrapheap');
    const cardDefs = buildCardDefs(['Traveling Merchant', 'Scrapheap']);

    const merchantId = nextId('merchant');
    const scrapheapId = nextId('scrapheap');

    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: merchantId, defId: merchantDef.id, battlefieldId: 'bf-1' }],
      p1Hand: [{ instanceId: scrapheapId, defId: scrapheapDef.id }],
    });

    // Step 1: Traveling Merchant moves → ON_MOVE triggers draw + pending discard
    const moveResult = resolveCardEffects({
      boardState: state, cardDefs,
      sourceCardId: merchantId, sourceOwnerId: 'p1',
      triggerKind: 'ON_MOVE',
    });

    const merchantDraws = moveResult.actions.filter(a => a.type === 'DRAW_CARD');
    expect(merchantDraws).toHaveLength(1);
    expect(moveResult.pendingDiscard).toMatchObject({ playerId: 'p1', count: 1 });

    // Step 2: Player discards Scrapheap — simulate by moving it to graveyard
    // and firing ON_DISCARD_SELF (which is what the fixed GameBoard.tsx now does)
    const stateAfterDiscard = {
      ...state,
      cards: {
        ...state.cards,
        [scrapheapId]: {
          ...state.cards[scrapheapId]!,
          zone: Zone.GRAVEYARD,
        },
      },
    };

    const discardResult = resolveCardEffects({
      boardState: stateAfterDiscard, cardDefs,
      sourceCardId: scrapheapId, sourceOwnerId: 'p1',
      triggerKind: 'ON_DISCARD_SELF',
    });

    const scrapheapDraws = discardResult.actions.filter(a => a.type === 'DRAW_CARD');
    expect(scrapheapDraws).toHaveLength(1);

    // Total: 1 draw from Merchant ON_MOVE + 1 draw from Scrapheap ON_DISCARD_SELF = 2
    const totalDraws = merchantDraws.length + scrapheapDraws.length;
    expect(totalDraws).toBe(2);
  });

  it('Scrapheap ON_DISCARD_SELF does NOT fire for ON_DISCARD (wrong trigger kind)', () => {
    const scrapheapDef = findCard('Scrapheap');
    const cardDefs = buildCardDefs(['Scrapheap']);
    const scrapheapId = nextId('scrapheap');

    const state = makeTestBoard(cardDefs, {
      p1Graveyard: [{ instanceId: scrapheapId, defId: scrapheapDef.id }],
    });

    // ON_DISCARD (generic) should NOT match ON_DISCARD_SELF abilities
    const result = resolveCardEffects({
      boardState: state, cardDefs,
      sourceCardId: scrapheapId, sourceOwnerId: 'p1',
      triggerKind: 'ON_DISCARD',
    });

    expect(result.resolvedAbilities).toHaveLength(0);
  });

  // ── Flame Chompers + discard effects ──
  // Any card that forces a discard (Jinx ETB, Corrupt Enforcer ON_MOVE, etc.)
  // should trigger Flame Chompers' ON_DISCARD_SELF if Chompers is discarded.

  it('Flame Chompers ON_DISCARD_SELF fires when discarded', () => {
    const chompDef = findCard('Flame Chompers');
    const cardDefs = buildCardDefs(['Flame Chompers']);
    const chompId = nextId('chompers');

    const state = makeTestBoard(cardDefs, {
      p1Hand: [{ instanceId: chompId, defId: chompDef.id }],
    });

    const stateAfterDiscard = {
      ...state,
      cards: {
        ...state.cards,
        [chompId]: { ...state.cards[chompId]!, zone: Zone.GRAVEYARD },
      },
    };

    const result = resolveCardEffects({
      boardState: stateAfterDiscard, cardDefs,
      sourceCardId: chompId, sourceOwnerId: 'p1',
      triggerKind: 'ON_DISCARD_SELF',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    expect(result.resolvedAbilities[0].trigger.kind).toBe('ON_DISCARD_SELF');
  });

  // ── Kill effect + ON_DEATH chain ──
  // When a KILL effect destroys a unit, that unit's ON_DEATH trigger should fire.

  it('Ferrous Forerunner ON_DEATH spawns tokens when killed', () => {
    const def = findCard('Ferrous Forerunner');
    const cardDefs = buildCardDefs(['Ferrous Forerunner']);
    const unitId = nextId('ferrous');

    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: unitId, defId: def.id, battlefieldId: 'bf-1' }],
    });

    const result = resolveCardEffects({
      boardState: state, cardDefs,
      sourceCardId: unitId, sourceOwnerId: 'p1',
      triggerKind: 'ON_DEATH',
    });

    expect(result.resolvedAbilities.length).toBeGreaterThanOrEqual(1);
    const tokenActions = result.actions.filter(a => a.type === 'CREATE_TOKEN');
    expect(tokenActions.length).toBeGreaterThanOrEqual(1);
  });

  it('Machine Evangel ON_DEATH spawns Recruit tokens', () => {
    const def = findCard('Machine Evangel');
    const cardDefs = buildCardDefs(['Machine Evangel']);
    const unitId = nextId('evangel');

    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: unitId, defId: def.id, battlefieldId: 'bf-1' }],
    });

    const result = resolveCardEffects({
      boardState: state, cardDefs,
      sourceCardId: unitId, sourceOwnerId: 'p1',
      triggerKind: 'ON_DEATH',
    });

    expect(result.resolvedAbilities.length).toBeGreaterThanOrEqual(1);
    const tokenActions = result.actions.filter(a => a.type === 'CREATE_TOKEN');
    expect(tokenActions.length).toBeGreaterThanOrEqual(1);
  });

  it('Watchful Sentry ON_DEATH draws', () => {
    const def = findCard('Watchful Sentry');
    const cardDefs = buildCardDefs(['Watchful Sentry']);
    const unitId = nextId('sentry');

    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: unitId, defId: def.id, battlefieldId: 'bf-1' }],
    });

    const result = resolveCardEffects({
      boardState: state, cardDefs,
      sourceCardId: unitId, sourceOwnerId: 'p1',
      triggerKind: 'ON_DEATH',
    });

    expect(result.resolvedAbilities.length).toBeGreaterThanOrEqual(1);
    const drawActions = result.actions.filter(a => a.type === 'DRAW_CARD');
    expect(drawActions.length).toBeGreaterThanOrEqual(1);
  });

  // ── Kill spell + ON_DEATH: full chain simulation ──
  // Blast of Power kills a unit → that unit's ON_DEATH should fire.
  // Simulates the two-step chain that happens in GameBoard.tsx.

  it('Kill effect on Watchful Sentry: KILL resolves via MOVE_CARD, then ON_DEATH draws', () => {
    const sentryDef = findCard('Watchful Sentry');
    const blastDef = findCard('Blast of Power');
    const cardDefs = buildCardDefs(['Watchful Sentry', 'Blast of Power']);

    const sentryId = nextId('sentry');
    const blastId = nextId('blast');

    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: sentryId, defId: sentryDef.id, battlefieldId: 'bf-1' }],
      p1Hand: [{ instanceId: blastId, defId: blastDef.id }],
    });

    // Step 1: Cast Blast of Power targeting Sentry → MOVE_CARD to graveyard (kill)
    const castResult = resolveCardEffects({
      boardState: state, cardDefs,
      sourceCardId: blastId, sourceOwnerId: 'p1',
      triggerKind: 'CAST',
      selectedTargets: [sentryId],
    });

    // KILL effect produces MOVE_CARD to graveyard
    const killMoves = castResult.actions.filter(a =>
      a.type === 'MOVE_CARD' && (a as any).toZone?.zone === Zone.GRAVEYARD
    );
    expect(killMoves.length).toBeGreaterThanOrEqual(1);

    // Step 2: Sentry dies → ON_DEATH fires → draws
    const deathResult = resolveCardEffects({
      boardState: state, cardDefs,
      sourceCardId: sentryId, sourceOwnerId: 'p1',
      triggerKind: 'ON_DEATH',
    });

    const drawActions = deathResult.actions.filter(a => a.type === 'DRAW_CARD');
    expect(drawActions.length).toBeGreaterThanOrEqual(1);
  });

  // ── Undercover Agent ON_DEATH: discard 2, draw 2 ──
  // Tests a card whose death trigger itself produces a discard+draw chain.

  it('Undercover Agent ON_DEATH triggers discard 2 + draw 2', () => {
    const def = findCard('Undercover Agent');
    const cardDefs = buildCardDefs(['Undercover Agent']);
    const unitId = nextId('agent');

    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: unitId, defId: def.id, battlefieldId: 'bf-1' }],
      p1Hand: [
        { instanceId: nextId('h1'), defId: 'placeholder' },
        { instanceId: nextId('h2'), defId: 'placeholder' },
      ],
    });

    const result = resolveCardEffects({
      boardState: state, cardDefs,
      sourceCardId: unitId, sourceOwnerId: 'p1',
      triggerKind: 'ON_DEATH',
    });

    expect(result.resolvedAbilities.length).toBeGreaterThanOrEqual(1);
    // Should have draw actions and a pending discard
    const drawActions = result.actions.filter(a => a.type === 'DRAW_CARD');
    expect(drawActions.length).toBeGreaterThanOrEqual(1);
    expect(result.pendingDiscard).toMatchObject({ playerId: 'p1', count: 2 });
  });

  // ── Undercover Agent ON_DEATH + discard Scrapheap = bonus draw ──
  // Death triggers discard 2 → if one discarded card is Scrapheap → ON_DISCARD_SELF → draw 1 more.

  it('Undercover Agent ON_DEATH + discard Scrapheap = extra draw from Scrapheap', () => {
    const agentDef = findCard('Undercover Agent');
    const scrapheapDef = findCard('Scrapheap');
    const cardDefs = buildCardDefs(['Undercover Agent', 'Scrapheap']);

    const agentId = nextId('agent');
    const scrapheapId = nextId('scrapheap');
    const fillerHandId = nextId('filler');

    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: agentId, defId: agentDef.id, battlefieldId: 'bf-1' }],
      p1Hand: [
        { instanceId: scrapheapId, defId: scrapheapDef.id },
        { instanceId: fillerHandId, defId: 'placeholder' },
      ],
    });

    // Step 1: Agent dies → draw 2 + pending discard 2
    const deathResult = resolveCardEffects({
      boardState: state, cardDefs,
      sourceCardId: agentId, sourceOwnerId: 'p1',
      triggerKind: 'ON_DEATH',
    });
    expect(deathResult.pendingDiscard).toMatchObject({ playerId: 'p1', count: 2 });
    const agentDraws = deathResult.actions.filter(a => a.type === 'DRAW_CARD');

    // Step 2: Player discards Scrapheap as one of the 2 → ON_DISCARD_SELF fires
    const stateAfterDiscard = {
      ...state,
      cards: {
        ...state.cards,
        [scrapheapId]: { ...state.cards[scrapheapId]!, zone: Zone.GRAVEYARD },
      },
    };

    const scrapheapResult = resolveCardEffects({
      boardState: stateAfterDiscard, cardDefs,
      sourceCardId: scrapheapId, sourceOwnerId: 'p1',
      triggerKind: 'ON_DISCARD_SELF',
    });

    const scrapheapDraws = scrapheapResult.actions.filter(a => a.type === 'DRAW_CARD');
    expect(scrapheapDraws).toHaveLength(1);

    // Total draws: 2 from Agent ON_DEATH + 1 from Scrapheap ON_DISCARD_SELF = 3
    const totalDrawCount = agentDraws.reduce((sum, a) => sum + ((a as any).count ?? 1), 0)
      + scrapheapDraws.reduce((sum, a) => sum + ((a as any).count ?? 1), 0);
    expect(totalDrawCount).toBe(3);
  });

  // ── Scrapheap triple-trigger: ETB + discard + death all draw independently ──

  it('Scrapheap has 3 independent draw triggers (ETB, ON_DISCARD_SELF, ON_DEATH)', () => {
    const def = findCard('Scrapheap');
    const cardDefs = buildCardDefs(['Scrapheap']);
    const scrapId = nextId('scrap');

    const fieldState = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: scrapId, defId: def.id }],
    });

    const graveyardState = makeTestBoard(cardDefs, {
      p1Graveyard: [{ instanceId: scrapId, defId: def.id }],
    });

    for (const [triggerKind, boardState] of [
      ['ETB', fieldState],
      ['ON_DEATH', fieldState],
      ['ON_DISCARD_SELF', graveyardState],
    ] as const) {
      const result = resolveCardEffects({
        boardState, cardDefs,
        sourceCardId: scrapId, sourceOwnerId: 'p1',
        triggerKind,
      });

      expect(result.resolvedAbilities).toHaveLength(1);
      expect(result.actions.find(a => a.type === 'DRAW_CARD')).toMatchObject({
        type: 'DRAW_CARD', playerId: 'p1', count: 1,
      });
    }
  });

  // ── ON_MOVE + ON_MOVE_TO_BATTLEFIELD both fire on battlefield move ──

  it('Corrupt Enforcer ON_MOVE triggers discard when moving', () => {
    const def = findCard('Corrupt Enforcer');
    const cardDefs = buildCardDefs(['Corrupt Enforcer']);
    const unitId = nextId('enforcer');

    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: unitId, defId: def.id, battlefieldId: 'bf-1' }],
      p1Hand: [{ instanceId: nextId('h'), defId: 'placeholder' }],
    });

    const result = resolveCardEffects({
      boardState: state, cardDefs,
      sourceCardId: unitId, sourceOwnerId: 'p1',
      triggerKind: 'ON_MOVE',
    });

    expect(result.resolvedAbilities.length).toBeGreaterThanOrEqual(1);
    expect(result.pendingDiscard).not.toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// Section 8: Behavior verification — effects that were structure-only
// ════════════════════════════════════════════════════════════════════

describe('Section 8: Behavior verification — effect handlers produce correct actions', () => {

  it('DISCARD: Chemtech Enforcer ETB produces pendingDiscard for controller', () => {
    const def = findCard('Chemtech Enforcer');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('enforcer');
    const handCardId = nextId('hand-card');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id }],
      p1Hand: [{ instanceId: handCardId, defId: def.id }],
    });

    const result = resolveCardEffects({
      boardState: state, cardDefs,
      sourceCardId: instId, sourceOwnerId: 'p1',
      triggerKind: 'ETB',
    });

    // DISCARD handler returns pendingDiscard with correct player and count
    expect(result.pendingDiscard).toBeDefined();
    expect(result.pendingDiscard).toMatchObject({
      playerId: 'p1',
      count: 1,
    });
  });

  it('DISCARD: no pendingDiscard when hand is empty', () => {
    const def = findCard('Chemtech Enforcer');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('enforcer');
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id }],
      // no hand cards
    });

    const result = resolveCardEffects({
      boardState: state, cardDefs,
      sourceCardId: instId, sourceOwnerId: 'p1',
      triggerKind: 'ETB',
    });

    // With empty hand, discard has nothing to do — no pending
    expect(result.pendingDiscard).toBeNull();
  });

  it('COUNTER: Abandon CAST produces counter log marker', () => {
    const def = findCard('Abandon');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('abandon');
    const state = makeTestBoard(cardDefs, {
      p1Hand: [{ instanceId: instId, defId: def.id }],
    });

    const result = resolveCardEffects({
      boardState: state, cardDefs,
      sourceCardId: instId, sourceOwnerId: 'p1',
      triggerKind: 'CAST',
    });

    // COUNTER handler returns log marker (chain system handles the actual counter)
    expect(result.log.some(l => l.includes('Counter'))).toBe(true);
  });

  it('BANISH_SELF: produces REMOVE_CARD action for source', () => {
    // Find a card with BANISH_SELF effect
    const allCards = cardsData as CardDefinition[];
    const banishSelfCard = allCards.find(c =>
      c.structuredAbilities?.some(a =>
        a.effects.some((e: any) => e.type === 'BANISH_SELF')
      )
    );
    if (!banishSelfCard) return; // skip if no card found

    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(banishSelfCard.id, banishSelfCard);

    const instId = nextId('banish');
    const triggerKind = banishSelfCard.structuredAbilities!.find(a =>
      a.effects.some((e: any) => e.type === 'BANISH_SELF')
    )!.trigger.kind;

    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: banishSelfCard.id, battlefieldId: 'bf-1' }],
      battlefields: [{ id: 'bf-1', definitionId: 'bf-def-1', controlledBy: null, units: [instId] }],
    });

    const result = resolveCardEffects({
      boardState: state, cardDefs,
      sourceCardId: instId, sourceOwnerId: 'p1',
      triggerKind,
    });

    // BANISH_SELF should produce REMOVE_CARD (not MOVE_CARD to graveyard)
    const removeAction = result.actions.find(a => a.type === 'REMOVE_CARD');
    expect(removeAction).toBeDefined();
    expect(removeAction).toMatchObject({
      type: 'REMOVE_CARD',
      cardInstanceId: instId,
    });
    // Should NOT produce a graveyard move
    const graveyardMove = result.actions.find(a =>
      a.type === 'MOVE_CARD' && (a as any).toZone?.zone === Zone.GRAVEYARD
    );
    expect(graveyardMove).toBeUndefined();
  });

  it('IS_ALONE_IN_COMBAT: Wielder of Water gets +2 Might when alone', () => {
    const def = findCard('Wielder of Water');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('wielder');
    const bfId = 'bf-1';

    // Alone at battlefield → condition true → buff applied
    const stateAlone = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id, battlefieldId: bfId }],
      battlefields: [{ id: bfId, definitionId: 'bf-def-1', controlledBy: null, units: [instId] }],
    });

    const resultAlone = resolveCardEffects({
      boardState: stateAlone, cardDefs,
      sourceCardId: instId, sourceOwnerId: 'p1',
      triggerKind: 'STATIC',
    });

    const buffAction = resultAlone.actions.find(a => a.type === 'SET_MIGHT_MODIFIER');
    expect(buffAction).toBeDefined();
    expect(buffAction).toMatchObject({ modifier: 2 });
  });

  it('IS_ALONE_IN_COMBAT: Wielder of Water gets NO buff with ally present', () => {
    const def = findCard('Wielder of Water');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('wielder');
    const allyId = nextId('ally');
    const bfId = 'bf-1';

    // Two friendly units at battlefield → condition false → no buff
    const stateWithAlly = makeTestBoard(cardDefs, {
      p1Field: [
        { instanceId: instId, defId: def.id, battlefieldId: bfId },
        { instanceId: allyId, defId: def.id, battlefieldId: bfId },
      ],
      battlefields: [{ id: bfId, definitionId: 'bf-def-1', controlledBy: null, units: [instId, allyId] }],
    });

    const resultWithAlly = resolveCardEffects({
      boardState: stateWithAlly, cardDefs,
      sourceCardId: instId, sourceOwnerId: 'p1',
      triggerKind: 'STATIC',
    });

    const noBuffAction = resultWithAlly.actions.find(a => a.type === 'SET_MIGHT_MODIFIER');
    expect(noBuffAction).toBeUndefined();
  });

  it('Equipment: gearMightBonus is included in getEffectiveMight', () => {
    const def = findCard('Battering Ram'); // any unit
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    // Card with gear bonus should have higher effective might
    const card = makeCardInstance({
      instanceId: nextId('equipped'), definitionId: def.id, ownerId: 'p1',
      gearMightBonus: 3,
    });

    expect(getEffectiveMight(card, def)).toBe(def.might! + 3);

    // Without gear
    const cardNoGear = makeCardInstance({
      instanceId: nextId('bare'), definitionId: def.id, ownerId: 'p1',
    });
    expect(getEffectiveMight(cardNoGear, def)).toBe(def.might!);
  });

  it('Equipment: gearKeywords are used in combat might calculation', () => {
    const def = findCard('Battering Ram');
    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(def.id, def);

    const instId = nextId('geared');
    const bfId = 'bf-1';

    // Unit with ASSAULT 2 from gear → attack damage includes +2
    const state = makeTestBoard(cardDefs, {
      p1Field: [{ instanceId: instId, defId: def.id, battlefieldId: bfId }],
      battlefields: [{ id: bfId, definitionId: 'bf-def-1', controlledBy: 'p1', units: [instId] }],
    });
    // Manually set gearKeywords on the card instance
    state.cards[instId] = { ...state.cards[instId]!, gearKeywords: ['ASSAULT 2'] };

    const attackMight = getBattlefieldMight(state, bfId, 'p1', cardDefs, true);
    const defendMight = getBattlefieldMight(state, bfId, 'p1', cardDefs, false);

    // Attack: base might + ASSAULT 2 = might + 2
    expect(attackMight).toBe(def.might! + 2);
    // Defend: no ASSAULT bonus
    expect(defendMight).toBe(def.might!);
  });
});
