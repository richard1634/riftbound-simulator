import { describe, it, expect } from 'vitest';
import {
  parseSpellEffects,
  parseInnateKeywords,
  parseUnitETBEffects,
  totalTargetsNeeded,
  isCounterSpell,
  structuredToSpellEffects,
  type SpellEffect,
} from '../src/data/spellParser.js';

// ── Helpers ──

function findEffect(effects: SpellEffect[], type: string) {
  return effects.find(e => e.type === type);
}

/** Create a minimal mock CardDefinition with given keywords. */
function mockDef(keywords: { keyword: string; value: number | null }[]): any {
  return { keywords, text: '', structuredAbilities: [] };
}

// ────────────────────────────────────────────
// parseInnateKeywords (reads from def.keywords)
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
// structuredToSpellEffects (converts structured abilities to SpellEffect[])
// ────────────────────────────────────────────

describe('structuredToSpellEffects', () => {
  it('converts DAMAGE effect', () => {
    const abilities = [{
      id: 'cast', trigger: { kind: 'CAST' }, cost: null, condition: null,
      effects: [{ type: 'DAMAGE', target: { targetType: 'ENEMY_UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] }, amount: 3, splitAmong: false }],
      text: 'Deal 3 damage',
    }];
    const effects = structuredToSpellEffects(abilities as any, 'CAST');
    expect(effects).toHaveLength(1);
    expect(effects[0]!.type).toBe('DAMAGE');
    expect(effects[0]!.amount).toBe(3);
    expect(effects[0]!.targetType).toBe('ENEMY_UNIT');
  });

  it('converts BUFF_MIGHT with temporary flag', () => {
    const abilities = [{
      id: 'cast', trigger: { kind: 'CAST' }, cost: null, condition: null,
      effects: [{ type: 'BUFF_MIGHT', target: { targetType: 'FRIENDLY_UNIT', location: 'BATTLEFIELD', count: 1, upTo: false, scope: null, filters: [] }, amount: 2, temporary: true }],
      text: '+2 Might this turn',
    }];
    const effects = structuredToSpellEffects(abilities as any, 'CAST');
    expect(effects).toHaveLength(1);
    expect(effects[0]!.type).toBe('BUFF_MIGHT');
    expect(effects[0]!.amount).toBe(2);
    expect(effects[0]!.temporary).toBe(true);
  });

  it('converts COUNTER effect', () => {
    const abilities = [{
      id: 'cast', trigger: { kind: 'CAST' }, cost: null, condition: null,
      effects: [{ type: 'COUNTER', target: { targetType: 'SPELL', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] } }],
      text: 'Counter a spell',
    }];
    const effects = structuredToSpellEffects(abilities as any, 'CAST');
    expect(effects).toHaveLength(1);
    expect(effects[0]!.type).toBe('COUNTER');
  });

  it('converts KILL effect', () => {
    const abilities = [{
      id: 'cast', trigger: { kind: 'CAST' }, cost: null, condition: null,
      effects: [{ type: 'KILL', target: { targetType: 'UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] } }],
      text: 'Kill a unit',
    }];
    const effects = structuredToSpellEffects(abilities as any, 'CAST');
    expect(effects).toHaveLength(1);
    expect(effects[0]!.type).toBe('KILL');
  });

  it('converts DRAW effect', () => {
    const abilities = [{
      id: 'cast', trigger: { kind: 'CAST' }, cost: null, condition: null,
      effects: [{ type: 'DRAW', count: 2, player: 'CONTROLLER' }],
      text: 'Draw 2',
    }];
    const effects = structuredToSpellEffects(abilities as any, 'CAST');
    expect(effects).toHaveLength(1);
    expect(effects[0]!.type).toBe('DRAW');
    expect(effects[0]!.amount).toBe(2);
  });

  it('skips ALWAYS trigger abilities', () => {
    const abilities = [
      { id: 'kw', trigger: { kind: 'ALWAYS' }, cost: null, condition: null, effects: [{ type: 'GRANT_KEYWORD', keyword: 'TANK', value: null, temporary: false, target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] } }], text: '[TANK]' },
      { id: 'cast', trigger: { kind: 'CAST' }, cost: null, condition: null, effects: [{ type: 'DAMAGE', target: { targetType: 'ENEMY_UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] }, amount: 2, splitAmong: false }], text: 'Deal 2' },
    ];
    const effects = structuredToSpellEffects(abilities as any, 'CAST');
    expect(effects).toHaveLength(1);
    expect(effects[0]!.type).toBe('DAMAGE');
  });

  it('returns OTHER for abilities with no convertible effects', () => {
    const abilities = [{
      id: 'cast', trigger: { kind: 'CAST' }, cost: null, condition: null,
      effects: [{ type: 'MANUAL', description: 'Complex effect' }],
      text: 'Do something complex',
    }];
    const effects = structuredToSpellEffects(abilities as any, 'CAST');
    expect(effects).toHaveLength(1);
    expect(effects[0]!.type).toBe('OTHER');
  });
});

// ────────────────────────────────────────────
// parseSpellEffects / parseUnitETBEffects
// ────────────────────────────────────────────

describe('parseSpellEffects with structured data', () => {
  it('returns OTHER for text-only input (no regex fallback)', () => {
    const effects = parseSpellEffects('Deal 3 damage to an enemy unit.');
    expect(effects).toHaveLength(1);
    expect(effects[0]!.type).toBe('OTHER');
  });

  it('uses structured abilities when available', () => {
    const def = {
      keywords: [], text: 'Deal 3 damage', cardType: 'SPELL',
      structuredAbilities: [{
        id: 'cast', trigger: { kind: 'CAST' }, cost: null, condition: null,
        effects: [{ type: 'DAMAGE', target: { targetType: 'ENEMY_UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] }, amount: 3, splitAmong: false }],
        text: 'Deal 3 damage',
      }],
    } as any;
    const effects = parseSpellEffects(def);
    expect(effects).toHaveLength(1);
    expect(effects[0]!.type).toBe('DAMAGE');
    expect(effects[0]!.amount).toBe(3);
  });
});

describe('parseUnitETBEffects', () => {
  it('returns empty for text without ETB trigger', () => {
    expect(parseUnitETBEffects('Some random text')).toEqual([]);
  });

  it('returns empty for empty text', () => {
    expect(parseUnitETBEffects('')).toEqual([]);
  });
});

// ────────────────────────────────────────────
// Utility functions
// ────────────────────────────────────────────

describe('isCounterSpell', () => {
  it('returns true for counter effects', () => {
    expect(isCounterSpell([{ type: 'COUNTER', amount: 0, targets: 1, targetType: 'SPELL', temporary: false, description: '', minimumMight: null, aoeScope: null, targetLocation: 'ANY' }])).toBe(true);
  });

  it('returns false for non-counters', () => {
    expect(isCounterSpell([{ type: 'DAMAGE', amount: 3, targets: 1, targetType: 'ENEMY_UNIT', temporary: false, description: '', minimumMight: null, aoeScope: null, targetLocation: 'ANY' }])).toBe(false);
  });
});

describe('totalTargetsNeeded', () => {
  it('returns 0 for empty effects', () => {
    expect(totalTargetsNeeded([])).toBe(0);
  });

  it('sums targets from effects', () => {
    const effects: SpellEffect[] = [
      { type: 'DAMAGE', amount: 3, targets: 1, targetType: 'ENEMY_UNIT', temporary: false, description: '', minimumMight: null, aoeScope: null, targetLocation: 'ANY' },
      { type: 'DRAW', amount: 1, targets: 0, targetType: 'ANY', temporary: false, description: '', minimumMight: null, aoeScope: null, targetLocation: 'ANY' },
    ];
    expect(totalTargetsNeeded(effects)).toBe(1);
  });
});
