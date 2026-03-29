import { describe, it, expect } from 'vitest';
import {
  parseSpellEffects,
  parseInnateKeywords,
  parseUnitETBEffects,
  totalTargetsNeeded,
  isCounterSpell,
  type SpellEffect,
} from '../src/data/spellParser.js';

// ── Helpers ──

function findEffect(effects: SpellEffect[], type: string) {
  return effects.find(e => e.type === type);
}

function findEffects(effects: SpellEffect[], type: string) {
  return effects.filter(e => e.type === type);
}

/** Create a minimal mock CardDefinition with given keywords. */
function mockDef(keywords: { keyword: string; value: number | null }[]): any {
  return { keywords, text: '', structuredAbilities: [] };
}

// ────────────────────────────────────────────
// parseInnateKeywords (now accepts CardDefinition)
// ────────────────────────────────────────────

describe('parseInnateKeywords', () => {
  it('parses TANK keyword', () => {
    expect(parseInnateKeywords(mockDef([{ keyword: 'TANK', value: null }]))).toEqual(['TANK']);
  });

  it('parses DEFLECT keyword', () => {
    expect(parseInnateKeywords(mockDef([{ keyword: 'DEFLECT', value: null }]))).toEqual(['DEFLECT']);
  });

  it('parses GANKING keyword', () => {
    expect(parseInnateKeywords(mockDef([{ keyword: 'GANKING', value: null }]))).toEqual(['GANKING']);
  });

  it('parses ACCELERATE keyword', () => {
    expect(parseInnateKeywords(mockDef([{ keyword: 'ACCELERATE', value: null }]))).toEqual(['ACCELERATE']);
  });

  it('parses SHIELD without value', () => {
    expect(parseInnateKeywords(mockDef([{ keyword: 'SHIELD', value: null }]))).toEqual(['SHIELD']);
  });

  it('parses SHIELD with value', () => {
    expect(parseInnateKeywords(mockDef([{ keyword: 'SHIELD', value: 2 }]))).toEqual(['SHIELD 2']);
  });

  it('parses ASSAULT without value', () => {
    expect(parseInnateKeywords(mockDef([{ keyword: 'ASSAULT', value: null }]))).toEqual(['ASSAULT']);
  });

  it('parses ASSAULT with value', () => {
    expect(parseInnateKeywords(mockDef([{ keyword: 'ASSAULT', value: 3 }]))).toEqual(['ASSAULT 3']);
  });

  it('parses multiple keywords', () => {
    const result = parseInnateKeywords(mockDef([
      { keyword: 'TANK', value: null },
      { keyword: 'SHIELD', value: 2 },
      { keyword: 'ACCELERATE', value: null },
    ]));
    expect(result).toContain('TANK');
    expect(result).toContain('SHIELD 2');
    expect(result).toContain('ACCELERATE');
  });

  it('returns empty for def with no combat keywords', () => {
    expect(parseInnateKeywords(mockDef([{ keyword: 'LEGION', value: null }]))).toEqual([]);
  });

  it('returns empty for def with no keywords', () => {
    expect(parseInnateKeywords(mockDef([]))).toEqual([]);
  });
});

// ────────────────────────────────────────────
// Counter spells
// ────────────────────────────────────────────

describe('Counter spells', () => {
  it('parses "Counter a spell"', () => {
    const effects = parseSpellEffects('Counter a spell.');
    const counter = findEffect(effects, 'COUNTER');
    expect(counter).toBeDefined();
    expect(counter!.targets).toBe(1);
    expect(counter!.targetType).toBe('SPELL');
  });

  it('isCounterSpell returns true for counters', () => {
    const effects = parseSpellEffects('Counter a spell.');
    expect(isCounterSpell(effects)).toBe(true);
  });

  it('isCounterSpell returns false for non-counters', () => {
    const effects = parseSpellEffects('Deal 3 damage to an enemy unit.');
    expect(isCounterSpell(effects)).toBe(false);
  });
});

// ────────────────────────────────────────────
// Stun
// ────────────────────────────────────────────

describe('Stun', () => {
  it('parses "Stun a unit"', () => {
    const effects = parseSpellEffects('Stun a unit.');
    const stun = findEffect(effects, 'STUN');
    expect(stun).toBeDefined();
    expect(stun!.targets).toBe(1);
    expect(stun!.temporary).toBe(true); // stun is always temporary
  });

  it('parses "Stun an enemy unit"', () => {
    const effects = parseSpellEffects('Stun an enemy unit.');
    const stun = findEffect(effects, 'STUN');
    expect(stun).toBeDefined();
    expect(stun!.targetType).toBe('ENEMY_UNIT');
  });

  it('parses [Stun] keyword style', () => {
    const effects = parseSpellEffects('[Stun] the target.');
    const stun = findEffect(effects, 'STUN');
    expect(stun).toBeDefined();
  });
});

// ────────────────────────────────────────────
// Damage
// ────────────────────────────────────────────

describe('Damage', () => {
  it('parses "Deal 3 damage to an enemy unit"', () => {
    const effects = parseSpellEffects('Deal 3 damage to an enemy unit.');
    const dmg = findEffect(effects, 'DAMAGE');
    expect(dmg).toBeDefined();
    expect(dmg!.amount).toBe(3);
    expect(dmg!.targets).toBe(1);
    expect(dmg!.targetType).toBe('ENEMY_UNIT');
  });

  it('parses "Deal 5 damage"', () => {
    const effects = parseSpellEffects('Deal 5 damage.');
    const dmg = findEffect(effects, 'DAMAGE');
    expect(dmg).toBeDefined();
    expect(dmg!.amount).toBe(5);
  });

  it('parses AoE damage: "Deal 2 to all enemy units"', () => {
    const effects = parseSpellEffects('Deal 2 to all enemy units.');
    const dmg = findEffect(effects, 'DAMAGE');
    expect(dmg).toBeDefined();
    expect(dmg!.amount).toBe(2);
    expect(dmg!.targets).toBe(0); // AoE = no manual targets
    expect(dmg!.aoeScope).toBeTruthy();
  });

  it('parses multi-line damage (Falling Star style)', () => {
    const text = 'Deal 3 to an enemy unit.\nDeal 2 to all enemy units.';
    const effects = parseSpellEffects(text);
    const damages = findEffects(effects, 'DAMAGE');
    expect(damages).toHaveLength(2);
    expect(damages[0]!.amount).toBe(3);
    expect(damages[1]!.amount).toBe(2);
  });

  it('parses challenge: "deal damage equal to their Mights to each other"', () => {
    const effects = parseSpellEffects('Choose 2 units. They deal damage equal to their Mights to each other.');
    const dmg = findEffect(effects, 'DAMAGE');
    expect(dmg).toBeDefined();
    expect(dmg!.amount).toBe(-1); // -1 = use target's might
    expect(dmg!.targets).toBe(2);
  });
});

// ────────────────────────────────────────────
// Buff Might
// ────────────────────────────────────────────

describe('Buff Might', () => {
  it('parses "Give a friendly unit +3 Might this turn"', () => {
    const effects = parseSpellEffects('Give a friendly unit +3 Might this turn.');
    const buff = findEffect(effects, 'BUFF_MIGHT');
    expect(buff).toBeDefined();
    expect(buff!.amount).toBe(3);
    expect(buff!.targets).toBe(1);
    expect(buff!.temporary).toBe(true);
    expect(buff!.targetType).toBe('FRIENDLY_UNIT');
  });

  it('parses permanent buff "+2 Might"', () => {
    const effects = parseSpellEffects('Give a friendly unit +2 Might.');
    const buff = findEffect(effects, 'BUFF_MIGHT');
    expect(buff).toBeDefined();
    expect(buff!.amount).toBe(2);
    expect(buff!.temporary).toBe(false);
  });

  it('parses AoE buff: "Give friendly units +2 Might this turn"', () => {
    const effects = parseSpellEffects('Give friendly units +2 Might this turn.');
    const buff = findEffect(effects, 'BUFF_MIGHT');
    expect(buff).toBeDefined();
    expect(buff!.amount).toBe(2);
    expect(buff!.targets).toBe(0); // AoE
    expect(buff!.aoeScope).toBe('ALL_FRIENDLY');
  });

  it('parses two-target buff: "Give two friendly units each +2 Might"', () => {
    const effects = parseSpellEffects('Give two friendly units each +2 Might this turn.');
    const buff = findEffect(effects, 'BUFF_MIGHT');
    expect(buff).toBeDefined();
    expect(buff!.amount).toBe(2);
    expect(buff!.targets).toBe(2);
  });
});

// ────────────────────────────────────────────
// Debuff Might
// ────────────────────────────────────────────

describe('Debuff Might', () => {
  it('parses "Give an enemy unit -3 Might this turn"', () => {
    const effects = parseSpellEffects('Give an enemy unit -3 Might this turn.');
    const debuff = findEffect(effects, 'DEBUFF_MIGHT');
    expect(debuff).toBeDefined();
    expect(debuff!.amount).toBe(3);
    expect(debuff!.targets).toBe(1);
    expect(debuff!.temporary).toBe(true);
    expect(debuff!.targetType).toBe('ENEMY_UNIT');
  });

  it('parses minimum might floor: "to a minimum of 1 Might"', () => {
    const effects = parseSpellEffects('Give enemy units -3 Might this turn, to a minimum of 1 Might.');
    const debuff = findEffect(effects, 'DEBUFF_MIGHT');
    expect(debuff).toBeDefined();
    expect(debuff!.minimumMight).toBe(1);
  });

  it('parses AoE debuff: "Give enemy units -3 Might" (TTW pattern)', () => {
    const effects = parseSpellEffects('Give enemy units -3 Might this turn, to a minimum of 1 Might.');
    const debuff = findEffect(effects, 'DEBUFF_MIGHT');
    expect(debuff).toBeDefined();
    expect(debuff!.amount).toBe(3);
    expect(debuff!.targets).toBe(0); // AoE
    expect(debuff!.aoeScope).toBe('ALL_ENEMY');
    expect(debuff!.minimumMight).toBe(1);
  });

  it('no minimum when not specified', () => {
    const effects = parseSpellEffects('Give an enemy unit -2 Might this turn.');
    const debuff = findEffect(effects, 'DEBUFF_MIGHT');
    expect(debuff).toBeDefined();
    expect(debuff!.minimumMight).toBeNull();
  });
});

// ────────────────────────────────────────────
// Double Might
// ────────────────────────────────────────────

describe('Double Might', () => {
  it('parses "Double a friendly unit\'s Might"', () => {
    const effects = parseSpellEffects("Double a friendly unit's Might this turn.");
    const dm = findEffect(effects, 'DOUBLE_MIGHT');
    expect(dm).toBeDefined();
    expect(dm!.targets).toBe(1);
    expect(dm!.targetType).toBe('FRIENDLY_UNIT');
    expect(dm!.temporary).toBe(true);
  });
});

// ────────────────────────────────────────────
// Grant Keywords (Assault, Shield, Tank, Deflect, Ganking)
// ────────────────────────────────────────────

describe('Grant Keywords', () => {
  it('parses "Give a friendly unit [Assault 2]"', () => {
    const effects = parseSpellEffects('Give a friendly unit [Assault 2] this turn.');
    const assault = findEffect(effects, 'ASSAULT');
    expect(assault).toBeDefined();
    expect(assault!.amount).toBe(2);
    expect(assault!.temporary).toBe(true);
  });

  it('parses "Give a friendly unit [Shield 3]"', () => {
    const effects = parseSpellEffects('Give a friendly unit [Shield 3] this turn.');
    const shield = findEffect(effects, 'SHIELD');
    expect(shield).toBeDefined();
    expect(shield!.amount).toBe(3);
  });

  it('parses "Give a unit [Tank]"', () => {
    const effects = parseSpellEffects('Give a friendly unit [Tank] this turn.');
    const tank = findEffect(effects, 'TANK');
    expect(tank).toBeDefined();
    expect(tank!.temporary).toBe(true);
  });

  it('parses "Give a unit [Deflect]"', () => {
    const effects = parseSpellEffects('Give a friendly unit [Deflect].');
    const deflect = findEffect(effects, 'DEFLECT');
    expect(deflect).toBeDefined();
  });

  it('parses "Give a unit [Ganking]"', () => {
    const effects = parseSpellEffects('Give a friendly unit [Ganking].');
    const ganking = findEffect(effects, 'GANKING');
    expect(ganking).toBeDefined();
  });

  it('parses [Assault] without value as 1', () => {
    const effects = parseSpellEffects('Give a friendly unit [Assault] this turn.');
    const assault = findEffect(effects, 'ASSAULT');
    expect(assault).toBeDefined();
    expect(assault!.amount).toBe(1);
  });

  it('parses [Shield] without value as 1', () => {
    const effects = parseSpellEffects('Give a friendly unit [Shield] this turn.');
    const shield = findEffect(effects, 'SHIELD');
    expect(shield).toBeDefined();
    expect(shield!.amount).toBe(1);
  });
});

// ────────────────────────────────────────────
// Temporary marker
// ────────────────────────────────────────────

describe('Temporary marker', () => {
  it('parses "Give [Temporary]"', () => {
    const effects = parseSpellEffects('Give a unit [Temporary].');
    const temp = findEffect(effects, 'TEMPORARY');
    expect(temp).toBeDefined();
    expect(temp!.targets).toBe(1);
  });
});

// ────────────────────────────────────────────
// Kill
// ────────────────────────────────────────────

describe('Kill', () => {
  it('parses "Kill a unit"', () => {
    const effects = parseSpellEffects('Kill a unit at a battlefield.');
    const kill = findEffect(effects, 'KILL');
    expect(kill).toBeDefined();
    expect(kill!.targets).toBe(1);
  });

  it('parses "Kill an enemy unit"', () => {
    const effects = parseSpellEffects('Kill an enemy unit.');
    const kill = findEffect(effects, 'KILL');
    expect(kill).toBeDefined();
    expect(kill!.targetType).toBe('ENEMY_UNIT');
  });

  it('does not produce Kill for counter spells', () => {
    // Counter spell text might contain "kill" incidentally — shouldn't double-trigger
    const effects = parseSpellEffects('Counter a spell.');
    expect(findEffect(effects, 'KILL')).toBeUndefined();
  });
});

// ────────────────────────────────────────────
// Bounce (return to hand)
// ────────────────────────────────────────────

describe('Bounce to hand', () => {
  it('parses "Return a unit to its owner\'s hand"', () => {
    const effects = parseSpellEffects("Return a unit to its owner's hand.");
    const bounce = findEffect(effects, 'BOUNCE_HAND');
    expect(bounce).toBeDefined();
    expect(bounce!.targets).toBe(1);
  });

  it('parses two-target bounce: "a friendly unit and an enemy unit"', () => {
    const effects = parseSpellEffects("Return a friendly unit and an enemy unit to their owner's hand.");
    const bounce = findEffect(effects, 'BOUNCE_HAND');
    expect(bounce).toBeDefined();
    expect(bounce!.targets).toBe(2);
  });

  it('parses enemy-only bounce', () => {
    const effects = parseSpellEffects("Return an enemy unit to its owner's hand.");
    const bounce = findEffect(effects, 'BOUNCE_HAND');
    expect(bounce).toBeDefined();
    expect(bounce!.targetType).toBe('ENEMY_UNIT');
  });
});

// ────────────────────────────────────────────
// Recall to base
// ────────────────────────────────────────────

describe('Recall to base', () => {
  it('parses "Move a unit to its base"', () => {
    const effects = parseSpellEffects('Move a unit at a battlefield to its base.');
    const recall = findEffect(effects, 'RECALL_BASE');
    expect(recall).toBeDefined();
    expect(recall!.targets).toBe(1);
    expect(recall!.targetLocation).toBe('BATTLEFIELD');
  });

  it('parses "Move up to 2 friendly units to base"', () => {
    const effects = parseSpellEffects('Move up to 2 friendly units at a battlefield to base.');
    const recall = findEffect(effects, 'RECALL_BASE');
    expect(recall).toBeDefined();
    expect(recall!.targets).toBe(2);
  });
});

// ────────────────────────────────────────────
// Draw
// ────────────────────────────────────────────

describe('Draw', () => {
  it('parses "Draw 2"', () => {
    const effects = parseSpellEffects('Draw 2.');
    const draw = findEffect(effects, 'DRAW');
    expect(draw).toBeDefined();
    expect(draw!.amount).toBe(2);
    expect(draw!.targets).toBe(0);
  });

  it('parses "Draw 1"', () => {
    const effects = parseSpellEffects('Draw 1.');
    const draw = findEffect(effects, 'DRAW');
    expect(draw).toBeDefined();
    expect(draw!.amount).toBe(1);
  });
});

// ────────────────────────────────────────────
// Target location detection
// ────────────────────────────────────────────

describe('Target location', () => {
  it('detects battlefield target: "unit at a battlefield"', () => {
    const effects = parseSpellEffects('Kill a unit at a battlefield.');
    const kill = findEffect(effects, 'KILL');
    expect(kill!.targetLocation).toBe('BATTLEFIELD');
  });

  it('detects base target: "unit at a base"', () => {
    const effects = parseSpellEffects('Deal 3 to a unit at a base.');
    const dmg = findEffect(effects, 'DAMAGE');
    expect(dmg!.targetLocation).toBe('BASE');
  });

  it('defaults to ANY when no location', () => {
    const effects = parseSpellEffects('Deal 3 damage to an enemy unit.');
    const dmg = findEffect(effects, 'DAMAGE');
    expect(dmg!.targetLocation).toBe('ANY');
  });
});

// ────────────────────────────────────────────
// AoE scope detection
// ────────────────────────────────────────────

describe('AoE scope', () => {
  it('detects ALL_ENEMY: "all enemy units"', () => {
    const effects = parseSpellEffects('Deal 2 to all enemy units.');
    const dmg = findEffect(effects, 'DAMAGE');
    expect(dmg!.aoeScope).toBe('ALL_ENEMY');
  });

  it('detects ALL_ENEMY_AT_BF: "all enemy units at a battlefield"', () => {
    const effects = parseSpellEffects('Deal 2 to all enemy units at a battlefield.');
    const dmg = findEffect(effects, 'DAMAGE');
    expect(dmg!.aoeScope).toBe('ALL_ENEMY_AT_BF');
  });

  it('detects ALL_FRIENDLY: "Give friendly units +2 Might"', () => {
    const effects = parseSpellEffects('Give friendly units +2 Might this turn.');
    const buff = findEffect(effects, 'BUFF_MIGHT');
    expect(buff!.aoeScope).toBe('ALL_FRIENDLY');
  });

  it('detects ALL_ENEMY for debuff: "Give enemy units -3 Might"', () => {
    const effects = parseSpellEffects('Give enemy units -3 Might this turn.');
    const debuff = findEffect(effects, 'DEBUFF_MIGHT');
    expect(debuff!.aoeScope).toBe('ALL_ENEMY');
  });

  it('detects ALL_UNITS: "to ALL units"', () => {
    const effects = parseSpellEffects('Deal 3 to ALL units at battlefields.');
    const dmg = findEffect(effects, 'DAMAGE');
    expect(dmg!.aoeScope).toBeTruthy();
  });

  it('single target returns null aoeScope', () => {
    const effects = parseSpellEffects('Deal 3 to an enemy unit.');
    const dmg = findEffect(effects, 'DAMAGE');
    expect(dmg!.aoeScope).toBeNull();
  });
});

// ────────────────────────────────────────────
// Temporary flag ("this turn")
// ────────────────────────────────────────────

describe('Temporary flag', () => {
  it('"this turn" sets temporary=true on buffs', () => {
    const effects = parseSpellEffects('Give a friendly unit +3 Might this turn.');
    expect(findEffect(effects, 'BUFF_MIGHT')!.temporary).toBe(true);
  });

  it('no "this turn" sets temporary=false on buffs', () => {
    const effects = parseSpellEffects('Give a friendly unit +3 Might.');
    expect(findEffect(effects, 'BUFF_MIGHT')!.temporary).toBe(false);
  });

  it('"this turn" sets temporary=true on keyword grants', () => {
    const effects = parseSpellEffects('Give a friendly unit [Assault 2] this turn.');
    expect(findEffect(effects, 'ASSAULT')!.temporary).toBe(true);
  });
});

// ────────────────────────────────────────────
// Multi-effect spells
// ────────────────────────────────────────────

describe('Multi-effect spells', () => {
  it('parses damage + draw together', () => {
    const effects = parseSpellEffects('Deal 3 to an enemy unit. Draw 1.');
    expect(findEffect(effects, 'DAMAGE')).toBeDefined();
    expect(findEffect(effects, 'DRAW')).toBeDefined();
    expect(effects).toHaveLength(2);
  });

  it('parses stun + damage together', () => {
    const effects = parseSpellEffects('Stun an enemy unit and deal 2 damage.');
    expect(findEffect(effects, 'STUN')).toBeDefined();
    expect(findEffect(effects, 'DAMAGE')).toBeDefined();
  });

  it('parses buff + draw together', () => {
    const effects = parseSpellEffects('Give a friendly unit +2 Might. Draw 1.');
    expect(findEffect(effects, 'BUFF_MIGHT')).toBeDefined();
    expect(findEffect(effects, 'DRAW')).toBeDefined();
  });
});

// ────────────────────────────────────────────
// ETB effects (parseUnitETBEffects)
// ────────────────────────────────────────────

describe('parseUnitETBEffects', () => {
  it('parses "When you play me, deal 2 to an enemy unit"', () => {
    const effects = parseUnitETBEffects('When you play me, deal 2 to an enemy unit.');
    const dmg = findEffect(effects, 'DAMAGE');
    expect(dmg).toBeDefined();
    expect(dmg!.amount).toBe(2);
  });

  it('parses "When you play me, draw 2"', () => {
    const effects = parseUnitETBEffects('When you play me, draw 2.');
    const draw = findEffect(effects, 'DRAW');
    expect(draw).toBeDefined();
    expect(draw!.amount).toBe(2);
  });

  it('parses TTW-style ETB: debuff all enemy units', () => {
    const effects = parseUnitETBEffects('When you play me, give enemy units -3 Might this turn, to a minimum of 1 Might.');
    const debuff = findEffect(effects, 'DEBUFF_MIGHT');
    expect(debuff).toBeDefined();
    expect(debuff!.amount).toBe(3);
    expect(debuff!.minimumMight).toBe(1);
    expect(debuff!.aoeScope).toBe('ALL_ENEMY');
  });

  it('returns empty for text without ETB trigger', () => {
    const effects = parseUnitETBEffects('[Tank] [Shield 2]');
    expect(effects).toHaveLength(0);
  });

  it('returns empty for empty text', () => {
    expect(parseUnitETBEffects('')).toHaveLength(0);
  });
});

// ────────────────────────────────────────────
// Utility functions
// ────────────────────────────────────────────

describe('totalTargetsNeeded', () => {
  it('sums all targets from effects', () => {
    const effects = parseSpellEffects('Deal 3 to an enemy unit. Draw 1.');
    // DAMAGE has 1 target, DRAW has 0 targets
    expect(totalTargetsNeeded(effects)).toBe(1);
  });

  it('returns 0 for AoE-only effects', () => {
    const effects = parseSpellEffects('Give friendly units +2 Might this turn.');
    expect(totalTargetsNeeded(effects)).toBe(0);
  });

  it('returns 2 for two-target spells', () => {
    const effects = parseSpellEffects('Give two friendly units each +2 Might this turn.');
    expect(totalTargetsNeeded(effects)).toBe(2);
  });
});

// ────────────────────────────────────────────
// Fallback / OTHER
// ────────────────────────────────────────────

describe('Fallback to OTHER', () => {
  it('returns OTHER for unparseable text', () => {
    const effects = parseSpellEffects('Do something completely custom and weird.');
    expect(effects).toHaveLength(1);
    expect(effects[0]!.type).toBe('OTHER');
  });
});

// ────────────────────────────────────────────
// Real card text examples
// ────────────────────────────────────────────

describe('Real card examples', () => {
  it('Cleave: "+3 Might this turn"', () => {
    const effects = parseSpellEffects('Give a friendly unit +3 Might this turn.');
    const buff = findEffect(effects, 'BUFF_MIGHT');
    expect(buff).toBeDefined();
    expect(buff!.amount).toBe(3);
    expect(buff!.temporary).toBe(true);
    expect(buff!.targets).toBe(1);
    expect(buff!.targetType).toBe('FRIENDLY_UNIT');
  });

  it('TTW ETB: AoE debuff with minimum', () => {
    const effects = parseUnitETBEffects(
      '[Accelerate]\nWhen you play me, give enemy units -3 Might this turn, to a minimum of 1 Might.'
    );
    const debuff = findEffect(effects, 'DEBUFF_MIGHT');
    expect(debuff).toBeDefined();
    expect(debuff!.amount).toBe(3);
    expect(debuff!.minimumMight).toBe(1);
    expect(debuff!.aoeScope).toBe('ALL_ENEMY');
    expect(debuff!.temporary).toBe(true);
  });

  it('Back to Back: two-target buff', () => {
    const effects = parseSpellEffects('Give two friendly units each +2 Might this turn.');
    const buff = findEffect(effects, 'BUFF_MIGHT');
    expect(buff!.amount).toBe(2);
    expect(buff!.targets).toBe(2);
    expect(buff!.temporary).toBe(true);
  });

  it('Counterspell: counter a spell', () => {
    const effects = parseSpellEffects('[Reaction] Counter a spell.');
    expect(isCounterSpell(effects)).toBe(true);
    expect(findEffect(effects, 'COUNTER')!.targetType).toBe('SPELL');
  });

  it('Last Stand: double might', () => {
    const effects = parseSpellEffects("Double a friendly unit's Might this turn.");
    const dm = findEffect(effects, 'DOUBLE_MIGHT');
    expect(dm).toBeDefined();
    expect(dm!.temporary).toBe(true);
  });
});
