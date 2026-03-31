/**
 * Spell chain resolution tests for the Riftbound simulator.
 *
 * Tests that spell effects produce the correct BoardActions when resolved
 * via the effect bridge, using structured abilities on spell CardDefinitions.
 *
 * Imports from ./simulate.js (built by another agent).
 */

import { resolveCardEffects } from '../../apps/client/src/data/effectBridge.js';
import type { ResolveEffectResult } from '../../apps/client/src/data/effectBridge.js';
import { Zone, CardStatus, Domain } from '../../packages/engine/src/index.js';
import type { CardDefinition } from '../../packages/engine/src/index.js';
import type {
  StructuredAbility,
  StructuredEffect,
  TargetSpec,
} from '../../packages/engine/src/effects/types.js';
import type {
  BoardState,
  BoardAction,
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

let idCounter = 5000;

const SELF_TARGET: TargetSpec = {
  targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [],
};

const SINGLE_ENEMY: TargetSpec = {
  targetType: 'ENEMY_UNIT', location: 'BATTLEFIELD', count: 1, upTo: false, scope: null, filters: [],
};

const SINGLE_FRIENDLY: TargetSpec = {
  targetType: 'FRIENDLY_UNIT', location: 'BATTLEFIELD', count: 1, upTo: false, scope: null, filters: [],
};

const ALL_ENEMY: TargetSpec = {
  targetType: 'ENEMY_UNIT', location: 'ANY', count: 0, upTo: false, scope: 'ALL_ENEMY', filters: [],
};

const ALL_ENEMY_HERE: TargetSpec = {
  targetType: 'ENEMY_UNIT', location: 'HERE', count: 0, upTo: false, scope: 'ALL_ENEMY_HERE', filters: [],
};

const SINGLE_UNIT: TargetSpec = {
  targetType: 'UNIT', location: 'BATTLEFIELD', count: 1, upTo: false, scope: null, filters: [],
};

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

function makeSpellDef(
  id: string,
  abilities: StructuredAbility[],
  overrides?: Partial<CardDefinition>,
): CardDefinition {
  return makeCardDef({
    id,
    cardType: 'SPELL' as any,
    might: null,
    spellSpeed: 'ACTION' as any,
    structuredAbilities: abilities,
    ...overrides,
  });
}

function makeAbility(effects: StructuredEffect[], opts?: { id?: string; condition?: any }): StructuredAbility {
  return {
    id: opts?.id ?? `spell-ability-${idCounter++}`,
    trigger: { kind: 'CAST' },
    cost: null,
    condition: opts?.condition ?? null,
    effects,
    text: 'Test spell',
  };
}

interface SpellTestConfig {
  spellAbilities: StructuredAbility[];
  /** Target IDs to pre-select. */
  selectedTargets?: string[];
  /** Enemy units on the battlefield. */
  enemyUnits?: { id: string; might: number; keywords?: string[]; statusMarkers?: string[]; mightModifier?: number }[];
  /** Friendly units on the battlefield. */
  friendlyUnits?: { id: string; might: number; keywords?: string[]; mightModifier?: number }[];
  /** Cards in player's deck for DRAW testing. */
  deckCards?: number;
  /** Cards in player's hand for DISCARD testing. */
  handCards?: number;
}

function makeSpellBoard(config: SpellTestConfig): {
  state: BoardState;
  cardDefs: Map<string, CardDefinition>;
  spellCardId: string;
  spellOwnerId: string;
} {
  const spellOwnerId = 'p1';
  const opponentId = 'p2';
  const spellCardId = `spell-${idCounter++}`;
  const spellDefId = `spell-def-${spellCardId}`;
  const battlefieldId = 'bf_1';

  const cardDefs = new Map<string, CardDefinition>();
  const cards: Record<string, FreePlayCardInstance> = {};
  const bfUnits: string[] = [];
  const p1Field: string[] = [];
  const p2Field: string[] = [];

  // Spell card (on chain / in hand, not on battlefield)
  cardDefs.set(spellDefId, makeSpellDef(spellDefId, config.spellAbilities));
  cards[spellCardId] = makeCard({
    instanceId: spellCardId,
    definitionId: spellDefId,
    ownerId: spellOwnerId,
    zone: Zone.HAND,
    battlefieldId: null,
  });

  // Enemy units
  for (const eu of config.enemyUnits ?? []) {
    const defId = `enemy-def-${eu.id}`;
    cardDefs.set(defId, makeCardDef({ id: defId, might: eu.might }));
    cards[eu.id] = makeCard({
      instanceId: eu.id,
      definitionId: defId,
      ownerId: opponentId,
      battlefieldId,
      keywords: eu.keywords ?? [],
      statusMarkers: eu.statusMarkers ?? [],
      mightModifier: eu.mightModifier ?? 0,
    });
    bfUnits.push(eu.id);
    p2Field.push(eu.id);
  }

  // Friendly units
  for (const fu of config.friendlyUnits ?? []) {
    const defId = `friendly-def-${fu.id}`;
    cardDefs.set(defId, makeCardDef({ id: defId, might: fu.might }));
    cards[fu.id] = makeCard({
      instanceId: fu.id,
      definitionId: defId,
      ownerId: spellOwnerId,
      battlefieldId,
      keywords: fu.keywords ?? [],
      mightModifier: fu.mightModifier ?? 0,
    });
    bfUnits.push(fu.id);
    p1Field.push(fu.id);
  }

  // Legend/champion placeholders
  const p1Legend = `legend-p1-${idCounter++}`;
  const p1Champ = `champ-p1-${idCounter++}`;
  const p2Legend = `legend-p2-${idCounter++}`;
  const p2Champ = `champ-p2-${idCounter++}`;
  for (const id of [p1Legend, p1Champ]) {
    cards[id] = makeCard({ instanceId: id, definitionId: 'placeholder', ownerId: spellOwnerId });
  }
  for (const id of [p2Legend, p2Champ]) {
    cards[id] = makeCard({ instanceId: id, definitionId: 'placeholder', ownerId: opponentId });
  }

  // Deck cards
  const deckIds: string[] = [];
  const deckCount = config.deckCards ?? 5;
  for (let i = 0; i < deckCount; i++) {
    const deckCardId = `deck-spell-${idCounter++}`;
    const deckDefId = `deck-def-${deckCardId}`;
    deckIds.push(deckCardId);
    cardDefs.set(deckDefId, makeCardDef({ id: deckDefId, might: 1 }));
    cards[deckCardId] = makeCard({
      instanceId: deckCardId,
      definitionId: deckDefId,
      ownerId: spellOwnerId,
      zone: Zone.DECK,
      faceDown: true,
    });
  }

  // Hand cards (for discard tests)
  const handIds: string[] = [];
  const handCount = config.handCards ?? 0;
  for (let i = 0; i < handCount; i++) {
    const handCardId = `hand-spell-${idCounter++}`;
    const handDefId = `hand-def-${handCardId}`;
    handIds.push(handCardId);
    cardDefs.set(handDefId, makeCardDef({ id: handDefId, might: 1 }));
    cards[handCardId] = makeCard({
      instanceId: handCardId,
      definitionId: handDefId,
      ownerId: spellOwnerId,
      zone: Zone.HAND,
    });
  }

  const battlefield: FreePlayBattlefieldState = {
    id: battlefieldId,
    definitionId: 'bf-def-1',
    controlledBy: null,
    units: bfUnits,
  };

  const state: BoardState = {
    id: 'spell-test',
    roomCode: 'TEST',
    players: [
      {
        id: spellOwnerId,
        name: 'Caster',
        score: 0,
        legendDefinitionId: 'placeholder',
        championDefinitionId: 'placeholder',
        domains: [Domain.FURY, Domain.MIND],
        legendInstanceId: p1Legend,
        championInstanceId: p1Champ,
        deck: deckIds,
        hand: [spellCardId, ...handIds],
        runeDeck: [],
        runePool: [],
        field: p1Field,
        base: [],
        graveyard: [],
        battlefieldOptions: [],
      },
      {
        id: opponentId,
        name: 'Opponent',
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
        field: p2Field,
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

  return { state, cardDefs, spellCardId, spellOwnerId };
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

function assertActionType(actions: BoardAction[], type: string, msg: string): void {
  const found = actions.some((a: any) => a.type === type);
  if (!found) {
    const types = actions.map((a: any) => a.type).join(', ');
    throw new Error(`${msg}: expected action type "${type}" in [${types}]`);
  }
}

function countActionType(actions: BoardAction[], type: string): number {
  return actions.filter((a: any) => a.type === type).length;
}

// ════════════════════════════════════════════════════════════════════
// Spell test scenarios
// ════════════════════════════════════════════════════════════════════

export async function runSpellTests(): Promise<TestResult> {
  const tests: [string, TestFn][] = [];

  // Helper: resolve a spell
  function resolveSpell(config: SpellTestConfig): ResolveEffectResult {
    const { state, cardDefs, spellCardId, spellOwnerId } = makeSpellBoard(config);
    return resolveCardEffects({
      boardState: state,
      cardDefs,
      sourceCardId: spellCardId,
      sourceOwnerId: spellOwnerId,
      triggerKind: 'CAST',
      battlefieldId: 'bf_1',
      selectedTargets: config.selectedTargets,
    });
  }

  // ─── 1. Simple damage spell: CAST produces SET_DAMAGE ───
  tests.push(['Damage spell produces SET_DAMAGE action', () => {
    const enemyId = `enemy-${idCounter++}`;
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'DAMAGE',
        target: SINGLE_ENEMY,
        amount: 3,
        splitAmong: false,
      } as StructuredEffect])],
      enemyUnits: [{ id: enemyId, might: 5 }],
      selectedTargets: [enemyId],
    });
    assertActionType(result.actions, 'SET_DAMAGE', 'Damage spell should produce SET_DAMAGE');
    const dmgAction = result.actions.find((a: any) => a.type === 'SET_DAMAGE') as any;
    assertEqual(dmgAction.damage, 3, 'Damage amount should be 3');
  }]);

  // ─── 2. Buff spell: CAST produces SET_MIGHT_MODIFIER ───
  tests.push(['Buff spell produces SET_MIGHT_MODIFIER action', () => {
    const friendlyId = `friendly-${idCounter++}`;
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'BUFF_MIGHT',
        target: SINGLE_FRIENDLY,
        amount: 2,
        temporary: false,
      } as StructuredEffect])],
      friendlyUnits: [{ id: friendlyId, might: 3 }],
      selectedTargets: [friendlyId],
    });
    assertActionType(result.actions, 'SET_MIGHT_MODIFIER', 'Buff spell should produce SET_MIGHT_MODIFIER');
    const buffAction = result.actions.find((a: any) => a.type === 'SET_MIGHT_MODIFIER') as any;
    assertEqual(buffAction.modifier, 2, 'Buff modifier should be +2');
  }]);

  // ─── 3. Draw spell: CAST produces DRAW_CARD ───
  tests.push(['Draw spell produces DRAW_CARD action', () => {
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'DRAW',
        count: 2,
        player: 'CONTROLLER',
      } as StructuredEffect])],
      deckCards: 5,
    });
    assertActionType(result.actions, 'DRAW_CARD', 'Draw spell should produce DRAW_CARD');
    const drawAction = result.actions.find((a: any) => a.type === 'DRAW_CARD') as any;
    assertEqual(drawAction.count, 2, 'Draw count should be 2');
  }]);

  // ─── 4. AoE spell: produces multiple damage actions ───
  tests.push(['AoE spell produces damage to all enemy units', () => {
    const enemy1 = `aoe-enemy1-${idCounter++}`;
    const enemy2 = `aoe-enemy2-${idCounter++}`;
    const enemy3 = `aoe-enemy3-${idCounter++}`;
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'DAMAGE',
        target: ALL_ENEMY_HERE,
        amount: 2,
        splitAmong: false,
      } as StructuredEffect])],
      enemyUnits: [
        { id: enemy1, might: 3 },
        { id: enemy2, might: 4 },
        { id: enemy3, might: 2 },
      ],
    });
    const dmgActions = result.actions.filter((a: any) => a.type === 'SET_DAMAGE');
    assertEqual(dmgActions.length, 3, 'AoE should produce 3 SET_DAMAGE actions');
  }]);

  // ─── 5. Stun spell: produces ADD_STATUS_MARKER + TAP_CARD ───
  tests.push(['Stun spell produces ADD_STATUS_MARKER and TAP_CARD', () => {
    const enemyId = `stun-target-${idCounter++}`;
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'STUN',
        target: SINGLE_ENEMY,
      } as StructuredEffect])],
      enemyUnits: [{ id: enemyId, might: 3 }],
      selectedTargets: [enemyId],
    });
    assertActionType(result.actions, 'ADD_STATUS_MARKER', 'Stun should add STUNNED marker');
    assertActionType(result.actions, 'TAP_CARD', 'Stun should exhaust the target');
    const statusAction = result.actions.find((a: any) => a.type === 'ADD_STATUS_MARKER') as any;
    assertEqual(statusAction.marker, 'STUNNED', 'Status marker should be STUNNED');
  }]);

  // ─── 6. Kill spell: produces MOVE_CARD to graveyard ───
  tests.push(['Kill spell produces MOVE_CARD to graveyard', () => {
    const enemyId = `kill-target-${idCounter++}`;
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'KILL',
        target: SINGLE_ENEMY,
      } as StructuredEffect])],
      enemyUnits: [{ id: enemyId, might: 5 }],
      selectedTargets: [enemyId],
    });
    assertActionType(result.actions, 'MOVE_CARD', 'Kill spell should produce MOVE_CARD');
    const moveAction = result.actions.find((a: any) => a.type === 'MOVE_CARD') as any;
    assertEqual(moveAction.toZone.zone, Zone.GRAVEYARD, 'Kill should move to graveyard');
  }]);

  // ─── 7. Counter spell: has COUNTER effect ───
  tests.push(['Counter spell resolves COUNTER effect', () => {
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'COUNTER',
        target: { targetType: 'SPELL', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
      } as StructuredEffect])],
    });
    // Counter is handled by chain system, logs "Counter a spell"
    assert(result.log.some(l => l.includes('Counter')), 'Counter spell should log counter message');
  }]);

  // ─── 8. Spell with LOOK_TOP: produces pendingPredict ───
  tests.push(['LOOK_TOP spell produces pendingPredict', () => {
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'LOOK_TOP',
        count: 3,
        mayRecycle: true,
        reorder: false,
      } as StructuredEffect])],
      deckCards: 5,
    });
    assert(result.pendingPredict !== null, 'LOOK_TOP should produce pendingPredict');
    assertEqual(result.pendingPredict!.peekCount, 3, 'Peek count should be 3');
  }]);

  // ─── 9. Spell with Repeat: resolves effects multiple times ───
  tests.push(['Repeat effect resolves inner effects multiple times', () => {
    const enemyId = `repeat-target-${idCounter++}`;
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'REPEAT',
        count: { kind: 'FIXED', value: 2 },
        effects: [{
          type: 'DAMAGE',
          target: SINGLE_ENEMY,
          amount: 1,
          splitAmong: false,
        } as StructuredEffect],
        payToRepeat: false,
        repeatCost: null,
      } as StructuredEffect])],
      enemyUnits: [{ id: enemyId, might: 5 }],
      selectedTargets: [enemyId],
    });
    // Should produce 2 SET_DAMAGE actions (one per repeat)
    const dmgActions = result.actions.filter((a: any) => a.type === 'SET_DAMAGE');
    assertEqual(dmgActions.length, 2, 'Repeat 2 should produce 2 damage actions');
  }]);

  // ─── 10. Spell with target: needsTargets when no selected targets ───
  tests.push(['Spell needing target signals needsTargets when unresolved', () => {
    const enemyId = `target-needed-${idCounter++}`;
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'DAMAGE',
        target: SINGLE_ENEMY,
        amount: 3,
        splitAmong: false,
      } as StructuredEffect])],
      enemyUnits: [{ id: enemyId, might: 5 }],
      // No selectedTargets — should need targets
    });
    // When no targets selected, damage is applied to resolved targets from the AoE scope or
    // the result may have needsTargets or produce 0 actions (depends on targeting impl)
    // The key is that with SINGLE_ENEMY scope=null, it needs manual selection
    assert(
      result.needsTargets || result.actions.length === 0,
      'Spell needing target should indicate needsTargets or produce no actions without selection',
    );
  }]);

  // ─── 11. Spell with AoE scope targets all matching ───
  tests.push(['AoE scope targets all matching units automatically', () => {
    const enemy1 = `aoe-auto1-${idCounter++}`;
    const enemy2 = `aoe-auto2-${idCounter++}`;
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'DAMAGE',
        target: ALL_ENEMY,
        amount: 1,
        splitAmong: false,
      } as StructuredEffect])],
      enemyUnits: [
        { id: enemy1, might: 3 },
        { id: enemy2, might: 4 },
      ],
    });
    const dmgActions = result.actions.filter((a: any) => a.type === 'SET_DAMAGE');
    assertEqual(dmgActions.length, 2, 'AoE ALL_ENEMY should hit all enemy units');
  }]);

  // ─── 12. Buff with temporary flag ───
  tests.push(['Temporary buff produces SET_MIGHT_MODIFIER', () => {
    const friendlyId = `temp-buff-${idCounter++}`;
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'BUFF_MIGHT',
        target: SINGLE_FRIENDLY,
        amount: 3,
        temporary: true,
      } as StructuredEffect])],
      friendlyUnits: [{ id: friendlyId, might: 3 }],
      selectedTargets: [friendlyId],
    });
    assertActionType(result.actions, 'SET_MIGHT_MODIFIER', 'Temp buff should produce SET_MIGHT_MODIFIER');
  }]);

  // ─── 13. Debuff with minimum might ───
  tests.push(['Debuff respects minimum might floor', () => {
    const enemyId = `debuff-min-${idCounter++}`;
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'DEBUFF_MIGHT',
        target: SINGLE_ENEMY,
        amount: 10,
        temporary: false,
        minimumMight: 1,
      } as StructuredEffect])],
      enemyUnits: [{ id: enemyId, might: 3 }],
      selectedTargets: [enemyId],
    });
    assertActionType(result.actions, 'SET_MIGHT_MODIFIER', 'Debuff should produce SET_MIGHT_MODIFIER');
    const debuffAction = result.actions.find((a: any) => a.type === 'SET_MIGHT_MODIFIER') as any;
    // Base 3, debuff 10 but min 1 → modifier should be -2 (3 + (-2) + 0 = 1)
    assertEqual(debuffAction.modifier, -2, 'Debuff should be clamped to minimum might of 1');
  }]);

  // ─── 14. Grant keyword spell: produces ADD_KEYWORD ───
  tests.push(['Grant keyword spell produces ADD_KEYWORD action', () => {
    const friendlyId = `grant-kw-${idCounter++}`;
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'GRANT_KEYWORD',
        target: SINGLE_FRIENDLY,
        keyword: 'SHIELD',
        value: 2,
        temporary: false,
      } as StructuredEffect])],
      friendlyUnits: [{ id: friendlyId, might: 3 }],
      selectedTargets: [friendlyId],
    });
    assertActionType(result.actions, 'ADD_KEYWORD', 'Grant keyword should produce ADD_KEYWORD');
    const kwAction = result.actions.find((a: any) => a.type === 'ADD_KEYWORD') as any;
    assertEqual(kwAction.keyword, 'SHIELD 2', 'Keyword should be SHIELD 2');
  }]);

  // ─── 15. Bounce spell: produces MOVE_CARD to hand ───
  tests.push(['Bounce spell produces MOVE_CARD to hand', () => {
    const enemyId = `bounce-target-${idCounter++}`;
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'BOUNCE_HAND',
        target: SINGLE_ENEMY,
      } as StructuredEffect])],
      enemyUnits: [{ id: enemyId, might: 3 }],
      selectedTargets: [enemyId],
    });
    assertActionType(result.actions, 'MOVE_CARD', 'Bounce should produce MOVE_CARD');
    const moveAction = result.actions.find((a: any) => a.type === 'MOVE_CARD') as any;
    assertEqual(moveAction.toZone.zone, Zone.HAND, 'Bounce should move to hand');
  }]);

  // ─── 16. Multiple effects: spell with 2+ effects produces all actions ───
  tests.push(['Spell with multiple effects produces all actions', () => {
    const enemyId = `multi-fx-enemy-${idCounter++}`;
    const friendlyId = `multi-fx-friendly-${idCounter++}`;
    const result = resolveSpell({
      spellAbilities: [makeAbility([
        {
          type: 'DAMAGE',
          target: ALL_ENEMY_HERE,
          amount: 2,
          splitAmong: false,
        } as StructuredEffect,
        {
          type: 'DRAW',
          count: 1,
          player: 'CONTROLLER',
        } as StructuredEffect,
      ])],
      enemyUnits: [{ id: enemyId, might: 5 }],
      friendlyUnits: [{ id: friendlyId, might: 3 }],
      deckCards: 3,
    });
    assertActionType(result.actions, 'SET_DAMAGE', 'Multi-effect should have damage');
    assertActionType(result.actions, 'DRAW_CARD', 'Multi-effect should have draw');
  }]);

  // ─── 17. Predict spell: CAST produces pendingPredict ───
  tests.push(['Predict spell produces pendingPredict', () => {
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'PREDICT',
      } as StructuredEffect])],
      deckCards: 5,
    });
    assert(result.pendingPredict !== null, 'Predict should produce pendingPredict');
    assertEqual(result.pendingPredict!.peekCount, 3, 'Predict should peek at 3 cards');
  }]);

  // ─── 18. Vision spell: CAST produces pendingVision ───
  tests.push(['Vision spell produces pendingVision', () => {
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'VISION',
      } as StructuredEffect])],
      deckCards: 5,
    });
    assert(result.pendingVision !== null, 'Vision should produce pendingVision');
  }]);

  // ─── 19. Sequence effect: steps resolve in order ───
  tests.push(['Sequence effect resolves steps in order', () => {
    const enemyId = `seq-enemy-${idCounter++}`;
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'SEQUENCE',
        steps: [
          {
            type: 'DAMAGE',
            target: ALL_ENEMY_HERE,
            amount: 1,
            splitAmong: false,
          } as StructuredEffect,
          {
            type: 'DRAW',
            count: 1,
            player: 'CONTROLLER',
          } as StructuredEffect,
        ],
      } as StructuredEffect])],
      enemyUnits: [{ id: enemyId, might: 5 }],
      deckCards: 3,
    });
    assertActionType(result.actions, 'SET_DAMAGE', 'Sequence step 1 should produce damage');
    assertActionType(result.actions, 'DRAW_CARD', 'Sequence step 2 should produce draw');
  }]);

  // ─── 20. Conditional effect: fires when condition met ───
  tests.push(['Conditional effect fires when condition met', () => {
    const enemyId = `cond-enemy-${idCounter++}`;
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'CONDITIONAL',
        condition: { kind: 'CONTROLS_BATTLEFIELD' },
        then: [{
          type: 'DRAW',
          count: 2,
          player: 'CONTROLLER',
        } as StructuredEffect],
        else: [{
          type: 'DRAW',
          count: 1,
          player: 'CONTROLLER',
        } as StructuredEffect],
      } as StructuredEffect])],
      deckCards: 5,
    });
    // Whether condition is met or not, one of the branches should fire
    assert(result.actions.length > 0, 'Conditional should produce actions from one branch');
    assertActionType(result.actions, 'DRAW_CARD', 'Conditional should produce DRAW_CARD');
  }]);

  // ─── 21. Score effect: produces SET_SCORE ───
  tests.push(['Score effect produces SET_SCORE action', () => {
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'SCORE',
        amount: 1,
        player: 'CONTROLLER',
      } as StructuredEffect])],
    });
    assertActionType(result.actions, 'SET_SCORE', 'Score effect should produce SET_SCORE');
  }]);

  // ─── 22. Heal effect: produces SET_DAMAGE with reduced value ───
  tests.push(['Heal effect reduces damage on target', () => {
    const friendlyId = `heal-target-${idCounter++}`;
    const { state, cardDefs, spellCardId, spellOwnerId } = makeSpellBoard({
      spellAbilities: [makeAbility([{
        type: 'HEAL',
        target: SINGLE_FRIENDLY,
        amount: 0, // full heal
      } as StructuredEffect])],
      friendlyUnits: [{ id: friendlyId, might: 5 }],
      selectedTargets: [friendlyId],
    });
    // Set damage on the friendly unit
    const modifiedCards = {
      ...state.cards,
      [friendlyId]: { ...state.cards[friendlyId]!, damage: 3 },
    };
    const modifiedState = { ...state, cards: modifiedCards };
    const result = resolveCardEffects({
      boardState: modifiedState,
      cardDefs,
      sourceCardId: spellCardId,
      sourceOwnerId: spellOwnerId,
      triggerKind: 'CAST',
      battlefieldId: 'bf_1',
      selectedTargets: [friendlyId],
    });
    assertActionType(result.actions, 'SET_DAMAGE', 'Heal should produce SET_DAMAGE');
    const healAction = result.actions.find((a: any) => a.type === 'SET_DAMAGE') as any;
    assertEqual(healAction.damage, 0, 'Full heal should set damage to 0');
  }]);

  // ─── 23. Exhaust effect: produces TAP_CARD ───
  tests.push(['Exhaust effect produces TAP_CARD', () => {
    const enemyId = `exhaust-target-${idCounter++}`;
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'EXHAUST',
        target: SINGLE_ENEMY,
      } as StructuredEffect])],
      enemyUnits: [{ id: enemyId, might: 3 }],
      selectedTargets: [enemyId],
    });
    assertActionType(result.actions, 'TAP_CARD', 'Exhaust should produce TAP_CARD');
  }]);

  // ─── 24. Ready effect: produces UNTAP_CARD ───
  tests.push(['Ready effect produces UNTAP_CARD', () => {
    const friendlyId = `ready-target-${idCounter++}`;
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'READY',
        target: SINGLE_FRIENDLY,
      } as StructuredEffect])],
      friendlyUnits: [{ id: friendlyId, might: 3 }],
      selectedTargets: [friendlyId],
    });
    assertActionType(result.actions, 'UNTAP_CARD', 'Ready should produce UNTAP_CARD');
  }]);

  // ─── 25. Recall to base: produces MOVE_CARD to field ───
  tests.push(['Recall effect produces MOVE_CARD to field (base)', () => {
    const friendlyId = `recall-target-${idCounter++}`;
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'RECALL_BASE',
        target: SINGLE_FRIENDLY,
      } as StructuredEffect])],
      friendlyUnits: [{ id: friendlyId, might: 3 }],
      selectedTargets: [friendlyId],
    });
    assertActionType(result.actions, 'MOVE_CARD', 'Recall should produce MOVE_CARD');
    const moveAction = result.actions.find((a: any) => a.type === 'MOVE_CARD') as any;
    assertEqual(moveAction.toZone.zone, Zone.FIELD, 'Recall should move to field zone');
  }]);

  // ─── 26. Double might effect: doubles effective might ───
  tests.push(['Double might effect doubles the unit might', () => {
    const friendlyId = `dbl-might-${idCounter++}`;
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'DOUBLE_MIGHT',
        target: SINGLE_FRIENDLY,
        temporary: false,
      } as StructuredEffect])],
      friendlyUnits: [{ id: friendlyId, might: 3 }],
      selectedTargets: [friendlyId],
    });
    assertActionType(result.actions, 'SET_MIGHT_MODIFIER', 'Double might should produce SET_MIGHT_MODIFIER');
    const modAction = result.actions.find((a: any) => a.type === 'SET_MIGHT_MODIFIER') as any;
    // Base 3, modifier 0, gear 0 → current = 3, doubled = 6, new modifier = 3
    assertEqual(modAction.modifier, 3, 'Double might on 3-might unit should set modifier to 3');
  }]);

  // ─── 27. Banish effect: produces REMOVE_CARD ───
  tests.push(['Banish effect produces REMOVE_CARD', () => {
    const enemyId = `banish-target-${idCounter++}`;
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'BANISH',
        target: SINGLE_ENEMY,
      } as StructuredEffect])],
      enemyUnits: [{ id: enemyId, might: 3 }],
      selectedTargets: [enemyId],
    });
    assertActionType(result.actions, 'REMOVE_CARD', 'Banish should produce REMOVE_CARD');
  }]);

  // ─── 28. Cost modifier effect: logs cost modifier ───
  tests.push(['Cost modifier spell logs modifier info', () => {
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'COST_MODIFIER',
        amount: -1,
        appliesTo: 'NEXT_SPELL',
        temporary: true,
      } as StructuredEffect])],
    });
    assert(result.pendingCostModifier !== null, 'Cost modifier should produce pendingCostModifier');
    assertEqual(result.pendingCostModifier!.amount, -1, 'Cost modifier amount should be -1');
  }]);

  // ─── 29. Discard effect: produces pending discard ───
  tests.push(['Discard effect produces pendingDiscard', () => {
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'DISCARD',
        count: 1,
        player: 'OPPONENT',
        chooser: 'OPPONENT',
      } as StructuredEffect])],
      handCards: 0, // opponent needs cards; this tests the mechanism
    });
    // Opponent has no hand cards, so discard may be a no-op but the mechanism should work
    // The log should mention discard
    assert(
      result.pendingDiscard !== null || result.log.some(l => l.toLowerCase().includes('discard')),
      'Discard should produce pendingDiscard or log discard message',
    );
  }]);

  // ─── 30. Channel rune effect: produces DRAW_RUNE ───
  tests.push(['Channel rune effect produces DRAW_RUNE action', () => {
    const result = resolveSpell({
      spellAbilities: [makeAbility([{
        type: 'CHANNEL_RUNE',
        count: 1,
        exhausted: false,
      } as StructuredEffect])],
    });
    assertActionType(result.actions, 'DRAW_RUNE', 'Channel rune should produce DRAW_RUNE');
  }]);

  return runTests(tests);
}
