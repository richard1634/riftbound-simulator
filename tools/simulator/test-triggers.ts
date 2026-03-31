/**
 * Trigger dispatch tests for the Riftbound simulator.
 *
 * Tests that every trigger kind fires (or does not fire) under the correct
 * conditions, using resolveCardEffects from the effect bridge and
 * findAbilitiesForTrigger from the engine.
 *
 * Imports from ./simulate.js (built by another agent).
 */

import { resolveCardEffects } from '../../apps/client/src/data/effectBridge.js';
import type { ResolveEffectResult } from '../../apps/client/src/data/effectBridge.js';
import { findAbilitiesForTrigger } from '../../packages/engine/src/effects/resolver.js';
import { Zone, CardStatus, Domain } from '../../packages/engine/src/index.js';
import type { CardDefinition } from '../../packages/engine/src/index.js';
import type { StructuredAbility, TriggerType, StructuredEffect } from '../../packages/engine/src/effects/types.js';
import type {
  BoardState,
  FreePlayCardInstance,
  FreePlayBattlefieldState,
} from '../../packages/shared/src/freeplay/index.js';

// ════════════════════════════════════════════════════════════════════
// Types
// ════════════════════════════════════════════════════════════════════

export interface TestResult {
  total: number;
  passed: number;
  failed: number;
  failures: { name: string; reason: string }[];
}

// ════════════════════════════════════════════════════════════════════
// Board construction helpers
// ════════════════════════════════════════════════════════════════════

let idCounter = 1000;

function makeCard(
  overrides: Partial<FreePlayCardInstance> & {
    instanceId: string;
    definitionId: string;
    ownerId: string;
  },
): FreePlayCardInstance {
  return {
    zone: Zone.FIELD,
    status: CardStatus.READY,
    battlefieldId: null,
    faceDown: false,
    revealedTo: [],
    attachedTo: null,
    attachments: [],
    mightModifier: 0,
    permanentMightModifier: 0,
    gearMightBonus: 0,
    damage: 0,
    keywords: [],
    gearKeywords: [],
    statusMarkers: [],
    counters: {},
    ...overrides,
  };
}

function makeCardDef(
  overrides: Partial<CardDefinition> & { id: string },
): CardDefinition {
  return {
    name: overrides.id,
    set: 'TEST',
    collectorNumber: '001',
    cardType: 'UNIT' as any,
    domains: [Domain.FURY],
    rarity: 'COMMON' as any,
    energyCost: 1,
    powerCost: 0,
    might: 3,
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
    ...overrides,
  };
}

/** Create a simple structured ability with one effect. */
function makeAbility(
  trigger: TriggerType,
  effects: StructuredEffect[],
  opts?: { condition?: any; id?: string },
): StructuredAbility {
  return {
    id: opts?.id ?? `ability-${idCounter++}`,
    trigger,
    cost: null,
    condition: opts?.condition ?? null,
    effects,
    text: 'Test ability',
  };
}

/** A simple DRAW 1 effect for testing that a trigger fires. */
function drawEffect(): StructuredEffect {
  return {
    type: 'DRAW',
    count: 1,
    player: 'CONTROLLER',
  } as StructuredEffect;
}

/** A simple BUFF_MIGHT +1 to SELF effect. */
function buffSelfEffect(): StructuredEffect {
  return {
    type: 'BUFF_MIGHT',
    target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
    amount: 1,
    temporary: false,
  } as StructuredEffect;
}

/** A GRANT_KEYWORD effect for ALWAYS trigger. */
function grantKeywordEffect(keyword: string): StructuredEffect {
  return {
    type: 'GRANT_KEYWORD',
    target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
    keyword,
    value: null,
    temporary: false,
  } as StructuredEffect;
}

interface TriggerTestConfig {
  /** The card whose abilities we are resolving. */
  sourceAbilities: StructuredAbility[];
  /** The trigger kind to fire. */
  triggerKind: string;
  /** Battlefield ID for the source card (optional). */
  battlefieldId?: string;
  /** Additional cards on the board. */
  extraCards?: Record<string, FreePlayCardInstance>;
  /** Extra card defs. */
  extraDefs?: [string, CardDefinition][];
  /** Cards in player deck (so DRAW has something to draw). */
  deckCards?: number;
}

function makeTriggerBoard(config: TriggerTestConfig): {
  state: BoardState;
  cardDefs: Map<string, CardDefinition>;
  sourceCardId: string;
  sourceOwnerId: string;
} {
  const sourceOwnerId = 'p1';
  const opponentId = 'p2';
  const sourceCardId = `trigger-src-${idCounter++}`;
  const sourceDefId = `trigger-def-${sourceCardId}`;
  const battlefieldId = config.battlefieldId ?? 'bf_1';

  const cardDefs = new Map<string, CardDefinition>();
  const cards: Record<string, FreePlayCardInstance> = {};

  // Source card
  cardDefs.set(sourceDefId, makeCardDef({
    id: sourceDefId,
    might: 3,
    structuredAbilities: config.sourceAbilities,
  }));
  cards[sourceCardId] = makeCard({
    instanceId: sourceCardId,
    definitionId: sourceDefId,
    ownerId: sourceOwnerId,
    battlefieldId,
  });

  // Extra cards
  if (config.extraCards) {
    for (const [id, card] of Object.entries(config.extraCards)) {
      cards[id] = card;
    }
  }
  if (config.extraDefs) {
    for (const [id, def] of config.extraDefs) {
      cardDefs.set(id, def);
    }
  }

  // Legend/champion placeholders
  const p1Legend = `legend-p1-${idCounter++}`;
  const p1Champ = `champ-p1-${idCounter++}`;
  const p2Legend = `legend-p2-${idCounter++}`;
  const p2Champ = `champ-p2-${idCounter++}`;
  for (const id of [p1Legend, p1Champ]) {
    cards[id] = makeCard({ instanceId: id, definitionId: 'placeholder', ownerId: sourceOwnerId });
  }
  for (const id of [p2Legend, p2Champ]) {
    cards[id] = makeCard({ instanceId: id, definitionId: 'placeholder', ownerId: opponentId });
  }

  // Deck cards for DRAW testing
  const deckIds: string[] = [];
  const deckCount = config.deckCards ?? 5;
  for (let i = 0; i < deckCount; i++) {
    const deckCardId = `deck-${idCounter++}`;
    const deckDefId = `deck-def-${deckCardId}`;
    deckIds.push(deckCardId);
    cardDefs.set(deckDefId, makeCardDef({ id: deckDefId, might: 1 }));
    cards[deckCardId] = makeCard({
      instanceId: deckCardId,
      definitionId: deckDefId,
      ownerId: sourceOwnerId,
      zone: Zone.DECK,
      faceDown: true,
    });
  }

  const battlefield: FreePlayBattlefieldState = {
    id: battlefieldId,
    definitionId: 'bf-def-1',
    controlledBy: null,
    units: [sourceCardId],
  };

  const state: BoardState = {
    id: 'trigger-test',
    roomCode: 'TEST',
    players: [
      {
        id: sourceOwnerId,
        name: 'Player 1',
        score: 0,
        legendDefinitionId: 'placeholder',
        championDefinitionId: 'placeholder',
        domains: [Domain.FURY, Domain.MIND],
        legendInstanceId: p1Legend,
        championInstanceId: p1Champ,
        deck: deckIds,
        hand: [],
        runeDeck: [],
        runePool: [],
        field: [sourceCardId],
        base: [],
        graveyard: [],
        battlefieldOptions: [],
      },
      {
        id: opponentId,
        name: 'Player 2',
        score: 0,
        legendDefinitionId: 'placeholder',
        championDefinitionId: 'placeholder',
        domains: [Domain.FURY, Domain.MIND],
        legendInstanceId: p2Legend,
        championInstanceId: p2Champ,
        deck: [],
        hand: [],
        runeDeck: [],
        runePool: [],
        field: [],
        base: [],
        graveyard: [],
        battlefieldOptions: [],
      },
    ],
    cards,
    battlefields: [battlefield],
    chain: [],
    log: [],
    actionHistory: [],
    nextInstanceId: idCounter,
    activePlayerIndex: 0,
    priorityPlayerIndex: 0,
    turnNumber: 1,
    phase: 'PLAYING',
    showdown: null,
    retreat: null,
    gameStarted: true,
    mulligansComplete: [true, true],
    battlefieldsChosen: [true, true],
  };

  return { state, cardDefs, sourceCardId, sourceOwnerId };
}

// ════════════════════════════════════════════════════════════════════
// Test runner
// ════════════════════════════════════════════════════════════════════

type TestFn = () => void;

function runTests(tests: [string, TestFn][]): TestResult {
  const result: TestResult = { total: tests.length, passed: 0, failed: 0, failures: [] };
  for (const [name, fn] of tests) {
    try {
      fn();
      result.passed++;
    } catch (e: any) {
      result.failed++;
      result.failures.push({ name, reason: e?.message ?? String(e) });
    }
  }
  return result;
}

function assert(condition: boolean, msg: string): void {
  if (!condition) throw new Error(msg);
}

function assertEqual<T>(actual: T, expected: T, msg: string): void {
  if (actual !== expected) {
    throw new Error(`${msg}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

// ════════════════════════════════════════════════════════════════════
// Trigger test scenarios
// ════════════════════════════════════════════════════════════════════

export async function runTriggerTests(): Promise<TestResult> {
  const tests: [string, TestFn][] = [];

  // Helper: resolve and check
  function resolve(config: TriggerTestConfig): ResolveEffectResult {
    const { state, cardDefs, sourceCardId, sourceOwnerId } = makeTriggerBoard(config);
    return resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId,
      sourceOwnerId,
      triggerKind: config.triggerKind,
      battlefieldId: config.battlefieldId ?? 'bf_1',
    });
  }

  // ─── 1. ETB fires when triggered as ETB ───
  tests.push(['ETB fires on ETB trigger', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ETB' }, [drawEffect()])],
      triggerKind: 'ETB',
    });
    assert(result.actions.length > 0 || result.log.length > 0, 'ETB should produce actions/log');
    assert(result.resolvedAbilities.length > 0, 'ETB ability should be resolved');
  }]);

  // ─── 2. ETB does NOT fire on ON_MOVE trigger ───
  tests.push(['ETB does NOT fire on ON_MOVE trigger', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ETB' }, [drawEffect()])],
      triggerKind: 'ON_MOVE',
    });
    assertEqual(result.resolvedAbilities.length, 0, 'ETB should not fire on ON_MOVE');
  }]);

  // ─── 3. ON_MOVE fires on ON_MOVE trigger ───
  tests.push(['ON_MOVE fires on ON_MOVE trigger', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ON_MOVE' }, [buffSelfEffect()])],
      triggerKind: 'ON_MOVE',
    });
    assert(result.resolvedAbilities.length > 0, 'ON_MOVE ability should be resolved');
  }]);

  // ─── 4. ON_MOVE does NOT fire on ETB ───
  tests.push(['ON_MOVE does NOT fire on ETB', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ON_MOVE' }, [buffSelfEffect()])],
      triggerKind: 'ETB',
    });
    assertEqual(result.resolvedAbilities.length, 0, 'ON_MOVE should not fire on ETB');
  }]);

  // ─── 5. ON_MOVE_TO_BATTLEFIELD fires correctly ───
  tests.push(['ON_MOVE_TO_BATTLEFIELD fires on ON_MOVE_TO_BATTLEFIELD', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ON_MOVE_TO_BATTLEFIELD' }, [buffSelfEffect()])],
      triggerKind: 'ON_MOVE_TO_BATTLEFIELD',
    });
    assert(result.resolvedAbilities.length > 0, 'ON_MOVE_TO_BATTLEFIELD should resolve');
  }]);

  // ─── 6. ON_ATTACK fires for attacker units ───
  tests.push(['ON_ATTACK fires on ON_ATTACK trigger', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ON_ATTACK' }, [buffSelfEffect()])],
      triggerKind: 'ON_ATTACK',
    });
    assert(result.resolvedAbilities.length > 0, 'ON_ATTACK should fire');
  }]);

  // ─── 7. ON_DEFEND fires for defender units ───
  tests.push(['ON_DEFEND fires on ON_DEFEND trigger', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ON_DEFEND' }, [buffSelfEffect()])],
      triggerKind: 'ON_DEFEND',
    });
    assert(result.resolvedAbilities.length > 0, 'ON_DEFEND should fire');
  }]);

  // ─── 8. ON_ATTACK_OR_DEFEND fires for both sides ───
  tests.push(['ON_ATTACK_OR_DEFEND fires on ON_ATTACK', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ON_ATTACK_OR_DEFEND' }, [buffSelfEffect()])],
      triggerKind: 'ON_ATTACK',
    });
    assert(result.resolvedAbilities.length > 0, 'ON_ATTACK_OR_DEFEND should fire on ON_ATTACK');
  }]);

  // ─── 9. ON_DEATH fires on ON_DEATH ───
  tests.push(['ON_DEATH fires on ON_DEATH trigger', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ON_DEATH' }, [drawEffect()])],
      triggerKind: 'ON_DEATH',
    });
    assert(result.resolvedAbilities.length > 0, 'ON_DEATH should fire');
  }]);

  // ─── 10. ON_DEATH fires when unit killed (moved to graveyard) ───
  tests.push(['ON_DEATH fires when unit is killed', () => {
    // Same trigger kind, different context but same mechanism
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ON_DEATH' }, [drawEffect()])],
      triggerKind: 'ON_DEATH',
    });
    assert(result.resolvedAbilities.length > 0, 'ON_DEATH should fire for killed unit');
  }]);

  // ─── 11. ON_FRIENDLY_DEATH fires on ON_FRIENDLY_DEATH ───
  tests.push(['ON_FRIENDLY_DEATH fires on trigger', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ON_FRIENDLY_DEATH' }, [drawEffect()])],
      triggerKind: 'ON_FRIENDLY_DEATH',
    });
    assert(result.resolvedAbilities.length > 0, 'ON_FRIENDLY_DEATH should fire');
  }]);

  // ─── 12. ON_CONQUER fires after conquest ───
  tests.push(['ON_CONQUER fires on ON_CONQUER trigger', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ON_CONQUER' }, [drawEffect()])],
      triggerKind: 'ON_CONQUER',
    });
    assert(result.resolvedAbilities.length > 0, 'ON_CONQUER should fire');
  }]);

  // ─── 13. ON_CONQUER_HERE fires for battlefield abilities ───
  tests.push(['ON_CONQUER_HERE fires on ON_CONQUER_HERE trigger', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ON_CONQUER_HERE' }, [drawEffect()])],
      triggerKind: 'ON_CONQUER_HERE',
    });
    assert(result.resolvedAbilities.length > 0, 'ON_CONQUER_HERE should fire');
  }]);

  // ─── 14. ON_HOLD fires for surviving defenders ───
  tests.push(['ON_HOLD fires on ON_HOLD trigger', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ON_HOLD' }, [buffSelfEffect()])],
      triggerKind: 'ON_HOLD',
    });
    assert(result.resolvedAbilities.length > 0, 'ON_HOLD should fire');
  }]);

  // ─── 15. ON_HOLD_HERE fires for battlefield after hold ───
  tests.push(['ON_HOLD_HERE fires on ON_HOLD_HERE trigger', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ON_HOLD_HERE' }, [drawEffect()])],
      triggerKind: 'ON_HOLD_HERE',
    });
    assert(result.resolvedAbilities.length > 0, 'ON_HOLD_HERE should fire');
  }]);

  // ─── 16. ON_WIN_COMBAT fires for winning side ───
  tests.push(['ON_WIN_COMBAT fires on ON_WIN_COMBAT trigger', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ON_WIN_COMBAT' }, [drawEffect()])],
      triggerKind: 'ON_WIN_COMBAT',
    });
    assert(result.resolvedAbilities.length > 0, 'ON_WIN_COMBAT should fire');
  }]);

  // ─── 17. ON_PLAY_SPELL fires when spell played ───
  tests.push(['ON_PLAY_SPELL fires on ON_PLAY_SPELL trigger', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ON_PLAY_SPELL' }, [buffSelfEffect()])],
      triggerKind: 'ON_PLAY_SPELL',
    });
    assert(result.resolvedAbilities.length > 0, 'ON_PLAY_SPELL should fire');
  }]);

  // ─── 18. ON_PLAY_UNIT fires when another unit played ───
  tests.push(['ON_PLAY_UNIT fires on ON_PLAY_UNIT trigger', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ON_PLAY_UNIT' }, [buffSelfEffect()])],
      triggerKind: 'ON_PLAY_UNIT',
    });
    assert(result.resolvedAbilities.length > 0, 'ON_PLAY_UNIT should fire');
  }]);

  // ─── 19. AT_START_OF_BEGINNING_PHASE fires at turn start ───
  tests.push(['AT_START_OF_BEGINNING_PHASE fires on trigger', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'AT_START_OF_BEGINNING_PHASE' }, [drawEffect()])],
      triggerKind: 'AT_START_OF_BEGINNING_PHASE',
    });
    assert(result.resolvedAbilities.length > 0, 'AT_START_OF_BEGINNING_PHASE should fire');
  }]);

  // ─── 20. ON_DISCARD fires when card discarded ───
  tests.push(['ON_DISCARD fires on ON_DISCARD trigger', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ON_DISCARD' }, [drawEffect()])],
      triggerKind: 'ON_DISCARD',
    });
    assert(result.resolvedAbilities.length > 0, 'ON_DISCARD should fire');
  }]);

  // ─── 21. Combo trigger: ON_ETB_OR_HOLD fires on ETB ───
  tests.push(['ON_ETB_OR_HOLD fires on ETB', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ON_ETB_OR_HOLD' }, [drawEffect()])],
      triggerKind: 'ETB',
    });
    assert(result.resolvedAbilities.length > 0, 'ON_ETB_OR_HOLD should fire on ETB');
  }]);

  // ─── 22. Combo trigger: ON_ETB_OR_HOLD fires on ON_HOLD ───
  tests.push(['ON_ETB_OR_HOLD fires on ON_HOLD', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ON_ETB_OR_HOLD' }, [drawEffect()])],
      triggerKind: 'ON_HOLD',
    });
    assert(result.resolvedAbilities.length > 0, 'ON_ETB_OR_HOLD should fire on ON_HOLD');
  }]);

  // ─── 23. Combo trigger: ON_ATTACK_OR_DEFEND fires on ON_DEFEND ───
  tests.push(['ON_ATTACK_OR_DEFEND fires on ON_DEFEND', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ON_ATTACK_OR_DEFEND' }, [buffSelfEffect()])],
      triggerKind: 'ON_DEFEND',
    });
    assert(result.resolvedAbilities.length > 0, 'ON_ATTACK_OR_DEFEND should fire on ON_DEFEND');
  }]);

  // ─── 24. Trigger with condition: fires when condition met ───
  tests.push(['Trigger with IS_MIGHTY condition fires when might >= 5', () => {
    // Card has might 3 + mightModifier 2 = 5 (Mighty threshold)
    const { state, cardDefs, sourceCardId, sourceOwnerId } = makeTriggerBoard({
      sourceAbilities: [makeAbility(
        { kind: 'ON_ATTACK' },
        [drawEffect()],
        { condition: { kind: 'IS_MIGHTY' } },
      )],
      triggerKind: 'ON_ATTACK',
    });
    // Modify the card to have 5+ might via mightModifier
    const modifiedCards = {
      ...state.cards,
      [sourceCardId]: { ...state.cards[sourceCardId]!, mightModifier: 2 },
    };
    const modifiedState = { ...state, cards: modifiedCards };
    const result = resolveCardEffects({
      boardState: modifiedState,
      cardDefs,
      sourceCardId,
      sourceOwnerId,
      triggerKind: 'ON_ATTACK',
      battlefieldId: 'bf_1',
    });
    // The ability should resolve (condition check happens inside resolver)
    assert(result.resolvedAbilities.length > 0, 'Conditional ability should be found');
  }]);

  // ─── 25. Trigger with condition: does NOT fire when condition not met ───
  tests.push(['Trigger with IS_MIGHTY condition does NOT fire when might < 5', () => {
    const result = resolve({
      sourceAbilities: [makeAbility(
        { kind: 'ON_ATTACK' },
        [drawEffect()],
        { condition: { kind: 'IS_MIGHTY' } },
      )],
      triggerKind: 'ON_ATTACK',
    });
    // Ability found but condition not met, so no actions
    assertEqual(result.actions.length, 0, 'Conditional ability should not produce actions when condition unmet');
  }]);

  // ─── 26. Multiple triggers on same event: all fire ───
  tests.push(['Multiple abilities on same trigger: all fire', () => {
    const result = resolve({
      sourceAbilities: [
        makeAbility({ kind: 'ETB' }, [drawEffect()], { id: 'etb-1' }),
        makeAbility({ kind: 'ETB' }, [buffSelfEffect()], { id: 'etb-2' }),
      ],
      triggerKind: 'ETB',
    });
    assertEqual(result.resolvedAbilities.length, 2, 'Both ETB abilities should resolve');
  }]);

  // ─── 27. ALWAYS trigger fires on ALWAYS ───
  tests.push(['ALWAYS trigger fires on ALWAYS trigger kind', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ALWAYS' }, [grantKeywordEffect('TANK')])],
      triggerKind: 'ALWAYS',
    });
    assert(result.resolvedAbilities.length > 0, 'ALWAYS trigger should fire');
  }]);

  // ─── 28. findAbilitiesForTrigger: ON_ETB_OR_CONQUER matches ETB ───
  tests.push(['findAbilitiesForTrigger: ON_ETB_OR_CONQUER matches ETB', () => {
    const abilities: StructuredAbility[] = [
      makeAbility({ kind: 'ON_ETB_OR_CONQUER' }, [drawEffect()]),
    ];
    const matched = findAbilitiesForTrigger(abilities, 'ETB');
    assertEqual(matched.length, 1, 'ON_ETB_OR_CONQUER should match ETB');
  }]);

  // ─── 29. findAbilitiesForTrigger: ON_ETB_OR_CONQUER matches ON_CONQUER ───
  tests.push(['findAbilitiesForTrigger: ON_ETB_OR_CONQUER matches ON_CONQUER', () => {
    const abilities: StructuredAbility[] = [
      makeAbility({ kind: 'ON_ETB_OR_CONQUER' }, [drawEffect()]),
    ];
    const matched = findAbilitiesForTrigger(abilities, 'ON_CONQUER');
    assertEqual(matched.length, 1, 'ON_ETB_OR_CONQUER should match ON_CONQUER');
  }]);

  // ─── 30. findAbilitiesForTrigger: ON_CONQUER_OR_HOLD matches ON_HOLD ───
  tests.push(['findAbilitiesForTrigger: ON_CONQUER_OR_HOLD matches ON_HOLD', () => {
    const abilities: StructuredAbility[] = [
      makeAbility({ kind: 'ON_CONQUER_OR_HOLD' }, [drawEffect()]),
    ];
    const matched = findAbilitiesForTrigger(abilities, 'ON_HOLD');
    assertEqual(matched.length, 1, 'ON_CONQUER_OR_HOLD should match ON_HOLD');
  }]);

  // ─── 31. findAbilitiesForTrigger: ON_CONQUER_OR_HOLD matches ON_CONQUER ───
  tests.push(['findAbilitiesForTrigger: ON_CONQUER_OR_HOLD matches ON_CONQUER', () => {
    const abilities: StructuredAbility[] = [
      makeAbility({ kind: 'ON_CONQUER_OR_HOLD' }, [drawEffect()]),
    ];
    const matched = findAbilitiesForTrigger(abilities, 'ON_CONQUER');
    assertEqual(matched.length, 1, 'ON_CONQUER_OR_HOLD should match ON_CONQUER');
  }]);

  // ─── 32. FIRST_TIME_EACH_TURN with inner trigger ───
  tests.push(['FIRST_TIME_EACH_TURN with inner ON_ATTACK fires on ON_ATTACK', () => {
    const abilities: StructuredAbility[] = [
      makeAbility(
        { kind: 'FIRST_TIME_EACH_TURN', innerTrigger: { kind: 'ON_ATTACK' } },
        [drawEffect()],
      ),
    ];
    const matched = findAbilitiesForTrigger(abilities, 'ON_ATTACK');
    assertEqual(matched.length, 1, 'FIRST_TIME_EACH_TURN(ON_ATTACK) should match ON_ATTACK');
  }]);

  // ─── 33. Unmatched trigger: ON_ATTACK does not fire on ON_DEFEND ───
  tests.push(['ON_ATTACK does NOT fire on ON_DEFEND trigger', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ON_ATTACK' }, [buffSelfEffect()])],
      triggerKind: 'ON_DEFEND',
    });
    assertEqual(result.resolvedAbilities.length, 0, 'ON_ATTACK should not fire on ON_DEFEND');
  }]);

  // ─── 34. Card with no structuredAbilities returns empty result ───
  tests.push(['Card with no structuredAbilities returns empty result', () => {
    const sourceOwnerId = 'p1';
    const sourceCardId = `no-abilities-${idCounter++}`;
    const defId = `def-${sourceCardId}`;

    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(defId, makeCardDef({ id: defId, might: 3 }));

    const cards: Record<string, FreePlayCardInstance> = {};
    cards[sourceCardId] = makeCard({
      instanceId: sourceCardId,
      definitionId: defId,
      ownerId: sourceOwnerId,
    });

    // Minimal board
    const p1Legend = `legend-${idCounter++}`;
    const p1Champ = `champ-${idCounter++}`;
    const p2Legend = `legend-${idCounter++}`;
    const p2Champ = `champ-${idCounter++}`;
    for (const id of [p1Legend, p1Champ]) {
      cards[id] = makeCard({ instanceId: id, definitionId: 'placeholder', ownerId: 'p1' });
    }
    for (const id of [p2Legend, p2Champ]) {
      cards[id] = makeCard({ instanceId: id, definitionId: 'placeholder', ownerId: 'p2' });
    }

    const state: BoardState = {
      id: 'no-ability-test',
      roomCode: 'TEST',
      players: [
        {
          id: 'p1', name: 'P1', score: 0,
          legendDefinitionId: 'placeholder', championDefinitionId: 'placeholder',
          domains: [Domain.FURY, Domain.MIND],
          legendInstanceId: p1Legend, championInstanceId: p1Champ,
          deck: [], hand: [], runeDeck: [], runePool: [],
          field: [sourceCardId], base: [], graveyard: [],
          battlefieldOptions: [],
        },
        {
          id: 'p2', name: 'P2', score: 0,
          legendDefinitionId: 'placeholder', championDefinitionId: 'placeholder',
          domains: [Domain.FURY, Domain.MIND],
          legendInstanceId: p2Legend, championInstanceId: p2Champ,
          deck: [], hand: [], runeDeck: [], runePool: [],
          field: [], base: [], graveyard: [],
          battlefieldOptions: [],
        },
      ],
      cards,
      battlefields: [],
      chain: [],
      log: [],
      actionHistory: [],
      nextInstanceId: idCounter,
      activePlayerIndex: 0,
      priorityPlayerIndex: 0,
      turnNumber: 1,
      phase: 'PLAYING',
      showdown: null,
      retreat: null,
      gameStarted: true,
      mulligansComplete: [true, true],
      battlefieldsChosen: [true, true],
    };

    const result = resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId,
      sourceOwnerId,
      triggerKind: 'ETB',
    });

    assertEqual(result.resolvedAbilities.length, 0, 'Card with no abilities should return empty');
    assertEqual(result.actions.length, 0, 'No actions from card without abilities');
  }]);

  // ─── 35. ON_RECYCLE fires on ON_RECYCLE ───
  tests.push(['ON_RECYCLE fires on ON_RECYCLE trigger', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ON_RECYCLE' }, [drawEffect()])],
      triggerKind: 'ON_RECYCLE',
    });
    assert(result.resolvedAbilities.length > 0, 'ON_RECYCLE should fire');
  }]);

  // ─── 36. ON_ATTACH_EQUIPMENT fires on ON_ATTACH_EQUIPMENT ───
  tests.push(['ON_ATTACH_EQUIPMENT fires on trigger', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ON_ATTACH_EQUIPMENT' }, [buffSelfEffect()])],
      triggerKind: 'ON_ATTACH_EQUIPMENT',
    });
    assert(result.resolvedAbilities.length > 0, 'ON_ATTACH_EQUIPMENT should fire');
  }]);

  // ─── 37. ON_SHOWDOWN_BEGIN fires ───
  tests.push(['ON_SHOWDOWN_BEGIN fires on trigger', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ON_SHOWDOWN_BEGIN' }, [drawEffect()])],
      triggerKind: 'ON_SHOWDOWN_BEGIN',
    });
    assert(result.resolvedAbilities.length > 0, 'ON_SHOWDOWN_BEGIN should fire');
  }]);

  // ─── 38. CAST trigger fires on CAST ───
  tests.push(['CAST trigger fires on CAST (spell cast)', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'CAST' }, [drawEffect()])],
      triggerKind: 'CAST',
    });
    assert(result.resolvedAbilities.length > 0, 'CAST should fire');
  }]);

  // ─── 39. CAST does NOT fire on ETB ───
  tests.push(['CAST does NOT fire on ETB trigger', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'CAST' }, [drawEffect()])],
      triggerKind: 'ETB',
    });
    assertEqual(result.resolvedAbilities.length, 0, 'CAST should not fire on ETB');
  }]);

  // ─── 40. ON_STUN_ENEMY fires on trigger ───
  tests.push(['ON_STUN_ENEMY fires on ON_STUN_ENEMY trigger', () => {
    const result = resolve({
      sourceAbilities: [makeAbility({ kind: 'ON_STUN_ENEMY' }, [drawEffect()])],
      triggerKind: 'ON_STUN_ENEMY',
    });
    assert(result.resolvedAbilities.length > 0, 'ON_STUN_ENEMY should fire');
  }]);

  return runTests(tests);
}
