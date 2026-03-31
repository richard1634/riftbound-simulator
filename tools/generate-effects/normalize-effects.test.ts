/**
 * Tests for the normalization rules in normalize-effects.ts.
 */

import { describe, it, expect } from 'vitest';
import { normalizeStructuredAbilities } from './normalize-effects.js';

function makeCard(overrides: any = {}) {
  return {
    id: 'test-card',
    name: 'Test Card',
    cardType: 'UNIT',
    text: '',
    keywords: [],
    structuredAbilities: [],
    ...overrides,
  };
}

describe('Rule 1: COST_MODIFIER → COST_REDUCTION', () => {
  it('converts COST_MODIFIER with negative amount on STATIC trigger', () => {
    const card = makeCard({
      keywords: [{ keyword: 'LEGION', value: null }],
      text: '[Legion] — I cost 2 less.',
      structuredAbilities: [{
        id: 'cost', trigger: { kind: 'STATIC' }, cost: null,
        condition: { kind: 'PLAYED_CARD_THIS_TURN' },
        effects: [{ type: 'COST_MODIFIER', amount: -2, appliesTo: 'ALL_CARDS', temporary: false }],
        text: 'I cost 2 less',
      }],
    });

    const { abilities, log } = normalizeStructuredAbilities(card);
    expect(abilities[0].effects[0].type).toBe('COST_REDUCTION');
    expect(abilities[0].effects[0].amount).toBe(2);
    expect(abilities[0].effects[0].reductionSource.kind).toBe('LEGION');
    expect(log.some(l => l.rule === 'COST_MODIFIER→COST_REDUCTION')).toBe(true);
  });

  it('does NOT convert positive COST_MODIFIER', () => {
    const card = makeCard({
      structuredAbilities: [{
        id: 'cost', trigger: { kind: 'STATIC' }, cost: null, condition: null,
        effects: [{ type: 'COST_MODIFIER', amount: 2, appliesTo: 'ALL_SPELLS', temporary: true }],
        text: 'Spells cost 2 more',
      }],
    });

    const { abilities } = normalizeStructuredAbilities(card);
    expect(abilities[0].effects[0].type).toBe('COST_MODIFIER');
  });

  it('infers CARDS_IN_TRASH source from card text', () => {
    const card = makeCard({
      text: 'I cost 1 less for each card in your trash.',
      structuredAbilities: [{
        id: 'cost', trigger: { kind: 'STATIC' }, cost: null, condition: null,
        effects: [{ type: 'COST_MODIFIER', amount: -1, appliesTo: 'ALL_CARDS', temporary: false }],
        text: 'Cost reduction',
      }],
    });

    const { abilities } = normalizeStructuredAbilities(card);
    expect(abilities[0].effects[0].reductionSource.kind).toBe('CARDS_IN_TRASH');
  });
});

describe('Rule 2: Condition normalization', () => {
  it('normalizes PLAYED_CARD_THIS_TURN to LEGION on LEGION keyword cards', () => {
    const card = makeCard({
      keywords: [{ keyword: 'LEGION', value: null }],
      structuredAbilities: [{
        id: 'cost', trigger: { kind: 'STATIC' }, cost: null,
        condition: { kind: 'PLAYED_CARD_THIS_TURN' },
        effects: [{ type: 'COST_REDUCTION', reductionSource: { kind: 'LEGION' }, amount: 1 }],
        text: 'Legion cost reduction',
      }],
    });

    const { abilities, log } = normalizeStructuredAbilities(card);
    expect(abilities[0].condition.kind).toBe('LEGION');
    expect(log.some(l => l.rule === 'CONDITION_NORMALIZE')).toBe(true);
  });

  it('does NOT normalize PLAYED_CARD_THIS_TURN on non-LEGION cards', () => {
    const card = makeCard({
      keywords: [],
      structuredAbilities: [{
        id: 'etb', trigger: { kind: 'ETB' }, cost: null,
        condition: { kind: 'PLAYED_CARD_THIS_TURN' },
        effects: [{ type: 'DRAW', count: 1, player: 'CONTROLLER' }],
        text: 'Draw if played another card',
      }],
    });

    const { abilities } = normalizeStructuredAbilities(card);
    expect(abilities[0].condition.kind).toBe('PLAYED_CARD_THIS_TURN');
  });
});

describe('Rule 3: Temporary flag validation', () => {
  it('sets temporary=true when text says "this turn"', () => {
    const card = makeCard({
      structuredAbilities: [{
        id: 'buff', trigger: { kind: 'CAST' }, cost: null, condition: null,
        effects: [{ type: 'BUFF_MIGHT', target: {}, amount: 2, temporary: false }],
        text: '+2 Might this turn',
      }],
    });

    const { abilities, log } = normalizeStructuredAbilities(card);
    expect(abilities[0].effects[0].temporary).toBe(true);
    expect(log.some(l => l.rule === 'TEMPORARY_FLAG_FIX')).toBe(true);
  });

  it('does NOT change temporary when text does not say "this turn"', () => {
    const card = makeCard({
      structuredAbilities: [{
        id: 'buff', trigger: { kind: 'CAST' }, cost: null, condition: null,
        effects: [{ type: 'BUFF_MIGHT', target: {}, amount: 2, temporary: false }],
        text: '+2 Might permanently',
      }],
    });

    const { abilities } = normalizeStructuredAbilities(card);
    expect(abilities[0].effects[0].temporary).toBe(false);
  });
});

describe('Rule 4: ADD_RESOURCE → READY_RUNE for Seals', () => {
  it('converts ADD_RESOURCE to READY_RUNE on ACTIVATED gear with [Add]', () => {
    const card = makeCard({
      cardType: 'GEAR',
      text: ': [Reaction] — [Add]',
      keywords: [{ keyword: 'REACTION', value: null }],
      structuredAbilities: [{
        id: 'activated', trigger: { kind: 'ACTIVATED' },
        cost: { energy: 0, power: 0, exhaust: true, additional: [] },
        condition: null,
        effects: [{ type: 'ADD_RESOURCE', description: '[Add]' }],
        text: '[Add]',
      }],
    });

    const { abilities, log } = normalizeStructuredAbilities(card);
    expect(abilities[0].effects[0].type).toBe('READY_RUNE');
    expect(abilities[0].effects[0].count).toBe(1);
    expect(log.some(l => l.rule === 'ADD_RESOURCE→READY_RUNE')).toBe(true);
  });

  it('does NOT convert ADD_RESOURCE on non-ACTIVATED triggers', () => {
    const card = makeCard({
      text: '[Add]',
      structuredAbilities: [{
        id: 'etb', trigger: { kind: 'ETB' }, cost: null, condition: null,
        effects: [{ type: 'ADD_RESOURCE', description: 'Gain resource' }],
        text: 'Gain resource',
      }],
    });

    const { abilities } = normalizeStructuredAbilities(card);
    expect(abilities[0].effects[0].type).toBe('ADD_RESOURCE');
  });
});

describe('Rule 5: Equip cost normalization', () => {
  it('sets power cost to 1 for [Equip] — pattern', () => {
    const card = makeCard({
      cardType: 'GEAR',
      text: '[Equip] — , Kill a friendly unit',
      structuredAbilities: [{
        id: 'equip', trigger: { kind: 'ACTIVATED' }, condition: null,
        cost: { energy: 0, power: 0, exhaust: true, additional: [{ kind: 'KILL_FRIENDLY_UNIT' }] },
        effects: [{ type: 'ATTACH_TO_UNIT', target: {} }],
        text: 'Equip',
      }],
    });

    const { abilities, log } = normalizeStructuredAbilities(card);
    expect(abilities[0].cost.power).toBe(1);
    expect(log.some(l => l.rule === 'EQUIP_POWER_COST')).toBe(true);
  });

  it('fixes RECYCLE_RUNE to RECYCLE_FROM_TRASH when text says "recycle cards from trash"', () => {
    const card = makeCard({
      cardType: 'GEAR',
      text: '[Equip] — , Recycle 2 cards from your trash',
      structuredAbilities: [{
        id: 'equip', trigger: { kind: 'ACTIVATED' }, condition: null,
        cost: { energy: 0, power: 0, exhaust: true, additional: [{ kind: 'RECYCLE_RUNE', count: 2 }] },
        effects: [{ type: 'ATTACH_TO_UNIT', target: {} }],
        text: 'Equip',
      }],
    });

    const { abilities, log } = normalizeStructuredAbilities(card);
    expect(abilities[0].cost.additional[0].kind).toBe('RECYCLE_FROM_TRASH');
    expect(log.some(l => l.rule === 'EQUIP_RECYCLE_FIX')).toBe(true);
  });
});

describe('Idempotency', () => {
  it('running normalization twice produces identical output', () => {
    const card = makeCard({
      keywords: [{ keyword: 'LEGION', value: null }],
      text: '[Legion] — I cost 2 less.',
      structuredAbilities: [{
        id: 'cost', trigger: { kind: 'STATIC' }, cost: null,
        condition: { kind: 'PLAYED_CARD_THIS_TURN' },
        effects: [{ type: 'COST_MODIFIER', amount: -2, appliesTo: 'ALL_CARDS', temporary: false }],
        text: 'I cost 2 less',
      }],
    });

    const first = normalizeStructuredAbilities(card);
    const cardAfterFirst = { ...card, structuredAbilities: first.abilities };
    const second = normalizeStructuredAbilities(cardAfterFirst);

    expect(JSON.stringify(first.abilities)).toBe(JSON.stringify(second.abilities));
    expect(second.log).toHaveLength(0); // No changes on second pass
  });
});
