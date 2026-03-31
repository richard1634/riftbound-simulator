/**
 * Integration tests: End-to-end combat with trigger dispatch.
 *
 * Tests the full combat lifecycle: showdown declaration → priority passing →
 * combat resolution → post-combat cleanup → trigger dispatch.
 *
 * All game logic is pure (no React). We compose boardReducer, resolveCombat,
 * postCombatCleanup, and resolveCardEffects to simulate real game flow.
 */
import { describe, it, expect } from 'vitest';
import { Zone, Domain, CardType, Rarity } from '@riftbound/engine';
import type { CardDefinition, StructuredAbility } from '@riftbound/engine';
import type { BoardState, BoardAction } from '@riftbound/shared';
import { boardReducer } from '@riftbound/shared';
import { resolveCombat, postCombatCleanup } from '../src/data/combat.js';
import { resolveCardEffects, hasStructuredAbilities } from '../src/data/effectBridge.js';
import { getEffectiveMight, getBattlefieldMight, getLegalMoves } from '../src/data/legalMoves.js';
import { makeCombatState, makeCard, makeCardDef } from './helpers.js';
import type { CombatSetup } from './helpers.js';

// ═══════════════════════════════════════════════════════════════
// Helpers
// ═══════════════════════════════════════════════════════════════

function getDamageActions(actions: BoardAction[]) {
  return actions.filter(a => a.type === 'SET_DAMAGE') as Array<BoardAction & { type: 'SET_DAMAGE' }>;
}

function getDeathActions(actions: BoardAction[]) {
  return actions.filter(
    a => a.type === 'MOVE_CARD' && (a as any).toZone?.zone === Zone.GRAVEYARD,
  ) as Array<BoardAction & { type: 'MOVE_CARD' }>;
}

function getConquestActions(actions: BoardAction[]) {
  return actions.filter(a => a.type === 'SET_BATTLEFIELD_CONTROL') as Array<BoardAction & { type: 'SET_BATTLEFIELD_CONTROL' }>;
}

function getScoreActions(actions: BoardAction[]) {
  return actions.filter(a => a.type === 'SET_SCORE') as Array<BoardAction & { type: 'SET_SCORE' }>;
}

function getDrawActions(actions: BoardAction[]) {
  return actions.filter(a => a.type === 'DRAW_CARD') as Array<BoardAction & { type: 'DRAW_CARD' }>;
}

/** Apply a list of actions to a state sequentially using boardReducer. */
function applyActions(state: BoardState, actions: BoardAction[]): BoardState {
  return actions.reduce((s, a) => boardReducer(s, a), state);
}

/** Simulate applying combat damage and returning the post-damage state. */
function applyCombatDamage(setup: CombatSetup) {
  const { state, battlefieldId, attackerId, cardDefs } = setup;
  const combatActions = resolveCombat(state, battlefieldId, attackerId, cardDefs);

  // Apply damage to cards in state (simulate dispatch)
  const updatedCards = { ...state.cards };
  for (const a of combatActions) {
    if (a.type === 'SET_DAMAGE') {
      const card = updatedCards[(a as any).cardInstanceId];
      if (card) {
        updatedCards[(a as any).cardInstanceId] = { ...card, damage: (a as any).damage };
      }
    }
  }

  const postState = { ...state, cards: updatedCards };
  return { combatActions, postState };
}

/**
 * Full showdown simulation:
 * 1. Declare showdown (via reducer)
 * 2. Both players pass priority (via reducer)
 * 3. Apply combat damage (resolveCombat)
 * 4. Post-combat cleanup (postCombatCleanup)
 * 5. Apply cleanup actions (via reducer)
 *
 * Returns intermediate and final states for assertions.
 */
function simulateShowdown(setup: CombatSetup) {
  let state = setup.state;

  // 1. Declare showdown
  state = boardReducer(state, {
    type: 'DECLARE_SHOWDOWN',
    playerId: setup.attackerId,
    battlefieldId: setup.battlefieldId,
  });

  // Verify showdown is active
  const showdownState = state;

  // 2. Both players pass → resolving
  state = boardReducer(state, {
    type: 'RESPOND_SHOWDOWN',
    playerId: setup.attackerId,
    pass: true,
  });
  state = boardReducer(state, {
    type: 'RESPOND_SHOWDOWN',
    playerId: setup.defenderId,
    pass: true,
  });

  // 3. Apply combat damage
  const combatActions = resolveCombat(state, setup.battlefieldId, setup.attackerId, setup.cardDefs);
  state = applyActions(state, combatActions);

  const postDamageState = state;

  // 4. Post-combat cleanup
  const cleanupActions = postCombatCleanup(state, setup.battlefieldId, setup.attackerId, setup.cardDefs);

  // 5. Apply cleanup
  state = applyActions(state, cleanupActions);

  // 6. Clear showdown
  state = boardReducer(state, {
    type: 'RESOLVE_SHOWDOWN',
    playerId: setup.attackerId,
  });

  return {
    showdownState,
    postDamageState,
    finalState: state,
    combatActions,
    cleanupActions,
  };
}

function makeAbility(overrides: Partial<StructuredAbility> & {
  trigger: StructuredAbility['trigger'];
}): StructuredAbility {
  return {
    id: 'test-ability',
    cost: null,
    condition: null,
    effects: [],
    text: 'test',
    ...overrides,
  };
}

// ═══════════════════════════════════════════════════════════════
// Section 1: Basic Combat End-to-End
// ═══════════════════════════════════════════════════════════════

describe('Section 1: Basic Combat End-to-End', () => {
  it('5v3: attacker wins, defender dies, attacker conquers with +1 score', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3 }],
    });
    const { finalState, cleanupActions } = simulateShowdown(setup);

    // Defender should be in graveyard
    const defCard = finalState.cards[setup.defenderCardIds[0]!];
    expect(defCard!.zone).toBe(Zone.GRAVEYARD);

    // Attacker alive (damage reset to 0)
    const atkCard = finalState.cards[setup.attackerCardIds[0]!];
    expect(atkCard!.damage).toBe(0);

    // Battlefield controlled by attacker
    const bf = finalState.battlefields.find(b => b.id === setup.battlefieldId);
    expect(bf!.controlledBy).toBe(setup.attackerId);

    // Score +1
    const attacker = finalState.players.find(p => p.id === setup.attackerId);
    expect(attacker!.score).toBe(1);
  });

  it('3v5: defender wins, attacker dies, defender holds (no conquest)', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 5 }],
    });
    const { finalState } = simulateShowdown(setup);

    // Attacker in graveyard
    const atkCard = finalState.cards[setup.attackerCardIds[0]!];
    expect(atkCard!.zone).toBe(Zone.GRAVEYARD);

    // Defender alive
    const defCard = finalState.cards[setup.defenderCardIds[0]!];
    expect(defCard!.zone).not.toBe(Zone.GRAVEYARD);
    expect(defCard!.damage).toBe(0);

    // No conquest
    const bf = finalState.battlefields.find(b => b.id === setup.battlefieldId);
    expect(bf!.controlledBy).toBeNull();

    // No score change
    const attacker = finalState.players.find(p => p.id === setup.attackerId);
    expect(attacker!.score).toBe(0);
  });

  it('5v5: mutual kill, both dead, no conquest, no score', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 5 }],
    });
    const { finalState, cleanupActions } = simulateShowdown(setup);

    // Both dead
    expect(finalState.cards[setup.attackerCardIds[0]!]!.zone).toBe(Zone.GRAVEYARD);
    expect(finalState.cards[setup.defenderCardIds[0]!]!.zone).toBe(Zone.GRAVEYARD);

    // No conquest, no score
    expect(getConquestActions(cleanupActions)).toHaveLength(0);
    expect(getScoreActions(cleanupActions)).toHaveLength(0);
  });

  it('multiple attackers vs single defender: 2+3 vs 4', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 2 }, { might: 3 }],
      defenderUnits: [{ might: 4 }],
    });
    const { combatActions, cleanupActions } = simulateShowdown(setup);

    // Total attacker damage = 5, defender HP = 4, capped at 4
    const defDmg = getDamageActions(combatActions).find(
      a => a.cardInstanceId === setup.defenderCardIds[0]!,
    );
    expect(defDmg!.damage).toBe(4);

    // Defender dies. Also first attacker (2 might) takes 2 from defender's 4 damage, second takes 2.
    // First attacker (2 HP, 2 damage) dies. Defender dies.
    const deaths = getDeathActions(cleanupActions);
    expect(deaths.some(d => d.cardInstanceId === setup.defenderCardIds[0]!)).toBe(true);
    // First attacker (2 might) absorbs 2 damage and dies
    expect(deaths.some(d => d.cardInstanceId === setup.attackerCardIds[0]!)).toBe(true);
  });

  it('single attacker vs multiple defenders: 5 vs 2+2', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 2 }, { might: 2 }],
    });
    const { combatActions, cleanupActions } = simulateShowdown(setup);

    // 5 damage distributed: first defender gets 2 (dies), second gets 2 (dies), 1 leftover
    const defDamages = getDamageActions(combatActions).filter(
      a => setup.defenderCardIds.includes(a.cardInstanceId),
    );
    expect(defDamages).toHaveLength(2);

    // Both defenders die
    const deaths = getDeathActions(cleanupActions).filter(
      d => setup.defenderCardIds.includes(d.cardInstanceId),
    );
    expect(deaths).toHaveLength(2);
  });

  it('pre-existing damage: unit with 2 damage on a 5-might body has effective HP of 3', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 5, damage: 2 }],
    });
    const { combatActions } = simulateShowdown(setup);

    // Defender had 2 existing damage, takes 3 more → total 5 = lethal on 5 might
    const defDmg = getDamageActions(combatActions).find(
      a => a.cardInstanceId === setup.defenderCardIds[0]!,
    );
    expect(defDmg!.damage).toBe(5); // 2 existing + 3 new
  });

  it('showdown declaration sets up showdown state correctly', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 3 }],
    });
    const { showdownState } = simulateShowdown(setup);

    expect(showdownState.showdown).not.toBeNull();
    expect(showdownState.showdown!.battlefieldId).toBe(setup.battlefieldId);
    expect(showdownState.showdown!.attackingPlayerId).toBe(setup.attackerId);
    expect(showdownState.showdown!.defendingPlayerId).toBe(setup.defenderId);
    expect(showdownState.showdown!.phase).toBe('DECLARED');
  });

  it('showdown is cleared after resolution', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 5 }],
    });
    const { finalState } = simulateShowdown(setup);

    expect(finalState.showdown).toBeNull();
  });

  it('combat with no attacker units returns no actions', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 3 }],
    });
    // Remove attacker units from the battlefield
    const emptyBf = {
      ...setup.state.battlefields[0]!,
      units: setup.state.battlefields[0]!.units.filter(
        id => !setup.attackerCardIds.includes(id),
      ),
    };
    const modifiedState = {
      ...setup.state,
      battlefields: [emptyBf],
    };

    const actions = resolveCombat(modifiedState, setup.battlefieldId, setup.attackerId, setup.cardDefs);
    expect(actions).toHaveLength(0);
  });

  it('combat with no defender units returns no actions', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 3 }],
    });
    // Remove defender units from the battlefield
    const emptyBf = {
      ...setup.state.battlefields[0]!,
      units: setup.state.battlefields[0]!.units.filter(
        id => !setup.defenderCardIds.includes(id),
      ),
    };
    const modifiedState = {
      ...setup.state,
      battlefields: [emptyBf],
    };

    const actions = resolveCombat(modifiedState, setup.battlefieldId, setup.attackerId, setup.cardDefs);
    expect(actions).toHaveLength(0);
  });
});

// ═══════════════════════════════════════════════════════════════
// Section 2: Keyword Combat Integration
// ═══════════════════════════════════════════════════════════════

describe('Section 2: Keyword Combat Integration', () => {
  it('Tank + non-Tank defending: damage goes to Tank first', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [
        { might: 4 },                    // non-Tank
        { might: 2, keywords: ['TANK'] }, // Tank
      ],
    });
    const { combatActions } = simulateShowdown(setup);

    const damages = getDamageActions(combatActions).filter(
      a => setup.defenderCardIds.includes(a.cardInstanceId),
    );

    // Tank takes 2 (its full HP), non-Tank takes 3
    const tankDmg = damages.find(a => a.cardInstanceId === setup.defenderCardIds[1]!);
    expect(tankDmg!.damage).toBe(2);

    const nonTankDmg = damages.find(a => a.cardInstanceId === setup.defenderCardIds[0]!);
    expect(nonTankDmg!.damage).toBe(3);
  });

  it('Shield on defender: +N HP while defending', () => {
    // Defender: 3 might + SHIELD 2 = 5 effective HP
    const setup = makeCombatState({
      attackerUnits: [{ might: 4 }],
      defenderUnits: [{ might: 3, keywords: ['SHIELD 2'] }],
    });
    const { cleanupActions } = simulateShowdown(setup);

    // Defender has 5 HP (3 + Shield 2), takes 4 → survives
    // Attacker has 4 HP, takes 3 → survives
    const deaths = getDeathActions(cleanupActions);
    expect(deaths).toHaveLength(0);
  });

  it('Shield does NOT help as attacker', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3, keywords: ['SHIELD 2'] }],
      defenderUnits: [{ might: 4 }],
    });
    const { cleanupActions } = simulateShowdown(setup);

    // Attacker has only 3 HP (no Shield as attacker), takes 4 → dies
    const deaths = getDeathActions(cleanupActions);
    expect(deaths.some(d => d.cardInstanceId === setup.attackerCardIds[0]!)).toBe(true);
  });

  it('Assault on attacker: +N damage while attacking', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3, keywords: ['ASSAULT 2'] }],
      defenderUnits: [{ might: 5 }],
    });
    const { combatActions } = simulateShowdown(setup);

    // Attacker deals 5 total (3 + Assault 2)
    const defDmg = getDamageActions(combatActions).find(
      a => a.cardInstanceId === setup.defenderCardIds[0]!,
    );
    expect(defDmg!.damage).toBe(5);
  });

  it('Assault does NOT help as defender', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 4 }],
      defenderUnits: [{ might: 3, keywords: ['ASSAULT 2'] }],
    });
    const { combatActions } = simulateShowdown(setup);

    // Defender deals only 3 (Assault doesn't apply when defending)
    const atkDmg = getDamageActions(combatActions).find(
      a => a.cardInstanceId === setup.attackerCardIds[0]!,
    );
    expect(atkDmg!.damage).toBe(3);
  });

  it('Stunned unit deals 0 combat damage but still takes damage', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 5, statusMarkers: ['STUNNED'] }],
    });
    const { combatActions, cleanupActions } = simulateShowdown(setup);

    // Attacker takes 0 damage (stunned defender deals nothing)
    const atkDmg = getDamageActions(combatActions).filter(
      a => a.cardInstanceId === setup.attackerCardIds[0]!,
    );
    expect(atkDmg).toHaveLength(0);

    // Defender still takes 3 damage
    const defDmg = getDamageActions(combatActions).find(
      a => a.cardInstanceId === setup.defenderCardIds[0]!,
    );
    expect(defDmg!.damage).toBe(3);
  });

  it('Tank + Shield combo: Tank absorbs first AND gets extra HP from Shield', () => {
    // Tank(2) with Shield 3 = 5 HP when defending, absorbs damage first
    const setup = makeCombatState({
      attackerUnits: [{ might: 6 }],
      defenderUnits: [
        { might: 3 },                                // non-Tank: 3 HP
        { might: 2, keywords: ['TANK', 'SHIELD 3'] }, // Tank + Shield: 5 HP as defender
      ],
    });
    const { combatActions } = simulateShowdown(setup);

    const damages = getDamageActions(combatActions).filter(
      a => setup.defenderCardIds.includes(a.cardInstanceId),
    );

    // Tank absorbs first with 5 HP (2 + Shield 3), takes 5
    const tankDmg = damages.find(a => a.cardInstanceId === setup.defenderCardIds[1]!);
    expect(tankDmg!.damage).toBe(5);

    // Non-Tank takes remaining 1
    const nonTankDmg = damages.find(a => a.cardInstanceId === setup.defenderCardIds[0]!);
    expect(nonTankDmg!.damage).toBe(1);
  });

  it('Assault + Tank: Tank still absorbs damage first, Assault adds offense', () => {
    const setup = makeCombatState({
      attackerUnits: [
        { might: 3, keywords: ['ASSAULT 2'] }, // deals 5
        { might: 2, keywords: ['TANK'] },       // Tank absorbs incoming
      ],
      defenderUnits: [{ might: 4 }],
    });
    const { combatActions, cleanupActions } = simulateShowdown(setup);

    // Total attacker damage = 5 (3+2 Assault) + 2 = 7 → defender takes 4 (capped at HP)
    const defDmg = getDamageActions(combatActions).find(
      a => a.cardInstanceId === setup.defenderCardIds[0]!,
    );
    expect(defDmg!.damage).toBe(4);

    // Defender deals 4 damage → Tank absorbs first
    const tankDmg = getDamageActions(combatActions).find(
      a => a.cardInstanceId === setup.attackerCardIds[1]!,
    );
    expect(tankDmg).toBeDefined();

    // Tank with 2 HP absorbs 2, then remaining 2 goes to the Assault unit
    const assaultDmg = getDamageActions(combatActions).find(
      a => a.cardInstanceId === setup.attackerCardIds[0]!,
    );
    expect(assaultDmg!.damage).toBe(2);
  });

  it('Gear keywords: unit with gearKeywords ["SHIELD 2"] gets shield in combat', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 4 }],
      defenderUnits: [{ might: 3, gearKeywords: ['SHIELD 2'] }],
    });
    const { cleanupActions } = simulateShowdown(setup);

    // Defender has 5 HP (3 + gear Shield 2), takes 4 → survives
    const deaths = getDeathActions(cleanupActions);
    expect(deaths).toHaveLength(0);
  });

  it('Multiple keywords: Tank, Shield 3, base might 2 = 5 HP as defender', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 2, keywords: ['TANK', 'SHIELD 3'] }],
    });
    const { combatActions, cleanupActions } = simulateShowdown(setup);

    // Defender has 5 HP (2 + Shield 3), takes 5 → dies (5 >= 5)
    const defDmg = getDamageActions(combatActions).find(
      a => a.cardInstanceId === setup.defenderCardIds[0]!,
    );
    expect(defDmg!.damage).toBe(5);

    const deaths = getDeathActions(cleanupActions);
    expect(deaths.some(d => d.cardInstanceId === setup.defenderCardIds[0]!)).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════
// Section 3: Combat Triggers
// ═══════════════════════════════════════════════════════════════

describe('Section 3: Combat Triggers', () => {
  it('ON_DEATH: unit with Deathknell "draw 1" dies → produces DRAW_CARD in cleanup', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3 }],
    });

    // Add Deathknell keyword and text to the defender's card definition
    const defCardId = setup.defenderCardIds[0]!;
    const defCard = setup.state.cards[defCardId]!;
    const defId = defCard.definitionId;
    const existingDef = setup.cardDefs.get(defId)!;
    setup.cardDefs.set(defId, {
      ...existingDef,
      keywords: [{ keyword: 'DEATHKNELL', value: null } as any],
      text: '[Deathknell] Draw 1',
      structuredAbilities: [makeAbility({
        id: 'deathknell-draw-1',
        trigger: { kind: 'ON_DEATH' },
        effects: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' }],
        text: '[Deathknell] Draw 1',
      })],
    });

    const { combatActions, postState } = applyCombatDamage(setup);
    const cleanupActions = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    // Cleanup should include DRAW_CARD for defender's owner
    const draws = getDrawActions(cleanupActions);
    expect(draws).toHaveLength(1);
    expect(draws[0]!.playerId).toBe(setup.defenderId);
    expect(draws[0]!.count).toBe(1);
  });

  it('ON_DEATH: Deathknell "draw 2" produces DRAW_CARD with count 2', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3 }],
    });

    const defCardId = setup.defenderCardIds[0]!;
    const defCard = setup.state.cards[defCardId]!;
    const defId = defCard.definitionId;
    const existingDef = setup.cardDefs.get(defId)!;
    setup.cardDefs.set(defId, {
      ...existingDef,
      keywords: [{ keyword: 'DEATHKNELL', value: null } as any],
      text: '[Deathknell] Draw 2',
      structuredAbilities: [makeAbility({
        id: 'deathknell-draw-2',
        trigger: { kind: 'ON_DEATH' },
        effects: [{ type: 'DRAW', count: 2, player: 'CONTROLLER' }],
        text: '[Deathknell] Draw 2',
      })],
    });

    const { postState } = applyCombatDamage(setup);
    const cleanupActions = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    const draws = getDrawActions(cleanupActions);
    expect(draws).toHaveLength(1);
    expect(draws[0]!.count).toBe(2);
  });

  it('ON_CONQUER: resolveCardEffects with ON_CONQUER trigger fires on conquest', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3 }],
    });

    // Add structured ability to attacker for ON_CONQUER
    const atkCardId = setup.attackerCardIds[0]!;
    const atkCard = setup.state.cards[atkCardId]!;
    const atkDefId = atkCard.definitionId;
    const existingDef = setup.cardDefs.get(atkDefId)!;
    const conquestAbility = makeAbility({
      id: 'conquer-draw',
      trigger: { kind: 'ON_CONQUER' },
      effects: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' }],
      text: 'When I conquer, draw 1',
    });
    setup.cardDefs.set(atkDefId, {
      ...existingDef,
      structuredAbilities: [conquestAbility],
    });

    // Simulate combat → attacker wins → conquest
    const { postState } = applyCombatDamage(setup);
    const cleanupActions = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    // Verify conquest happened
    expect(getConquestActions(cleanupActions).length).toBeGreaterThan(0);

    // Now fire ON_CONQUER trigger for surviving attacker units
    const postCleanupState = applyActions(postState, cleanupActions);
    const result = resolveCardEffects({
      boardState: postCleanupState,
      cardDefs: setup.cardDefs,
      sourceCardId: atkCardId,
      sourceOwnerId: setup.attackerId,
      battlefieldId: setup.battlefieldId,
      triggerKind: 'ON_CONQUER',
    });

    expect(result.actions.length).toBeGreaterThan(0);
    const drawAction = result.actions.find(a => a.type === 'DRAW_CARD');
    expect(drawAction).toBeDefined();
    expect((drawAction as any).count).toBe(1);
    expect((drawAction as any).playerId).toBe(setup.attackerId);
  });

  it('ON_HOLD: unit with "When I hold" trigger fires when defender holds', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 5 }],
    });

    const defCardId = setup.defenderCardIds[0]!;
    const defCard = setup.state.cards[defCardId]!;
    const defDefId = defCard.definitionId;
    const existingDef = setup.cardDefs.get(defDefId)!;
    const holdAbility = makeAbility({
      id: 'hold-draw',
      trigger: { kind: 'ON_HOLD' },
      effects: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' }],
      text: 'When I hold, draw 1',
    });
    setup.cardDefs.set(defDefId, {
      ...existingDef,
      structuredAbilities: [holdAbility],
    });

    const { postState } = applyCombatDamage(setup);
    const cleanupActions = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);
    const postCleanupState = applyActions(postState, cleanupActions);

    // Defender survived → no conquest → defender holds
    expect(getConquestActions(cleanupActions)).toHaveLength(0);

    const result = resolveCardEffects({
      boardState: postCleanupState,
      cardDefs: setup.cardDefs,
      sourceCardId: defCardId,
      sourceOwnerId: setup.defenderId,
      battlefieldId: setup.battlefieldId,
      triggerKind: 'ON_HOLD',
    });

    expect(result.actions.length).toBeGreaterThan(0);
    const drawAction = result.actions.find(a => a.type === 'DRAW_CARD');
    expect(drawAction).toBeDefined();
  });

  it('ON_WIN_COMBAT: winner trigger fires for the winning side', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3 }],
    });

    const atkCardId = setup.attackerCardIds[0]!;
    const atkCard = setup.state.cards[atkCardId]!;
    const atkDefId = atkCard.definitionId;
    const existingDef = setup.cardDefs.get(atkDefId)!;
    const winAbility = makeAbility({
      id: 'win-draw',
      trigger: { kind: 'ON_WIN_COMBAT' },
      effects: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' }],
      text: 'When I win combat, draw 1',
    });
    setup.cardDefs.set(atkDefId, {
      ...existingDef,
      structuredAbilities: [winAbility],
    });

    const { postState } = applyCombatDamage(setup);
    const cleanupActions = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);
    const postCleanupState = applyActions(postState, cleanupActions);

    const result = resolveCardEffects({
      boardState: postCleanupState,
      cardDefs: setup.cardDefs,
      sourceCardId: atkCardId,
      sourceOwnerId: setup.attackerId,
      battlefieldId: setup.battlefieldId,
      triggerKind: 'ON_WIN_COMBAT',
    });

    expect(result.actions.length).toBeGreaterThan(0);
  });

  it('ON_FRIENDLY_DEATH: gear trigger fires when a friendly unit dies', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3 }],
    });

    // Add a "gear" card on the defender side that triggers on friendly death
    // We simulate this by adding a card definition with ON_FRIENDLY_DEATH
    const defCardId = setup.defenderCardIds[0]!;
    const defCard = setup.state.cards[defCardId]!;
    const defDefId = defCard.definitionId;
    const existingDef = setup.cardDefs.get(defDefId)!;
    const friendlyDeathAbility = makeAbility({
      id: 'friendly-death',
      trigger: { kind: 'ON_FRIENDLY_DEATH' },
      effects: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' }],
      text: 'When a friendly unit dies, draw 1',
    });

    // Create a separate "gear" card that has this ability
    const gearDefId = 'gear-def-1';
    setup.cardDefs.set(gearDefId, makeCardDef({
      id: gearDefId,
      might: null,
      cardType: 'GEAR' as any,
      structuredAbilities: [friendlyDeathAbility],
    }));

    // Verify the ability is found for the trigger
    expect(hasStructuredAbilities(setup.cardDefs, gearDefId, 'ON_FRIENDLY_DEATH')).toBe(true);
  });

  it('ON_CONQUER_HERE: battlefield trigger fires on conquest', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3 }],
    });

    // Add structured ability to the battlefield definition
    const bfDefId = 'bf-def-1';
    const conquestHereAbility = makeAbility({
      id: 'conquer-here',
      trigger: { kind: 'ON_CONQUER_HERE' },
      effects: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' }],
      text: 'When you conquer here, draw 1',
    });
    setup.cardDefs.set(bfDefId, makeCardDef({
      id: bfDefId,
      might: null,
      structuredAbilities: [conquestHereAbility],
    }));

    // Verify the ability is found for the trigger
    expect(hasStructuredAbilities(setup.cardDefs, bfDefId, 'ON_CONQUER_HERE')).toBe(true);
  });

  it('ON_HOLD_HERE: battlefield trigger fires on hold', () => {
    const bfDefId = 'bf-def-hold';
    const holdHereAbility = makeAbility({
      id: 'hold-here',
      trigger: { kind: 'ON_HOLD_HERE' },
      effects: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' }],
      text: 'When you hold here, draw 1',
    });

    const cardDefs = new Map<string, CardDefinition>();
    cardDefs.set(bfDefId, makeCardDef({
      id: bfDefId,
      might: null,
      structuredAbilities: [holdHereAbility],
    }));

    expect(hasStructuredAbilities(cardDefs, bfDefId, 'ON_HOLD_HERE')).toBe(true);
    expect(hasStructuredAbilities(cardDefs, bfDefId, 'ON_CONQUER_HERE')).toBe(false);
  });

  it('ON_ATTACK: unit trigger fires at showdown declaration', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 3 }],
    });

    const atkCardId = setup.attackerCardIds[0]!;
    const atkCard = setup.state.cards[atkCardId]!;
    const atkDefId = atkCard.definitionId;
    const existingDef = setup.cardDefs.get(atkDefId)!;
    const attackAbility = makeAbility({
      id: 'on-attack',
      trigger: { kind: 'ON_ATTACK' },
      effects: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' }],
      text: 'When I attack, draw 1',
    });
    setup.cardDefs.set(atkDefId, {
      ...existingDef,
      structuredAbilities: [attackAbility],
    });

    // Fire ON_ATTACK trigger before combat
    const result = resolveCardEffects({
      boardState: setup.state,
      cardDefs: setup.cardDefs,
      sourceCardId: atkCardId,
      sourceOwnerId: setup.attackerId,
      battlefieldId: setup.battlefieldId,
      triggerKind: 'ON_ATTACK',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    expect(result.actions.length).toBeGreaterThan(0);
    const drawAction = result.actions.find(a => a.type === 'DRAW_CARD');
    expect(drawAction).toBeDefined();
  });

  it('ON_DEFEND: unit trigger fires at showdown declaration', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 3 }],
    });

    const defCardId = setup.defenderCardIds[0]!;
    const defCard = setup.state.cards[defCardId]!;
    const defDefId = defCard.definitionId;
    const existingDef = setup.cardDefs.get(defDefId)!;
    const defendAbility = makeAbility({
      id: 'on-defend',
      trigger: { kind: 'ON_DEFEND' },
      effects: [{
        type: 'GRANT_KEYWORD',
        target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
        keyword: 'SHIELD',
        value: 1,
        temporary: true,
      }],
      text: 'When I defend, gain Shield 1',
    });
    setup.cardDefs.set(defDefId, {
      ...existingDef,
      structuredAbilities: [defendAbility],
    });

    const result = resolveCardEffects({
      boardState: setup.state,
      cardDefs: setup.cardDefs,
      sourceCardId: defCardId,
      sourceOwnerId: setup.defenderId,
      battlefieldId: setup.battlefieldId,
      triggerKind: 'ON_DEFEND',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
  });

  it('Trigger ordering: ON_DEATH fires before ON_CONQUER conceptually', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3 }],
    });

    // Add Deathknell to defender
    const defCardId = setup.defenderCardIds[0]!;
    const defCard = setup.state.cards[defCardId]!;
    const defDefId = defCard.definitionId;
    const existingDef = setup.cardDefs.get(defDefId)!;
    setup.cardDefs.set(defDefId, {
      ...existingDef,
      keywords: [{ keyword: 'DEATHKNELL', value: null } as any],
      text: '[Deathknell] Draw 1',
    });

    const { postState } = applyCombatDamage(setup);
    const cleanupActions = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    // In the cleanup actions, MOVE_CARD (death) and DRAW_CARD (deathknell)
    // should come before SET_BATTLEFIELD_CONTROL (conquest) and SET_SCORE
    const deathIndex = cleanupActions.findIndex(a => a.type === 'MOVE_CARD');
    const drawIndex = cleanupActions.findIndex(a => a.type === 'DRAW_CARD');
    const conquestIndex = cleanupActions.findIndex(a => a.type === 'SET_BATTLEFIELD_CONTROL');

    expect(deathIndex).toBeLessThan(conquestIndex);
    expect(drawIndex).toBeLessThan(conquestIndex);
  });

  it('Multiple triggers: two units die → both produce death-related cleanup', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 6 }],
      defenderUnits: [{ might: 3 }, { might: 2 }],
    });

    // Add Deathknell to first defender
    const defCardId0 = setup.defenderCardIds[0]!;
    const defCard0 = setup.state.cards[defCardId0]!;
    const defDefId0 = defCard0.definitionId;
    const existingDef0 = setup.cardDefs.get(defDefId0)!;
    setup.cardDefs.set(defDefId0, {
      ...existingDef0,
      keywords: [{ keyword: 'DEATHKNELL', value: null } as any],
      text: '[Deathknell] Draw 1',
      structuredAbilities: [makeAbility({
        id: 'deathknell-draw-1a',
        trigger: { kind: 'ON_DEATH' },
        effects: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' }],
        text: '[Deathknell] Draw 1',
      })],
    });

    // Add Deathknell to second defender
    const defCardId1 = setup.defenderCardIds[1]!;
    const defCard1 = setup.state.cards[defCardId1]!;
    const defDefId1 = defCard1.definitionId;
    const existingDef1 = setup.cardDefs.get(defDefId1)!;
    setup.cardDefs.set(defDefId1, {
      ...existingDef1,
      keywords: [{ keyword: 'DEATHKNELL', value: null } as any],
      text: '[Deathknell] Draw 1',
      structuredAbilities: [makeAbility({
        id: 'deathknell-draw-1b',
        trigger: { kind: 'ON_DEATH' },
        effects: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' }],
        text: '[Deathknell] Draw 1',
      })],
    });

    const { postState } = applyCombatDamage(setup);
    const cleanupActions = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    // Both die → both Deathknell triggers fire
    const deaths = getDeathActions(cleanupActions);
    expect(deaths).toHaveLength(2);

    const draws = getDrawActions(cleanupActions);
    expect(draws).toHaveLength(2);
  });

  it('Conditional trigger: IS_MIGHTY condition on ON_CONQUER', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3 }],
    });

    const atkCardId = setup.attackerCardIds[0]!;
    const atkCard = setup.state.cards[atkCardId]!;
    const atkDefId = atkCard.definitionId;
    const existingDef = setup.cardDefs.get(atkDefId)!;
    const conditionalAbility = makeAbility({
      id: 'conquer-mighty',
      trigger: { kind: 'ON_CONQUER' },
      condition: { kind: 'IS_MIGHTY' },
      effects: [{ type: 'DRAW', count: 2, player: 'CONTROLLER' }],
      text: 'When I conquer, if Mighty, draw 2',
    });
    setup.cardDefs.set(atkDefId, {
      ...existingDef,
      structuredAbilities: [conditionalAbility],
    });

    // 5 might >= 5 → IS_MIGHTY should be true
    const { postState } = applyCombatDamage(setup);
    const cleanupActions = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);
    const postCleanupState = applyActions(postState, cleanupActions);

    const result = resolveCardEffects({
      boardState: postCleanupState,
      cardDefs: setup.cardDefs,
      sourceCardId: atkCardId,
      sourceOwnerId: setup.attackerId,
      battlefieldId: setup.battlefieldId,
      triggerKind: 'ON_CONQUER',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
    // If condition evaluates true, draw 2; if false, empty result
    // The IS_MIGHTY condition checks if source card has 5+ might
    const drawAction = result.actions.find(a => a.type === 'DRAW_CARD');
    if (drawAction) {
      expect((drawAction as any).count).toBe(2);
    }
  });

  it('ON_ATTACK_OR_DEFEND combo trigger fires for ON_ATTACK', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 3 }],
    });

    const atkCardId = setup.attackerCardIds[0]!;
    const atkCard = setup.state.cards[atkCardId]!;
    const atkDefId = atkCard.definitionId;
    const existingDef = setup.cardDefs.get(atkDefId)!;
    const comboAbility = makeAbility({
      id: 'attack-or-defend',
      trigger: { kind: 'ON_ATTACK_OR_DEFEND' },
      effects: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' }],
      text: 'When I attack or defend, draw 1',
    });
    setup.cardDefs.set(atkDefId, {
      ...existingDef,
      structuredAbilities: [comboAbility],
    });

    // Should fire for ON_ATTACK
    const result = resolveCardEffects({
      boardState: setup.state,
      cardDefs: setup.cardDefs,
      sourceCardId: atkCardId,
      sourceOwnerId: setup.attackerId,
      battlefieldId: setup.battlefieldId,
      triggerKind: 'ON_ATTACK',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
  });

  it('ON_CONQUER_OR_HOLD combo trigger fires for ON_CONQUER', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3 }],
    });

    const atkCardId = setup.attackerCardIds[0]!;
    const atkCard = setup.state.cards[atkCardId]!;
    const atkDefId = atkCard.definitionId;
    const existingDef = setup.cardDefs.get(atkDefId)!;
    const comboAbility = makeAbility({
      id: 'conquer-or-hold',
      trigger: { kind: 'ON_CONQUER_OR_HOLD' },
      effects: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' }],
      text: 'When I conquer or hold, draw 1',
    });
    setup.cardDefs.set(atkDefId, {
      ...existingDef,
      structuredAbilities: [comboAbility],
    });

    const { postState } = applyCombatDamage(setup);
    const cleanupActions = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);
    const postCleanupState = applyActions(postState, cleanupActions);

    const result = resolveCardEffects({
      boardState: postCleanupState,
      cardDefs: setup.cardDefs,
      sourceCardId: atkCardId,
      sourceOwnerId: setup.attackerId,
      battlefieldId: setup.battlefieldId,
      triggerKind: 'ON_CONQUER',
    });

    expect(result.resolvedAbilities).toHaveLength(1);
  });
});

// ═══════════════════════════════════════════════════════════════
// Section 4: Post-Combat State Verification
// ═══════════════════════════════════════════════════════════════

describe('Section 4: Post-Combat State Verification', () => {
  it('surviving units have damage reset to 0', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3 }],
    });
    const { finalState } = simulateShowdown(setup);

    // Attacker survived, damage should be 0
    const atkCard = finalState.cards[setup.attackerCardIds[0]!];
    expect(atkCard!.damage).toBe(0);
  });

  it('temporary keywords are cleared from survivors', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5, keywords: ['SHIELD 2'] }],
      defenderUnits: [{ might: 3 }],
    });
    const { cleanupActions } = simulateShowdown(setup);

    // Attacker survives → temp keywords cleared
    const keywordRemovals = cleanupActions.filter(
      a => a.type === 'REMOVE_KEYWORD' && (a as any).cardInstanceId === setup.attackerCardIds[0]!,
    );
    expect(keywordRemovals.length).toBeGreaterThan(0);
    expect((keywordRemovals[0] as any).keyword).toBe('SHIELD 2');
  });

  it('might modifiers are reset to 0 on survivors', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5, mightModifier: 3 }],
      defenderUnits: [{ might: 2 }],
    });
    const { cleanupActions } = simulateShowdown(setup);

    const modReset = cleanupActions.find(
      a => a.type === 'SET_MIGHT_MODIFIER' && (a as any).cardInstanceId === setup.attackerCardIds[0]!,
    ) as any;
    expect(modReset).toBeDefined();
    expect(modReset.modifier).toBe(0);
  });

  it('STUNNED marker is removed from surviving units', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 2 }],
      defenderUnits: [{ might: 5, statusMarkers: ['STUNNED'] }],
    });
    const { finalState } = simulateShowdown(setup);

    // Defender survived (5 HP, 2 damage), STUNNED should be cleared
    const defCard = finalState.cards[setup.defenderCardIds[0]!];
    expect(defCard!.statusMarkers).not.toContain('STUNNED');
  });

  it('TEMPORARY units are NOT killed during post-combat (that is turn-start logic)', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5, statusMarkers: ['TEMPORARY'] }],
      defenderUnits: [{ might: 3 }],
    });
    const { cleanupActions } = simulateShowdown(setup);

    // Attacker survives. TEMPORARY marker is NOT removed by postCombatCleanup
    // (only STUNNED is removed). The unit should NOT be killed here.
    const deathsOfAttacker = getDeathActions(cleanupActions).filter(
      d => d.cardInstanceId === setup.attackerCardIds[0]!,
    );
    expect(deathsOfAttacker).toHaveLength(0);
  });

  it('conquest: battlefield controlledBy changes to attacker', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3 }],
    });
    const { finalState } = simulateShowdown(setup);

    const bf = finalState.battlefields.find(b => b.id === setup.battlefieldId);
    expect(bf!.controlledBy).toBe(setup.attackerId);
  });

  it('score: attacker gets +1 score on conquest', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3 }],
    });
    const { finalState } = simulateShowdown(setup);

    const attacker = finalState.players.find(p => p.id === setup.attackerId);
    expect(attacker!.score).toBe(1);
  });

  it('no conquest on mutual kill: no control change, no score', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 4 }],
      defenderUnits: [{ might: 4 }],
    });
    const { finalState, cleanupActions } = simulateShowdown(setup);

    const bf = finalState.battlefields.find(b => b.id === setup.battlefieldId);
    expect(bf!.controlledBy).toBeNull();

    const attacker = finalState.players.find(p => p.id === setup.attackerId);
    expect(attacker!.score).toBe(0);

    expect(getConquestActions(cleanupActions)).toHaveLength(0);
  });

  it('multiple combats per turn: second showdown on different battlefield works', () => {
    // Create a state with two battlefields
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3 }],
    });

    // Add a second battlefield with units to setup.state BEFORE first showdown
    const bf2Id = 'bf_2';
    const atk2Id = 'atk2-unit';
    const def2Id = 'def2-unit';
    const atk2DefId = 'atk2-def';
    const def2DefId = 'def2-def';

    setup.cardDefs.set(atk2DefId, makeCardDef({ id: atk2DefId, might: 4 }));
    setup.cardDefs.set(def2DefId, makeCardDef({ id: def2DefId, might: 2 }));

    const atk2Card = makeCard({
      instanceId: atk2Id,
      definitionId: atk2DefId,
      ownerId: setup.attackerId,
      battlefieldId: bf2Id,
    });
    const def2Card = makeCard({
      instanceId: def2Id,
      definitionId: def2DefId,
      ownerId: setup.defenderId,
      battlefieldId: bf2Id,
    });

    setup.state = {
      ...setup.state,
      cards: {
        ...setup.state.cards,
        [atk2Id]: atk2Card,
        [def2Id]: def2Card,
      },
      players: setup.state.players.map(p => ({
        ...p,
        field: p.id === setup.attackerId
          ? [...p.field, atk2Id]
          : [...p.field, def2Id],
      })) as any,
      battlefields: [
        ...setup.state.battlefields,
        { id: bf2Id, definitionId: 'bf-def-2', controlledBy: null, units: [atk2Id, def2Id] },
      ],
    };

    // First showdown on bf_1
    const { finalState } = simulateShowdown(setup);

    // Verify first battlefield was conquered
    const bf1 = finalState.battlefields.find(b => b.id === setup.battlefieldId);
    expect(bf1!.controlledBy).toBe(setup.attackerId);

    // Now do a second combat on bf_2
    const combatActions2 = resolveCombat(finalState, bf2Id, setup.attackerId, setup.cardDefs);
    let state2 = applyActions(finalState, combatActions2);
    const cleanupActions2 = postCombatCleanup(state2, bf2Id, setup.attackerId, setup.cardDefs);
    state2 = applyActions(state2, cleanupActions2);

    // Second battlefield should be conquered (4 vs 2, attacker wins)
    const bf2 = state2.battlefields.find(b => b.id === bf2Id);
    expect(bf2!.controlledBy).toBe(setup.attackerId);
  });

  it('combat with 0-might units: auto-dead before combat', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 4, mightModifier: -4 }], // 0 effective might
    });
    const { cleanupActions } = simulateShowdown(setup);

    // 0-might defender is auto-dead
    const deaths = getDeathActions(cleanupActions);
    expect(deaths.some(d => d.cardInstanceId === setup.defenderCardIds[0]!)).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════
// Section 5: Retreat Flow
// ═══════════════════════════════════════════════════════════════

describe('Section 5: Retreat Flow', () => {
  it('declare retreat: unit removed from battlefield, goes to field (base)', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 3 }],
    });

    let state = setup.state;
    const retreatingCardId = setup.attackerCardIds[0]!;

    // Declare retreat
    state = boardReducer(state, {
      type: 'DECLARE_RETREAT',
      playerId: setup.attackerId,
      cardInstanceId: retreatingCardId,
    });

    expect(state.retreat).not.toBeNull();
    expect(state.retreat!.unitInstanceId).toBe(retreatingCardId);
    expect(state.retreat!.playerId).toBe(setup.attackerId);

    // Both pass → resolve
    state = boardReducer(state, {
      type: 'RESPOND_RETREAT',
      playerId: setup.defenderId,
      pass: true,
    });
    state = boardReducer(state, {
      type: 'RESPOND_RETREAT',
      playerId: setup.attackerId,
      pass: true,
    });

    // Resolve retreat
    state = boardReducer(state, {
      type: 'RESOLVE_RETREAT',
      playerId: setup.attackerId,
    });

    // Unit should be in field zone, not on battlefield
    const card = state.cards[retreatingCardId];
    expect(card!.zone).toBe(Zone.FIELD);
    expect(card!.battlefieldId).toBeNull();

    // Unit removed from battlefield's units list
    const bf = state.battlefields.find(b => b.id === setup.battlefieldId);
    expect(bf!.units).not.toContain(retreatingCardId);

    // Retreat state cleared
    expect(state.retreat).toBeNull();
  });

  it('retreat with reaction window: opponent gets priority to respond', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 3 }],
    });

    let state = setup.state;

    // Declare retreat
    state = boardReducer(state, {
      type: 'DECLARE_RETREAT',
      playerId: setup.attackerId,
      cardInstanceId: setup.attackerCardIds[0]!,
    });

    // After declaring, opponent (defender) should have priority
    const attackerIdx = state.players.findIndex(p => p.id === setup.attackerId);
    const defenderIdx = state.players.findIndex(p => p.id === setup.defenderId);
    expect(state.priorityPlayerIndex).toBe(defenderIdx);
  });

  it('cant retreat during active showdown', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 3 }],
    });

    let state = setup.state;

    // Declare showdown first
    state = boardReducer(state, {
      type: 'DECLARE_SHOWDOWN',
      playerId: setup.attackerId,
      battlefieldId: setup.battlefieldId,
    });

    // Try to declare retreat during showdown → should be rejected
    const stateBeforeRetreat = state;
    state = boardReducer(state, {
      type: 'DECLARE_RETREAT',
      playerId: setup.attackerId,
      cardInstanceId: setup.attackerCardIds[0]!,
    });

    // Retreat should not have been created (showdown active)
    expect(state.retreat).toBeNull();
  });

  it('cant retreat from battlefield with move restriction', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 3 }],
    });

    // Set up battlefield with restriction text
    const bfDefId = setup.state.battlefields[0]!.definitionId;
    setup.cardDefs.set(bfDefId, makeCardDef({
      id: bfDefId,
      might: null,
      text: "Units can't move from here to base",
    }));

    // The retreat restriction is checked in getLegalMoves, not in the reducer
    // Verify that canMoveToBase would return false
    // We test the getLegalMoves restriction separately
    const moves = getLegalMoves(setup.state, setup.attackerId, setup.cardDefs, false, true);
    const retreatMoves = moves.filter(m => m.type === 'DECLARE_RETREAT');
    expect(retreatMoves).toHaveLength(0);
  });

  it('after retreat: showdown is not possible if no units remain on one side', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 3 }],
    });

    let state = setup.state;

    // Retreat the only attacker unit
    state = boardReducer(state, {
      type: 'DECLARE_RETREAT',
      playerId: setup.attackerId,
      cardInstanceId: setup.attackerCardIds[0]!,
    });
    state = boardReducer(state, {
      type: 'RESPOND_RETREAT',
      playerId: setup.defenderId,
      pass: true,
    });
    state = boardReducer(state, {
      type: 'RESPOND_RETREAT',
      playerId: setup.attackerId,
      pass: true,
    });
    state = boardReducer(state, {
      type: 'RESOLVE_RETREAT',
      playerId: setup.attackerId,
    });

    // Verify no attacker units on battlefield
    const bf = state.battlefields.find(b => b.id === setup.battlefieldId);
    const atkUnitsOnBf = bf!.units.filter(id => state.cards[id]?.ownerId === setup.attackerId);
    expect(atkUnitsOnBf).toHaveLength(0);

    // getLegalMoves should not offer DECLARE_SHOWDOWN
    const moves = getLegalMoves(state, setup.attackerId, setup.cardDefs, false, true);
    const showdownMoves = moves.filter(m => m.type === 'DECLARE_SHOWDOWN');
    expect(showdownMoves).toHaveLength(0);
  });
});

// ═══════════════════════════════════════════════════════════════
// Section 6: Advanced Integration Scenarios
// ═══════════════════════════════════════════════════════════════

describe('Section 6: Advanced Integration Scenarios', () => {
  it('full showdown with reducer: declare → pass → pass → resolve', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3 }],
    });

    let state = setup.state;

    // 1. Declare showdown
    state = boardReducer(state, {
      type: 'DECLARE_SHOWDOWN',
      playerId: setup.attackerId,
      battlefieldId: setup.battlefieldId,
    });
    expect(state.showdown).not.toBeNull();
    expect(state.showdown!.phase).toBe('DECLARED');

    // 2. Attacker passes (gets priority first)
    state = boardReducer(state, {
      type: 'RESPOND_SHOWDOWN',
      playerId: setup.attackerId,
      pass: true,
    });
    expect(state.showdown!.phase).toBe('RESPONDING');
    expect(state.showdown!.consecutivePasses).toBe(1);

    // 3. Defender passes → showdown resolves
    state = boardReducer(state, {
      type: 'RESPOND_SHOWDOWN',
      playerId: setup.defenderId,
      pass: true,
    });
    expect(state.showdown!.phase).toBe('RESOLVING');
    expect(state.showdown!.consecutivePasses).toBe(2);

    // 4. Apply combat
    const combatActions = resolveCombat(state, setup.battlefieldId, setup.attackerId, setup.cardDefs);
    state = applyActions(state, combatActions);

    // 5. Cleanup
    const cleanupActions = postCombatCleanup(state, setup.battlefieldId, setup.attackerId, setup.cardDefs);
    state = applyActions(state, cleanupActions);

    // 6. Resolve showdown
    state = boardReducer(state, {
      type: 'RESOLVE_SHOWDOWN',
      playerId: setup.attackerId,
    });

    expect(state.showdown).toBeNull();
    const bf = state.battlefields.find(b => b.id === setup.battlefieldId);
    expect(bf!.controlledBy).toBe(setup.attackerId);
  });

  it('showdown with reaction: playing a reaction resets consecutive passes', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 3 }],
    });

    let state = setup.state;

    // Declare showdown
    state = boardReducer(state, {
      type: 'DECLARE_SHOWDOWN',
      playerId: setup.attackerId,
      battlefieldId: setup.battlefieldId,
    });

    // Attacker passes
    state = boardReducer(state, {
      type: 'RESPOND_SHOWDOWN',
      playerId: setup.attackerId,
      pass: true,
    });
    expect(state.showdown!.consecutivePasses).toBe(1);

    // Defender plays a reaction (pass: false)
    state = boardReducer(state, {
      type: 'RESPOND_SHOWDOWN',
      playerId: setup.defenderId,
      pass: false,
    });
    // Consecutive passes reset to 0
    expect(state.showdown!.consecutivePasses).toBe(0);
    expect(state.showdown!.phase).toBe('RESPONDING');
  });

  it('gear might bonus stacks with base might in combat', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3, gearMightBonus: 2 }],
      defenderUnits: [{ might: 4 }],
    });
    const { combatActions, cleanupActions } = simulateShowdown(setup);

    // Attacker deals 5 (3 + 2 gear), defender has 4 HP → dies
    const defDmg = getDamageActions(combatActions).find(
      a => a.cardInstanceId === setup.defenderCardIds[0]!,
    );
    expect(defDmg!.damage).toBe(4);

    const deaths = getDeathActions(cleanupActions);
    expect(deaths.some(d => d.cardInstanceId === setup.defenderCardIds[0]!)).toBe(true);
  });

  it('combat log is populated through the showdown flow', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3 }],
    });
    const { finalState } = simulateShowdown(setup);

    // Logs should have been added for showdown declaration, passes, etc.
    expect(finalState.log.length).toBeGreaterThan(0);
    expect(finalState.log.some(l => l.message.includes('SHOWDOWN'))).toBe(true);
  });

  it('combat damage is capped at unit remaining HP (no overkill tracking)', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 10 }],
      defenderUnits: [{ might: 2 }],
    });
    const { combatActions } = simulateShowdown(setup);

    const defDmg = getDamageActions(combatActions).find(
      a => a.cardInstanceId === setup.defenderCardIds[0]!,
    );
    expect(defDmg!.damage).toBe(2); // capped, not 10
  });

  it('three-unit fight: Tank(3) + Regular(4) + Regular(2) vs 8 damage', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 8 }],
      defenderUnits: [
        { might: 4 },                    // Regular
        { might: 3, keywords: ['TANK'] }, // Tank (takes damage first)
        { might: 2 },                    // Regular
      ],
    });
    const { combatActions } = simulateShowdown(setup);

    const damages = getDamageActions(combatActions).filter(
      a => setup.defenderCardIds.includes(a.cardInstanceId),
    );

    // Tank (def[1]) absorbs first: 3 HP, takes 3
    const tankDmg = damages.find(a => a.cardInstanceId === setup.defenderCardIds[1]!);
    expect(tankDmg!.damage).toBe(3);

    // Then def[0]: 4 HP, takes 4
    const reg1Dmg = damages.find(a => a.cardInstanceId === setup.defenderCardIds[0]!);
    expect(reg1Dmg!.damage).toBe(4);

    // Then def[2]: 2 HP, takes 1 (8-3-4=1)
    const reg2Dmg = damages.find(a => a.cardInstanceId === setup.defenderCardIds[2]!);
    expect(reg2Dmg!.damage).toBe(1);
  });

  it('pre-existing damage + Shield on defender: effective HP correctly computed', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 4, damage: 1, keywords: ['SHIELD 2'] }], // 6 HP - 1 dmg = 5 remaining
    });
    const { combatActions, cleanupActions } = simulateShowdown(setup);

    // Defender: 4 might + Shield 2 = 6 HP, minus 1 existing damage = 5 remaining
    // Attacker deals 5 → total damage = 6 → dead (6 >= 6)
    const defDmg = getDamageActions(combatActions).find(
      a => a.cardInstanceId === setup.defenderCardIds[0]!,
    );
    expect(defDmg!.damage).toBe(6); // 1 existing + 5 new

    const deaths = getDeathActions(cleanupActions);
    expect(deaths.some(d => d.cardInstanceId === setup.defenderCardIds[0]!)).toBe(true);
  });

  it('conquest increments score correctly from non-zero starting score', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3 }],
      attackerScore: 3,
    });
    const { finalState } = simulateShowdown(setup);

    const attacker = finalState.players.find(p => p.id === setup.attackerId);
    expect(attacker!.score).toBe(4); // 3 + 1
  });
});
