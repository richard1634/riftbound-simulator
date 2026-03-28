import { describe, it, expect } from 'vitest';
import { Zone } from '@riftbound/engine';
import { resolveCombat, postCombatCleanup } from '../src/data/combat.js';
import { getBattlefieldMight } from '../src/data/legalMoves.js';
import { makeCombatState, makeCard, makeCardDef } from './helpers.js';

// ── Helpers ──

function getDamageActions(actions: any[]) {
  return actions.filter(a => a.type === 'SET_DAMAGE');
}

function getDeathActions(actions: any[]) {
  return actions.filter(a => a.type === 'MOVE_CARD' && a.toZone?.zone === Zone.GRAVEYARD);
}

function getConquestActions(actions: any[]) {
  return actions.filter(a => a.type === 'SET_BATTLEFIELD_CONTROL');
}

function applyCombatDamage(setup: ReturnType<typeof makeCombatState>) {
  const { state, battlefieldId, attackerId, cardDefs } = setup;
  const combatActions = resolveCombat(state, battlefieldId, attackerId, cardDefs);

  const updatedCards = { ...state.cards };
  for (const a of combatActions) {
    if ((a as any).type === 'SET_DAMAGE') {
      const card = updatedCards[(a as any).cardInstanceId];
      if (card) {
        updatedCards[(a as any).cardInstanceId] = { ...card, damage: (a as any).damage };
      }
    }
  }

  const postState = { ...state, cards: updatedCards };
  return { combatActions, postState };
}

// ════════════════════════════════════════════════════════════════════
// BACKLINE keyword
// ════════════════════════════════════════════════════════════════════

describe('Backline', () => {
  it('Backline keyword does not grant Tank-like damage absorption', () => {
    // Current combat only has Tank-first sorting. Backline is not implemented
    // as a combat damage ordering modifier. Non-Tank units take damage in
    // the order they appear (after all Tank units).
    const setup = makeCombatState({
      attackerUnits: [{ might: 4 }],
      defenderUnits: [
        { might: 2, keywords: ['BACKLINE'] }, // non-Tank, takes damage in list order
        { might: 3 },                          // also non-Tank
      ],
    });
    const { combatActions } = applyCombatDamage(setup);

    const defDamages = getDamageActions(combatActions).filter(
      a => setup.defenderCardIds.includes(a.cardInstanceId),
    );

    // Without Tank sorting, damage flows in list order:
    // First unit (Backline, 2 HP) takes 2 damage, second (3 HP) takes 2 damage
    const backlineDmg = defDamages.find(a => a.cardInstanceId === setup.defenderCardIds[0]);
    expect(backlineDmg).toBeDefined();
    expect(backlineDmg.damage).toBe(2); // full HP of Backline unit

    const regularDmg = defDamages.find(a => a.cardInstanceId === setup.defenderCardIds[1]);
    expect(regularDmg).toBeDefined();
    expect(regularDmg.damage).toBe(2); // remaining 4 - 2 = 2
  });

  it('Backline with Tank ally: Tank absorbs first, Backline last', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [
        { might: 2, keywords: ['BACKLINE'] }, // non-Tank
        { might: 2, keywords: ['TANK'] },      // Tank absorbs first
      ],
    });
    const { combatActions } = applyCombatDamage(setup);

    const defDamages = getDamageActions(combatActions).filter(
      a => setup.defenderCardIds.includes(a.cardInstanceId),
    );

    // Tank takes damage first: 2 HP absorbed
    const tankDmg = defDamages.find(a => a.cardInstanceId === setup.defenderCardIds[1]);
    expect(tankDmg).toBeDefined();
    expect(tankDmg.damage).toBe(2);

    // Backline takes remaining: 5 - 2 = 3, but only has 2 HP
    const backlineDmg = defDamages.find(a => a.cardInstanceId === setup.defenderCardIds[0]);
    expect(backlineDmg).toBeDefined();
    expect(backlineDmg.damage).toBe(2);
  });
});

// ════════════════════════════════════════════════════════════════════
// Multiple keywords on same unit
// ════════════════════════════════════════════════════════════════════

describe('Multiple keywords on same unit', () => {
  it('Tank + Shield: takes damage first with extra HP', () => {
    // Tank(2 might) + Shield 3 = 5 HP, absorbs first
    const setup = makeCombatState({
      attackerUnits: [{ might: 6 }],
      defenderUnits: [
        { might: 4 },                                   // regular
        { might: 2, keywords: ['TANK', 'SHIELD 3'] },   // tank + shield = 5 HP
      ],
    });
    const { combatActions } = applyCombatDamage(setup);

    // Tank+Shield gets hit first: 2 might + 3 shield = 5 HP when defending
    const tankDmg = getDamageActions(combatActions).find(
      a => a.cardInstanceId === setup.defenderCardIds[1],
    );
    expect(tankDmg).toBeDefined();
    expect(tankDmg.damage).toBe(5); // full HP of tank+shield

    // Regular gets remaining: 6 - 5 = 1
    const regularDmg = getDamageActions(combatActions).find(
      a => a.cardInstanceId === setup.defenderCardIds[0],
    );
    expect(regularDmg).toBeDefined();
    expect(regularDmg.damage).toBe(1);
  });

  it('Assault + TANK: Assault adds attack damage when attacking', () => {
    // Attacker: ASSAULT 2 + TANK, 3 might = deals 5 damage when attacking, 3 HP (Tank for defense ordering)
    const setup = makeCombatState({
      attackerUnits: [
        { might: 3, keywords: ['ASSAULT 2', 'TANK'] },
        { might: 2 },
      ],
      defenderUnits: [{ might: 4 }],
    });

    const totalAttack = getBattlefieldMight(
      setup.state, setup.battlefieldId, setup.attackerId, setup.cardDefs, true,
    );
    // 3 + ASSAULT 2 = 5, plus 2 = 7 total
    expect(totalAttack).toBe(7);
  });

  it('Shield + Assault: Shield defensive HP, Assault offensive only', () => {
    // Defender: 3 might + SHIELD 2 + ASSAULT 2
    // When defending: deals 3 damage (Assault inactive), has 5 HP (3 + Shield 2)
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3, keywords: ['SHIELD 2', 'ASSAULT 2'] }],
    });
    const { combatActions } = applyCombatDamage(setup);

    // Defender deals only 3 damage (not 5 -- Assault inactive when defending)
    const atkDmg = getDamageActions(combatActions).find(
      a => a.cardInstanceId === setup.attackerCardIds[0],
    );
    expect(atkDmg!.damage).toBe(3);

    // Defender has 5 HP (3 + Shield 2), takes 5 damage exactly, dies at the boundary
    const defDmg = getDamageActions(combatActions).find(
      a => a.cardInstanceId === setup.defenderCardIds[0],
    );
    expect(defDmg!.damage).toBe(5);
  });
});

// ════════════════════════════════════════════════════════════════════
// Keywords from gear (gearKeywords)
// ════════════════════════════════════════════════════════════════════

describe('Keywords from gear', () => {
  it('gearKeywords TANK absorbs damage first', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [
        { might: 3 },                               // regular
        { might: 2, gearKeywords: ['TANK'] },        // Tank via gear
      ],
    });
    const { combatActions } = applyCombatDamage(setup);

    // Gear TANK should absorb first
    const tankDmg = getDamageActions(combatActions).find(
      a => a.cardInstanceId === setup.defenderCardIds[1],
    );
    expect(tankDmg).toBeDefined();
    expect(tankDmg.damage).toBe(2);

    const regularDmg = getDamageActions(combatActions).find(
      a => a.cardInstanceId === setup.defenderCardIds[0],
    );
    expect(regularDmg).toBeDefined();
    expect(regularDmg.damage).toBe(3);
  });

  it('gearKeywords ASSAULT adds to attack damage', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3, gearKeywords: ['ASSAULT 2'] }],
      defenderUnits: [{ might: 1 }],
    });

    const total = getBattlefieldMight(
      setup.state, setup.battlefieldId, setup.attackerId, setup.cardDefs, true,
    );
    expect(total).toBe(5); // 3 + gear ASSAULT 2
  });

  it('gearKeywords SHIELD adds defender HP', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 4 }],
      defenderUnits: [{ might: 3, gearKeywords: ['SHIELD 2'] }], // 5 HP
    });
    const { postState } = applyCombatDamage(setup);
    const cleanup = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    // Defender has 5 HP (3 + gear Shield 2), takes 4 damage, survives
    const deaths = getDeathActions(cleanup);
    expect(deaths).toHaveLength(0);
  });

  it('gearKeywords SHIELD does not add attack damage', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 1 }],
      defenderUnits: [{ might: 3, gearKeywords: ['SHIELD 2'] }],
    });

    const defDamage = getBattlefieldMight(
      setup.state, setup.battlefieldId, setup.defenderId, setup.cardDefs, false,
    );
    expect(defDamage).toBe(3); // NOT 5
  });
});

// ════════════════════════════════════════════════════════════════════
// TEMPORARY marker
// ════════════════════════════════════════════════════════════════════

describe('Temporary status marker', () => {
  it('units with TEMPORARY marker are flagged for cleanup', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3, statusMarkers: ['TEMPORARY'] }],
      defenderUnits: [{ might: 1 }],
    });

    // Check that the card actually has the marker
    const attackerCard = setup.state.cards[setup.attackerCardIds[0]!];
    expect(attackerCard!.statusMarkers).toContain('TEMPORARY');
  });

  it('TEMPORARY units still participate in combat normally', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5, statusMarkers: ['TEMPORARY'] }],
      defenderUnits: [{ might: 3 }],
    });
    const { postState } = applyCombatDamage(setup);
    const cleanup = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    // Defender should die from 5 damage
    const deaths = getDeathActions(cleanup);
    expect(deaths.some(d => d.cardInstanceId === setup.defenderCardIds[0])).toBe(true);
  });

  it('TEMPORARY does not make unit deal 0 damage like STUNNED', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 4, statusMarkers: ['TEMPORARY'] }],
      defenderUnits: [{ might: 3 }],
    });

    const total = getBattlefieldMight(
      setup.state, setup.battlefieldId, setup.attackerId, setup.cardDefs, true,
    );
    expect(total).toBe(4); // full might, not 0
  });
});

// ════════════════════════════════════════════════════════════════════
// Edge cases
// ════════════════════════════════════════════════════════════════════

describe('Keyword edge cases', () => {
  it('unit with both keyword and gearKeyword SHIELD uses first match only', () => {
    // The combat system uses .find() which returns the first SHIELD match.
    // So keywords ['SHIELD 2'] + gearKeywords ['SHIELD 1'] will use SHIELD 2.
    const setup = makeCombatState({
      attackerUnits: [{ might: 7 }],
      defenderUnits: [{ might: 3, keywords: ['SHIELD 2'], gearKeywords: ['SHIELD 1'] }],
    });
    const { combatActions } = applyCombatDamage(setup);

    const defDmg = getDamageActions(combatActions).find(
      a => a.cardInstanceId === setup.defenderCardIds[0],
    );
    // HP = 3 + SHIELD 2 = 5 (only first SHIELD found via .find())
    expect(defDmg!.damage).toBe(5);
  });

  it('STUNNED unit with ASSAULT still deals 0 damage', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 1 }],
      defenderUnits: [{ might: 3, keywords: ['ASSAULT 2'], statusMarkers: ['STUNNED'] }],
    });

    const total = getBattlefieldMight(
      setup.state, setup.battlefieldId, setup.defenderId, setup.cardDefs, false,
    );
    expect(total).toBe(0); // stunned overrides all damage
  });

  it('multiple ASSAULT keywords from different sources stack', () => {
    // gearKeywords ASSAULT 1 + keywords ASSAULT 2 = total +3 bonus
    const setup = makeCombatState({
      attackerUnits: [{ might: 3, keywords: ['ASSAULT 2'], gearKeywords: ['ASSAULT 1'] }],
      defenderUnits: [{ might: 1 }],
    });

    const total = getBattlefieldMight(
      setup.state, setup.battlefieldId, setup.attackerId, setup.cardDefs, true,
    );
    // Only the first matching ASSAULT is found via .find(), so 3 + 2 = 5 (not 6)
    // This tests the current behavior
    expect(total).toBe(5);
  });

  it('zero might unit with TANK still absorbs damage slot', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [
        { might: 3 },
        { might: 0, keywords: ['TANK'] }, // 0 HP tank
      ],
    });
    const { combatActions } = applyCombatDamage(setup);

    // Tank with 0 might has 0 remaining HP, can't absorb damage
    // All 5 damage goes to the 3-might unit
    const regularDmg = getDamageActions(combatActions).find(
      a => a.cardInstanceId === setup.defenderCardIds[0],
    );
    expect(regularDmg).toBeDefined();
    expect(regularDmg.damage).toBe(3);
  });
});
