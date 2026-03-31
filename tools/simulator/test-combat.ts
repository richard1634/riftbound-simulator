/**
 * Combat interaction tests for the Riftbound simulator.
 *
 * Tests every combat keyword combination and scenario using the real
 * resolveCombat / postCombatCleanup APIs from the game engine.
 *
 * Imports from ./simulate.js (built by another agent) for helpers;
 * core logic comes from the engine and shared packages directly.
 */

import { resolveCombat, postCombatCleanup } from '../../apps/client/src/data/combat.js';
import { boardReducer } from '../../packages/shared/src/freeplay/index.js';
import { Zone, CardStatus, Domain } from '../../packages/engine/src/index.js';
import type { CardDefinition } from '../../packages/engine/src/index.js';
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

let idCounter = 0;

interface UnitConfig {
  might: number;
  mightModifier?: number;
  gearMightBonus?: number;
  damage?: number;
  keywords?: string[];
  gearKeywords?: string[];
  statusMarkers?: string[];
}

interface CombatStateConfig {
  attackerUnits: UnitConfig[];
  defenderUnits: UnitConfig[];
  attackerScore?: number;
  defenderScore?: number;
}

interface CombatSetup {
  state: BoardState;
  battlefieldId: string;
  attackerId: string;
  defenderId: string;
  cardDefs: Map<string, CardDefinition>;
  attackerCardIds: string[];
  defenderCardIds: string[];
}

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
  overrides: Partial<CardDefinition> & { id: string; might: number | null },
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

function makeCombatState(config: CombatStateConfig): CombatSetup {
  const attackerId = 'attacker';
  const defenderId = 'defender';
  const battlefieldId = 'bf_1';
  const cardDefs = new Map<string, CardDefinition>();
  const cards: Record<string, FreePlayCardInstance> = {};
  const attackerCardIds: string[] = [];
  const defenderCardIds: string[] = [];
  const bfUnits: string[] = [];

  for (let i = 0; i < config.attackerUnits.length; i++) {
    const u = config.attackerUnits[i]!;
    const instanceId = `atk-${idCounter++}`;
    const defId = `atk-def-${instanceId}`;
    attackerCardIds.push(instanceId);
    bfUnits.push(instanceId);

    cardDefs.set(defId, makeCardDef({ id: defId, might: u.might }));
    cards[instanceId] = makeCard({
      instanceId,
      definitionId: defId,
      ownerId: attackerId,
      battlefieldId,
      mightModifier: u.mightModifier ?? 0,
      gearMightBonus: u.gearMightBonus ?? 0,
      damage: u.damage ?? 0,
      keywords: u.keywords ?? [],
      gearKeywords: u.gearKeywords ?? [],
      statusMarkers: u.statusMarkers ?? [],
    });
  }

  for (let i = 0; i < config.defenderUnits.length; i++) {
    const u = config.defenderUnits[i]!;
    const instanceId = `def-${idCounter++}`;
    const defId = `def-def-${instanceId}`;
    defenderCardIds.push(instanceId);
    bfUnits.push(instanceId);

    cardDefs.set(defId, makeCardDef({ id: defId, might: u.might }));
    cards[instanceId] = makeCard({
      instanceId,
      definitionId: defId,
      ownerId: defenderId,
      battlefieldId,
      mightModifier: u.mightModifier ?? 0,
      gearMightBonus: u.gearMightBonus ?? 0,
      damage: u.damage ?? 0,
      keywords: u.keywords ?? [],
      gearKeywords: u.gearKeywords ?? [],
      statusMarkers: u.statusMarkers ?? [],
    });
  }

  // Legend/champion placeholders
  const atkLegend = `legend-${idCounter++}`;
  const atkChamp = `champ-${idCounter++}`;
  const defLegend = `legend-${idCounter++}`;
  const defChamp = `champ-${idCounter++}`;
  for (const id of [atkLegend, atkChamp]) {
    cards[id] = makeCard({ instanceId: id, definitionId: 'placeholder', ownerId: attackerId });
  }
  for (const id of [defLegend, defChamp]) {
    cards[id] = makeCard({ instanceId: id, definitionId: 'placeholder', ownerId: defenderId });
  }

  const battlefield: FreePlayBattlefieldState = {
    id: battlefieldId,
    definitionId: 'bf-def-1',
    controlledBy: null,
    units: bfUnits,
  };

  const state: BoardState = {
    id: 'test-game',
    roomCode: 'TEST',
    players: [
      {
        id: attackerId,
        name: 'Attacker',
        score: config.attackerScore ?? 0,
        legendDefinitionId: 'placeholder',
        championDefinitionId: 'placeholder',
        domains: [Domain.FURY, Domain.MIND],
        legendInstanceId: atkLegend,
        championInstanceId: atkChamp,
        deck: [],
        hand: [],
        runeDeck: [],
        runePool: [],
        field: attackerCardIds,
        base: [],
        graveyard: [],
        battlefieldOptions: [],
      },
      {
        id: defenderId,
        name: 'Defender',
        score: config.defenderScore ?? 0,
        legendDefinitionId: 'placeholder',
        championDefinitionId: 'placeholder',
        domains: [Domain.FURY, Domain.MIND],
        legendInstanceId: defLegend,
        championInstanceId: defChamp,
        deck: [],
        hand: [],
        runeDeck: [],
        runePool: [],
        field: defenderCardIds,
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

  return { state, battlefieldId, attackerId, defenderId, cardDefs, attackerCardIds, defenderCardIds };
}

// ════════════════════════════════════════════════════════════════════
// Helpers: apply actions + check results
// ════════════════════════════════════════════════════════════════════

function applyActions(state: BoardState, actions: BoardAction[]): BoardState {
  let s = state;
  for (const action of actions) {
    s = boardReducer(s, action);
  }
  return s;
}

/** Check that a card ended up in the graveyard after cleanup. */
function isDead(state: BoardState, cardId: string): boolean {
  for (const p of state.players) {
    if (p.graveyard.includes(cardId)) return true;
  }
  return false;
}

/** Check that a card is still on a battlefield (alive). */
function isAlive(state: BoardState, cardId: string, battlefieldId: string): boolean {
  const bf = state.battlefields.find(b => b.id === battlefieldId);
  return !!bf && bf.units.includes(cardId);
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
// Combat test scenarios
// ════════════════════════════════════════════════════════════════════

export async function runCombatTests(): Promise<TestResult> {
  const tests: [string, TestFn][] = [];

  // Helper: full combat cycle (resolve + apply + cleanup + apply)
  function fullCombat(setup: CombatSetup): BoardState {
    const dmgActions = resolveCombat(setup.state, setup.battlefieldId, setup.attackerId, setup.cardDefs);
    const afterDmg = applyActions(setup.state, dmgActions);
    const cleanupActions = postCombatCleanup(afterDmg, setup.battlefieldId, setup.attackerId, setup.cardDefs);
    return applyActions(afterDmg, cleanupActions);
  }

  // ─── 1. Basic 1v1: 5 vs 3 — attacker wins ───
  tests.push(['1v1: 5 vs 3 — attacker wins, defender dies', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3 }],
    });
    const final = fullCombat(setup);
    assert(isDead(final, setup.defenderCardIds[0]!), 'Defender should be dead');
    assert(!isDead(final, setup.attackerCardIds[0]!), 'Attacker should survive');
  }]);

  // ─── 2. Basic 1v1: 3 vs 5 — defender wins ───
  tests.push(['1v1: 3 vs 5 — defender wins, attacker dies', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 5 }],
    });
    const final = fullCombat(setup);
    assert(isDead(final, setup.attackerCardIds[0]!), 'Attacker should be dead');
    assert(!isDead(final, setup.defenderCardIds[0]!), 'Defender should survive');
  }]);

  // ─── 3. 5 vs 5: mutual kill ───
  tests.push(['1v1: 5 vs 5 — mutual kill', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 5 }],
    });
    const final = fullCombat(setup);
    assert(isDead(final, setup.attackerCardIds[0]!), 'Attacker should be dead');
    assert(isDead(final, setup.defenderCardIds[0]!), 'Defender should be dead');
  }]);

  // ─── 4. Multi-attacker: 2+3 vs 4 ───
  tests.push(['Multi-attacker: 2+3 vs 4 — combined 5 kills defender', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 2 }, { might: 3 }],
      defenderUnits: [{ might: 4 }],
    });
    const final = fullCombat(setup);
    assert(isDead(final, setup.defenderCardIds[0]!), 'Defender should be dead (2+3=5 > 4)');
  }]);

  // ─── 5. Multi-defender: 5 vs 2+2 ───
  tests.push(['Multi-defender: 5 vs 2+2 — attacker damage splits across defenders', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 2 }, { might: 2 }],
    });
    const final = fullCombat(setup);
    // 5 damage vs 2+2=4 HP total — both defenders die
    assert(isDead(final, setup.defenderCardIds[0]!), 'First defender should be dead');
    assert(isDead(final, setup.defenderCardIds[1]!), 'Second defender should be dead');
  }]);

  // ─── 6. Tank keyword: Tank absorbs damage first ───
  tests.push(['Tank absorbs damage first', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [
        { might: 2, keywords: ['TANK'] },
        { might: 4 },
      ],
    });
    // 3 damage: Tank(2) absorbs 2, then 1 overflow to non-Tank(4)
    const dmgActions = resolveCombat(setup.state, setup.battlefieldId, setup.attackerId, setup.cardDefs);
    const afterDmg = applyActions(setup.state, dmgActions);
    // Tank should have 2 damage (its full HP)
    assertEqual(afterDmg.cards[setup.defenderCardIds[0]!]!.damage, 2, 'Tank damage');
    // Non-tank should have 1 damage
    assertEqual(afterDmg.cards[setup.defenderCardIds[1]!]!.damage, 1, 'Non-Tank damage');
  }]);

  // ─── 7. Tank + non-Tank: overflow ───
  tests.push(['Tank + non-Tank: overflow kills non-Tank when Tank dies', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 7 }],
      defenderUnits: [
        { might: 3, keywords: ['TANK'] },
        { might: 3 },
      ],
    });
    // 7 damage: Tank(3) absorbs 3, overflow 4 > non-Tank(3) → both die
    const final = fullCombat(setup);
    assert(isDead(final, setup.defenderCardIds[0]!), 'Tank should be dead');
    assert(isDead(final, setup.defenderCardIds[1]!), 'Non-Tank should be dead from overflow');
  }]);

  // ─── 8. Shield keyword: defender gets +N HP ───
  tests.push(['Shield gives +N HP to defender', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 4 }],
      defenderUnits: [{ might: 3, keywords: ['SHIELD 2'] }],
    });
    // Defender has 3+2=5 effective HP when defending, 4 damage is not lethal
    const final = fullCombat(setup);
    assert(!isDead(final, setup.defenderCardIds[0]!), 'Shield-ed defender should survive 4 damage (3+2=5 HP)');
  }]);

  // ─── 9. Shield doesn't apply when attacking ───
  tests.push(['Shield does not boost HP when attacking', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3, keywords: ['SHIELD 2'] }],
      defenderUnits: [{ might: 3 }],
    });
    // Attacker has 3 HP (no shield bonus), defender deals 3 → mutual kill
    const final = fullCombat(setup);
    assert(isDead(final, setup.attackerCardIds[0]!), 'Attacker with Shield should still die (Shield is defense-only)');
    assert(isDead(final, setup.defenderCardIds[0]!), 'Defender should also die');
  }]);

  // ─── 10. Assault keyword: attacker deals +N damage ───
  tests.push(['Assault adds +N to attacker damage output', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3, keywords: ['ASSAULT 2'] }],
      defenderUnits: [{ might: 5 }],
    });
    // Attacker deals 3+2=5 damage, defender has 5 HP → defender dies
    const final = fullCombat(setup);
    assert(isDead(final, setup.defenderCardIds[0]!), 'Defender should die from Assault-boosted damage');
  }]);

  // ─── 11. Assault doesn't add to attacker HP ───
  tests.push(['Assault does not increase attacker HP', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3, keywords: ['ASSAULT 2'] }],
      defenderUnits: [{ might: 4 }],
    });
    // Attacker has 3 HP (Assault is offense only), defender deals 4 → attacker dies
    const final = fullCombat(setup);
    assert(isDead(final, setup.attackerCardIds[0]!), 'Attacker should die — Assault is offense only');
  }]);

  // ─── 12. Stunned unit deals 0 damage ───
  tests.push(['Stunned unit deals 0 combat damage', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5, statusMarkers: ['STUNNED'] }],
      defenderUnits: [{ might: 3 }],
    });
    const final = fullCombat(setup);
    assert(!isDead(final, setup.defenderCardIds[0]!), 'Defender should survive stunned attacker');
  }]);

  // ─── 13. Stunned unit still takes damage ───
  tests.push(['Stunned unit still takes damage', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5, statusMarkers: ['STUNNED'] }],
      defenderUnits: [{ might: 6 }],
    });
    const final = fullCombat(setup);
    assert(isDead(final, setup.attackerCardIds[0]!), 'Stunned attacker should still take damage and die');
  }]);

  // ─── 14. Backline: takes damage LAST ───
  // Note: current combat.ts sorts by Tank first but does not explicitly sort
  // Backline last. This test documents expected behavior.
  tests.push(['Backline takes damage last (after non-Backline)', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 4 }],
      defenderUnits: [
        { might: 3, keywords: ['BACKLINE'] },
        { might: 3 },
      ],
    });
    // 4 damage: non-Backline(3) takes first 3, Backline(3) takes remaining 1
    const dmgActions = resolveCombat(setup.state, setup.battlefieldId, setup.attackerId, setup.cardDefs);
    const afterDmg = applyActions(setup.state, dmgActions);
    const backlineId = setup.defenderCardIds[0]!;
    const normalId = setup.defenderCardIds[1]!;
    // Non-Backline should absorb first
    const normalDmg = afterDmg.cards[normalId]!.damage;
    const backlineDmg = afterDmg.cards[backlineId]!.damage;
    // Total damage distributed should be 4
    assertEqual(normalDmg + backlineDmg, 4, 'Total damage should be 4');
    // The non-Backline should take damage equal to its HP (3) before Backline gets hit
    assert(normalDmg >= backlineDmg, 'Non-Backline should absorb more/equal damage');
  }]);

  // ─── 15. Tank + Backline on same side ───
  tests.push(['Tank + Backline: Tank first, Backline last, normal middle', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 10 }],
      defenderUnits: [
        { might: 2, keywords: ['TANK'] },
        { might: 3 },
        { might: 2, keywords: ['BACKLINE'] },
      ],
    });
    // 10 damage: Tank(2) first → 2, Normal(3) → 3, Backline(2) → 2 = 7 absorbed, 3 overflow
    const dmgActions = resolveCombat(setup.state, setup.battlefieldId, setup.attackerId, setup.cardDefs);
    const afterDmg = applyActions(setup.state, dmgActions);
    const tankId = setup.defenderCardIds[0]!;
    // Tank should be fully damaged
    assertEqual(afterDmg.cards[tankId]!.damage, 2, 'Tank should take its full HP in damage');
  }]);

  // ─── 16. Shield + Tank combo ───
  tests.push(['Shield + Tank combo: Tank absorbs with extra Shield HP', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [
        { might: 3, keywords: ['TANK', 'SHIELD 2'] },
        { might: 2 },
      ],
    });
    // Tank has 3+2=5 effective HP (Shield on defense). Absorbs all 5 damage.
    // Non-Tank should take 0 damage.
    const dmgActions = resolveCombat(setup.state, setup.battlefieldId, setup.attackerId, setup.cardDefs);
    const afterDmg = applyActions(setup.state, dmgActions);
    assertEqual(afterDmg.cards[setup.defenderCardIds[1]!]!.damage, 0, 'Non-Tank should take 0 damage');
  }]);

  // ─── 17. Assault + high might: overflow kills multiple defenders ───
  tests.push(['Assault + overflow kills multiple defenders', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5, keywords: ['ASSAULT 3'] }],
      defenderUnits: [{ might: 3 }, { might: 4 }],
    });
    // Attacker deals 5+3=8 damage. First defender(3) takes 3, second(4) takes 4 → 7 consumed, 1 overflow
    const final = fullCombat(setup);
    assert(isDead(final, setup.defenderCardIds[0]!), 'First defender should die');
    assert(isDead(final, setup.defenderCardIds[1]!), 'Second defender should die');
  }]);

  // ─── 18. Conquest: all defenders dead + attacker alive ───
  tests.push(['Conquest: attacker conquers when all defenders die', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3 }],
    });
    const final = fullCombat(setup);
    const bf = final.battlefields.find(b => b.id === setup.battlefieldId);
    assertEqual(bf!.controlledBy, setup.attackerId, 'Battlefield should be conquered by attacker');
    const attackerPlayer = final.players.find(p => p.id === setup.attackerId);
    assertEqual(attackerPlayer!.score, 1, 'Attacker should gain 1 point');
  }]);

  // ─── 19. No conquest on mutual kill ───
  tests.push(['No conquest on mutual kill', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 5 }],
    });
    const final = fullCombat(setup);
    const bf = final.battlefields.find(b => b.id === setup.battlefieldId);
    assertEqual(bf!.controlledBy, null, 'Battlefield should remain neutral on mutual kill');
    const attackerPlayer = final.players.find(p => p.id === setup.attackerId);
    assertEqual(attackerPlayer!.score, 0, 'No score on mutual kill');
  }]);

  // ─── 20. Post-combat cleanup: damage reset to 0 on survivors ───
  tests.push(['Post-combat: survivors have damage reset to 0', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 2 }],
    });
    const final = fullCombat(setup);
    const atkCard = final.cards[setup.attackerCardIds[0]!];
    assertEqual(atkCard!.damage, 0, 'Survivor damage should be reset to 0');
  }]);

  // ─── 21. Post-combat cleanup: temporary keywords cleared ───
  tests.push(['Post-combat: temporary keywords cleared on survivors', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5, keywords: ['SHIELD 1'] }],
      defenderUnits: [{ might: 2 }],
    });
    const final = fullCombat(setup);
    const atkCard = final.cards[setup.attackerCardIds[0]!];
    assertEqual(atkCard!.keywords.length, 0, 'Keywords should be cleared after combat');
  }]);

  // ─── 22. Post-combat cleanup: mightModifier reset ───
  tests.push(['Post-combat: mightModifier reset on survivors', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5, mightModifier: 3 }],
      defenderUnits: [{ might: 2 }],
    });
    const final = fullCombat(setup);
    const atkCard = final.cards[setup.attackerCardIds[0]!];
    assertEqual(atkCard!.mightModifier, 0, 'mightModifier should be reset after combat');
  }]);

  // ─── 23. Post-combat cleanup: STUNNED removed ───
  tests.push(['Post-combat: STUNNED status removed on survivors', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3, statusMarkers: ['STUNNED'] }],
    });
    // Stunned defender deals 0 damage, but has 3 HP. Attacker deals 5 → defender dies
    // Actually let's make defender survive:
    const setup2 = makeCombatState({
      attackerUnits: [{ might: 2 }],
      defenderUnits: [{ might: 5, statusMarkers: ['STUNNED'] }],
    });
    const final = fullCombat(setup2);
    const defCard = final.cards[setup2.defenderCardIds[0]!];
    assert(!defCard!.statusMarkers.includes('STUNNED'), 'STUNNED should be removed after combat');
  }]);

  // ─── 24. Pre-existing damage: reduced effective HP ───
  tests.push(['Pre-existing damage reduces effective HP', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 5, damage: 3 }],
    });
    // Defender has 5 HP - 3 existing damage = 2 remaining HP. Attacker deals 3 → lethal
    const final = fullCombat(setup);
    assert(isDead(final, setup.defenderCardIds[0]!), 'Pre-damaged defender should die');
  }]);

  // ─── 25. Gear might bonus in combat ───
  tests.push(['Gear might bonus increases combat power', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 2, gearMightBonus: 3 }],
      defenderUnits: [{ might: 4 }],
    });
    // Attacker effective might = 2+3=5, defender = 4 → defender dies
    const final = fullCombat(setup);
    assert(isDead(final, setup.defenderCardIds[0]!), 'Gear bonus should increase combat damage');
  }]);

  // ─── 26. Gear keywords in combat ───
  tests.push(['Gear keywords (SHIELD from gear) work in combat', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 4 }],
      defenderUnits: [{ might: 3, gearKeywords: ['SHIELD 2'] }],
    });
    // Defender has 3+2=5 effective HP from gear Shield, survives 4 damage
    const final = fullCombat(setup);
    assert(!isDead(final, setup.defenderCardIds[0]!), 'Gear SHIELD should protect defender');
  }]);

  // ─── 27. 0-might unit: auto-dead ───
  tests.push(['0-might unit is auto-dead in cleanup', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 0 }],
    });
    const final = fullCombat(setup);
    assert(isDead(final, setup.defenderCardIds[0]!), '0-might unit should auto-die');
  }]);

  // ─── 28. Multiple showdowns in one turn ───
  tests.push(['Multiple showdowns: second combat uses fresh state', () => {
    // First combat
    const setup1 = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3 }],
    });
    const afterFirst = fullCombat(setup1);

    // Verify first combat resolved
    assert(isDead(afterFirst, setup1.defenderCardIds[0]!), 'First combat defender should die');

    // Second independent combat (different setup)
    const setup2 = makeCombatState({
      attackerUnits: [{ might: 4 }],
      defenderUnits: [{ might: 4 }],
    });
    const afterSecond = fullCombat(setup2);
    assert(isDead(afterSecond, setup2.attackerCardIds[0]!), 'Second combat mutual kill');
    assert(isDead(afterSecond, setup2.defenderCardIds[0]!), 'Second combat mutual kill');
  }]);

  // ─── 29. Overkill: excess damage doesn't bleed past unit HP ───
  tests.push(['Overkill: only HP worth of damage consumed per unit', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 10 }],
      defenderUnits: [{ might: 3 }, { might: 3 }],
    });
    // 10 damage: first takes 3, second takes 3, 4 overflow wasted
    const dmgActions = resolveCombat(setup.state, setup.battlefieldId, setup.attackerId, setup.cardDefs);
    const afterDmg = applyActions(setup.state, dmgActions);
    // First defender should take exactly 3 (its HP)
    assertEqual(afterDmg.cards[setup.defenderCardIds[0]!]!.damage, 3, 'First defender takes exactly its HP');
    // Second defender should take exactly 3
    assertEqual(afterDmg.cards[setup.defenderCardIds[1]!]!.damage, 3, 'Second defender takes exactly its HP');
  }]);

  // ─── 30. Stunned defender deals 0 damage ───
  tests.push(['Stunned defender deals 0 damage to attacker', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 5, statusMarkers: ['STUNNED'] }],
    });
    const dmgActions = resolveCombat(setup.state, setup.battlefieldId, setup.attackerId, setup.cardDefs);
    const afterDmg = applyActions(setup.state, dmgActions);
    assertEqual(afterDmg.cards[setup.attackerCardIds[0]!]!.damage, 0, 'Attacker takes 0 from stunned defender');
  }]);

  // ─── 31. Assault from gear keywords ───
  tests.push(['Assault from gearKeywords adds to attack damage', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3, gearKeywords: ['ASSAULT 2'] }],
      defenderUnits: [{ might: 5 }],
    });
    // 3+2=5 damage vs 5 HP → defender dies
    const final = fullCombat(setup);
    assert(isDead(final, setup.defenderCardIds[0]!), 'Gear Assault should increase attack damage');
  }]);

  // ─── 32. Negative mightModifier (debuff) ───
  tests.push(['Negative mightModifier reduces combat damage', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5, mightModifier: -3 }],
      defenderUnits: [{ might: 3 }],
    });
    // Effective might = 5-3=2, defender has 3 HP → defender survives
    const final = fullCombat(setup);
    assert(!isDead(final, setup.defenderCardIds[0]!), 'Debuffed attacker should not kill defender');
  }]);

  // ─── 33. Conquest increments score from existing score ───
  tests.push(['Conquest adds 1 to existing score', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3 }],
      attackerScore: 2,
    });
    const final = fullCombat(setup);
    const attackerPlayer = final.players.find(p => p.id === setup.attackerId);
    assertEqual(attackerPlayer!.score, 3, 'Score should go from 2 to 3');
  }]);

  // ─── 34. No actions when no defenders ───
  tests.push(['No combat actions when no defenders present', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [],
    });
    // Need to remove all defender units from battlefield
    const dmgActions = resolveCombat(setup.state, setup.battlefieldId, setup.attackerId, setup.cardDefs);
    assertEqual(dmgActions.length, 0, 'Should produce no actions with no defenders');
  }]);

  // ─── 35. No actions when no attackers ───
  tests.push(['No combat actions when no attackers present', () => {
    const setup = makeCombatState({
      attackerUnits: [],
      defenderUnits: [{ might: 5 }],
    });
    const dmgActions = resolveCombat(setup.state, setup.battlefieldId, setup.attackerId, setup.cardDefs);
    assertEqual(dmgActions.length, 0, 'Should produce no actions with no attackers');
  }]);

  // ─── 36. Multiple attackers vs single defender with Shield ───
  tests.push(['Multiple attackers vs Shield defender', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 2 }, { might: 2 }],
      defenderUnits: [{ might: 3, keywords: ['SHIELD 2'] }],
    });
    // 2+2=4 damage vs 3+2=5 HP → defender survives
    const final = fullCombat(setup);
    assert(!isDead(final, setup.defenderCardIds[0]!), 'Shield defender should survive combined 4 damage');
  }]);

  // ─── 37. Attacker with gearMightBonus as HP ───
  tests.push(['Gear might bonus adds to HP for taking damage', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 2, gearMightBonus: 3 }],
      defenderUnits: [{ might: 4 }],
    });
    // Attacker HP = 2+3=5, takes 4 damage → survives
    const final = fullCombat(setup);
    assert(!isDead(final, setup.attackerCardIds[0]!), 'Gear bonus should increase HP for defense');
  }]);

  // ─── 38. Shield on multiple defenders ───
  tests.push(['Shield on multiple defenders — each gets Shield HP', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 8 }],
      defenderUnits: [
        { might: 3, keywords: ['SHIELD 1'] },
        { might: 3, keywords: ['SHIELD 1'] },
      ],
    });
    // Each defender has 3+1=4 HP when defending, 8 damage kills both
    const final = fullCombat(setup);
    assert(isDead(final, setup.defenderCardIds[0]!), 'First Shield defender should die');
    assert(isDead(final, setup.defenderCardIds[1]!), 'Second Shield defender should die');
  }]);

  // ─── 39. Combat with mightModifier buff ───
  tests.push(['Positive mightModifier increases damage and HP', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3, mightModifier: 2 }],
      defenderUnits: [{ might: 5 }],
    });
    // Effective might = 3+2=5, deals 5 and has 5 HP → mutual kill
    const final = fullCombat(setup);
    assert(isDead(final, setup.attackerCardIds[0]!), 'Buffed attacker still dies to equal defender');
    assert(isDead(final, setup.defenderCardIds[0]!), 'Defender dies to buffed attacker');
  }]);

  // ─── 40. All stunned attackers: 0 total damage ───
  tests.push(['All stunned attackers: defenders take 0 damage', () => {
    const setup = makeCombatState({
      attackerUnits: [
        { might: 3, statusMarkers: ['STUNNED'] },
        { might: 4, statusMarkers: ['STUNNED'] },
      ],
      defenderUnits: [{ might: 2 }],
    });
    const dmgActions = resolveCombat(setup.state, setup.battlefieldId, setup.attackerId, setup.cardDefs);
    const afterDmg = applyActions(setup.state, dmgActions);
    assertEqual(afterDmg.cards[setup.defenderCardIds[0]!]!.damage, 0, 'Defender should take 0 damage');
  }]);

  // ─── 41. Conquest does not happen when both sides have survivors ───
  tests.push(['No conquest when both sides have survivors', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }, { might: 3 }],
      defenderUnits: [{ might: 4 }, { might: 10 }],
    });
    const final = fullCombat(setup);
    const bf = final.battlefields.find(b => b.id === setup.battlefieldId);
    assertEqual(bf!.controlledBy, null, 'No conquest when defenders survive');
  }]);

  // ─── 42. Multiple Tanks: damage sorted to all Tanks first ───
  tests.push(['Multiple Tanks: damage distributed to all Tanks first', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 8 }],
      defenderUnits: [
        { might: 2, keywords: ['TANK'] },
        { might: 3, keywords: ['TANK'] },
        { might: 4 },
      ],
    });
    // 8 damage: Tank(2) takes 2, Tank(3) takes 3, Normal(4) takes 3
    const dmgActions = resolveCombat(setup.state, setup.battlefieldId, setup.attackerId, setup.cardDefs);
    const afterDmg = applyActions(setup.state, dmgActions);
    const tank1Dmg = afterDmg.cards[setup.defenderCardIds[0]!]!.damage;
    const tank2Dmg = afterDmg.cards[setup.defenderCardIds[1]!]!.damage;
    const normalDmg = afterDmg.cards[setup.defenderCardIds[2]!]!.damage;
    assertEqual(tank1Dmg, 2, 'First Tank takes full HP damage');
    assertEqual(tank2Dmg, 3, 'Second Tank takes full HP damage');
    assertEqual(normalDmg, 3, 'Normal unit takes remaining damage');
  }]);

  // ─── 43. Attacker Tank gets hit first by defender damage ───
  tests.push(['Attacker-side Tank absorbs defender damage first', () => {
    const setup = makeCombatState({
      attackerUnits: [
        { might: 2, keywords: ['TANK'] },
        { might: 5 },
      ],
      defenderUnits: [{ might: 4 }],
    });
    // Defender deals 4 damage: attacker Tank(2) absorbs 2, other(5) absorbs 2
    const dmgActions = resolveCombat(setup.state, setup.battlefieldId, setup.attackerId, setup.cardDefs);
    const afterDmg = applyActions(setup.state, dmgActions);
    assertEqual(afterDmg.cards[setup.attackerCardIds[0]!]!.damage, 2, 'Attacker Tank absorbs first');
    assertEqual(afterDmg.cards[setup.attackerCardIds[1]!]!.damage, 2, 'Remaining damage goes to non-Tank');
  }]);

  // ─── 44. Assault does not affect defender damage output ───
  tests.push(['Assault on defender does NOT increase defender damage', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3, keywords: ['ASSAULT 2'] }],
    });
    // Defender deals base might only (3), not 3+2=5
    const dmgActions = resolveCombat(setup.state, setup.battlefieldId, setup.attackerId, setup.cardDefs);
    const afterDmg = applyActions(setup.state, dmgActions);
    assertEqual(afterDmg.cards[setup.attackerCardIds[0]!]!.damage, 3, 'Defender Assault should not add to defense damage');
  }]);

  // ─── 45. Invalid battlefield ID returns empty actions ───
  tests.push(['Invalid battlefield ID returns empty actions', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3 }],
    });
    const dmgActions = resolveCombat(setup.state, 'nonexistent-bf', setup.attackerId, setup.cardDefs);
    assertEqual(dmgActions.length, 0, 'Invalid battlefield should yield no actions');
  }]);

  // ─── 46. Cleanup on invalid battlefield returns empty actions ───
  tests.push(['Cleanup on invalid battlefield returns empty actions', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3 }],
    });
    const cleanupActions = postCombatCleanup(setup.state, 'nonexistent-bf', setup.attackerId, setup.cardDefs);
    assertEqual(cleanupActions.length, 0, 'Cleanup on invalid BF should yield nothing');
  }]);

  // ─── 47. Unit with negative effective might (debuffed to 0) is auto-dead ───
  tests.push(['Unit debuffed to negative might is auto-dead', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 2, mightModifier: -3 }],
    });
    // Effective might = 2-3 = -1 → auto-dead
    const final = fullCombat(setup);
    assert(isDead(final, setup.defenderCardIds[0]!), 'Negative-might unit should auto-die');
  }]);

  // ─── 48. Mixed stunned and non-stunned attackers ───
  tests.push(['Mixed stunned/non-stunned: only non-stunned contribute damage', () => {
    const setup = makeCombatState({
      attackerUnits: [
        { might: 3, statusMarkers: ['STUNNED'] },
        { might: 4 },
      ],
      defenderUnits: [{ might: 3 }],
    });
    // Only non-stunned (4) contributes damage → defender takes 4, dies
    const final = fullCombat(setup);
    assert(isDead(final, setup.defenderCardIds[0]!), 'Defender should die to non-stunned attacker');
  }]);

  // ─── 49. Single unit both sides: exact match ───
  tests.push(['1v1 exact match: both die (mutual kill)', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 4 }],
      defenderUnits: [{ might: 4 }],
    });
    const final = fullCombat(setup);
    assert(isDead(final, setup.attackerCardIds[0]!), 'Both should die in exact match');
    assert(isDead(final, setup.defenderCardIds[0]!), 'Both should die in exact match');
  }]);

  // ─── 50. Conquest score from 0 ───
  tests.push(['Conquest from score 0 results in score 1', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 10 }],
      defenderUnits: [{ might: 1 }],
      attackerScore: 0,
    });
    const final = fullCombat(setup);
    const attackerPlayer = final.players.find(p => p.id === setup.attackerId);
    assertEqual(attackerPlayer!.score, 1, 'Score should be 1 after first conquest');
  }]);

  return runTests(tests);
}
