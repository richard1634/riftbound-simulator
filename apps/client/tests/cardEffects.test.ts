import { describe, it, expect } from 'vitest';
import { convertCardToAbilities } from '../../../tools/generate-effects/text-to-effects.js';

// ── Helpers ──

function makeCard(overrides: Partial<Parameters<typeof convertCardToAbilities>[0]>): Parameters<typeof convertCardToAbilities>[0] {
  return {
    id: 'test-card',
    name: 'Test Card',
    cardType: 'UNIT',
    text: '',
    domains: [],
    energyCost: 0,
    powerCost: 0,
    might: null,
    keywords: [],
    ...overrides,
  };
}

function getAbility(abilities: ReturnType<typeof convertCardToAbilities>, id: string) {
  return abilities.find(a => a.id === id);
}

function getEffect(abilities: ReturnType<typeof convertCardToAbilities>, effectType: string) {
  for (const a of abilities) {
    for (const e of a.effects) {
      if (e.type === effectType) return e;
    }
  }
  return undefined;
}

function hasNoManualOnly(abilities: ReturnType<typeof convertCardToAbilities>): boolean {
  const allTypes = abilities.flatMap(a => a.effects.map((e: any) => e.type));
  return !allTypes.every(t => t === 'MANUAL');
}

// ════════════════════════════════════════════════════════════════════
// Group A: Simple parser patterns
// ════════════════════════════════════════════════════════════════════

describe('Group A: Simple parser patterns', () => {
  it('Bubble Bot: ETB + ready another friendly Mech', () => {
    const card = makeCard({
      name: 'Bubble Bot',
      text: 'When you play me, ready another friendly Mech.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const etb = getAbility(abilities, 'etb');
    expect(etb).toBeDefined();
    expect(etb!.trigger.kind).toBe('ETB');
    const readyEffect = etb!.effects.find((e: any) => e.type === 'READY');
    expect(readyEffect).toBeDefined();
    expect(readyEffect.target.targetType).toBe('FRIENDLY_UNIT');
    expect(readyEffect.target.filters).toEqual([{ kind: 'NAME_CONTAINS', value: 'Mech' }]);
  });

  it('Laurent Bladekeeper: Ganking keyword (bare, no brackets)', () => {
    const card = makeCard({
      name: 'Laurent Bladekeeper',
      text: 'Ganking (I can move from battlefield to battlefield.)',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const kw = getEffect(abilities, 'GRANT_KEYWORD');
    expect(kw).toBeDefined();
    expect(kw.keyword).toBe('GANKING');
  });

  it('Royal Entourage: ETB + ready or exhaust a legend', () => {
    const card = makeCard({
      name: 'Royal Entourage',
      text: 'When you play me, ready or exhaust a legend.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const etb = getAbility(abilities, 'etb');
    expect(etb).toBeDefined();
    const effect = etb!.effects.find((e: any) => e.type === 'READY_OR_EXHAUST');
    expect(effect).toBeDefined();
  });

  it('Solari Chief: ETB + conditional stun/kill', () => {
    const card = makeCard({
      name: 'Solari Chief',
      text: 'When you play me, choose an enemy unit. If it is stunned, kill it. Otherwise, stun it. (It doesn\'t deal combat damage this turn.)',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const etb = getAbility(abilities, 'etb');
    expect(etb).toBeDefined();
    const cond = etb!.effects.find((e: any) => e.type === 'CONDITIONAL');
    expect(cond).toBeDefined();
    expect(cond.condition.kind).toBe('IS_STUNNED');
    expect(cond.ifTrue[0].type).toBe('KILL');
    expect(cond.ifFalse[0].type).toBe('STUN');
  });

  it('Wraith of Echoes: first time a friendly unit dies each turn, draw 1', () => {
    const card = makeCard({
      name: 'Wraith of Echoes',
      text: 'The first time a friendly unit dies each turn, draw 1.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const trigger = abilities.find(a => a.trigger.kind === 'ON_FRIENDLY_DEATH_FIRST_EACH_TURN');
    expect(trigger).toBeDefined();
    const draw = trigger!.effects.find((e: any) => e.type === 'DRAW');
    expect(draw).toBeDefined();
    expect(draw.count).toBe(1);
  });

  it('Yordle Explorer: when you play a card with Power cost, draw 1', () => {
    const card = makeCard({
      name: 'Yordle Explorer',
      text: 'When you play a card with Power cost  or more, draw 1.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const trigger = abilities.find(a => a.trigger.kind === 'ON_PLAY_CARD_WITH_POWER');
    expect(trigger).toBeDefined();
    const draw = trigger!.effects.find((e: any) => e.type === 'DRAW');
    expect(draw).toBeDefined();
  });

  it('Viktor, Leader: on friendly death, create Recruit token', () => {
    const card = makeCard({
      name: 'Viktor, Leader',
      text: 'When another non-Recruit unit you control dies, play a 1 Might Recruit unit token into your base.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const trigger = abilities.find(a => a.trigger.kind === 'ON_FRIENDLY_DEATH');
    expect(trigger).toBeDefined();
    const token = trigger!.effects.find((e: any) => e.type === 'CREATE_UNIT_TOKEN');
    expect(token).toBeDefined();
    expect(token.tokenName).toBe('Recruit');
    expect(token.might).toBe(1);
  });

  it('Viktor, Innovator: on play card on opponent turn, create token', () => {
    const card = makeCard({
      name: 'Viktor, Innovator',
      text: "When you play a card on an opponent's turn, play a 1 Might Recruit unit token in your base.",
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const trigger = abilities.find(a => a.trigger.kind === 'ON_PLAY_CARD_OPPONENT_TURN');
    expect(trigger).toBeDefined();
    const token = trigger!.effects.find((e: any) => e.type === 'CREATE_UNIT_TOKEN');
    expect(token).toBeDefined();
  });

  it('Mask of Foresight: on friendly attack/defend alone, +1 Might', () => {
    const card = makeCard({
      name: 'Mask of Foresight',
      cardType: 'GEAR',
      text: 'When a friendly unit attacks or defends alone, give it +1 Might this turn.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const trigger = abilities.find(a => a.trigger.kind === 'ON_FRIENDLY_ATTACK_OR_DEFEND_ALONE');
    expect(trigger).toBeDefined();
    const buff = trigger!.effects.find((e: any) => e.type === 'BUFF_MIGHT');
    expect(buff).toBeDefined();
    expect(buff.amount).toBe(1);
    expect(buff.temporary).toBe(true);
  });

  it('Stealthy Pursuer: on friendly move from location, may move with it', () => {
    const card = makeCard({
      name: 'Stealthy Pursuer',
      text: 'When a friendly unit moves from my location, I may be moved with it.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const trigger = abilities.find(a => a.trigger.kind === 'ON_FRIENDLY_MOVE_FROM_LOCATION');
    expect(trigger).toBeDefined();
    const move = trigger!.effects.find((e: any) => e.type === 'MOVE_SELF_WITH');
    expect(move).toBeDefined();
  });

  it('Poro Snax: ETB draw + activated kill-self draw', () => {
    const card = makeCard({
      name: 'Poro Snax',
      cardType: 'GEAR',
      text: 'When you play this, draw 1.\n, , Kill this: Draw 1.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const etb = getAbility(abilities, 'etb');
    expect(etb).toBeDefined();
    expect(etb!.effects.some((e: any) => e.type === 'DRAW')).toBe(true);
    const activated = getAbility(abilities, 'activated-kill-self');
    expect(activated).toBeDefined();
    expect(activated!.cost.type).toBe('KILL_SELF');
    expect(activated!.effects.some((e: any) => e.type === 'DRAW')).toBe(true);
  });

  it('Sona, Harmonious: at end of turn, ready up to 4 runes', () => {
    const card = makeCard({
      name: 'Sona, Harmonious',
      text: "At the end of your turn, if I'm at a battlefield, ready up to 4 friendly runes.",
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const trigger = abilities.find(a => a.trigger.kind === 'AT_END_OF_TURN');
    expect(trigger).toBeDefined();
    const readyRune = trigger!.effects.find((e: any) => e.type === 'READY_RUNE');
    expect(readyRune).toBeDefined();
    expect(readyRune.count).toBe(4);
    expect(readyRune.upTo).toBe(true);
  });

  it('Scrapheap: played/discarded/killed all trigger draw 1', () => {
    const card = makeCard({
      name: 'Scrapheap',
      cardType: 'GEAR',
      text: 'When this is played, discarded, or killed, draw 1.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    // Should have ETB, ON_DISCARD_SELF, and ON_DEATH triggers
    const etb = abilities.find(a => a.trigger.kind === 'ETB');
    const discard = abilities.find(a => a.trigger.kind === 'ON_DISCARD_SELF');
    const death = abilities.find(a => a.trigger.kind === 'ON_DEATH');
    expect(etb).toBeDefined();
    expect(discard).toBeDefined();
    expect(death).toBeDefined();
    // All should have DRAW effect
    expect(etb!.effects.some((e: any) => e.type === 'DRAW')).toBe(true);
    expect(discard!.effects.some((e: any) => e.type === 'DRAW')).toBe(true);
    expect(death!.effects.some((e: any) => e.type === 'DRAW')).toBe(true);
  });

  it('Flame Chompers: on discard, may play from graveyard', () => {
    const card = makeCard({
      name: 'Flame Chompers',
      text: 'When you discard me, you may pay  to play me.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const trigger = abilities.find(a => a.trigger.kind === 'ON_DISCARD_SELF');
    expect(trigger).toBeDefined();
    const play = trigger!.effects.find((e: any) => e.type === 'PLAY_FROM_ZONE');
    expect(play).toBeDefined();
  });
});

// ════════════════════════════════════════════════════════════════════
// Group B: Static/aura effects
// ════════════════════════════════════════════════════════════════════

describe('Group B: Static/aura effects', () => {
  it('Trusty Ramhound: while another unit here, +1 Might', () => {
    const card = makeCard({
      name: 'Trusty Ramhound',
      text: 'While you have another unit here, I have +1 Might.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const staticBuff = abilities.find(a => a.id === 'static-buff-unit-here');
    expect(staticBuff).toBeDefined();
    expect(staticBuff!.trigger.kind).toBe('STATIC');
    expect(staticBuff!.condition!.kind).toBe('FRIENDLY_UNIT_COUNT_HERE');
    const buff = staticBuff!.effects[0];
    expect(buff.type).toBe('BUFF_MIGHT');
    expect(buff.amount).toBe(1);
  });

  it('Wielder of Water: while attacking/defending alone, +2 Might', () => {
    const card = makeCard({
      name: 'Wielder of Water',
      text: "While I'm attacking or defending alone, I have +2 Might.",
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const staticBuff = abilities.find(a => a.id === 'static-buff-alone');
    expect(staticBuff).toBeDefined();
    expect(staticBuff!.condition!.kind).toBe('IS_ALONE_IN_COMBAT');
    const buff = staticBuff!.effects[0];
    expect(buff.amount).toBe(2);
  });

  it('Wizened Elder: while buffed, +1 Might', () => {
    const card = makeCard({
      name: 'Wizened Elder',
      text: "While I'm buffed, I have an additional +1 Might.",
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const staticBuff = abilities.find(a => a.id === 'static-buff-while-buffed');
    expect(staticBuff).toBeDefined();
    expect(staticBuff!.condition!.kind).toBe('IS_BUFFED');
  });

  it('Vex, Cheerless: while in combat, spell cost modifier aura', () => {
    const card = makeCard({
      name: 'Vex, Cheerless',
      text: "While I'm in combat, friendly spells cost  less to a minimum of , and enemy spells cost  more.",
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const aura = abilities.find(a => a.id === 'static-combat-cost-modifier');
    expect(aura).toBeDefined();
    expect(aura!.condition!.kind).toBe('IN_COMBAT');
    const costMod = aura!.effects[0];
    expect(costMod.type).toBe('COST_MODIFIER_AURA');
  });

  it('Mageseeker Warden: static restrictions', () => {
    const card = makeCard({
      name: 'Mageseeker Warden',
      text: "While I'm at a battlefield, opponents can only play units to their base.\nWhile I'm at a battlefield, spells and abilities can't ready enemy units and gear.",
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const restrict1 = abilities.find(a => a.id === 'static-restrict-play-to-base');
    const restrict2 = abilities.find(a => a.id === 'static-restrict-ready-enemy');
    expect(restrict1).toBeDefined();
    expect(restrict2).toBeDefined();
    expect(restrict1!.effects[0].type).toBe('RESTRICTION');
    expect(restrict2!.effects[0].type).toBe('RESTRICTION');
  });

  it("Ornn's Forge: while you control, cost modifier", () => {
    const card = makeCard({
      name: "Ornn's Forge",
      cardType: 'BATTLEFIELD',
      text: 'While you control this battlefield, the first friendly non-token gear played each turn costs  less.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const staticControl = abilities.find(a => a.id === 'static-while-control');
    expect(staticControl).toBeDefined();
    expect(staticControl!.effects[0].type).toBe('COST_MODIFIER');
  });
});

// ════════════════════════════════════════════════════════════════════
// Group C: Complex spells + game mechanics
// ════════════════════════════════════════════════════════════════════

describe('Group C: Complex spells and game mechanics', () => {
  it('Possession: change owner + recall', () => {
    const card = makeCard({
      name: 'Possession',
      cardType: 'SPELL',
      text: "[Action] (Play on your turn or in showdowns.)\nChoose an enemy unit at a battlefield. Take control of it and recall it. (Send it to your base. This isn't a move.)",
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const cast = getAbility(abilities, 'cast');
    expect(cast).toBeDefined();
    const changeOwner = cast!.effects.find((e: any) => e.type === 'CHANGE_OWNER');
    const recall = cast!.effects.find((e: any) => e.type === 'RECALL_BASE');
    expect(changeOwner).toBeDefined();
    expect(recall).toBeDefined();
  });

  it('Time Warp: extra turn + banish self', () => {
    const card = makeCard({
      name: 'Time Warp',
      cardType: 'SPELL',
      text: 'Take a turn after this one. Banish this.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const cast = getAbility(abilities, 'cast');
    expect(cast).toBeDefined();
    const extra = cast!.effects.find((e: any) => e.type === 'EXTRA_TURN');
    const banish = cast!.effects.find((e: any) => e.type === 'BANISH_SELF');
    expect(extra).toBeDefined();
    expect(banish).toBeDefined();
  });

  it('Bullet Time: variable damage', () => {
    const card = makeCard({
      name: 'Bullet Time',
      cardType: 'SPELL',
      text: '[Action] (Play on your turn or in showdowns.)\nPay any amount of  to deal that much damage to all enemy units at a battlefield.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const cast = getAbility(abilities, 'cast');
    const varDmg = cast!.effects.find((e: any) => e.type === 'VARIABLE_DAMAGE');
    expect(varDmg).toBeDefined();
    expect(varDmg.amountSource).toBe('PAID_ENERGY');
  });

  it('Divine Judgment: mass choose and recycle', () => {
    const card = makeCard({
      name: 'Divine Judgment',
      cardType: 'SPELL',
      text: 'Each player chooses 2 units, 2 gear, 2 runes, and 2 cards in their hands. Recycle the rest.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const cast = getAbility(abilities, 'cast');
    const massChoose = cast!.effects.find((e: any) => e.type === 'MASS_CHOOSE_AND_RECYCLE');
    expect(massChoose).toBeDefined();
  });

  it("King's Edict: opponent choose and kill", () => {
    const card = makeCard({
      name: "King's Edict",
      cardType: 'SPELL',
      text: "Starting with the next player, each other player chooses a unit you don't control that hasn't been chosen for this spell. Kill those units.",
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const cast = getAbility(abilities, 'cast');
    const oppKill = cast!.effects.find((e: any) => e.type === 'OPPONENT_CHOOSE_KILL');
    expect(oppKill).toBeDefined();
  });

  it('Promising Future: mass reveal, banish, and play', () => {
    const card = makeCard({
      name: 'Promising Future',
      cardType: 'SPELL',
      text: 'Each player looks at the top 5 cards of their Main Deck, banishes one of them, then recycles the rest. Starting with the next player, each player plays those cards, ignoring Energy costs.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const cast = getAbility(abilities, 'cast');
    const massReveal = cast!.effects.find((e: any) => e.type === 'MASS_REVEAL_BANISH_PLAY');
    expect(massReveal).toBeDefined();
    expect(massReveal.lookCount).toBe(5);
  });

  it('Sabotage: hand disruption', () => {
    const card = makeCard({
      name: 'Sabotage',
      cardType: 'SPELL',
      text: 'Choose an opponent. They reveal their hand. Choose a non-unit card from it, and recycle that card.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const cast = getAbility(abilities, 'cast');
    const disrupt = cast!.effects.find((e: any) => e.type === 'HAND_DISRUPTION');
    expect(disrupt).toBeDefined();
    expect(disrupt.revealHand).toBe(true);
  });

  it('Imperial Decree: set ALL_DAMAGE_KILLS flag', () => {
    const card = makeCard({
      name: 'Imperial Decree',
      cardType: 'SPELL',
      text: '[Action] (Play on your turn or in showdowns.)\nWhen any unit takes damage this turn, kill it.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const cast = getAbility(abilities, 'cast');
    const flag = cast!.effects.find((e: any) => e.type === 'SET_BOARD_FLAG');
    expect(flag).toBeDefined();
    expect(flag.flag).toBe('ALL_DAMAGE_KILLS');
  });

  it('Noxian Guillotine: mark for death with Legion alternate', () => {
    const card = makeCard({
      name: 'Noxian Guillotine',
      cardType: 'SPELL',
      text: "[Action] (Play on your turn or in showdowns.)\nChoose a unit. Kill it the next time it takes damage this turn.\n[Legion] — Kill it now instead. (Get the effect if you've played another card this turn.)",
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const cast = getAbility(abilities, 'cast');
    const mark = cast!.effects.find((e: any) => e.type === 'MARK_FOR_DEATH');
    expect(mark).toBeDefined();
    expect(mark.condition).toBe('NEXT_DAMAGE');
    expect(mark.legionAlternate).toBeDefined();
    expect(mark.legionAlternate.type).toBe('KILL');
  });

  it('Marching Orders: fight effect', () => {
    const card = makeCard({
      name: 'Marching Orders',
      cardType: 'SPELL',
      text: "[Action] (Play on your turn or in showdowns.)\n[Repeat]  (You may pay the additional cost to repeat this spell's effect.)\nChoose a friendly unit anywhere and an enemy unit at a battlefield. They deal damage equal to their Mights to each other.",
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const cast = getAbility(abilities, 'cast');
    const fight = cast!.effects.find((e: any) => e.type === 'FIGHT');
    expect(fight).toBeDefined();
  });

  it('Void Rush: reveal top 2, banish and play', () => {
    const card = makeCard({
      name: 'Void Rush',
      cardType: 'SPELL',
      text: "Reveal the top 2 cards of your Main Deck. You may banish one, then play it, reducing its cost by . Draw any you didn't banish.",
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const cast = getAbility(abilities, 'cast');
    const reveal = cast!.effects.find((e: any) => e.type === 'REVEAL_TOP');
    expect(reveal).toBeDefined();
    expect(reveal.count).toBe(2);
    expect(reveal.thenChoose).toBe('BANISH_AND_PLAY');
    expect(reveal.costReduction).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// Group D: Additional costs + conditional play
// ════════════════════════════════════════════════════════════════════

describe('Group D: Additional costs and conditional play', () => {
  it('Bard: ETB with additional cost, move units to BF', () => {
    const card = makeCard({
      name: 'Bard, Mercurial',
      text: 'You may exhaust your legend as an additional cost to play me.\nWhen you play me, if you paid the additional cost, move any number of your units to an open battlefield.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const etb = getAbility(abilities, 'etb');
    expect(etb).toBeDefined();
    const move = etb!.effects.find((e: any) => e.type === 'MOVE_UNITS_TO_BF');
    expect(move).toBeDefined();
  });

  it('Jayce: ETB with conditional gear sacrifice', () => {
    const card = makeCard({
      name: 'Jayce, Man of Progress',
      text: 'When you play me, you may kill a friendly gear. If you do, you may play a gear with Energy cost no more than  from hand this turn, ignoring its Energy cost. (You must still pay its Power cost.)',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const etb = getAbility(abilities, 'etb');
    expect(etb).toBeDefined();
    const sacrifice = etb!.effects.find((e: any) => e.type === 'CONDITIONAL_SACRIFICE_GEAR');
    expect(sacrifice).toBeDefined();
  });

  it('Perched Grimwyrm: play restriction', () => {
    const card = makeCard({
      name: 'Perched Grimwyrm',
      text: "Play me only to a battlefield you conquered this turn. (You can't play me anywhere else.)",
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const restriction = getEffect(abilities, 'PLAY_RESTRICTION');
    expect(restriction).toBeDefined();
    expect(restriction.restriction).toBe('CONQUERED_BATTLEFIELD_THIS_TURN');
  });

  it('Void Drone: cost modifier from non-hand zones', () => {
    const card = makeCard({
      name: 'Void Drone',
      text: 'I cost  less to play from anywhere other than your hand.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const costMod = getEffect(abilities, 'COST_MODIFIER');
    expect(costMod).toBeDefined();
  });

  it('Void Hatchling: replacement effect for reveal', () => {
    const card = makeCard({
      name: 'Void Hatchling',
      text: 'If you would reveal cards from a deck, look at the top card first. You may recycle it. Then reveal those cards.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const replacement = abilities.find(a => a.trigger.kind === 'REPLACEMENT');
    expect(replacement).toBeDefined();
    const look = replacement!.effects.find((e: any) => e.type === 'LOOK_TOP');
    expect(look).toBeDefined();
    expect(look.mayRecycle).toBe(true);
  });

  it('Sun Disc: activated exhaust ability with Legion condition', () => {
    const card = makeCard({
      name: 'Sun Disc',
      cardType: 'GEAR',
      text: ": [Legion] — The next unit you play this turn enters ready. (Get the effect if you've played another card this turn.)",
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const activated = abilities.find(a => a.trigger.kind === 'ACTIVATED');
    expect(activated).toBeDefined();
    expect(activated!.cost?.type).toBe('EXHAUST_SELF');
    expect(activated!.condition?.kind).toBe('LEGION');
    const flag = activated!.effects.find((e: any) => e.type === 'SET_BOARD_FLAG');
    expect(flag).toBeDefined();
    expect((flag as any).flag).toBe('NEXT_UNIT_ENTERS_READY');
  });

  it('Spirit Wheel: on choose friendly unit, draw 1', () => {
    const card = makeCard({
      name: 'Spirit Wheel',
      cardType: 'GEAR',
      text: 'When you choose a friendly unit, you may pay  and exhaust this to draw 1.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const trigger = abilities.find(a => a.trigger.kind === 'ON_CHOOSE_FRIENDLY_UNIT');
    expect(trigger).toBeDefined();
    const draw = trigger!.effects.find((e: any) => e.type === 'DRAW');
    expect(draw).toBeDefined();
  });
});

// ════════════════════════════════════════════════════════════════════
// Group E: Battlefields
// ════════════════════════════════════════════════════════════════════

describe('Group E: Battlefields', () => {
  it("Aspirant's Climb: victory score modifier +1", () => {
    const card = makeCard({
      name: "Aspirant's Climb",
      cardType: 'BATTLEFIELD',
      text: 'Increase the points needed to win the game by 1.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const modifier = getEffect(abilities, 'VICTORY_SCORE_MODIFIER');
    expect(modifier).toBeDefined();
    expect(modifier.amount).toBe(1);
  });

  it('Bandle Tree: extra hidden slot', () => {
    const card = makeCard({
      name: 'Bandle Tree',
      cardType: 'BATTLEFIELD',
      text: 'You may hide an additional card here.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const extra = getEffect(abilities, 'EXTRA_HIDDEN_SLOT');
    expect(extra).toBeDefined();
    expect(extra.count).toBe(1);
  });

  it("Forgotten Monument: can't score until turn 3", () => {
    const card = makeCard({
      name: 'Forgotten Monument',
      cardType: 'BATTLEFIELD',
      text: "Players can't score here until their third turn.",
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const restriction = getEffect(abilities, 'SCORING_RESTRICTION');
    expect(restriction).toBeDefined();
    expect(restriction.untilTurn).toBe(3);
  });

  it('The Grand Plaza: win condition with 7+ units', () => {
    const card = makeCard({
      name: 'The Grand Plaza',
      cardType: 'BATTLEFIELD',
      text: 'When you hold here, if you have 7+ units here, you win the game.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const win = getEffect(abilities, 'WIN_CONDITION');
    expect(win).toBeDefined();
    expect(win.condition.kind).toBe('UNIT_COUNT_AT_BF');
    expect(win.condition.minimum).toBe(7);
  });

  it('Hallowed Tomb: return champion from trash', () => {
    const card = makeCard({
      name: 'Hallowed Tomb',
      cardType: 'BATTLEFIELD',
      text: 'When you hold here, you may return your Chosen Champion from your trash to your Champion Zone if it is empty.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const returnChamp = getEffect(abilities, 'RETURN_CHAMPION');
    expect(returnChamp).toBeDefined();
    expect(returnChamp.from).toBe('GRAVEYARD');
    expect(returnChamp.to).toBe('CHAMPION_ZONE');
  });

  it('Obelisk of Power: first beginning phase, channel 1 rune', () => {
    const card = makeCard({
      name: 'Obelisk of Power',
      cardType: 'BATTLEFIELD',
      text: "At the start of each player's first Beginning Phase, that player channels 1 rune.",
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const trigger = abilities.find(a => a.trigger.kind === 'AT_START_OF_FIRST_BEGINNING_PHASE');
    expect(trigger).toBeDefined();
    const channel = trigger!.effects.find((e: any) => e.type === 'CHANNEL_RUNE');
    expect(channel).toBeDefined();
    expect(channel.count).toBe(1);
  });

  it("Reckoner's Arena: re-trigger conquer effects", () => {
    const card = makeCard({
      name: "Reckoner's Arena",
      cardType: 'BATTLEFIELD',
      text: 'When you hold here, activate the conquer effects of units here.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const reTrigger = getEffect(abilities, 'RE_TRIGGER_CONQUER');
    expect(reTrigger).toBeDefined();
  });

  it('The Candlelit Sanctum: look at top 2, may recycle', () => {
    const card = makeCard({
      name: 'The Candlelit Sanctum',
      cardType: 'BATTLEFIELD',
      text: "When you conquer here, look at the top two cards of your Main Deck. You may recycle one or both of them. Put those you don't back in any order.",
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const look = getEffect(abilities, 'LOOK_TOP');
    expect(look).toBeDefined();
    expect(look.count).toBe(2);
    expect(look.mayRecycle).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// Group F: Solari/combat triggers
// ════════════════════════════════════════════════════════════════════

describe('Group F: Solari/combat triggers', () => {
  it('Solari Shrine: on kill stunned enemy, draw 1', () => {
    const card = makeCard({
      name: 'Solari Shrine',
      cardType: 'GEAR',
      text: 'When you kill a stunned enemy unit, you may exhaust this to draw 1.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const trigger = abilities.find(a => a.trigger.kind === 'ON_KILL_STUNNED_ENEMY');
    expect(trigger).toBeDefined();
    const draw = trigger!.effects.find((e: any) => e.type === 'DRAW');
    expect(draw).toBeDefined();
  });

  it('Symbol of the Solari: on tie as attacker, recall all', () => {
    const card = makeCard({
      name: 'Symbol of the Solari',
      cardType: 'GEAR',
      text: "If a combat where you are the attacker ends in a tie, recall ALL units instead. (Send them to base. This isn't a move. Ties are calculated after combat damage is dealt.)",
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const replacement = abilities.find(a => a.trigger.kind === 'REPLACEMENT');
    expect(replacement).toBeDefined();
    expect(replacement!.condition!.kind).toBe('COMBAT_TIE_AS_ATTACKER');
    const recall = replacement!.effects.find((e: any) => e.type === 'RECALL_BASE');
    expect(recall).toBeDefined();
  });

  it('Sivir, Ambitious: deflect keyword + conquer trigger', () => {
    const card = makeCard({
      name: 'Sivir, Ambitious',
      text: "[Deflect 2] (Opponents must pay  to choose me with a spell or Ability.)\nWhen I conquer after an attack, if you assigned 5 or more excess damage to enemy units, you may deal that much to an enemy unit.",
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    // Should have DEFLECT keyword
    const kwAbility = getAbility(abilities, 'keywords');
    expect(kwAbility).toBeDefined();
    const deflect = kwAbility!.effects.find((e: any) => e.keyword === 'DEFLECT');
    expect(deflect).toBeDefined();
    expect(deflect.value).toBe(2);
    // Should have ON_CONQUER_AFTER_ATTACK trigger
    const conquerTrigger = abilities.find(a => a.trigger.kind === 'ON_CONQUER_AFTER_ATTACK');
    expect(conquerTrigger).toBeDefined();
  });

  it('Soraka, Wanderer: combat damage last + save ally', () => {
    const card = makeCard({
      name: 'Soraka, Wanderer',
      text: "I must be assigned combat damage last.\nIf another unit you control here would die, if it has less Might than me, instead heal it, exhaust it, and recall it. (Send it to base. This isn't a move.)",
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const damageLast = abilities.find(a => a.id === 'static-damage-last');
    expect(damageLast).toBeDefined();
    const saveAlly = abilities.find(a => a.id === 'static-save-ally');
    expect(saveAlly).toBeDefined();
    expect(saveAlly!.effects[0].type).toBe('SAVE_ALLY');
  });

  it('Fiora, Peerless: double might when 1v1', () => {
    const card = makeCard({
      name: 'Fiora, Peerless',
      text: 'When I attack or defend one on one, double my Might this combat.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const trigger = abilities.find(a => a.trigger.kind === 'ON_ATTACK_OR_DEFEND_ALONE');
    expect(trigger).toBeDefined();
    const doubleMight = trigger!.effects.find((e: any) => e.type === 'DOUBLE_MIGHT');
    expect(doubleMight).toBeDefined();
  });

  it('Void Burrower: on conquer, exhaust to reveal top 2', () => {
    const card = makeCard({
      name: 'Void Burrower',
      cardType: 'LEGEND',
      text: 'When you conquer, you may exhaust me to reveal the top 2 cards of your Main Deck. You may play one. Then recycle the rest.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const trigger = abilities.find(a => a.trigger.kind === 'ON_CONQUER');
    expect(trigger).toBeDefined();
    expect(trigger!.cost).toBeDefined();
    expect(trigger!.cost.type).toBe('EXHAUST_SELF');
    const reveal = trigger!.effects.find((e: any) => e.type === 'REVEAL_TOP');
    expect(reveal).toBeDefined();
    expect(reveal.count).toBe(2);
  });
});

// ════════════════════════════════════════════════════════════════════
// Legend-specific parsers
// ════════════════════════════════════════════════════════════════════

describe('Legend abilities', () => {
  it('Loose Cannon: beginning phase, conditional draw', () => {
    const card = makeCard({
      name: 'Loose Cannon',
      cardType: 'LEGEND',
      text: 'At start of your Beginning Phase, draw 1 if you have one or fewer cards in your hand.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const trigger = abilities.find(a => a.trigger.kind === 'AT_START_OF_BEGINNING_PHASE');
    expect(trigger).toBeDefined();
    expect(trigger!.condition!.kind).toBe('HAND_SIZE_AT_MOST');
    expect(trigger!.condition!.maximum).toBe(1);
    const draw = trigger!.effects.find((e: any) => e.type === 'DRAW');
    expect(draw).toBeDefined();
    expect(draw.count).toBe(1);
  });

  it('Nine-Tailed Fox: on enemy attack controlled BF, debuff', () => {
    const card = makeCard({
      name: 'Nine-Tailed Fox',
      cardType: 'LEGEND',
      text: 'When an enemy unit attacks a battlefield you control, give it -1 Might this turn, to a minimum of 1 Might.',
    });
    const abilities = convertCardToAbilities(card);
    expect(hasNoManualOnly(abilities)).toBe(true);
    const trigger = abilities.find(a => a.trigger.kind === 'ON_ENEMY_ATTACK_CONTROLLED_BF');
    expect(trigger).toBeDefined();
    const debuff = trigger!.effects.find((e: any) => e.type === 'DEBUFF_MIGHT');
    expect(debuff).toBeDefined();
    expect(debuff.amount).toBe(1);
    expect(debuff.minimumMight).toBe(1);
  });
});

// ════════════════════════════════════════════════════════════════════
// Verify all 55 cards generate non-MANUAL-only effects
// ════════════════════════════════════════════════════════════════════

describe('All 55 target cards produce non-MANUAL-only effects', () => {
  const cardTexts: [string, string, string][] = [
    ['Bubble Bot', 'UNIT', 'When you play me, ready another friendly Mech.'],
    ['Laurent Bladekeeper', 'UNIT', 'Ganking (I can move from battlefield to battlefield.)'],
    ['Royal Entourage', 'UNIT', 'When you play me, ready or exhaust a legend.'],
    ['Solari Chief', 'UNIT', "When you play me, choose an enemy unit. If it is stunned, kill it. Otherwise, stun it."],
    ['Wraith of Echoes', 'UNIT', 'The first time a friendly unit dies each turn, draw 1.'],
    ['Yordle Explorer', 'UNIT', 'When you play a card with Power cost  or more, draw 1.'],
    ['Viktor, Leader', 'UNIT', 'When another non-Recruit unit you control dies, play a 1 Might Recruit unit token into your base.'],
    ['Viktor, Innovator', 'UNIT', "When you play a card on an opponent's turn, play a 1 Might Recruit unit token in your base."],
    ['Loose Cannon', 'LEGEND', 'At start of your Beginning Phase, draw 1 if you have one or fewer cards in your hand.'],
    ['Mask of Foresight', 'GEAR', 'When a friendly unit attacks or defends alone, give it +1 Might this turn.'],
    ['Stealthy Pursuer', 'UNIT', 'When a friendly unit moves from my location, I may be moved with it.'],
    ['Poro Snax', 'GEAR', 'When you play this, draw 1.\n, , Kill this: Draw 1.'],
    ['Sona, Harmonious', 'UNIT', "At the end of your turn, if I'm at a battlefield, ready up to 4 friendly runes."],
    ['Nine-Tailed Fox', 'LEGEND', 'When an enemy unit attacks a battlefield you control, give it -1 Might this turn, to a minimum of 1 Might.'],
    ['Flame Chompers', 'UNIT', 'When you discard me, you may pay  to play me.'],
    ['Scrapheap', 'GEAR', 'When this is played, discarded, or killed, draw 1.'],
    ['Trusty Ramhound', 'UNIT', 'While you have another unit here, I have +1 Might.'],
    ['Wielder of Water', 'UNIT', "While I'm attacking or defending alone, I have +2 Might."],
    ['Wizened Elder', 'UNIT', "While I'm buffed, I have an additional +1 Might."],
    ['Vex, Cheerless', 'UNIT', "While I'm in combat, friendly spells cost  less to a minimum of , and enemy spells cost  more."],
    ['Mageseeker Warden', 'UNIT', "While I'm at a battlefield, opponents can only play units to their base.\nWhile I'm at a battlefield, spells and abilities can't ready enemy units and gear."],
    ["Ornn's Forge", 'BATTLEFIELD', 'While you control this battlefield, the first friendly non-token gear played each turn costs  less.'],
    ['Possession', 'SPELL', "[Action] (Play on your turn or in showdowns.)\nChoose an enemy unit at a battlefield. Take control of it and recall it."],
    ['Time Warp', 'SPELL', 'Take a turn after this one. Banish this.'],
    ['Bullet Time', 'SPELL', '[Action] (Play on your turn or in showdowns.)\nPay any amount of  to deal that much damage to all enemy units at a battlefield.'],
    ['Divine Judgment', 'SPELL', 'Each player chooses 2 units, 2 gear, 2 runes, and 2 cards in their hands. Recycle the rest.'],
    ["King's Edict", 'SPELL', "Starting with the next player, each other player chooses a unit you don't control that hasn't been chosen for this spell. Kill those units."],
    ['Promising Future', 'SPELL', 'Each player looks at the top 5 cards of their Main Deck, banishes one of them, then recycles the rest.'],
    ['Sabotage', 'SPELL', 'Choose an opponent. They reveal their hand. Choose a non-unit card from it, and recycle that card.'],
    ['Imperial Decree', 'SPELL', '[Action] (Play on your turn or in showdowns.)\nWhen any unit takes damage this turn, kill it.'],
    ['Noxian Guillotine', 'SPELL', "[Action] (Play on your turn or in showdowns.)\nChoose a unit. Kill it the next time it takes damage this turn.\n[Legion] — Kill it now instead."],
    ['Marching Orders', 'SPELL', "[Action] (Play on your turn or in showdowns.)\n[Repeat]  (You may pay the additional cost.)\nChoose a friendly unit anywhere and an enemy unit at a battlefield. They deal damage equal to their Mights to each other."],
    ['Void Rush', 'SPELL', "Reveal the top 2 cards of your Main Deck. You may banish one, then play it, reducing its cost by . Draw any you didn't banish."],
    ["Rek'Sai, Swarm Queen", 'UNIT', 'When I attack, you may reveal the top 2 cards of your Main Deck. You may banish one, then play it. If it is a unit, you may play it here. Recycle the rest.'],
    ['Bard, Mercurial', 'UNIT', 'You may exhaust your legend as an additional cost to play me.\nWhen you play me, if you paid the additional cost, move any number of your units to an open battlefield.'],
    ['Jayce, Man of Progress', 'UNIT', 'When you play me, you may kill a friendly gear. If you do, you may play a gear with Energy cost no more than  from hand this turn, ignoring its Energy cost.'],
    ['Perched Grimwyrm', 'UNIT', "Play me only to a battlefield you conquered this turn. (You can't play me anywhere else.)"],
    ['Void Drone', 'UNIT', 'I cost  less to play from anywhere other than your hand.'],
    ['Void Hatchling', 'UNIT', 'If you would reveal cards from a deck, look at the top card first. You may recycle it. Then reveal those cards.'],
    ['Sun Disc', 'GEAR', ": [Legion] — The next unit you play this turn enters ready. (Get the effect if you've played another card this turn.)"],
    ['Spirit Wheel', 'GEAR', 'When you choose a friendly unit, you may pay  and exhaust this to draw 1.'],
    ["Aspirant's Climb", 'BATTLEFIELD', 'Increase the points needed to win the game by 1.'],
    ['Bandle Tree', 'BATTLEFIELD', 'You may hide an additional card here.'],
    ['Forgotten Monument', 'BATTLEFIELD', "Players can't score here until their third turn."],
    ['The Grand Plaza', 'BATTLEFIELD', 'When you hold here, if you have 7+ units here, you win the game.'],
    ['Hallowed Tomb', 'BATTLEFIELD', 'When you hold here, you may return your Chosen Champion from your trash to your Champion Zone if it is empty.'],
    ['Obelisk of Power', 'BATTLEFIELD', "At the start of each player's first Beginning Phase, that player channels 1 rune."],
    ["Reckoner's Arena", 'BATTLEFIELD', 'When you hold here, activate the conquer effects of units here.'],
    ['The Candlelit Sanctum', 'BATTLEFIELD', "When you conquer here, look at the top two cards of your Main Deck. You may recycle one or both of them. Put those you don't back in any order."],
    ['Solari Shrine', 'GEAR', 'When you kill a stunned enemy unit, you may exhaust this to draw 1.'],
    ['Symbol of the Solari', 'GEAR', "If a combat where you are the attacker ends in a tie, recall ALL units instead."],
    ['Sivir, Ambitious', 'UNIT', "[Deflect 2] (Opponents must pay  to choose me.)\nWhen I conquer after an attack, if you assigned 5 or more excess damage to enemy units, you may deal that much to an enemy unit."],
    ['Soraka, Wanderer', 'UNIT', "I must be assigned combat damage last.\nIf another unit you control here would die, if it has less Might than me, instead heal it, exhaust it, and recall it."],
    ['Fiora, Peerless', 'UNIT', 'When I attack or defend one on one, double my Might this combat.'],
    ['Void Burrower', 'LEGEND', 'When you conquer, you may exhaust me to reveal the top 2 cards of your Main Deck. You may play one. Then recycle the rest.'],
  ];

  for (const [name, cardType, text] of cardTexts) {
    it(`${name}: not MANUAL-only`, () => {
      const card = makeCard({ name, cardType, text });
      const abilities = convertCardToAbilities(card);
      expect(abilities.length).toBeGreaterThan(0);
      expect(hasNoManualOnly(abilities)).toBe(true);
    });
  }
});
