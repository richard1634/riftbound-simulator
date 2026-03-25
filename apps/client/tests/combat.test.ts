import { describe, it, expect } from 'vitest';
import { Zone } from '@riftbound/engine';
import { resolveCombat, postCombatCleanup } from '../src/data/combat.js';
import { getEffectiveMight, getBattlefieldMight } from '../src/data/legalMoves.js';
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

function getScoreActions(actions: any[]) {
  return actions.filter(a => a.type === 'SET_SCORE');
}

function applyCombatDamage(setup: ReturnType<typeof makeCombatState>) {
  const { state, battlefieldId, attackerId, cardDefs } = setup;
  const combatActions = resolveCombat(state, battlefieldId, attackerId, cardDefs);

  // Apply damage to cards in state (simulate dispatch)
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

// ────────────────────────────────────────────
// 1. Basic Combat
// ────────────────────────────────────────────

describe('Basic Combat', () => {
  it('attacker wins: 5-might vs 3-might', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3 }],
    });
    const { combatActions, postState } = applyCombatDamage(setup);
    const cleanup = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    // Defender takes 5 damage (lethal on 3 might)
    const defDmg = getDamageActions(combatActions).find(a => a.cardInstanceId === setup.defenderCardIds[0]);
    expect(defDmg).toBeDefined();
    expect(defDmg.damage).toBe(3); // capped at defender's HP

    // Attacker takes 3 damage (non-lethal on 5 might)
    const atkDmg = getDamageActions(combatActions).find(a => a.cardInstanceId === setup.attackerCardIds[0]);
    expect(atkDmg).toBeDefined();
    expect(atkDmg.damage).toBe(3);

    // Defender dies, attacker survives
    const deaths = getDeathActions(cleanup);
    expect(deaths).toHaveLength(1);
    expect(deaths[0].cardInstanceId).toBe(setup.defenderCardIds[0]);
  });

  it('attacker loses: 3-might vs 5-might', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 5 }],
    });
    const { postState } = applyCombatDamage(setup);
    const cleanup = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    const deaths = getDeathActions(cleanup);
    expect(deaths).toHaveLength(1);
    expect(deaths[0].cardInstanceId).toBe(setup.attackerCardIds[0]);
  });

  it('mutual kill: 4-might vs 4-might', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 4 }],
      defenderUnits: [{ might: 4 }],
    });
    const { postState } = applyCombatDamage(setup);
    const cleanup = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    const deaths = getDeathActions(cleanup);
    expect(deaths).toHaveLength(2);

    // No conquest on mutual kill
    expect(getConquestActions(cleanup)).toHaveLength(0);
    expect(getScoreActions(cleanup)).toHaveLength(0);
  });

  it('overkill damage is capped at HP', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 10 }],
      defenderUnits: [{ might: 2 }],
    });
    const { combatActions } = applyCombatDamage(setup);

    const defDmg = getDamageActions(combatActions).find(a => a.cardInstanceId === setup.defenderCardIds[0]);
    expect(defDmg.damage).toBe(2); // capped at defender's remaining HP, not 10
  });
});

// ────────────────────────────────────────────
// 2. Buff/Debuff Interactions
// ────────────────────────────────────────────

describe('Buff/Debuff Interactions', () => {
  it('buff wins combat: 2-might with +3 modifier vs 3-might', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 2, mightModifier: 3 }], // 5 effective
      defenderUnits: [{ might: 3 }],
    });
    const { postState } = applyCombatDamage(setup);
    const cleanup = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    const deaths = getDeathActions(cleanup);
    expect(deaths).toHaveLength(1);
    expect(deaths[0].cardInstanceId).toBe(setup.defenderCardIds[0]);
  });

  it('debuff loses combat: 7-might with -4 modifier vs 5-might', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 7, mightModifier: -4 }], // 3 effective
    });
    const { postState } = applyCombatDamage(setup);
    const cleanup = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    const deaths = getDeathActions(cleanup);
    expect(deaths).toHaveLength(1);
    expect(deaths[0].cardInstanceId).toBe(setup.defenderCardIds[0]);
  });

  it('user reported bug: 2-might +3 buff vs 7-might -4 debuff', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 2, mightModifier: 3 }],  // 5 effective
      defenderUnits: [{ might: 7, mightModifier: -4 }], // 3 effective
    });
    const { combatActions, postState } = applyCombatDamage(setup);
    const cleanup = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    // Attacker deals 5 damage total, defender has 3 HP → defender dies
    // Defender deals 3 damage total, attacker has 5 HP → attacker survives
    const deaths = getDeathActions(cleanup);
    expect(deaths).toHaveLength(1);
    expect(deaths[0].cardInstanceId).toBe(setup.defenderCardIds[0]);

    // Attacker should survive with damage < 5
    const atkDmg = getDamageActions(combatActions).find(a => a.cardInstanceId === setup.attackerCardIds[0]);
    expect(atkDmg.damage).toBe(3);
  });

  it('debuff to 0 might is auto-dead', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 4, mightModifier: -4 }], // 0 effective
    });
    const { postState } = applyCombatDamage(setup);
    const cleanup = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    const deaths = getDeathActions(cleanup);
    expect(deaths.some(d => d.cardInstanceId === setup.defenderCardIds[0])).toBe(true);
  });

  it('debuff to negative might is auto-dead', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 2, mightModifier: -5 }], // -3 effective
    });
    const { postState } = applyCombatDamage(setup);
    const cleanup = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    const deaths = getDeathActions(cleanup);
    expect(deaths.some(d => d.cardInstanceId === setup.defenderCardIds[0])).toBe(true);
  });

  it('post-combat cleanup clears mightModifier on survivors', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5, mightModifier: 3 }], // 8 effective, will survive
      defenderUnits: [{ might: 2 }],
    });
    const { postState } = applyCombatDamage(setup);
    const cleanup = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    const modifierReset = cleanup.find(
      a => (a as any).type === 'SET_MIGHT_MODIFIER' && (a as any).cardInstanceId === setup.attackerCardIds[0]
    ) as any;
    expect(modifierReset).toBeDefined();
    expect(modifierReset.modifier).toBe(0);
  });
});

// ────────────────────────────────────────────
// 3. Keyword Combat Effects
// ────────────────────────────────────────────

describe('Keyword Combat Effects', () => {
  it('Shield adds to defender HP but not damage dealt', () => {
    // Defender: 3 might + SHIELD 2 = 5 HP, but only deals 3 damage
    const setup = makeCombatState({
      attackerUnits: [{ might: 4 }],
      defenderUnits: [{ might: 3, keywords: ['SHIELD 2'] }],
    });
    const { combatActions, postState } = applyCombatDamage(setup);
    const cleanup = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    // Defender deals 3 damage to attacker (not 5)
    const atkDmg = getDamageActions(combatActions).find(a => a.cardInstanceId === setup.attackerCardIds[0]);
    expect(atkDmg.damage).toBe(3); // only base might, no Shield bonus

    // Defender takes 4 damage but has 5 HP (3+Shield 2) → survives
    const defDmg = getDamageActions(combatActions).find(a => a.cardInstanceId === setup.defenderCardIds[0]);
    expect(defDmg.damage).toBe(4);

    // Attacker dies (4 might, took 3 damage... wait, 3 < 4, attacker survives)
    // Actually: attacker has 4 might, takes 3 damage → survives
    // Defender has 5 HP (3+2 shield), takes 4 damage → survives
    const deaths = getDeathActions(cleanup);
    expect(deaths).toHaveLength(0); // both survive
  });

  it('Shield does not help attackers', () => {
    // Attacker: 3 might + SHIELD 2 → should NOT have 5 HP when attacking
    const setup = makeCombatState({
      attackerUnits: [{ might: 3, keywords: ['SHIELD 2'] }],
      defenderUnits: [{ might: 4 }],
    });
    const { postState } = applyCombatDamage(setup);
    const cleanup = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    // Attacker has 3 HP (Shield doesn't help attackers), takes 4 damage → dies
    const deaths = getDeathActions(cleanup);
    expect(deaths).toHaveLength(1);
    expect(deaths[0].cardInstanceId).toBe(setup.attackerCardIds[0]);
  });

  it('Assault adds to attacker damage but not HP', () => {
    // Attacker: 3 might + ASSAULT 2 = deals 5 damage, but only 3 HP
    const setup = makeCombatState({
      attackerUnits: [{ might: 3, keywords: ['ASSAULT 2'] }],
      defenderUnits: [{ might: 4 }],
    });
    const { combatActions, postState } = applyCombatDamage(setup);
    const cleanup = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    // Attacker deals 5 damage (3 + assault 2), defender has 4 HP → defender dies
    const defDmg = getDamageActions(combatActions).find(a => a.cardInstanceId === setup.defenderCardIds[0]);
    expect(defDmg.damage).toBe(4); // capped at defender HP

    // Attacker takes 4 damage, has only 3 HP → dies (Assault doesn't add HP)
    const deaths = getDeathActions(cleanup);
    expect(deaths).toHaveLength(2); // both die — mutual kill
  });

  it('Assault does not help defenders', () => {
    // Defender: 3 might + ASSAULT 2 → should NOT deal 5 damage when defending
    const setup = makeCombatState({
      attackerUnits: [{ might: 4 }],
      defenderUnits: [{ might: 3, keywords: ['ASSAULT 2'] }],
    });
    const { combatActions } = applyCombatDamage(setup);

    // Defender deals only 3 damage (Assault doesn't apply when defending)
    const atkDmg = getDamageActions(combatActions).find(a => a.cardInstanceId === setup.attackerCardIds[0]);
    expect(atkDmg.damage).toBe(3);
  });

  it('Tank absorbs damage before non-Tank allies', () => {
    // Two defenders: Tank with 2 might, non-Tank with 4 might
    // Attacker deals 5 damage → Tank takes 2 (dies), non-Tank takes 3 (survives)
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [
        { might: 4 },                    // non-Tank (listed first)
        { might: 2, keywords: ['TANK'] }, // Tank (should absorb first despite being listed second)
      ],
    });
    const { combatActions } = applyCombatDamage(setup);

    const damages = getDamageActions(combatActions).filter(
      a => setup.defenderCardIds.includes(a.cardInstanceId)
    );

    // Tank (defenderCardIds[1]) should take damage first
    const tankDmg = damages.find(a => a.cardInstanceId === setup.defenderCardIds[1]);
    expect(tankDmg).toBeDefined();
    expect(tankDmg.damage).toBe(2); // full HP of tank

    // Non-tank takes remaining 3
    const nonTankDmg = damages.find(a => a.cardInstanceId === setup.defenderCardIds[0]);
    expect(nonTankDmg).toBeDefined();
    expect(nonTankDmg.damage).toBe(3);
  });

  it('Stunned unit deals 0 damage but can still die', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 5, statusMarkers: ['STUNNED'] }], // 0 damage dealt
    });
    const { combatActions, postState } = applyCombatDamage(setup);
    const cleanup = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    // Attacker takes 0 damage (stunned defender deals nothing)
    const atkDmg = getDamageActions(combatActions).filter(a => a.cardInstanceId === setup.attackerCardIds[0]);
    expect(atkDmg).toHaveLength(0); // no damage action for attacker

    // Defender still takes 3 damage
    const defDmg = getDamageActions(combatActions).find(a => a.cardInstanceId === setup.defenderCardIds[0]);
    expect(defDmg).toBeDefined();
    expect(defDmg.damage).toBe(3);

    // Defender survives (5 HP, 3 damage)
    const deaths = getDeathActions(cleanup);
    expect(deaths).toHaveLength(0);
  });

  it('Stunned marker cleared on surviving units after combat', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 2 }],
      defenderUnits: [{ might: 5, statusMarkers: ['STUNNED'] }],
    });
    const { postState } = applyCombatDamage(setup);
    const cleanup = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    const stunClear = cleanup.find(
      a => (a as any).type === 'REMOVE_STATUS_MARKER' && (a as any).cardInstanceId === setup.defenderCardIds[0]
    ) as any;
    expect(stunClear).toBeDefined();
    expect(stunClear.marker).toBe('STUNNED');
  });
});

// ────────────────────────────────────────────
// 4. Multi-Unit Combat
// ────────────────────────────────────────────

describe('Multi-Unit Combat', () => {
  it('damage overflows from killed unit to next', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 8 }],
      defenderUnits: [{ might: 3 }, { might: 3 }],
    });
    const { combatActions } = applyCombatDamage(setup);

    const defDamages = getDamageActions(combatActions).filter(
      a => setup.defenderCardIds.includes(a.cardInstanceId)
    );

    // First defender takes 3 (full HP), second takes remaining 5 (also dies)
    expect(defDamages).toHaveLength(2);
    expect(defDamages.find(a => a.cardInstanceId === setup.defenderCardIds[0])!.damage).toBe(3);
    expect(defDamages.find(a => a.cardInstanceId === setup.defenderCardIds[1])!.damage).toBe(3); // capped at HP
  });

  it('damage stops when exhausted: 4 vs [3, 3]', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 4 }],
      defenderUnits: [{ might: 3 }, { might: 3 }],
    });
    const { combatActions, postState } = applyCombatDamage(setup);
    const cleanup = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    // First defender takes 3 (dies), second takes 1 (survives)
    const defDamages = getDamageActions(combatActions).filter(
      a => setup.defenderCardIds.includes(a.cardInstanceId)
    );
    expect(defDamages.find(a => a.cardInstanceId === setup.defenderCardIds[0])!.damage).toBe(3);
    expect(defDamages.find(a => a.cardInstanceId === setup.defenderCardIds[1])!.damage).toBe(1);

    // First defender dies, second survives. Attacker also dies (takes 3+3=6 damage on 4 HP)
    const deaths = getDeathActions(cleanup);
    const defDeaths = deaths.filter(d => setup.defenderCardIds.includes(d.cardInstanceId));
    expect(defDeaths).toHaveLength(1);
    expect(defDeaths[0].cardInstanceId).toBe(setup.defenderCardIds[0]);
  });

  it('multiple attackers pool damage', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }, { might: 4 }], // 7 total
      defenderUnits: [{ might: 5 }],
    });
    const { combatActions, postState } = applyCombatDamage(setup);
    const cleanup = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    // Defender takes 5 damage (capped at HP from 7 total) → dies
    const defDmg = getDamageActions(combatActions).find(a => a.cardInstanceId === setup.defenderCardIds[0]);
    expect(defDmg!.damage).toBe(5);

    const deaths = getDeathActions(cleanup);
    expect(deaths.some(d => d.cardInstanceId === setup.defenderCardIds[0])).toBe(true);
  });

  it('Tank absorbs overflow before non-Tank in multi-unit', () => {
    // 6 damage vs Tank(2) + Regular(5) → Tank takes 2 (dies), Regular takes 4 (survives)
    const setup = makeCombatState({
      attackerUnits: [{ might: 6 }],
      defenderUnits: [
        { might: 5 },                     // non-Tank
        { might: 2, keywords: ['TANK'] },  // Tank
      ],
    });
    const { combatActions, postState } = applyCombatDamage(setup);
    const cleanup = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    const tankDmg = getDamageActions(combatActions).find(a => a.cardInstanceId === setup.defenderCardIds[1]);
    expect(tankDmg!.damage).toBe(2); // Tank absorbs first

    const regDmg = getDamageActions(combatActions).find(a => a.cardInstanceId === setup.defenderCardIds[0]);
    expect(regDmg!.damage).toBe(4); // Remaining 4 goes to regular

    // Tank dies. Attacker also dies (takes 2+5=7 damage on 6 HP)
    const deaths = getDeathActions(cleanup);
    const defDeaths = deaths.filter(d => setup.defenderCardIds.includes(d.cardInstanceId));
    expect(defDeaths).toHaveLength(1);
    expect(defDeaths[0].cardInstanceId).toBe(setup.defenderCardIds[1]);
  });
});

// ────────────────────────────────────────────
// 5. Gear Bonuses
// ────────────────────────────────────────────

describe('Gear Bonuses', () => {
  it('gearMightBonus adds to effective might', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3, gearMightBonus: 2 }], // 5 effective
      defenderUnits: [{ might: 4 }],
    });
    const { combatActions, postState } = applyCombatDamage(setup);
    const cleanup = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    // Defender takes 4 damage (capped at HP), attacker takes 4 damage on 5 HP → survives
    const deaths = getDeathActions(cleanup);
    expect(deaths).toHaveLength(1);
    expect(deaths[0].cardInstanceId).toBe(setup.defenderCardIds[0]);
  });

  it('gearKeywords Shield works for defenders', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 4 }],
      defenderUnits: [{ might: 3, gearKeywords: ['SHIELD 2'] }], // 5 HP when defending
    });
    const { postState } = applyCombatDamage(setup);
    const cleanup = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    // Defender has 5 HP (3 + gear Shield 2), takes 4 damage → survives
    const deaths = getDeathActions(cleanup);
    expect(deaths).toHaveLength(0);
  });
});

// ────────────────────────────────────────────
// 6. Conquest & Scoring
// ────────────────────────────────────────────

describe('Conquest & Scoring', () => {
  it('attacker conquers when all defenders die', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3 }],
    });
    const { postState } = applyCombatDamage(setup);
    const cleanup = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    const conquests = getConquestActions(cleanup);
    expect(conquests).toHaveLength(1);
    expect((conquests[0] as any).controlledBy).toBe(setup.attackerId);

    const scores = getScoreActions(cleanup);
    expect(scores).toHaveLength(1);
    expect((scores[0] as any).score).toBe(1);
  });

  it('no conquest on mutual kill', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 4 }],
      defenderUnits: [{ might: 4 }],
    });
    const { postState } = applyCombatDamage(setup);
    const cleanup = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    expect(getConquestActions(cleanup)).toHaveLength(0);
    expect(getScoreActions(cleanup)).toHaveLength(0);
  });

  it('no conquest if any defender survives', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 4 }],
      defenderUnits: [{ might: 3 }, { might: 5 }],
    });
    const { postState } = applyCombatDamage(setup);
    const cleanup = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    expect(getConquestActions(cleanup)).toHaveLength(0);
  });

  it('conquest score stacks with existing score', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 5 }],
      defenderUnits: [{ might: 3 }],
      attackerScore: 2,
    });
    const { postState } = applyCombatDamage(setup);
    const cleanup = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    const scores = getScoreActions(cleanup);
    expect(scores).toHaveLength(1);
    expect((scores[0] as any).score).toBe(3); // 2 + 1
  });
});

// ────────────────────────────────────────────
// 7. Pre-existing State
// ────────────────────────────────────────────

describe('Pre-existing State', () => {
  it('pre-existing damage reduces remaining HP', () => {
    // 5 might with 2 existing damage = 3 remaining HP
    const setup = makeCombatState({
      attackerUnits: [{ might: 2 }],
      defenderUnits: [{ might: 5, damage: 2 }], // only 3 HP left
    });
    const { combatActions } = applyCombatDamage(setup);

    const defDmg = getDamageActions(combatActions).find(a => a.cardInstanceId === setup.defenderCardIds[0]);
    expect(defDmg!.damage).toBe(4); // 2 existing + 2 new
  });

  it('pre-existing damage + debuff compound correctly', () => {
    // 6 might, -2 modifier = 4 effective, 2 existing damage = 2 HP left
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }],
      defenderUnits: [{ might: 6, mightModifier: -2, damage: 2 }], // 4 effective, 2 HP left
    });
    const { combatActions, postState } = applyCombatDamage(setup);
    const cleanup = postCombatCleanup(postState, setup.battlefieldId, setup.attackerId, setup.cardDefs);

    // Defender takes 2 more damage (capped at remaining HP), total 4 → dies (4 >= 4 effective)
    const defDmg = getDamageActions(combatActions).find(a => a.cardInstanceId === setup.defenderCardIds[0]);
    expect(defDmg!.damage).toBe(4); // 2 existing + 2 new

    const deaths = getDeathActions(cleanup);
    expect(deaths.some(d => d.cardInstanceId === setup.defenderCardIds[0])).toBe(true);
  });
});

// ────────────────────────────────────────────
// 8. getBattlefieldMight
// ────────────────────────────────────────────

describe('getBattlefieldMight', () => {
  it('sums might of all units for a player', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }, { might: 4 }],
      defenderUnits: [{ might: 1 }],
    });
    const total = getBattlefieldMight(setup.state, setup.battlefieldId, setup.attackerId, setup.cardDefs, false);
    expect(total).toBe(7);
  });

  it('excludes stunned units', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3 }, { might: 5, statusMarkers: ['STUNNED'] }],
      defenderUnits: [{ might: 1 }],
    });
    const total = getBattlefieldMight(setup.state, setup.battlefieldId, setup.attackerId, setup.cardDefs, false);
    expect(total).toBe(3); // only non-stunned unit
  });

  it('adds Assault bonus when attacking', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3, keywords: ['ASSAULT 2'] }],
      defenderUnits: [{ might: 1 }],
    });
    const total = getBattlefieldMight(setup.state, setup.battlefieldId, setup.attackerId, setup.cardDefs, true);
    expect(total).toBe(5);
  });

  it('does not add Assault when not attacking', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3, keywords: ['ASSAULT 2'] }],
      defenderUnits: [{ might: 1 }],
    });
    const total = getBattlefieldMight(setup.state, setup.battlefieldId, setup.attackerId, setup.cardDefs, false);
    expect(total).toBe(3);
  });

  it('does not add Shield to damage', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 1 }],
      defenderUnits: [{ might: 3, keywords: ['SHIELD 2'] }],
    });
    const total = getBattlefieldMight(setup.state, setup.battlefieldId, setup.defenderId, setup.cardDefs, false);
    expect(total).toBe(3); // NOT 5
  });

  it('clamps negative might to 0', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3, mightModifier: -5 }], // -2 effective → clamped to 0
      defenderUnits: [{ might: 1 }],
    });
    const total = getBattlefieldMight(setup.state, setup.battlefieldId, setup.attackerId, setup.cardDefs, false);
    expect(total).toBe(0);
  });

  it('includes mightModifier in damage', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3, mightModifier: 2 }],
      defenderUnits: [{ might: 1 }],
    });
    const total = getBattlefieldMight(setup.state, setup.battlefieldId, setup.attackerId, setup.cardDefs, false);
    expect(total).toBe(5);
  });

  it('includes gearMightBonus in damage', () => {
    const setup = makeCombatState({
      attackerUnits: [{ might: 3, gearMightBonus: 2 }],
      defenderUnits: [{ might: 1 }],
    });
    const total = getBattlefieldMight(setup.state, setup.battlefieldId, setup.attackerId, setup.cardDefs, false);
    expect(total).toBe(5);
  });
});

// ────────────────────────────────────────────
// 9. getEffectiveMight
// ────────────────────────────────────────────

describe('getEffectiveMight', () => {
  it('returns base might with no modifiers', () => {
    const card = makeCard({ instanceId: 'c1', definitionId: 'd1', ownerId: 'p1' });
    const def = makeCardDef({ id: 'd1', might: 5 });
    expect(getEffectiveMight(card, def)).toBe(5);
  });

  it('adds mightModifier', () => {
    const card = makeCard({ instanceId: 'c1', definitionId: 'd1', ownerId: 'p1', mightModifier: 3 });
    const def = makeCardDef({ id: 'd1', might: 5 });
    expect(getEffectiveMight(card, def)).toBe(8);
  });

  it('subtracts negative mightModifier', () => {
    const card = makeCard({ instanceId: 'c1', definitionId: 'd1', ownerId: 'p1', mightModifier: -3 });
    const def = makeCardDef({ id: 'd1', might: 5 });
    expect(getEffectiveMight(card, def)).toBe(2);
  });

  it('adds gearMightBonus', () => {
    const card = makeCard({ instanceId: 'c1', definitionId: 'd1', ownerId: 'p1', gearMightBonus: 2 });
    const def = makeCardDef({ id: 'd1', might: 5 });
    expect(getEffectiveMight(card, def)).toBe(7);
  });

  it('returns 0 for null might', () => {
    const card = makeCard({ instanceId: 'c1', definitionId: 'd1', ownerId: 'p1' });
    const def = makeCardDef({ id: 'd1', might: null });
    expect(getEffectiveMight(card, def)).toBe(0);
  });
});
