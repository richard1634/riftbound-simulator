/**
 * Convert card text into structured effect JSON.
 * This is a comprehensive pattern-matching converter that handles
 * all known Riftbound card text patterns.
 */

interface StructuredAbility {
  id: string;
  trigger: { kind: string; [key: string]: any };
  cost: any;
  condition: any;
  effects: any[];
  text: string;
}

interface CardDef {
  id: string;
  name: string;
  cardType: string;
  text: string;
  domains: string[];
  energyCost: number;
  powerCost: number;
  might: number | null;
  keywords: { keyword: string; value: number | null }[];
}

export function convertCardToAbilities(card: CardDef): StructuredAbility[] {
  const abilities: StructuredAbility[] = [];
  const text = card.text;
  if (!text || !text.trim()) return abilities;

  // ── Parse innate keywords as ALWAYS abilities ──
  const innateKeywords = parseInnateKeywords(text);
  if (innateKeywords.length > 0) {
    abilities.push({
      id: 'keywords',
      trigger: { kind: 'ALWAYS' },
      cost: null,
      condition: null,
      effects: innateKeywords.map(kw => ({
        type: 'GRANT_KEYWORD',
        target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
        keyword: kw.keyword,
        value: kw.value,
        temporary: false,
      })),
      text: innateKeywords.map(kw => `[${kw.keyword}${kw.value != null ? ' ' + kw.value : ''}]`).join(' '),
    });
  }

  // ── Parse keyword-only cards (e.g., "Ganking (...)" without brackets) ──
  const bareKeywordMatch = text.match(/^(Ganking|Tank|Deflect|Backline|Accelerate)\s*\(/i);
  if (bareKeywordMatch && abilities.length === 0) {
    abilities.push({
      id: 'keywords',
      trigger: { kind: 'ALWAYS' },
      cost: null,
      condition: null,
      effects: [{
        type: 'GRANT_KEYWORD',
        target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
        keyword: bareKeywordMatch[1]!.toUpperCase(),
        value: null,
        temporary: false,
      }],
      text: `[${bareKeywordMatch[1]!.toUpperCase()}]`,
    });
  }

  // ── Determine spell trigger ──
  if (card.cardType === 'SPELL') {
    const spellEffects = parseSpellEffects(text, card);
    if (spellEffects.length > 0) {
      abilities.push({
        id: 'cast',
        trigger: { kind: 'CAST' },
        cost: null,
        condition: null,
        effects: spellEffects,
        text: text,
      });
    }
  }

  // ── Parse "When you play me" ETB (UNIT) ──
  const etbMatch = text.match(/when you play me,?\s*(.*?)(?:\n|$)/is);
  if (etbMatch && card.cardType === 'UNIT') {
    const etbText = etbMatch[1]!.trim();
    const etbEffects = parseEffectText(etbText, card);
    if (etbEffects.length > 0) {
      abilities.push({
        id: 'etb',
        trigger: { kind: 'ETB' },
        cost: null,
        condition: null,
        effects: etbEffects,
        text: etbText,
      });
    }
  }

  // ── Parse "When you play this" ETB for GEAR cards ──
  const gearEtbMatch = text.match(/when you play this,?\s*(.*?)(?:\n|$)/is);
  if (gearEtbMatch && card.cardType === 'GEAR') {
    const etbText = gearEtbMatch[1]!.trim();
    const etbEffects = parseEffectText(etbText, card);
    if (etbEffects.length > 0) {
      abilities.push({
        id: 'etb',
        trigger: { kind: 'ETB' },
        cost: null,
        condition: null,
        effects: etbEffects,
        text: etbText,
      });
    }
  }

  // ── Parse "When this is played, discarded, or killed, EFFECT" multi-trigger ──
  const multiTriggerFullMatch = text.match(/when this is played,\s*discarded,\s*or killed,?\s*(.*?)(?:\n|$)/i);
  if (multiTriggerFullMatch) {
    const effectText = multiTriggerFullMatch[1]!.trim();
    const multiEffects = parseEffectText(effectText, card);
    if (multiEffects.length > 0) {
      abilities.push({
        id: 'etb-played',
        trigger: { kind: 'ETB' },
        cost: null, condition: null,
        effects: multiEffects,
        text: effectText,
      });
      abilities.push({
        id: 'trigger-on_discard',
        trigger: { kind: 'ON_DISCARD_SELF' },
        cost: null, condition: null,
        effects: multiEffects,
        text: effectText,
      });
      abilities.push({
        id: 'trigger-on_death',
        trigger: { kind: 'ON_DEATH' },
        cost: null, condition: null,
        effects: multiEffects,
        text: effectText,
      });
    }
  }

  // ── Parse "When this is played" ETB (single trigger, non-multi) ──
  if (/when this is played/i.test(text) && !multiTriggerFullMatch) {
    const playedMatch = text.match(/when this is played,?\s*(.*?)(?:\n|$)/i);
    if (playedMatch) {
      const effectText = playedMatch[1]!.trim();
      const playedEffects = parseEffectText(effectText, card);
      if (playedEffects.length > 0) {
        abilities.push({
          id: 'etb-played',
          trigger: { kind: 'ETB' },
          cost: null, condition: null,
          effects: playedEffects,
          text: effectText,
        });
      }
    }
  }

  // ── Parse [Deathknell] abilities (on-death triggered effects) ──
  // Also handle [Deathknell][>] variant (UNL set format without reminder text)
  const deathknellAltMatch = text.match(/\[Deathknell\]\[>\]\s*(.*?)$/is);
  if (deathknellAltMatch && !text.match(/\[Deathknell\]\s*[—–-]/i)) {
    const dkText = deathknellAltMatch[1]!.trim();
    const dkEffects = parseEffectText(dkText, card);
    if (dkEffects.length > 0) {
      let dkCondition: any = null;
      if (/if I died alone/i.test(dkText)) {
        dkCondition = { kind: 'DIED_ALONE' };
      } else if (/if I didn't die alone/i.test(dkText)) {
        dkCondition = { kind: 'DIDNT_DIE_ALONE' };
      } else if (/if I was \[Mighty\]/i.test(dkText)) {
        dkCondition = { kind: 'WAS_MIGHTY' };
      }
      abilities.push({
        id: 'deathknell',
        trigger: { kind: 'ON_DEATH' },
        cost: null,
        condition: dkCondition,
        effects: dkEffects,
        text: dkText,
      });
    }
  }

  const deathknellMatch = text.match(/\[Deathknell\]\s*[—–-]\s*(.*?)(?:\s*\(When I die)/is);
  if (deathknellMatch) {
    const dkText = deathknellMatch[1]!.trim();
    const dkEffects = parseEffectText(dkText, card);
    if (dkEffects.length > 0) {
      // Check for conditional deathknell "If I died alone" or "If I was [Mighty]"
      let dkCondition: any = null;
      if (/if I died alone/i.test(dkText)) {
        dkCondition = { kind: 'DIED_ALONE' };
      } else if (/if I was \[Mighty\]/i.test(dkText)) {
        dkCondition = { kind: 'WAS_MIGHTY' };
      }
      abilities.push({
        id: 'deathknell',
        trigger: { kind: 'ON_DEATH' },
        cost: null,
        condition: dkCondition,
        effects: dkEffects,
        text: dkText,
      });
    }
  }

  // ── Parse [Equip] abilities for gear cards ──
  if (card.cardType === 'GEAR' && /\[Equip\]/i.test(text)) {
    // "[Equip] E (E: Attach this to a unit you control.)"
    // "[Equip] — cost, Kill a friendly unit (Pay the cost: ...)"
    const equipCostMatch = text.match(/\[Equip\]\s*[—–-]?\s*,?\s*(.*?)(?:\(|$)/i);
    const hasAdditionalCost = /Kill a friendly unit/i.test(text) || /Recycle \d+ cards?/i.test(text);
    let equipCost: any = { type: 'EQUIP' };
    if (hasAdditionalCost) {
      if (/Kill a friendly unit/i.test(text)) {
        equipCost = { type: 'EQUIP', additionalCost: 'KILL_FRIENDLY_UNIT' };
      } else if (/Recycle \d+ cards?/i.test(text)) {
        const recycleMatch = text.match(/Recycle (\d+) cards?/i);
        equipCost = { type: 'EQUIP', additionalCost: 'RECYCLE', recycleCount: recycleMatch ? parseInt(recycleMatch[1]!, 10) : 2 };
      }
    }
    abilities.push({
      id: 'equip',
      trigger: { kind: 'ACTIVATED' },
      cost: equipCost,
      condition: null,
      effects: [{
        type: 'ATTACH_TO_UNIT',
        target: { targetType: 'FRIENDLY_UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
      }],
      text: '[Equip]',
    });
  }

  // ── Parse [Vision] ETB effect (look at top card, may recycle) ──
  if (/\[Vision\]/i.test(text)) {
    abilities.push({
      id: 'vision-etb',
      trigger: { kind: 'ETB' },
      cost: null,
      condition: null,
      effects: [{
        type: 'LOOK_TOP',
        count: 1,
        mayRecycle: true,
        reorder: false,
      }],
      text: 'Look at the top card of your Main Deck. You may recycle it.',
    });
  }

  // ── Parse "I enter ready" unconditional ──
  if (/\bI enter ready\b/i.test(text) && !/if/i.test(text.match(/.*I enter ready/i)?.[0] || '')) {
    if (!abilities.some(a => a.effects.some((e: any) => e.type === 'ENTER_READY'))) {
      abilities.push({
        id: 'enter-ready',
        trigger: { kind: 'STATIC' },
        cost: null,
        condition: null,
        effects: [{
          type: 'ENTER_READY',
          target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
        }],
        text: 'I enter ready.',
      });
    }
  }

  // ── Parse "I enter ready if CONDITION" ──
  const enterReadyIfMatch = text.match(/I enter ready if (.*?)(?:\.|$)/i);
  if (enterReadyIfMatch) {
    const condText = enterReadyIfMatch[1]!.trim();
    let condition: any = { kind: 'CUSTOM', description: condText };
    if (/you control another Dragon/i.test(condText)) {
      condition = { kind: 'CONTROLS_SUBTYPE', subtype: 'Dragon' };
    } else if (/opponent's score is within (\d+)/i.test(condText)) {
      const scoreMatch = condText.match(/within (\d+)/i);
      condition = { kind: 'OPPONENT_SCORE_WITHIN', points: parseInt(scoreMatch![1]!, 10) };
    }
    abilities.push({
      id: 'enter-ready-conditional',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition,
      effects: [{
        type: 'ENTER_READY',
        target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
      }],
      text: enterReadyIfMatch[0],
    });
  }

  // ── Parse "If a friendly unit died during your Beginning Phase this turn, I enter ready" (Shadow Watcher) ──
  if (/if a friendly unit died during your Beginning Phase this turn,?\s*I enter ready/i.test(text)) {
    abilities.push({
      id: 'enter-ready-conditional-death',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: { kind: 'FRIENDLY_DIED_BEGINNING_PHASE' },
      effects: [{
        type: 'ENTER_READY',
        target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
      }],
      text: 'I enter ready if a friendly unit died during your Beginning Phase this turn.',
    });
  }

  // ── Parse "Other friendly units enter ready" (Magma Wurm) ──
  if (/other friendly units enter ready/i.test(text)) {
    abilities.push({
      id: 'aura-enter-ready',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'AURA',
        grantedEffects: [{ type: 'ENTER_READY' }],
        target: { targetType: 'FRIENDLY_UNIT', location: 'ANY', count: 0, upTo: false, scope: 'ALL_FRIENDLY', filters: [] },
        excludeSelf: true,
      }],
      text: 'Other friendly units enter ready.',
    });
  }

  // ── Parse "Your tokens enter ready" (Renata) ──
  if (/your tokens enter ready/i.test(text)) {
    abilities.push({
      id: 'aura-tokens-ready',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'AURA',
        grantedEffects: [{ type: 'ENTER_READY' }],
        target: { targetType: 'FRIENDLY_UNIT', location: 'ANY', count: 0, upTo: false, scope: 'ALL_FRIENDLY', filters: [{ kind: 'IS_TOKEN' }] },
        excludeSelf: true,
      }],
      text: 'Your tokens enter ready.',
    });
  }

  // ── Parse "I can't be chosen by enemy spells" (Ruin Runner, Untargetable) ──
  if (/I can't be chosen by enemy/i.test(text)) {
    abilities.push({
      id: 'untargetable',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'GRANT_KEYWORD',
        target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
        keyword: 'UNTARGETABLE',
        value: null,
        temporary: false,
      }],
      text: "I can't be chosen by enemy spells and abilities.",
    });
  }

  // ── Parse "Units can't move from here to base" (Vilemaw's Lair) ──
  if (/units can't move from here to base/i.test(text)) {
    abilities.push({
      id: 'restrict-move-from-base',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'RESTRICTION',
        restriction: 'CANT_MOVE_FROM_HERE_TO_BASE',
        description: "Units can't move from here to base.",
      }],
      text: "Units can't move from here to base.",
    });
  }

  // ── Parse "Units can move here from anywhere" (Baron Pit) ──
  if (/units can move here from anywhere/i.test(text)) {
    abilities.push({
      id: 'allow-move-from-anywhere',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'RESTRICTION',
        restriction: 'UNITS_CAN_MOVE_HERE_FROM_ANYWHERE',
        description: 'Units can move here from anywhere.',
      }],
      text: 'Units can move here from anywhere.',
    });
  }

  // ── Parse "Units can't be played here" (Rockfall Path) ──
  if (/units can't be played here/i.test(text)) {
    abilities.push({
      id: 'restrict-play-here',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'RESTRICTION',
        restriction: 'CANT_PLAY_UNITS_HERE',
        description: "Units can't be played here.",
      }],
      text: "Units can't be played here.",
    });
  }

  // ── Parse "Units can't move to base" (Minotaur Reckoner) ──
  if (/units can't move to base/i.test(text) && !/from here/i.test(text)) {
    abilities.push({
      id: 'restrict-move-to-base',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'RESTRICTION',
        restriction: 'CANT_MOVE_TO_BASE',
        description: "Units can't move to base.",
      }],
      text: "Units can't move to base.",
    });
  }

  // ── Parse "Opponents must pay for each unit beyond the first" (Mageseeker Investigator) ──
  if (/opponents must pay.*?for each unit beyond the first/i.test(text)) {
    abilities.push({
      id: 'restrict-mass-move',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'RESTRICTION',
        restriction: 'OPPONENTS_PAY_PER_EXTRA_UNIT_MOVE',
        description: 'Opponents must pay extra to move multiple units here.',
      }],
      text: 'Opponents must pay extra to move multiple units here.',
    });
  }

  // ── Parse "Your opponents' [Hidden] cards can't be revealed here" ──
  if (/opponents.*?\[Hidden\] cards can't be revealed here/i.test(text)) {
    abilities.push({
      id: 'restrict-reveal-hidden',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'RESTRICTION',
        restriction: 'OPPONENTS_CANT_REVEAL_HIDDEN_HERE',
        description: "Opponents' hidden cards can't be revealed here.",
      }],
      text: "Opponents' hidden cards can't be revealed here.",
    });
  }

  // ── Parse "I cost X less for each Y" cost reduction ──
  const costLessEachMatch = text.match(/I cost\s+.*?less for each (.*?)(?:,|\.|\n|$)/i);
  if (costLessEachMatch) {
    const condition = costLessEachMatch[1]!.trim();
    let reductionSource: any = { kind: 'CUSTOM', description: condition };
    if (/card you've played this turn/i.test(condition)) {
      reductionSource = { kind: 'CARDS_PLAYED_THIS_TURN' };
    } else if (/card in your trash/i.test(condition)) {
      reductionSource = { kind: 'CARDS_IN_TRASH' };
    }
    abilities.push({
      id: 'cost-reduction',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'COST_REDUCTION',
        reductionSource,
        description: costLessEachMatch[0].trim(),
      }],
      text: costLessEachMatch[0].trim(),
    });
  }

  // ── Parse "[Legion] — I cost X less" (Noxus Hopeful) ──
  if (/\[Legion\]\s*[—–-]\s*I cost.*?less/i.test(text) && !costLessEachMatch) {
    abilities.push({
      id: 'legion-cost-reduction',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: { kind: 'LEGION', description: 'Must have played another card this turn.' },
      effects: [{
        type: 'COST_REDUCTION',
        reductionSource: { kind: 'LEGION' },
        description: 'Costs less when Legion is active.',
      }],
      text: 'Legion cost reduction.',
    });
  }

  // ── Parse "My Might is increased by X" dynamic Might ──
  const dynamicMightMatch = text.match(/my Might is increased by (?:the number of )?(.*?)(?:\.|$)/i);
  if (dynamicMightMatch) {
    const source = dynamicMightMatch[1]!.trim();
    let mightSource: any = { kind: 'CUSTOM', description: source };
    if (/cards? in your trash/i.test(source)) {
      mightSource = { kind: 'CARDS_IN_TRASH' };
    } else if (/your points/i.test(source)) {
      mightSource = { kind: 'PLAYER_SCORE' };
    }
    abilities.push({
      id: 'dynamic-might',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'DYNAMIC_MIGHT',
        source: mightSource,
        description: dynamicMightMatch[0].trim(),
      }],
      text: dynamicMightMatch[0].trim(),
    });
  }

  // ── Parse "As an additional cost to play me, kill/discard/return" ──
  const additionalCostMatch = text.match(/as (?:an )?additional cost to play me,?\s*(.*?)(?:\.|$)/i);
  if (additionalCostMatch) {
    const costText = additionalCostMatch[1]!.trim();
    let additionalCost: any = { kind: 'CUSTOM', description: costText };
    if (/kill a friendly unit/i.test(costText)) {
      additionalCost = { kind: 'KILL_FRIENDLY_UNIT' };
    } else if (/return a friendly gear/i.test(costText)) {
      additionalCost = { kind: 'RETURN_FRIENDLY_GEAR_TO_HAND' };
    } else if (/discard (\d+)/i.test(costText)) {
      const discMatch = costText.match(/discard (\d+)/i);
      additionalCost = { kind: 'DISCARD', count: parseInt(discMatch![1]!, 10) };
    }
    abilities.push({
      id: 'additional-cost',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'ADDITIONAL_PLAY_COST',
        additionalCost,
        description: additionalCostMatch[0].trim(),
      }],
      text: additionalCostMatch[0].trim(),
    });
  }

  // ── Parse "As you play me, you may discard N as an additional cost" (Brazen Buccaneer) ──
  const asYouPlayMatch = text.match(/as you play me,?\s*you may (.*?) as an additional cost/i);
  if (asYouPlayMatch) {
    const costText = asYouPlayMatch[1]!.trim();
    abilities.push({
      id: 'optional-additional-cost',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'OPTIONAL_ADDITIONAL_COST',
        costDescription: costText,
        description: asYouPlayMatch[0].trim(),
      }],
      text: asYouPlayMatch[0].trim(),
    });
  }

  // ── Parse "Your spells and abilities deal N Bonus Damage" (Annie Fiery) ──
  const yourBonusDamageMatch = text.match(/your spells (?:and abilities )?deal (\d+) Bonus Damage/i);
  if (yourBonusDamageMatch) {
    abilities.push({
      id: 'static-bonus-damage',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'AURA',
        grantedEffects: [{ type: 'BONUS_DAMAGE', amount: parseInt(yourBonusDamageMatch[1]!, 10) }],
        target: { targetType: 'SPELL', location: 'ANY', count: 0, upTo: false, scope: 'ALL_FRIENDLY_SPELLS', filters: [] },
        excludeSelf: false,
      }],
      text: yourBonusDamageMatch[0],
    });
  }

  // ── Parse "Your token units have +N Might" (Soul Shepherd) ──
  const tokenMightMatch = text.match(/your token units have \+(\d+) Might/i);
  if (tokenMightMatch) {
    abilities.push({
      id: 'aura-token-might',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'AURA',
        grantedEffects: [{
          type: 'BUFF_MIGHT',
          amount: parseInt(tokenMightMatch[1]!, 10),
          temporary: false,
        }],
        target: { targetType: 'FRIENDLY_UNIT', location: 'ANY', count: 0, upTo: false, scope: 'ALL_FRIENDLY', filters: [{ kind: 'IS_TOKEN' }] },
        excludeSelf: false,
      }],
      text: tokenMightMatch[0],
    });
  }

  // ── Parse "You may play me to an open/occupied battlefield" ──
  if (/you may play me to an open battlefield/i.test(text)) {
    abilities.push({
      id: 'play-to-open-bf',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'PLAY_RESTRICTION_OVERRIDE',
        restriction: 'MAY_PLAY_TO_OPEN_BATTLEFIELD',
        description: 'May be played to an open battlefield.',
      }],
      text: 'May play to an open battlefield.',
    });
  }
  if (/you may play me to an occupied enemy battlefield/i.test(text)) {
    abilities.push({
      id: 'play-to-occupied-bf',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'PLAY_RESTRICTION_OVERRIDE',
        restriction: 'MAY_PLAY_TO_OCCUPIED_ENEMY_BF',
        description: 'May be played to an occupied enemy battlefield.',
      }],
      text: 'May play to an occupied enemy battlefield.',
    });
  }

  // ── Parse "Friendly units may be played to open battlefields" (Miss Fortune) ──
  if (/friendly units may be played to open battlefields/i.test(text)) {
    abilities.push({
      id: 'aura-play-to-open-bf',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'AURA',
        grantedEffects: [{ type: 'PLAY_RESTRICTION_OVERRIDE', restriction: 'MAY_PLAY_TO_OPEN_BATTLEFIELD' }],
        target: { targetType: 'FRIENDLY_UNIT', location: 'ANY', count: 0, upTo: false, scope: 'ALL_FRIENDLY', filters: [] },
        excludeSelf: false,
      }],
      text: 'Friendly units may be played to open battlefields.',
    });
  }

  // ── Parse "Your [Deathknell] effects trigger an additional time" (Karthus) ──
  if (/\[Deathknell\] effects trigger an additional time/i.test(text)) {
    abilities.push({
      id: 'deathknell-double',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'DEATHKNELL_EXTRA_TRIGGER',
        count: 1,
      }],
      text: 'Deathknell effects trigger an additional time.',
    });
  }

  // ── Parse "Other friendly units have [Vision]" (Gemcraft Seer, Forecaster aura) ──
  if (/other friendly units have \[Vision\]/i.test(text) || /your Mechs have \[Vision\]/i.test(text)) {
    const isMechOnly = /your Mechs/i.test(text);
    abilities.push({
      id: 'aura-vision',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'AURA',
        grantedEffects: [{ type: 'GRANT_KEYWORD', keyword: 'VISION', value: null, temporary: false }],
        target: {
          targetType: 'FRIENDLY_UNIT', location: 'ANY', count: 0, upTo: false, scope: 'ALL_FRIENDLY',
          filters: isMechOnly ? [{ kind: 'SUBTYPE', value: 'Mech' }] : [],
        },
        excludeSelf: !isMechOnly,
      }],
      text: isMechOnly ? 'Your Mechs have [Vision].' : 'Other friendly units have [Vision].',
    });
  }

  // ── Parse "Your Dragons' Energy costs are reduced" (Herald of Scales) ──
  const tribalCostReductionMatch = text.match(/your (\w+?)(?:'s|s'|s) Energy costs? (?:are|is) reduced by/i);
  if (tribalCostReductionMatch) {
    abilities.push({
      id: 'tribal-cost-reduction',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'COST_MODIFIER_AURA',
        affectedSubtype: tribalCostReductionMatch[1],
        friendlySpellReduction: false,
        description: tribalCostReductionMatch[0].trim(),
      }],
      text: tribalCostReductionMatch[0].trim(),
    });
  }

  // ── Parse "While I'm at a battlefield, Energy costs for spells" (Eager Apprentice) ──
  if (/while I'm at a battlefield,?\s*the Energy costs? for spells you play/i.test(text)) {
    abilities.push({
      id: 'static-spell-cost-reduction',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: { kind: 'SELF_AT_BATTLEFIELD' },
      effects: [{
        type: 'COST_MODIFIER_AURA',
        friendlySpellReduction: true,
        description: 'Energy costs for spells you play is reduced.',
      }],
      text: 'While at battlefield, spell costs reduced.',
    });
  }

  // ── Parse "I have all abilities of all friendly legends, units, and gear" (Heimerdinger) ──
  if (/I have all.*?abilities of all friendly/i.test(text)) {
    abilities.push({
      id: 'copy-all-abilities',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'COPY_ALL_ABILITIES',
        source: 'ALL_FRIENDLY',
        description: 'Has all abilities of all friendly legends, units, and gear.',
      }],
      text: 'Copy all friendly abilities.',
    });
  }

  // ── Parse "Your spells that choose me cost less" (Irelia) ──
  if (/your spells that choose me cost.*?less/i.test(text)) {
    abilities.push({
      id: 'spell-cost-discount-target',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'COST_MODIFIER',
        modifier: 'REDUCE_SPELLS_TARGETING_SELF',
        description: 'Spells that choose me cost less.',
      }],
      text: 'Spells targeting me cost less.',
    });
  }

  // ── Parse "Stunned enemy units here have -N Might" (Leona) ──
  const stunnedDebuffMatch = text.match(/stunned enemy units here have -(\d+) Might/i);
  if (stunnedDebuffMatch) {
    abilities.push({
      id: 'aura-stunned-debuff',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'AURA',
        grantedEffects: [{
          type: 'DEBUFF_MIGHT',
          amount: parseInt(stunnedDebuffMatch[1]!, 10),
          temporary: false,
        }],
        target: { targetType: 'ENEMY_UNIT', location: 'HERE', count: 0, upTo: false, scope: 'ALL_ENEMY_HERE', filters: [{ kind: 'IS_STUNNED' }] },
        excludeSelf: false,
      }],
      text: stunnedDebuffMatch[0],
    });
  }

  // ── Parse triggered abilities ──
  const triggerPatterns: [RegExp, string][] = [
    [/when I attack or defend (?:one on one,?\s*)(.*?)(?:\n|$)/i, 'ON_ATTACK_OR_DEFEND_ALONE'],
    [/when I attack or defend,?\s*(.*?)(?:\n|$)/i, 'ON_ATTACK_OR_DEFEND'],
    [/when I attack,?\s*(.*?)(?:\n|$)/i, 'ON_ATTACK'],
    [/when I defend,?\s*(.*?)(?:\n|$)/i, 'ON_DEFEND'],
    [/when I conquer or hold,?\s*(.*?)(?:\n|$)/i, 'ON_CONQUER_OR_HOLD'],
    [/when I conquer after an attack,?\s*(.*?)(?:\n|$)/i, 'ON_CONQUER_AFTER_ATTACK'],
    [/when I conquer,?\s*(.*?)(?:\n|$)/i, 'ON_CONQUER'],
    [/when I hold,?\s*(.*?)(?:\n|$)/i, 'ON_HOLD'],
    [/when you conquer here,?\s*(.*?)(?:\n|$)/i, 'ON_CONQUER_HERE'],
    [/when you hold here,?\s*(.*?)(?:\n|$)/i, 'ON_HOLD_HERE'],
    [/when you conquer,?\s*(.*?)(?:\n|$)/i, 'ON_CONQUER'],
    [/when I move,?\s*(.*?)(?:\n|$)/i, 'ON_MOVE'],
    [/when I die,?\s*(.*?)(?:\n|$)/i, 'ON_DEATH'],
    [/the first time a friendly unit dies each turn,?\s*(.*?)(?:\n|$)/i, 'ON_FRIENDLY_DEATH_FIRST_EACH_TURN'],
    [/when (?:a|another) (?:non-Recruit )?(?:friendly )?unit (?:you control )?dies,?\s*(.*?)(?:\n|$)/i, 'ON_FRIENDLY_DEATH'],
    [/when a friendly unit dies,?\s*(.*?)(?:\n|$)/i, 'ON_FRIENDLY_DEATH'],
    [/when you play a card (?:with Power cost.*?),?\s*(.*?)(?:\n|$)/i, 'ON_PLAY_CARD_WITH_POWER'],
    [/when you play a card on an opponent's turn,?\s*(.*?)(?:\n|$)/i, 'ON_PLAY_CARD_OPPONENT_TURN'],
    [/when you play a spell,?\s*(.*?)(?:\n|$)/i, 'ON_PLAY_SPELL'],
    [/when you play (?:a )?(?:another )?unit,?\s*(.*?)(?:\n|$)/i, 'ON_PLAY_UNIT'],
    [/when you play a card from (?:face down|\[Hidden\]),?\s*(.*?)(?:\n|$)/i, 'ON_PLAY_FROM_HIDDEN'],
    [/when you play a gear,?\s*(.*?)(?:\n|$)/i, 'ON_PLAY_GEAR'],
    [/when you play your second card in a turn,?\s*(.*?)(?:\n|$)/i, 'ON_PLAY_SECOND_CARD'],
    [/when you attach an Equipment to me,?\s*(.*?)(?:\n|$)/i, 'ON_ATTACH_EQUIPMENT'],
    [/when you win a combat,?\s*(.*?)(?:\n|$)/i, 'ON_WIN_COMBAT'],
    [/when you buff (?:a friendly unit|me),?\s*(.*?)(?:\n|$)/i, 'ON_BUFF'],
    [/when you stun (?:an|one or more) enemy units?,?\s*(.*?)(?:\n|$)/i, 'ON_STUN_ENEMY'],
    [/when you recycle one or more cards?,?\s*(.*?)(?:\n|$)/i, 'ON_RECYCLE'],
    [/when you discard one or more cards?,?\s*(.*?)(?:\n|$)/i, 'ON_DISCARD'],
    [/when you draw your second card each turn,?\s*(.*?)(?:\n|$)/i, 'ON_DRAW_SECOND_CARD'],
    [/when a showdown begins here,?\s*(.*?)(?:\n|$)/i, 'ON_SHOWDOWN_BEGIN_HERE'],
    [/when you defend (?:at a battlefield|here),?\s*(.*?)(?:\n|$)/i, 'ON_DEFEND_HERE'],
    [/when you ready a friendly unit,?\s*(.*?)(?:\n|$)/i, 'ON_READY_FRIENDLY'],
    [/when you use an activated ability of a gear,?\s*(.*?)(?:\n|$)/i, 'ON_USE_GEAR_ABILITY'],
    [/when you choose me with a spell,?\s*(.*?)(?:\n|$)/i, 'ON_CHOSEN_BY_SPELL'],
    [/when a player chooses a friendly unit here with a spell for the first time each turn,?\s*(.*?)(?:\n|$)/i, 'ON_CHOOSE_FRIENDLY_UNIT_HERE_FIRST'],
    [/when a unit moves from here,?\s*(.*?)(?:\n|$)/i, 'ON_UNIT_MOVE_FROM_HERE'],
    [/when a buffed friendly unit dies,?\s*(.*?)(?:\n|$)/i, 'ON_BUFFED_FRIENDLY_DEATH'],
    [/when I move (?:to a battlefield),?\s*(.*?)(?:\n|$)/i, 'ON_MOVE_TO_BF'],
    [/when this leaves the board,?\s*(.*?)(?:\n|$)/i, 'ON_LEAVE_BOARD'],
    [/when you discard me,?\s*(.*?)(?:\n|$)/i, 'ON_DISCARD_SELF'],
    [/when you kill a stunned enemy unit,?\s*(.*?)(?:\n|$)/i, 'ON_KILL_STUNNED_ENEMY'],
    [/when you choose a friendly unit,?\s*(.*?)(?:\n|$)/i, 'ON_CHOOSE_FRIENDLY_UNIT'],
    [/when a friendly unit attacks or defends alone,?\s*(.*?)(?:\n|$)/i, 'ON_FRIENDLY_ATTACK_OR_DEFEND_ALONE'],
    [/when a friendly unit moves from my location,?\s*(.*?)(?:\n|$)/i, 'ON_FRIENDLY_MOVE_FROM_LOCATION'],
    [/when an enemy unit attacks a battlefield you control,?\s*(.*?)(?:\n|$)/i, 'ON_ENEMY_ATTACK_CONTROLLED_BF'],
    [/at the start of your Beginning Phase,?\s*(.*?)(?:\n|$)/i, 'AT_START_OF_BEGINNING_PHASE'],
    [/at the end of your turn,?\s*(.*?)(?:\n|$)/i, 'AT_END_OF_TURN'],
    [/at the start of each player's first Beginning Phase,?\s*(.*?)(?:\n|$)/i, 'AT_START_OF_FIRST_BEGINNING_PHASE'],
  ];

  for (const [pattern, triggerKind] of triggerPatterns) {
    const match = text.match(pattern);
    if (match && triggerKind !== 'ETB') { // Skip ETB, already handled
      // Don't re-parse "When you play me" or "When you play this" lines
      if (/when you play me/i.test(match[0]!)) continue;
      if (/when you play this/i.test(match[0]!)) continue;
      if (/when this is played/i.test(match[0]!)) continue;
      // Skip triggers that are better handled by legend-specific parser
      if (card.cardType === 'LEGEND') continue;
      const effectText = match[1]!.trim();
      const effects = parseEffectText(effectText, card);
      if (effects.length > 0) {
        abilities.push({
          id: `trigger-${triggerKind.toLowerCase()}`,
          trigger: { kind: triggerKind },
          cost: null,
          condition: null,
          effects,
          text: effectText,
        });
      }
    }
  }

  // (Multi-trigger "played, discarded, or killed" is handled earlier in the function)

  // ── Parse activated abilities with "Kill this:" cost pattern ──
  const killThisMatch = text.match(/Kill this:\s*(.*?)(?:\n|$)/i);
  if (killThisMatch) {
    const effectText = killThisMatch[1]!.trim();
    const effects = parseEffectText(effectText, card);
    if (effects.length > 0) {
      abilities.push({
        id: 'activated-kill-self',
        trigger: { kind: 'ACTIVATED' },
        cost: { type: 'KILL_SELF' },
        condition: null,
        effects,
        text: effectText,
      });
    }
  }

  // ── Parse static/aura effects ──
  const auraMatch = text.match(/other friendly units (?:have|get)\s+\+(\d+)\s+Might/i);
  if (auraMatch) {
    abilities.push({
      id: 'aura',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'AURA',
        target: { targetType: 'FRIENDLY_UNIT', location: 'ANY', count: 0, upTo: false, scope: 'ALL_FRIENDLY', filters: [] },
        grantedEffects: [{
          type: 'BUFF_MIGHT',
          target: { targetType: 'FRIENDLY_UNIT', location: 'ANY', count: 0, upTo: false, scope: 'ALL_FRIENDLY', filters: [] },
          amount: parseInt(auraMatch[1]!, 10),
          temporary: false,
        }],
        excludeSelf: true,
      }],
      text: auraMatch[0],
    });
  }

  // ── Parse "While X, I have +N Might" static self-buffs ──
  parseStaticSelfBuffs(text, abilities);

  // ── Parse static restriction effects ──
  parseStaticRestrictions(text, abilities, card);

  // ── Parse play restrictions ──
  parsePlayRestrictions(text, abilities, card);

  // ── Parse cost modifiers ──
  parseCostModifiers(text, abilities, card);

  // ── Parse replacement effects ──
  parseReplacementEffects(text, abilities, card);

  // ── Parse battlefield text (hold/conquer effects) ──
  if (card.cardType === 'BATTLEFIELD') {
    const bfEffects = parseBattlefieldEffects(text, card);
    abilities.push(...bfEffects);
  }

  // ── Parse legend abilities (activated) ──
  if (card.cardType === 'LEGEND') {
    const legendAbilities = parseLegendAbilities(text, card);
    abilities.push(...legendAbilities);
  }

  // ── Parse unit activated abilities (e.g., ": [Action] — EFFECT") ──
  if (card.cardType === 'UNIT') {
    const unitLines = text.split('\n').map(l => l.trim()).filter(l => l);
    for (const unitLine of unitLines) {
      // Skip trigger/static/keyword lines
      if (/^when /i.test(unitLine)) continue;
      if (/^while /i.test(unitLine)) continue;
      if (/^\[/i.test(unitLine)) continue;
      if (/^as /i.test(unitLine)) continue;
      if (/^if /i.test(unitLine)) continue;
      if (/^my /i.test(unitLine)) continue;
      if (/^other /i.test(unitLine)) continue;
      if (/^your /i.test(unitLine)) continue;
      if (/^I /i.test(unitLine)) continue;
      if (/^friendly /i.test(unitLine)) continue;
      if (/^stunned /i.test(unitLine)) continue;
      if (/^the first time/i.test(unitLine)) continue;
      if (/^you may play me/i.test(unitLine)) continue;
      if (/^play me only/i.test(unitLine)) continue;

      // "COST: [Action] — EFFECT" or "COST, COST: EFFECT"
      const unitActivatedMatch = unitLine.match(/^(.*?):\s*(?:\[Action\]\s*[—–-]\s*)?(.+?)(?:\s*\(.*?\))?\s*$/is);
      if (unitActivatedMatch && unitActivatedMatch[2]!.trim()) {
        const costText = unitActivatedMatch[1]!.trim();
        const effectText = unitActivatedMatch[2]!.trim();
        // Skip if it looks like a condition not a cost (e.g., "Use only if...")
        if (/^use /i.test(costText)) continue;
        const effects = parseEffectText(effectText, card);
        if (effects.length > 0 && !effects.every((e: any) => e.type === 'MANUAL')) {
          let cost: any = { type: 'ENERGY_COST', costText };
          if (/kill a friendly/i.test(costText)) {
            cost = { type: 'KILL_FRIENDLY', costText };
          }
          // Check for "Use my abilities only while" condition
          const useOnlyMatch = text.match(/use my abilities only while (.*?)(?:\.|$)/im);
          const condition = useOnlyMatch
            ? { kind: 'USE_ONLY_WHILE', description: useOnlyMatch[1]!.trim() }
            : null;
          abilities.push({
            id: `unit-activated-${abilities.filter(a => a.trigger.kind === 'ACTIVATED').length}`,
            trigger: { kind: 'ACTIVATED' },
            cost,
            condition,
            effects,
            text: effectText,
          });
        }
      }
    }
  }

  // ── Parse gear activated abilities with costs ──
  if (card.cardType === 'GEAR') {
    // Parse multiple activated abilities from gear (split by newlines)
    const gearLines = text.split('\n').map(l => l.trim()).filter(l => l);
    for (const gearLine of gearLines) {
      // Skip non-activated lines
      if (/^\[Equip\]/i.test(gearLine)) continue;
      if (/^when /i.test(gearLine)) continue;
      if (/^while /i.test(gearLine)) continue;
      if (/^as /i.test(gearLine)) continue;
      if (/^if /i.test(gearLine)) continue;
      if (/^\[Hidden\]/i.test(gearLine)) continue;
      if (/^this enters/i.test(gearLine)) continue;
      if (/^other /i.test(gearLine)) continue;
      if (/^your /i.test(gearLine)) continue;
      if (/^friendly /i.test(gearLine)) continue;

      // "COST, COST: EFFECT" or "COST: EFFECT" or just ": EFFECT"
      const gearActivatedMatch = gearLine.match(/^(.*?):\s*(?:\[(?:Action|Legion)\]\s*[—–-]\s*)?(.+?)(?:\s*\(.*?\))?\s*$/is);
      if (gearActivatedMatch) {
        const costText = gearActivatedMatch[1]!.trim();
        const effectText = gearActivatedMatch[2]!.trim();
        if (!effectText) continue;
        const effects = parseEffectText(effectText, card);
        if (effects.length > 0) {
          let cost: any = { type: 'EXHAUST_SELF' };
          if (/Recycle.*?from your trash/i.test(costText)) {
            cost = { type: 'EXHAUST_AND_RECYCLE', additionalCostText: costText };
          } else if (/Discard \d+/i.test(costText)) {
            cost = { type: 'EXHAUST_AND_DISCARD', additionalCostText: costText };
          } else if (/Kill this/i.test(costText) || /Banish this/i.test(costText)) {
            cost = { type: 'SACRIFICE_SELF' };
          } else if (costText && costText !== '') {
            cost = { type: 'EXHAUST_SELF', additionalCostText: costText || undefined };
          }
          const isLegion = /\[Legion\]/i.test(gearLine);
          abilities.push({
            id: `gear-activated-${abilities.filter(a => a.trigger.kind === 'ACTIVATED').length}`,
            trigger: { kind: 'ACTIVATED' },
            cost,
            condition: isLegion ? { kind: 'LEGION', description: 'Must have played another card this turn.' } : null,
            effects,
            text: effectText,
          });
        }
      }
    }
  }

  // ── If nothing parsed, add a MANUAL fallback ──
  if (abilities.length === 0 && text.trim()) {
    abilities.push({
      id: 'manual',
      trigger: { kind: 'ALWAYS' },
      cost: null,
      condition: null,
      effects: [{ type: 'MANUAL', description: text.trim() }],
      text: text.trim(),
    });
  }

  return abilities;
}

// ════════════════════════════════════════════════════════════════════
// Innate keyword parser
// ════════════════════════════════════════════════════════════════════

function parseInnateKeywords(text: string): { keyword: string; value: number | null }[] {
  const keywords: { keyword: string; value: number | null }[] = [];

  const kwPatterns: [RegExp, string][] = [
    [/\[Tank\]/i, 'TANK'],
    [/\[Deflect\]/i, 'DEFLECT'],
    [/\[Ganking\]/i, 'GANKING'],
    [/\[Accelerate\]/i, 'ACCELERATE'],
    [/\[Backline\]/i, 'BACKLINE'],
    [/\[Temporary\]/i, 'TEMPORARY'],
    [/\[Weaponmaster\]/i, 'WEAPONMASTER'],
    [/\[Unique\]/i, 'UNIQUE'],
    [/\[Ambush\]/i, 'AMBUSH'],
    [/\[Mighty\]/i, 'MIGHTY'],
    [/\[Reaction\]/i, 'REACTION'],
    [/\[Vision\]/i, 'VISION'],
    [/\[Hidden\]/i, 'HIDDEN'],
  ];

  for (const [pattern, kw] of kwPatterns) {
    if (pattern.test(text)) keywords.push({ keyword: kw, value: null });
  }

  const shieldMatch = text.match(/\[Shield\s*(\d*)\]/i);
  if (shieldMatch) keywords.push({ keyword: 'SHIELD', value: shieldMatch[1] ? parseInt(shieldMatch[1], 10) : 1 });

  const assaultMatch = text.match(/\[Assault\s*(\d*)\]/i);
  if (assaultMatch) keywords.push({ keyword: 'ASSAULT', value: assaultMatch[1] ? parseInt(assaultMatch[1], 10) : 1 });

  const huntMatch = text.match(/\[Hunt\s*(\d*)\]/i);
  if (huntMatch) keywords.push({ keyword: 'HUNT', value: huntMatch[1] ? parseInt(huntMatch[1], 10) : 1 });

  const deflectValueMatch = text.match(/\[Deflect\s+(\d+)\]/i);
  if (deflectValueMatch) {
    // Remove the no-value DEFLECT and add the valued one
    const idx = keywords.findIndex(k => k.keyword === 'DEFLECT');
    if (idx !== -1) keywords.splice(idx, 1);
    keywords.push({ keyword: 'DEFLECT', value: parseInt(deflectValueMatch[1]!, 10) });
  }

  return keywords;
}

// ════════════════════════════════════════════════════════════════════
// Effect text parser — converts "deal 3 to an enemy unit" etc.
// ════════════════════════════════════════════════════════════════════

function parseEffectText(text: string, card: CardDef): any[] {
  const effects: any[] = [];
  const t = text;
  const isTemp = /this turn|this combat/i.test(t);

  // ── Ready effect ──
  // Matches: "ready another friendly Mech", "ready up to 4 friendly runes", "ready a legend"
  // Also matches: "ready another friendly Mech." (with punctuation)
  const readyPatterns = [
    /ready\s+(?:up to\s+)?(?:(\d+)\s+)?(?:another\s+)?(?:friendly\s+)?runes?/i,
    /ready\s+(?:up to\s+)?(?:(\d+)\s+)?(?:another\s+)?(?:a\s+)?legends?/i,
    /ready\s+(?:up to\s+)?(?:(\d+)\s+)?(?:another\s+)?(?:friendly\s+)?(?:(\w+?)s?)\s*[.,!]?\s*$/i,
    /ready\s+(?:up to\s+)?(?:(\d+)\s+)?(?:another\s+)?(?:friendly\s+)?(?:(\w+?)s?)\b/i,
  ];
  let readyHandled = false;
  if (!/enters?\s+ready/i.test(t)) {
    const isRune = /ready\s+(?:up to\s+)?(?:\d+\s+)?(?:another\s+)?(?:friendly\s+)?runes?/i.test(t);
    const isLegend = /ready\s+(?:up to\s+)?(?:\d+\s+)?(?:another\s+)?(?:a\s+)?legends?/i.test(t);
    const upTo = /up to/i.test(t);

    if (isRune) {
      const countMatch = t.match(/ready\s+(?:up to\s+)?(\d+)/i);
      const count = countMatch ? parseInt(countMatch[1]!, 10) : 1;
      effects.push({
        type: 'READY_RUNE',
        count,
        upTo,
        player: 'CONTROLLER',
      });
      readyHandled = true;
    } else if (isLegend) {
      effects.push({
        type: 'READY',
        target: {
          targetType: 'LEGEND',
          location: 'ANY',
          count: 1, upTo: false, scope: null, filters: [],
        },
      });
      readyHandled = true;
    } else {
      // Match "ready another friendly Mech" or "ready a friendly unit"
      const unitReadyMatch = t.match(/ready\s+(?:up to\s+)?(?:(\d+)\s+)?(?:another\s+)?(?:friendly\s+)?(\w+)/i);
      if (unitReadyMatch && /ready/i.test(t)) {
        const count = unitReadyMatch[1] ? parseInt(unitReadyMatch[1], 10) : 1;
        const filterName = unitReadyMatch[2]; // e.g., "Mech", "unit"
        const isUnit = /^units?$/i.test(filterName || '');
        // Only use NAME_CONTAINS filter for known unit tribes, not random words like "it", "me", "your"
        const knownTribes = new Set(['mech', 'bird', 'dragon', 'poro', 'recruit', 'spider', 'sprite', 'sand']);
        const isKnownTribe = filterName && knownTribes.has(filterName.toLowerCase());
        effects.push({
          type: 'READY',
          target: {
            targetType: 'FRIENDLY_UNIT',
            location: 'ANY',
            count,
            upTo,
            scope: null,
            filters: (!isUnit && isKnownTribe) ? [{ kind: 'NAME_CONTAINS', value: filterName }] : [],
          },
        });
        readyHandled = true;
      }
    }
  }

  // ── "Ready or exhaust" choice effect ──
  if (/ready or exhaust/i.test(t)) {
    effects.push({
      type: 'READY_OR_EXHAUST',
      target: parseTargetFromText(t),
    });
    return effects; // Don't fall through to other parsers
  }

  // ── Heal ──
  if (/heal\s+(your|friendly|my)\s+units?\s+here/i.test(t)) {
    effects.push({
      type: 'HEAL',
      target: { targetType: 'FRIENDLY_UNIT', location: 'HERE', count: 0, upTo: false, scope: 'ALL_FRIENDLY_HERE', filters: [] },
      amount: 0,
    });
  } else if (/heal\s+it/i.test(t)) {
    effects.push({
      type: 'HEAL',
      target: { targetType: 'UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
      amount: 0,
    });
  }

  // ── Damage: "deal N to each unit here" (Frozen Fortress) ──
  const damageEachHereMatch = t.match(/deal\s+(\d+)\s+(?:damage\s+)?to\s+each\s+(.*?)(?:\.|,|$)/i);
  if (damageEachHereMatch) {
    const amount = parseInt(damageEachHereMatch[1]!, 10);
    const targetText = damageEachHereMatch[2]!;
    const isHere = /here/i.test(targetText);
    const isUnit = /unit/i.test(targetText);
    effects.push({
      type: 'DAMAGE',
      target: {
        targetType: isUnit ? 'UNIT' : 'ANY',
        location: isHere ? 'HERE' : 'ANY',
        count: 0, upTo: false, scope: isHere ? 'ALL_UNITS_HERE' : 'ALL_UNITS', filters: [],
      },
      amount,
      splitAmong: false,
    });
  }

  // ── Damage ──
  const damageMatch = !damageEachHereMatch ? t.match(/deal\s+(\d+)\s+(?:damage\s+)?to\s+(.*?)(?:\.|,|$)/i) : null;
  if (damageMatch) {
    const amount = parseInt(damageMatch[1]!, 10);
    const targetText = damageMatch[2]!;
    const target = parseTargetFromText(targetText);

    // Check for AoE
    const aoe = detectAoeScope(targetText);
    if (aoe) target.scope = aoe;
    if (aoe) target.count = 0;

    effects.push({ type: 'DAMAGE', target, amount, splitAmong: /split among/i.test(t) });
  }

  // ── "They deal damage equal to their Mights to each other" (fight) ──
  if (/deal damage equal to their Mights to each other/i.test(t)) {
    effects.push({
      type: 'FIGHT',
      target1: {
        targetType: 'FRIENDLY_UNIT',
        location: 'ANY',
        count: 1, upTo: false, scope: null, filters: [],
      },
      target2: {
        targetType: 'ENEMY_UNIT',
        location: 'BATTLEFIELD',
        count: 1, upTo: false, scope: null, filters: [],
      },
    });
  }

  // ── Deal damage equal to Might ──
  if (/deal damage equal to (?:my|its|their) Might/i.test(t) && !effects.some(e => e.type === 'FIGHT')) {
    const targetText = t.match(/to\s+(an?\s+(?:enemy|friendly)\s+unit.*?)(?:\.|,|$)/i)?.[1] ?? 'an enemy unit';
    effects.push({
      type: 'DAMAGE',
      target: parseTargetFromText(targetText),
      amount: { kind: 'STAT', stat: 'MIGHT', source: 'SELF' },
      splitAmong: false,
    });
  }

  // ── Conditional stun/kill (Solari Chief pattern) ──
  if (/if it is stunned,?\s*kill it.*?otherwise,?\s*stun it/i.test(t) || /if stunned,?\s*kill.*?otherwise,?\s*stun/i.test(t)) {
    effects.push({
      type: 'CONDITIONAL',
      condition: { kind: 'IS_STUNNED', target: 'CHOSEN' },
      then: [{
        type: 'KILL',
        target: { targetType: 'ENEMY_UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
      }],
      else: [{
        type: 'STUN',
        target: { targetType: 'ENEMY_UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
      }],
    });
    return effects;
  }

  // ── Buff Might ──
  const buffMatch = t.match(/(?:give|get|have|has)\s+.*?\+(\d+)\s+Might/i);
  if (buffMatch && !effects.some(e => e.type === 'DAMAGE' || e.type === 'FIGHT')) {
    const amount = parseInt(buffMatch[1]!, 10);
    const isAoe = /(?:enemy|friendly)\s+units/i.test(t);
    const isFriendly = /(?:friendly|your|my)/i.test(t);
    const isEnemy = /enemy/i.test(t);

    let target;
    if (isAoe) {
      const scope = isFriendly ? 'ALL_FRIENDLY' : isEnemy ? 'ALL_ENEMY' : 'ALL_UNITS';
      const hereScoped = /here/i.test(t);
      target = {
        targetType: isFriendly ? 'FRIENDLY_UNIT' : isEnemy ? 'ENEMY_UNIT' : 'UNIT',
        location: hereScoped ? 'HERE' : 'ANY',
        count: 0, upTo: false,
        scope: hereScoped ? scope.replace('ALL_', 'ALL_') + '_HERE' : scope,
        filters: [],
      };
    } else {
      target = parseTargetFromText(t);
    }

    effects.push({ type: 'BUFF_MIGHT', target, amount, temporary: isTemp });
  }

  // ── Debuff Might ──
  const debuffMatch = t.match(/-(\d+)\s+Might/i);
  if (debuffMatch) {
    const amount = parseInt(debuffMatch[1]!, 10);
    const minimumMight = t.match(/to a minimum of (\d+) Might/i);
    const isAoe = /(?:enemy|friendly)\s+units/i.test(t);
    const isEnemy = /enemy/i.test(t);
    const hereScoped = /here/i.test(t);

    let target;
    if (isAoe) {
      const scope = isEnemy ? (hereScoped ? 'ALL_ENEMY_HERE' : 'ALL_ENEMY') : 'ALL_UNITS';
      target = {
        targetType: isEnemy ? 'ENEMY_UNIT' : 'UNIT',
        location: hereScoped ? 'HERE' : 'ANY',
        count: 0, upTo: false, scope, filters: [],
      };
    } else {
      target = parseTargetFromText(t);
    }

    effects.push({
      type: 'DEBUFF_MIGHT', target, amount, temporary: isTemp,
      minimumMight: minimumMight ? parseInt(minimumMight[1]!, 10) : null,
    });
  }

  // ── Double Might ──
  if (/double (?:my|its|their)\s+Might/i.test(t)) {
    effects.push({
      type: 'DOUBLE_MIGHT',
      target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
      temporary: isTemp,
    });
  }

  // ── Kill ──
  if (/kill\s+(?:a|an|one|1)\s+(?:enemy\s+)?(?:unit|gear)/i.test(t) && !effects.some(e => e.type === 'DAMAGE' || e.type === 'CONDITIONAL')) {
    const isEnemy = /enemy/i.test(t);
    const isGear = /gear/i.test(t);
    effects.push({
      type: 'KILL',
      target: {
        targetType: isGear ? (isEnemy ? 'ENEMY_GEAR' : 'GEAR') : (isEnemy ? 'ENEMY_UNIT' : 'UNIT'),
        location: 'ANY', count: 1, upTo: false, scope: null, filters: [],
      },
    });
  }

  // ── "Kill it" (for conditional effects) ──
  if (/kill it the next time/i.test(t)) {
    effects.push({
      type: 'MARK_FOR_DEATH',
      target: { targetType: 'UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
      condition: 'NEXT_DAMAGE',
      legionAlternate: /kill it now instead/i.test(text) ? {
        type: 'KILL',
        target: { targetType: 'UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
      } : null,
    });
  }

  // ── "When any unit takes damage this turn, kill it" ──
  if (/when any unit takes damage this turn,?\s*kill it/i.test(t)) {
    effects.push({
      type: 'SET_BOARD_FLAG',
      flag: 'ALL_DAMAGE_KILLS',
      duration: 'THIS_TURN',
    });
  }

  // ── Stun ──
  if (/stun\s+(?:a|an|one|1)\s+(?:enemy\s+)?(?:attacking\s+)?unit/i.test(t) && !effects.some(e => e.type === 'CONDITIONAL')) {
    const isEnemy = /enemy/i.test(t);
    const isAttacking = /attacking/i.test(t);
    effects.push({
      type: 'STUN',
      target: {
        targetType: isEnemy ? 'ENEMY_UNIT' : 'UNIT',
        location: /here/i.test(t) ? 'HERE' : (/battlefield/i.test(t) ? 'BATTLEFIELD' : 'ANY'),
        count: 1, upTo: false, scope: null,
        filters: isAttacking ? [{ kind: 'IS_ATTACKING' }] : [],
      },
    });
  }

  // ── Draw ──
  const drawMatch = t.match(/draw\s+(\d+)/i);
  if (drawMatch && !effects.some(e => e.type === 'READY_RUNE')) {
    effects.push({
      type: 'DRAW',
      count: parseInt(drawMatch[1]!, 10),
      player: 'CONTROLLER',
    });
  }

  // ── Discard ──
  const discardMatch = t.match(/discard\s+(\d+)/i);
  if (discardMatch) {
    effects.push({
      type: 'DISCARD',
      count: parseInt(discardMatch[1]!, 10),
      player: 'CONTROLLER',
      chooser: 'CONTROLLER',
    });
  }

  // ── Counter ──
  if (/counter\s+(?:a|an)\s+(?:enemy\s+)?spell/i.test(t)) {
    effects.push({
      type: 'COUNTER',
      target: { targetType: 'SPELL', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
    });
  }

  // ── Return to hand / bounce ──
  if (/return\s+.*?unit.*?(?:to|owner).+hand/i.test(t)) {
    const isFriendly = /friendly/i.test(t);
    const isEnemy = /enemy/i.test(t);
    effects.push({
      type: 'BOUNCE_HAND',
      target: {
        targetType: isFriendly ? 'FRIENDLY_UNIT' : isEnemy ? 'ENEMY_UNIT' : 'UNIT',
        location: 'ANY', count: 1, upTo: false, scope: null, filters: [],
      },
    });
  }

  // ── Return Champion from trash ──
  if (/return your Chosen Champion from your trash to your Champion Zone/i.test(t)) {
    effects.push({
      type: 'RETURN_CHAMPION',
      from: 'GRAVEYARD',
      to: 'CHAMPION_ZONE',
      condition: { kind: 'CHAMPION_ZONE_EMPTY' },
    });
  }

  // ── Move/recall to base ──
  if (/move\s+(?:up to )?(?:one|an?|\d+)\s+(?:enemy\s+)?unit.*?(?:to\s+(?:its\s+)?base|from here to its base)/i.test(t)) {
    const upToMatch = t.match(/up to (?:one|\d+)/i);
    const isEnemy = /enemy/i.test(t);
    const count = upToMatch ? (upToMatch[0].includes('one') ? 1 : parseInt(upToMatch[0].match(/\d+/)![0]!, 10)) : 1;
    effects.push({
      type: 'RECALL_BASE',
      target: {
        targetType: isEnemy ? 'ENEMY_UNIT' : 'UNIT',
        location: /here/i.test(t) ? 'HERE' : 'ANY',
        count, upTo: !!upToMatch, scope: null, filters: [],
      },
    });
  }

  // ── "Recall ALL units" pattern (Symbol of the Solari) ──
  if (/recall ALL units/i.test(t)) {
    effects.push({
      type: 'RECALL_BASE',
      target: {
        targetType: 'UNIT',
        location: 'HERE',
        count: 0, upTo: false, scope: 'ALL_UNITS_HERE', filters: [],
      },
    });
  }

  // ── Take control + recall (Possession) ──
  if (/take control of it and recall it/i.test(t) || /take control.*?recall/i.test(t)) {
    effects.push({
      type: 'CHANGE_OWNER',
      target: {
        targetType: 'ENEMY_UNIT',
        location: 'BATTLEFIELD',
        count: 1, upTo: false, scope: null, filters: [],
      },
      newOwner: 'CONTROLLER',
    });
    effects.push({
      type: 'RECALL_BASE',
      target: {
        targetType: 'SELF_CHOSEN', // Same target as above
        location: 'ANY',
        count: 1, upTo: false, scope: null, filters: [],
      },
    });
  }

  // ── Extra turn (Time Warp) ──
  if (/take a turn after this one/i.test(t)) {
    effects.push({
      type: 'EXTRA_TURN',
      player: 'CONTROLLER',
    });
    if (/banish this/i.test(t)) {
      effects.push({
        type: 'BANISH_SELF',
      });
    }
  }

  // ── "Reveal the top N" + play mechanic ──
  if (/reveal the top (\d+) cards?/i.test(t)) {
    const revealMatch = t.match(/reveal the top (\d+)/i);
    effects.push({
      type: 'REVEAL_TOP',
      count: revealMatch ? parseInt(revealMatch[1]!, 10) : 2,
      thenChoose: /banish one.*?play it/i.test(t) ? 'BANISH_AND_PLAY' : /play one/i.test(t) ? 'PLAY_ONE' : 'LOOK',
      costReduction: /reducing its cost/i.test(t),
      recycleRest: /recycle the rest/i.test(t) || /draw any you didn't/i.test(t),
      drawRest: /draw any you didn't/i.test(t),
    });
  }

  // ── "Reveal the top card of your Main Deck. If it's X, draw it. Otherwise, recycle it" (Apprentice Smith, Ravenbloom) ──
  if (/reveal the top card of your Main Deck/i.test(t) && !effects.some(e => e.type === 'REVEAL_TOP') && /if it's/i.test(t)) {
    const filterMatch = t.match(/if it's (?:a |an )?(\w+)/i);
    effects.push({
      type: 'REVEAL_TOP',
      count: 1,
      thenChoose: 'CONDITIONAL_DRAW',
      filter: filterMatch ? filterMatch[1] : null,
      recycleRest: /recycle it/i.test(t),
      drawIfMatch: /draw it|put it in your hand/i.test(t),
    });
  }

  // ── "Look at the top two cards" (Candlelit Sanctum) ──
  if (/look at the top (?:two|\d+) cards?/i.test(t) && !effects.some(e => e.type === 'REVEAL_TOP')) {
    const lookMatch = t.match(/top (?:two|(\d+))/i);
    effects.push({
      type: 'LOOK_TOP',
      count: lookMatch?.[1] ? parseInt(lookMatch[1], 10) : 2,
      mayRecycle: /may recycle/i.test(t),
      reorder: /put those you don't back in any order/i.test(t) || /reorder/i.test(t),
    });
  }

  // ── Grant keyword ──
  const grantKwPatterns: [RegExp, string][] = [
    [/give.*?\[Assault\s*(\d*)\]/i, 'ASSAULT'],
    [/give.*?\[Shield\s*(\d*)\]/i, 'SHIELD'],
    [/give.*?\[Tank\]/i, 'TANK'],
    [/give.*?\[Deflect\]/i, 'DEFLECT'],
    [/give.*?\[Ganking\]/i, 'GANKING'],
  ];
  for (const [pattern, kw] of grantKwPatterns) {
    const match = t.match(pattern);
    if (match) {
      const valMatch = match[1];
      effects.push({
        type: 'GRANT_KEYWORD',
        target: parseTargetFromText(t),
        keyword: kw,
        value: valMatch ? parseInt(valMatch, 10) : null,
        temporary: isTemp,
      });
    }
  }

  // ── Score ──
  if (/(?:you )?score (\d+) point/i.test(t)) {
    const scoreMatch = t.match(/score (\d+)/i);
    if (scoreMatch) {
      // Check for conditional scoring (Ivern pattern)
      let condition: any = null;
      const condMatch = t.match(/score \d+ points? if (.*?)(?:\.|$)/is);
      if (condMatch) {
        condition = { kind: 'CUSTOM', description: condMatch[1]!.trim() };
      }
      effects.push({
        type: 'SCORE',
        amount: parseInt(scoreMatch[1]!, 10),
        player: 'CONTROLLER',
        condition,
      });
    }
  }

  // ── Channel rune ──
  if (/channels?\s+(\d+)\s+rune/i.test(t)) {
    const channelMatch = t.match(/channels?\s+(\d+)/i);
    if (channelMatch) {
      effects.push({
        type: 'CHANNEL_RUNE',
        count: parseInt(channelMatch[1]!, 10),
        exhausted: /exhausted/i.test(t),
      });
    }
  }

  // ── Create token ──
  const tokenMatch = t.match(/play\s+(?:a\s+)?(?:ready\s+)?(\d+)\s+Might\s+([\w\s]+?)\s+unit\s+token/i);
  if (tokenMatch) {
    effects.push({
      type: 'CREATE_UNIT_TOKEN',
      tokenName: tokenMatch[2],
      might: parseInt(tokenMatch[1]!, 10),
      keywords: [],
      destination: /here/i.test(t) ? 'HERE' : /base/i.test(t) ? 'BASE' : 'BASE',
      count: 1,
      enterReady: /ready/i.test(t),
    });
  }

  // ── Gold gear token ──
  if (/play\s+(?:a\s+)?Gold\s+gear\s+token/i.test(t)) {
    effects.push({
      type: 'CREATE_GEAR_TOKEN',
      tokenName: 'Gold',
      mightBonus: 0,
      keywords: [],
      destination: 'BASE',
      count: 1,
    });
  }

  // ── Buff (spendable) ──
  if (/\[Buff\]\s+(?:a|an)\s+unit/i.test(t) && !effects.some(e => e.type === 'ADD_BUFF')) {
    effects.push({
      type: 'ADD_BUFF',
      target: { targetType: 'UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
    });
  }
  if (/buff\s+me|buff\s+it|get\s+a\s+.*buff/i.test(t) && !effects.some(e => e.type === 'BUFF_MIGHT' || e.type === 'ADD_BUFF')) {
    effects.push({
      type: 'ADD_BUFF',
      target: /me|I/i.test(t)
        ? { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] }
        : { targetType: 'UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
    });
  }

  // ── "Activate the conquer effects" (Reckoner's Arena) ──
  if (/activate the conquer effects/i.test(t)) {
    effects.push({
      type: 'RE_TRIGGER_CONQUER',
      scope: 'UNITS_HERE',
    });
  }

  // ── Win condition check (Grand Plaza: "7+ units here = win the game") ──
  if (/you win the game/i.test(t)) {
    const unitCountMatch = t.match(/(\d+)\+?\s+units here/i);
    effects.push({
      type: 'WIN_CONDITION',
      condition: unitCountMatch ? {
        kind: 'UNIT_COUNT_AT_BF',
        minimum: parseInt(unitCountMatch[1]!, 10),
      } : { kind: 'CUSTOM' },
    });
  }

  // ── "I may be moved with it" (Stealthy Pursuer) ──
  if (/I may be moved with it/i.test(t)) {
    effects.push({
      type: 'MOVE_SELF_WITH',
      description: 'May move self along with the departing unit.',
      optional: true,
    });
  }

  // ── "You may pay X to play me" (Flame Chompers on discard) ──
  if (/you may pay.*?to play me/i.test(t)) {
    effects.push({
      type: 'PLAY_FROM_ZONE',
      fromZone: 'GRAVEYARD',
      payAdditionalCost: true,
      description: 'May pay to play this from graveyard/discard.',
    });
  }

  // ── "Move any number of your units to an open battlefield" (Bard) ──
  if (/move any number of your units to an open battlefield/i.test(t)) {
    effects.push({
      type: 'MOVE_UNITS_TO_BF',
      count: 0, // any number
      targetBF: 'OPEN',
      owner: 'CONTROLLER',
      description: 'Move any number of your units to an open battlefield.',
    });
  }

  // ── "You may kill a friendly gear. If you do, play a gear free" (Jayce) ──
  if (/you may kill a friendly gear.*?if you do.*?play a gear/is.test(t)) {
    effects.push({
      type: 'CONDITIONAL_SACRIFICE_GEAR',
      sacrifice: { targetType: 'FRIENDLY_GEAR', count: 1 },
      reward: {
        type: 'PLAY_FREE',
        cardType: 'GEAR',
        fromZone: 'HAND',
      },
      description: 'Kill a friendly gear to play a gear from hand free (Energy).',
    });
  }

  // ── "The next unit you play this turn enters ready" (Sun Disc) ──
  if (/next unit you play this turn enters ready/i.test(t)) {
    effects.push({
      type: 'SET_BOARD_FLAG',
      flag: 'NEXT_UNIT_ENTERS_READY',
      duration: 'THIS_TURN',
      condition: /\[Legion\]/i.test(text) ? { kind: 'LEGION', description: 'Must have played another card this turn.' } : null,
    });
  }

  // ── "Each player chooses N X, N Y... Recycle the rest" (Divine Judgment) ──
  if (/each player chooses.*?recycle the rest/is.test(t)) {
    effects.push({
      type: 'MASS_CHOOSE_AND_RECYCLE',
      description: t.trim(),
    });
  }

  // ── "Choose an opponent. They reveal their hand. Choose a non-unit card, recycle" (Sabotage) ──
  if (/they reveal their hand.*?choose a non-unit card/is.test(t)) {
    effects.push({
      type: 'HAND_DISRUPTION',
      targetPlayer: 'OPPONENT',
      revealHand: true,
      chooseAndRecycle: { filter: 'NON_UNIT', count: 1 },
      description: 'Opponent reveals hand, choose a non-unit card to recycle.',
    });
  }

  // ── "Pay any amount to deal that much damage" (Bullet Time) ──
  if (/pay any amount.*?deal that much damage/is.test(t)) {
    const targetText = t.match(/to\s+(.*?)(?:\.|$)/i)?.[1] ?? 'all enemy units at a battlefield';
    const target = parseTargetFromText(targetText);
    const aoe = detectAoeScope(targetText);
    if (aoe) { target.scope = aoe; target.count = 0; }
    effects.push({
      type: 'VARIABLE_DAMAGE',
      target,
      amountSource: 'PAID_ENERGY',
      description: 'Pay any amount of energy, deal that much damage.',
    });
  }

  // ── "Each other player chooses a unit ... Kill those units" (King's Edict) ──
  if (/each other player chooses a unit.*?kill those units/is.test(t)) {
    effects.push({
      type: 'OPPONENT_CHOOSE_KILL',
      description: t.trim(),
    });
  }

  // ── "Each player looks at the top N ... banishes one ... plays those" (Promising Future) ──
  if (/each player looks at the top \d+ cards/i.test(t)) {
    const countMatch = t.match(/top (\d+)/i);
    effects.push({
      type: 'MASS_REVEAL_BANISH_PLAY',
      lookCount: countMatch ? parseInt(countMatch[1]!, 10) : 5,
      description: t.trim(),
    });
  }

  // ── "Move an enemy unit" / "Move a friendly unit" ──
  if (/move (?:a |an )?(?:enemy|friendly) unit/i.test(t) && !effects.some(e => e.type === 'RECALL_BASE' || e.type === 'MOVE_UNITS_TO_BF' || e.type === 'MOVE_SELF_WITH')) {
    const isEnemy = /enemy/i.test(t);
    effects.push({
      type: 'MOVE_UNIT',
      target: {
        targetType: isEnemy ? 'ENEMY_UNIT' : 'FRIENDLY_UNIT',
        location: 'ANY', count: 1, upTo: false, scope: null, filters: [],
      },
      description: t.trim(),
    });
  }

  // ── "Return a gear to its owner's hand" (Factory Recall) ──
  if (/return a gear to its owner's hand/i.test(t)) {
    effects.push({
      type: 'BOUNCE_HAND',
      target: { targetType: 'GEAR', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
    });
  }

  // ── "Return a gear from your trash to your hand" (Aspiring Engineer) ──
  if (/return a gear from your trash to your hand/i.test(t)) {
    effects.push({
      type: 'RETURN_FROM_TRASH',
      cardFilter: 'GEAR',
      count: 1,
      to: 'HAND',
    });
  }

  // ── "Return a spell from your trash to your hand" (Annie Stubborn) ──
  if (/return a spell from your trash to your hand/i.test(t)) {
    effects.push({
      type: 'RETURN_FROM_TRASH',
      cardFilter: 'SPELL',
      count: 1,
      to: 'HAND',
    });
  }

  // ── "Return up to N cards with [Hidden] from your trash" (Guerilla Warfare) ──
  if (/return up to (?:two|(\d+)) cards? with \[Hidden\] from your trash/i.test(t)) {
    const countMatch = t.match(/up to (?:two|(\d+))/i);
    effects.push({
      type: 'RETURN_FROM_TRASH',
      cardFilter: 'HAS_HIDDEN',
      count: countMatch?.[1] ? parseInt(countMatch[1], 10) : 2,
      to: 'HAND',
    });
  }

  // ── "Play a unit from your trash" (The Harrowing, Soulgorger) ──
  if (/play a unit (?:from your trash|costing no more than)/i.test(t)) {
    effects.push({
      type: 'PLAY_FROM_TRASH',
      cardFilter: 'UNIT',
      ignoreEnergyCost: /ignoring its (?:Energy )?cost/i.test(t),
      mustPayPowerCost: /must still pay its Power cost/i.test(t),
      description: t.trim(),
    });
  }

  // ── "Play a spell from your trash" (Fizz) ──
  if (/play a spell from your trash/i.test(t)) {
    effects.push({
      type: 'PLAY_FROM_TRASH',
      cardFilter: 'SPELL',
      ignoreEnergyCost: /ignoring its Energy cost/i.test(t),
      description: t.trim(),
    });
  }

  // ── "Each player kills one of their gear/units" (Acceptable Losses, Cull the Weak) ──
  if (/each (?:player|opponent) kills one of their (gear|units?)/i.test(t)) {
    const gearOrUnit = /gear/i.test(t) ? 'GEAR' : 'UNIT';
    effects.push({
      type: 'EACH_PLAYER_KILLS',
      target: gearOrUnit,
      count: 1,
      description: t.trim(),
    });
  }

  // ── "Each player discards their hand, then draws N" (Invert Timelines) ──
  if (/each player discards their hand.*?draws?\s*(\d+)/is.test(t)) {
    const drawMatch = t.match(/draws?\s*(\d+)/i);
    effects.push({
      type: 'MASS_DISCARD_AND_DRAW',
      drawCount: drawMatch ? parseInt(drawMatch[1]!, 10) : 4,
      description: t.trim(),
    });
  }

  // ── "Kill all gear" (Thermo Beam) ──
  if (/kill all gear/i.test(t)) {
    effects.push({
      type: 'KILL',
      target: { targetType: 'GEAR', location: 'ANY', count: 0, upTo: false, scope: 'ALL_GEAR', filters: [] },
    });
  }

  // ── "Kill all units" (The Ruination) ──
  if (/kill all units/i.test(t) && !effects.some(e => e.type === 'KILL')) {
    effects.push({
      type: 'KILL',
      target: { targetType: 'UNIT', location: 'ANY', count: 0, upTo: false, scope: 'ALL_UNITS', filters: [] },
    });
  }

  // ── "Kill all damaged enemy units here" (Warwick) ──
  if (/kill all damaged enemy units here/i.test(t)) {
    effects.push({
      type: 'KILL',
      target: {
        targetType: 'ENEMY_UNIT', location: 'HERE', count: 0, upTo: false, scope: 'ALL_ENEMY_HERE',
        filters: [{ kind: 'IS_DAMAGED' }],
      },
    });
  }

  // ── "Kill any number of units" (Fox-Fire) ──
  if (/kill any number of unit/i.test(t)) {
    effects.push({
      type: 'KILL',
      target: {
        targetType: 'UNIT', location: 'ANY', count: 0, upTo: false, scope: 'ANY_NUMBER', filters: [],
      },
      anyNumber: true,
      description: t.trim(),
    });
  }

  // ── "Opponents can't play cards this turn" (Brynhir Thundersong) ──
  if (/opponents can't play cards this turn/i.test(t)) {
    effects.push({
      type: 'SET_BOARD_FLAG',
      flag: 'OPPONENTS_CANT_PLAY_CARDS',
      duration: 'THIS_TURN',
    });
  }

  // ── "Reveal their hand. Choose a card from it, discard" (Mindsplitter) ──
  if (/they reveal their hand.*?choose a card from it.*?discard/is.test(t)) {
    effects.push({
      type: 'HAND_DISRUPTION',
      targetPlayer: 'OPPONENT',
      revealHand: true,
      chooseAndDiscard: { filter: 'ANY', count: 1 },
      description: t.trim(),
    });
  }

  // ── "Its owner places it on the top or bottom of their Main Deck" (Keeper's Verdict) ──
  if (/owner places it on the top or bottom of their Main Deck/i.test(t)) {
    effects.push({
      type: 'TUCK_TO_DECK',
      target: { targetType: 'ENEMY_UNIT', location: 'BATTLEFIELD', count: 1, upTo: false, scope: null, filters: [] },
      position: 'TOP_OR_BOTTOM',
      description: t.trim(),
    });
  }

  // ── "Reveal the top card of their Main Deck. Choose one and banish" (Blind Fury) ──
  if (/reveals? the top card.*?choose one and banish/is.test(t)) {
    effects.push({
      type: 'OPPONENT_REVEAL_AND_BANISH',
      description: t.trim(),
    });
  }

  // ── "Put the top N cards of your Main Deck into your trash" (mill) ──
  const millMatch = t.match(/(?:put )?the top (\d+) cards? of your Main Deck into your trash/i);
  if (millMatch) {
    effects.push({
      type: 'MILL',
      count: parseInt(millMatch[1]!, 10),
      player: 'CONTROLLER',
    });
  }

  // ── "You must recycle one of your runes" (Sigil of the Storm) ──
  if (/you must recycle one of your runes/i.test(t)) {
    effects.push({
      type: 'RECYCLE_RUNE',
      count: 1,
      mandatory: true,
      player: 'CONTROLLER',
    });
  }

  // ── "Score 1 point" (within effect text) ──
  if (/you may pay.*?to score (\d+) point/i.test(t)) {
    effects.push({
      type: 'OPTIONAL_PAY_TO_SCORE',
      amount: parseInt(t.match(/score (\d+)/i)![1]!, 10),
      description: t.trim(),
    });
  }

  // ── "That player gains N point" (The Arena's Greatest) ──
  if (/that player gains (\d+) point/i.test(t)) {
    const gainMatch = t.match(/gains (\d+)/i);
    effects.push({
      type: 'SCORE',
      amount: parseInt(gainMatch![1]!, 10),
      player: 'ACTIVE_PLAYER',
    });
  }

  // ── "Gain N XP" (Demacian Diplomat, Scrutinizing Sergeant) ──
  const gainXPMatch = t.match(/gain (\d+) XP(?:\s+for each (.*?))?(?:\.|,|$)/i);
  if (gainXPMatch) {
    const amount = parseInt(gainXPMatch[1]!, 10);
    const forEachSource = gainXPMatch[2]?.trim() || null;
    effects.push({
      type: 'GAIN_XP',
      amount,
      forEach: forEachSource ? { kind: 'CUSTOM', description: forEachSource } : null,
    });
  }

  // ── "Your non-token units cost more to play this turn" (Vaults of Helia) ──
  if (/your non-token units cost.*?more to play this turn/i.test(t)) {
    effects.push({
      type: 'COST_MODIFIER',
      modifier: 'INCREASE_NON_TOKEN_UNIT_COST',
      duration: 'THIS_TURN',
      description: t.trim(),
    });
  }

  // ── "Recycle 3 from your trash" (as cost for activated, Dr. Mundo) ──
  if (/recycle \d+ from your trash/i.test(t) && !effects.some(e => e.type === 'DRAW')) {
    const recycleMatch = t.match(/recycle (\d+)/i);
    effects.push({
      type: 'RECYCLE_FROM_TRASH',
      count: parseInt(recycleMatch![1]!, 10),
      player: 'CONTROLLER',
    });
  }

  // ── "Stun a friendly unit and X" (Facebreaker) ──
  if (/stun a friendly unit/i.test(t) && !effects.some(e => e.type === 'STUN')) {
    effects.push({
      type: 'STUN',
      target: { targetType: 'FRIENDLY_UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
    });
  }

  // ── "Swap the Might of two units" (Switcheroo) ──
  if (/swap the Might of two units/i.test(t)) {
    effects.push({
      type: 'SWAP_MIGHT',
      target1: { targetType: 'UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
      target2: { targetType: 'UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
    });
  }

  // ── "Move any number of friendly units" (Emperor's Divide) ──
  if (/move any number of (?:friendly |your )?units/i.test(t) && !effects.some(e => e.type === 'MOVE_UNITS_TO_BF')) {
    effects.push({
      type: 'MOVE_UNITS_TO_BF',
      count: 0,
      targetBF: /to an? (?:open )?battlefield/i.test(t) ? 'OPEN' : 'ANY',
      owner: 'CONTROLLER',
      description: t.trim(),
    });
  }

  // ── Buff with "ready me" combined (Darius, Eclipse Herald, Jinx) ──
  if (/ready me/i.test(t) && !readyHandled) {
    effects.push({
      type: 'READY',
      target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
    });
  }

  // ── "You may play a unit from your hand" (Here to Help) ──
  if (/you may play a (?:unit|card) from your hand/i.test(t) && !effects.some(e => e.type === 'PLAY_FROM_TRASH')) {
    effects.push({
      type: 'PLAY_FROM_HAND',
      cardFilter: /unit/i.test(t) ? 'UNIT' : 'ANY',
      costReduction: /reducing|ignoring/i.test(t),
      description: t.trim(),
    });
  }

  // ── "Play N Might TOKEN unit token here/base" (Royal Guard, Desert's Call) ──
  if (!effects.some(e => e.type === 'CREATE_UNIT_TOKEN')) {
    const tokenPatterns = [
      /play\s+(?:a\s+)?(\d+)\s+Might\s+(\w+)\s+unit\s+token/i,
      /play\s+(?:two|three|four|(\d+))\s+(\d+)\s+Might\s+(\w+)\s+unit\s+tokens?/i,
    ];
    for (const pat of tokenPatterns) {
      const m = t.match(pat);
      if (m) {
        let count = 1, might = 0, name = '';
        if (m[3]) {
          // "play two 3 Might Mech unit tokens"
          const wordCount: Record<string, number> = { two: 2, three: 3, four: 4 };
          count = m[1] ? parseInt(m[1], 10) : (wordCount[t.match(/(two|three|four)/i)?.[1]?.toLowerCase() || ''] || 1);
          might = parseInt(m[2]!, 10);
          name = m[3]!;
        } else {
          might = parseInt(m[1]!, 10);
          name = m[2]!;
        }
        effects.push({
          type: 'CREATE_UNIT_TOKEN',
          tokenName: name,
          might,
          keywords: [],
          destination: /here/i.test(t) ? 'HERE' : /base/i.test(t) ? 'BASE' : 'BASE',
          count,
          enterReady: /ready/i.test(t),
        });
        break;
      }
    }
  }

  // ── "Play N Gold gear tokens exhausted" (Eminent Benefactor, Honest Broker) ──
  if (/play\s+(?:a|one|two|three|four|(\d+))\s+Gold gear tokens?\s+exhausted/i.test(t) && !effects.some(e => e.type === 'CREATE_GEAR_TOKEN')) {
    const wordCount: Record<string, number> = { a: 1, one: 1, two: 2, three: 3, four: 4 };
    const countMatch = t.match(/play\s+(a|one|two|three|four|(\d+))\s+Gold/i);
    const count = countMatch?.[2] ? parseInt(countMatch[2], 10) : (wordCount[countMatch?.[1]?.toLowerCase() || 'a'] || 1);
    effects.push({
      type: 'CREATE_GEAR_TOKEN',
      tokenName: 'Gold',
      mightBonus: 0,
      keywords: [],
      destination: 'BASE',
      count,
      enterExhausted: true,
    });
  }

  // ── "Banish a friendly unit, then play it" (Portal Rescue) ──
  if (/banish a friendly unit.*?play(?:s)? it/is.test(t)) {
    effects.push({
      type: 'BANISH_AND_REPLAY',
      target: { targetType: 'FRIENDLY_UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
      ignoreCost: /ignoring/i.test(t),
      description: t.trim(),
    });
  }

  // ── "Attach an Equipment" / "Detach an Equipment" (Relentless Pursuit, Strike Down) ──
  if (/attach an Equipment/i.test(t) && !effects.some(e => e.type === 'ATTACH_TO_UNIT')) {
    effects.push({
      type: 'ATTACH_EQUIPMENT',
      description: t.trim(),
    });
  }
  if (/detach an Equipment/i.test(t)) {
    effects.push({
      type: 'DETACH_EQUIPMENT',
      description: t.trim(),
    });
  }

  // ── "We deal damage equal to our Mights to each other" (Carnivorous Snapvine fight) ──
  if (/we deal damage equal to our Mights to each other/i.test(t) && !effects.some(e => e.type === 'FIGHT')) {
    effects.push({
      type: 'FIGHT',
      target1: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
      target2: { targetType: 'ENEMY_UNIT', location: 'BATTLEFIELD', count: 1, upTo: false, scope: null, filters: [] },
    });
  }

  // ── "Reveal cards from the top ... until you reveal a unit" (Dazzling Aurora) ──
  if (/reveal cards from the top.*?until you reveal a unit/i.test(t)) {
    effects.push({
      type: 'REVEAL_UNTIL',
      cardFilter: 'UNIT',
      action: /banish it.*?play it/i.test(t) ? 'BANISH_AND_PLAY' : 'PLAY',
      ignoreCost: /ignoring/i.test(t),
      description: t.trim(),
    });
  }

  // ── "The next spell you play this turn costs X less" (Raging Firebrand) ──
  if (/next spell you play this turn costs?.*?less/i.test(t)) {
    effects.push({
      type: 'SET_BOARD_FLAG',
      flag: 'NEXT_SPELL_COSTS_LESS',
      duration: 'THIS_TURN',
    });
  }

  // ── "The next spell you play this turn deals N Bonus Damage" (Ravenborn Tome) ──
  if (/next spell you play this turn deals? \d+ Bonus Damage/i.test(t)) {
    effects.push({
      type: 'SET_BOARD_FLAG',
      flag: 'NEXT_SPELL_BONUS_DAMAGE',
      duration: 'THIS_TURN',
    });
  }

  // ── "Give the/your next spell [Repeat]" (Temporal Portal, The Academy) ──
  if (/give (?:the|your) next spell.*?\[Repeat\]/i.test(t)) {
    effects.push({
      type: 'SET_BOARD_FLAG',
      flag: 'NEXT_SPELL_REPEAT',
      duration: 'THIS_TURN',
      description: t.trim(),
    });
  }

  // ── "This enters exhausted" (Iron Ballista) ──
  if (/this enters exhausted/i.test(t)) {
    effects.push({
      type: 'ENTER_EXHAUSTED',
      target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
    });
  }

  // ── "Spells and abilities deal N Bonus Damage to units here" (Void Gate) ──
  if (/spells and abilities deal \d+ Bonus Damage to units here/i.test(t)) {
    const bdMatch = t.match(/deal (\d+) Bonus Damage/i);
    effects.push({
      type: 'BONUS_DAMAGE_ZONE',
      amount: bdMatch ? parseInt(bdMatch[1]!, 10) : 1,
      scope: 'HERE',
    });
  }

  // ── "Units here have +N Might" (Trifarian War Camp) ──
  if (/units here have \+(\d+) Might/i.test(t) && !effects.some(e => e.type === 'AURA' || e.type === 'BUFF_MIGHT')) {
    const mightMatch = t.match(/\+(\d+) Might/i);
    effects.push({
      type: 'AURA',
      target: { targetType: 'UNIT', location: 'HERE', count: 0, upTo: false, scope: 'ALL_UNITS_HERE', filters: [] },
      grantedEffects: [{
        type: 'BUFF_MIGHT',
        amount: mightMatch ? parseInt(mightMatch[1]!, 10) : 1,
        temporary: false,
      }],
      excludeSelf: false,
    });
  }

  // ── "You may kill me to move an attacking unit" (Overzealous Fan) ──
  if (/you may kill me to/i.test(t)) {
    effects.push({
      type: 'OPTIONAL_SELF_SACRIFICE',
      reward: t.replace(/you may kill me to\s*/i, '').trim(),
      description: t.trim(),
    });
  }

  // ── "You may move me there" / "You may move a friendly unit" (Loyal Pup, Fae Porter) ──
  if (/you may (?:pay.*?to )?move (?:me|a (?:friendly )?unit)/i.test(t) && !effects.some(e => e.type === 'MOVE_UNIT' || e.type === 'MOVE_SELF_WITH')) {
    effects.push({
      type: 'MOVE_UNIT',
      optional: true,
      target: /\bme\b/i.test(t)
        ? { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] }
        : { targetType: 'FRIENDLY_UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
      description: t.trim(),
    });
  }

  // ── "Move an exhausted friendly unit from a battlefield to its base" (Voidreaver) ──
  if (/move an exhausted friendly unit from a battlefield to its base/i.test(t) && !effects.some(e => e.type === 'RECALL_BASE' || e.type === 'MOVE_UNIT')) {
    effects.push({
      type: 'RECALL_BASE',
      target: {
        targetType: 'FRIENDLY_UNIT', location: 'BATTLEFIELD', count: 1, upTo: false, scope: null,
        filters: [{ kind: 'IS_EXHAUSTED' }],
      },
    });
  }

  // ── "Move a friendly unit to or from its base" (Unforgiven legend ability) ──
  if (/move a friendly unit to or from its base/i.test(t) && !effects.some(e => e.type === 'MOVE_UNIT')) {
    effects.push({
      type: 'MOVE_UNIT',
      target: { targetType: 'FRIENDLY_UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
      toOrFromBase: true,
      description: t.trim(),
    });
  }

  // ── "You may hide cards ignoring costs" (Guerilla Warfare) ──
  if (/you can hide cards ignoring costs/i.test(t)) {
    effects.push({
      type: 'SET_BOARD_FLAG',
      flag: 'HIDE_CARDS_FREE',
      duration: 'THIS_TURN',
    });
  }

  // ── "Choose an equipped friendly unit" (Strike Down) ──
  if (/choose an equipped friendly unit/i.test(t) && !effects.some(e => e.type === 'FIGHT' || e.type === 'DAMAGE')) {
    // Complex effect — parse it manually but tag it
    if (/deals damage equal to its Might/i.test(t)) {
      effects.push({
        type: 'DAMAGE',
        target: { targetType: 'ENEMY_UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
        amount: { kind: 'STAT', stat: 'MIGHT', source: 'CHOSEN_FRIENDLY' },
        splitAmong: false,
      });
    }
  }

  // ── "Play a card with [Hidden] from your hand, ignoring its cost" (Ava Achiever) ──
  if (/play a card with \[Hidden\] from your hand.*?ignoring/i.test(t)) {
    effects.push({
      type: 'PLAY_FROM_HAND',
      cardFilter: 'HAS_HIDDEN',
      costReduction: true,
      description: t.trim(),
    });
  }

  // ── "Recycle me to ready your runes" (Ekko Deathknell) ──
  if (/recycle me to ready your runes/i.test(t)) {
    effects.push({
      type: 'RECYCLE_SELF',
    });
    effects.push({
      type: 'READY_RUNE',
      count: 0, // all
      upTo: false,
      player: 'CONTROLLER',
    });
  }

  // ── "Move an enemy unit to a location" (Temptation, Charm) ──
  if (/move an enemy unit/i.test(t) && !effects.some(e => e.type === 'MOVE_UNIT')) {
    effects.push({
      type: 'MOVE_UNIT',
      target: { targetType: 'ENEMY_UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
      description: t.trim(),
    });
  }

  // ── "Buff a friendly unit" (Blind Monk, Arena Bar) ──
  if (/buff (?:a |an )?(?:exhausted )?friendly unit/i.test(t) && !effects.some(e => e.type === 'ADD_BUFF' || e.type === 'BUFF_MIGHT')) {
    const isExhausted = /exhausted/i.test(t);
    effects.push({
      type: 'ADD_BUFF',
      target: {
        targetType: 'FRIENDLY_UNIT', location: 'ANY', count: 1, upTo: false, scope: null,
        filters: isExhausted ? [{ kind: 'IS_EXHAUSTED' }] : [],
      },
    });
  }

  // ── "Buff another friendly unit" (Vanguard Helm) ──
  if (/buff another friendly unit/i.test(t) && !effects.some(e => e.type === 'ADD_BUFF')) {
    effects.push({
      type: 'ADD_BUFF',
      target: { targetType: 'FRIENDLY_UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [{ kind: 'NOT_SELF' }] },
    });
  }

  // ── "Attach a detached Equipment" (Grandmaster at Arms) ──
  if (/attach a (?:detached )?Equipment.*?to a unit/i.test(t) && !effects.some(e => e.type === 'ATTACH_EQUIPMENT' || e.type === 'ATTACH_TO_UNIT')) {
    effects.push({
      type: 'ATTACH_EQUIPMENT',
      source: /detached/i.test(t) ? 'DETACHED' : 'ATTACHED',
      description: t.trim(),
    });
  }

  // ── "Choose a unit you control. Move me to its location and it to mine" (Azir swap) ──
  if (/move me to its location and it to my/i.test(t)) {
    effects.push({
      type: 'SWAP_POSITIONS',
      target: { targetType: 'FRIENDLY_UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
      description: t.trim(),
    });
  }

  // ── "[Add] E" (Malzahar resource generation) ──
  if (/\[Add\]/i.test(t)) {
    effects.push({
      type: 'ADD_RESOURCE',
      description: t.trim(),
    });
  }

  // ── "You may play a unit with cost no more than" (Glasc Mixologist, Spectral Matron) ──
  if (/you may play a unit (?:with )?cost(?:ing)? no more than/i.test(t)) {
    effects.push({
      type: 'PLAY_FROM_TRASH',
      cardFilter: 'UNIT',
      costRestriction: true,
      ignoreEnergyCost: /ignoring its cost/i.test(t),
      description: t.trim(),
    });
  }

  // ── "If a friendly unit would die, kill this instead" (Zhonya's Hourglass, Guardian Angel pattern) ──
  if (/if a friendly unit would die.*?(?:kill this instead|instead)/is.test(t)) {
    effects.push({
      type: 'SAVE_ALLY',
      sacrificeSelf: true,
      healTarget: /heal/i.test(t),
      exhaustTarget: /exhaust/i.test(t),
      recallTarget: /recall/i.test(t),
      description: t.trim(),
    });
  }

  // ── "Replace that battlefield with a X battlefield token" (Green Father) ──
  if (/replace that battlefield with a (\w+) battlefield token/i.test(t)) {
    const bfTokenMatch = t.match(/replace that battlefield with a (\w+) battlefield token/i);
    effects.push({
      type: 'REPLACE_BATTLEFIELD',
      tokenName: bfTokenMatch ? bfTokenMatch[1] : 'Brush',
      description: t.trim(),
    });
  }

  // ── "Copy that unit's text to this" (Svellsongur) ──
  if (/copy that unit's text/i.test(t)) {
    effects.push({
      type: 'COPY_TEXT',
      from: 'ATTACHED_UNIT',
      description: t.trim(),
    });
  }

  // ── "Play all units banished with this" (The Zero Drive) ──
  if (/play all units banished with this/i.test(t)) {
    effects.push({
      type: 'PLAY_BANISHED_UNITS',
      ignoreCost: /ignoring/i.test(t),
      description: t.trim(),
    });
  }

  // ── "If it doesn't have a buff, it gets a +1 Might buff" is a reminder, don't need separate parsing ──

  // ── If no effects parsed, fallback to MANUAL ──
  if (effects.length === 0 && text.trim()) {
    effects.push({ type: 'MANUAL', description: text.trim() });
  }

  return effects;
}

// ════════════════════════════════════════════════════════════════════
// Helper: parse effects from text after a trigger pattern
// ════════════════════════════════════════════════════════════════════

function parseEffectTextAfterTrigger(fullText: string, triggerPattern: RegExp, card: CardDef): any[] {
  // Find the text after the trigger, up to next sentence boundary
  const stripped = fullText.replace(triggerPattern, '').trim();
  // Extract just the effect clause (e.g., "draw 1")
  const effectMatch = stripped.match(/(draw \d+|deal \d+.*?|kill.*?|stun.*?)(?:\.|,|$)/i);
  if (effectMatch) {
    return parseEffectText(effectMatch[1]!.trim(), card);
  }
  return parseEffectText(stripped, card);
}

// ════════════════════════════════════════════════════════════════════
// Static self-buff parser: "While X, I have +N Might"
// ════════════════════════════════════════════════════════════════════

function parseStaticSelfBuffs(text: string, abilities: StructuredAbility[]): void {
  // "While you have another unit here, I have +1 Might" (Trusty Ramhound)
  const whileUnitHereMatch = text.match(/while you have another unit here,?\s*I have \+(\d+) Might/i);
  if (whileUnitHereMatch) {
    abilities.push({
      id: 'static-buff-unit-here',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: { kind: 'FRIENDLY_UNIT_COUNT_HERE', minimum: 2, includeSelf: true },
      effects: [{
        type: 'BUFF_MIGHT',
        target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
        amount: parseInt(whileUnitHereMatch[1]!, 10),
        temporary: false,
      }],
      text: whileUnitHereMatch[0],
    });
  }

  // "While I'm attacking or defending alone, I have +2 Might" (Wielder of Water)
  const whileAloneMatch = text.match(/while I'm (?:attacking|defending|attacking or defending) alone,?\s*I have \+(\d+) Might/i);
  if (whileAloneMatch) {
    abilities.push({
      id: 'static-buff-alone',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: { kind: 'IS_ALONE_IN_COMBAT' },
      effects: [{
        type: 'BUFF_MIGHT',
        target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
        amount: parseInt(whileAloneMatch[1]!, 10),
        temporary: true,
      }],
      text: whileAloneMatch[0],
    });
  }

  // "While I'm buffed, I have an additional +1 Might" (Wizened Elder)
  const whileBuffedMatch = text.match(/while I'm buffed,?\s*I have (?:an additional )?\+(\d+) Might/i);
  if (whileBuffedMatch) {
    abilities.push({
      id: 'static-buff-while-buffed',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: { kind: 'IS_BUFFED' },
      effects: [{
        type: 'BUFF_MIGHT',
        target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
        amount: parseInt(whileBuffedMatch[1]!, 10),
        temporary: false,
      }],
      text: whileBuffedMatch[0],
    });
  }

  // "While you have N+ runes, I have +M Might" (Yi, Meditative)
  const whileRunesMatch = text.match(/while you have (\d+)\+?\s*runes?,?\s*I have \+(\d+) Might/i);
  if (whileRunesMatch) {
    abilities.push({
      id: 'static-buff-rune-count',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: { kind: 'RUNE_COUNT', minimum: parseInt(whileRunesMatch[1]!, 10) },
      effects: [{
        type: 'BUFF_MIGHT',
        target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
        amount: parseInt(whileRunesMatch[2]!, 10),
        temporary: false,
      }],
      text: whileRunesMatch[0],
    });
  }

  // "I have +N Might while I'm attacking with another unit" (Crimson Pigeons)
  const whileAttackingWithOtherMatch = text.match(/I have \+(\d+) Might while I'm attacking with another unit/i);
  if (whileAttackingWithOtherMatch) {
    abilities.push({
      id: 'static-buff-attacking-with-other',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: { kind: 'ATTACKING_WITH_ANOTHER_UNIT' },
      effects: [{
        type: 'BUFF_MIGHT',
        target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
        amount: parseInt(whileAttackingWithOtherMatch[1]!, 10),
        temporary: true,
      }],
      text: whileAttackingWithOtherMatch[0],
    });
  }

  // "While a friendly unit defends alone, it gets +N Might" (Wuju Bladesman)
  const whileDefendsAloneMatch = text.match(/while a friendly unit defends alone,?\s*it (?:gets?|has) \+(\d+) Might/i);
  if (whileDefendsAloneMatch) {
    abilities.push({
      id: 'static-buff-defend-alone',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'AURA',
        grantedEffects: [{
          type: 'BUFF_MIGHT',
          amount: parseInt(whileDefendsAloneMatch[1]!, 10),
          temporary: true,
          condition: { kind: 'IS_DEFENDING_ALONE' },
        }],
        target: { targetType: 'FRIENDLY_UNIT', location: 'ANY', count: 0, upTo: false, scope: 'ALL_FRIENDLY', filters: [] },
        excludeSelf: false,
      }],
      text: whileDefendsAloneMatch[0],
    });
  }

  // "While I'm in combat, ..." (Vex, Cheerless — cost modification aura)
  const whileCombatMatch = text.match(/while I'm in combat,?\s*(.*?)(?:\n|$)/is);
  if (whileCombatMatch) {
    const effectText = whileCombatMatch[1]!.trim();
    if (/spells cost/i.test(effectText)) {
      abilities.push({
        id: 'static-combat-cost-modifier',
        trigger: { kind: 'STATIC' },
        cost: null,
        condition: { kind: 'IN_COMBAT' },
        effects: [{
          type: 'COST_MODIFIER_AURA',
          friendlySpellReduction: true,
          enemySpellIncrease: true,
          description: effectText,
        }],
        text: whileCombatMatch[0],
      });
    }
  }

  // "While I'm [Mighty], I have [Deflect], [Ganking], and [Shield]" (Fiora, Victorious)
  const whileMightyMatch = text.match(/while I'm \[Mighty\],?\s*I have (.*?)(?:\n|$)/i);
  if (whileMightyMatch) {
    const kwText = whileMightyMatch[1]!;
    const grantedKws: string[] = [];
    if (/\[Deflect\]/i.test(kwText)) grantedKws.push('DEFLECT');
    if (/\[Ganking\]/i.test(kwText)) grantedKws.push('GANKING');
    if (/\[Shield\]/i.test(kwText)) grantedKws.push('SHIELD');
    if (/\[Tank\]/i.test(kwText)) grantedKws.push('TANK');
    if (grantedKws.length > 0) {
      abilities.push({
        id: 'static-while-mighty',
        trigger: { kind: 'STATIC' },
        cost: null,
        condition: { kind: 'IS_MIGHTY', mightThreshold: 5 },
        effects: grantedKws.map(kw => ({
          type: 'GRANT_KEYWORD',
          target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
          keyword: kw,
          value: null,
          temporary: false,
        })),
        text: whileMightyMatch[0],
      });
    }
  }
}

// ════════════════════════════════════════════════════════════════════
// Static restriction effects
// ════════════════════════════════════════════════════════════════════

function parseStaticRestrictions(text: string, abilities: StructuredAbility[], card: CardDef): void {
  // "While I'm at a battlefield, opponents can only play units to their base" (Mageseeker Warden)
  if (/while I'm at a battlefield,?\s*opponents can only play units to their base/i.test(text)) {
    abilities.push({
      id: 'static-restrict-play-to-base',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: { kind: 'SELF_AT_BATTLEFIELD' },
      effects: [{
        type: 'RESTRICTION',
        restriction: 'OPPONENTS_PLAY_UNITS_TO_BASE_ONLY',
        description: 'Opponents can only play units to their base.',
      }],
      text: 'While at battlefield, opponents can only play units to base.',
    });
  }

  // "While I'm at a battlefield, spells and abilities can't ready enemy units and gear" (Mageseeker Warden)
  if (/while I'm at a battlefield,?\s*spells and abilities can't ready enemy/i.test(text)) {
    abilities.push({
      id: 'static-restrict-ready-enemy',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: { kind: 'SELF_AT_BATTLEFIELD' },
      effects: [{
        type: 'RESTRICTION',
        restriction: 'CANT_READY_ENEMY_UNITS_AND_GEAR',
        description: "Spells and abilities can't ready enemy units and gear.",
      }],
      text: "While at battlefield, spells can't ready enemy units/gear.",
    });
  }

  // "I must be assigned combat damage last" (Soraka)
  if (/I must be assigned combat damage last/i.test(text)) {
    abilities.push({
      id: 'static-damage-last',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'COMBAT_DAMAGE_LAST',
        target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
      }],
      text: 'Must be assigned combat damage last.',
    });
  }

  // "If another unit you control here would die, if it has less Might than me, instead heal it, exhaust it, and recall it" (Soraka)
  if (/if another unit you control here would die.*?instead heal it.*?recall it/is.test(text)) {
    abilities.push({
      id: 'static-save-ally',
      trigger: { kind: 'REPLACEMENT' },
      cost: null,
      condition: { kind: 'ALLY_WOULD_DIE_LESS_MIGHT' },
      effects: [{
        type: 'SAVE_ALLY',
        healTarget: true,
        exhaustTarget: true,
        recallTarget: true,
        description: 'If another unit here would die with less Might, heal+exhaust+recall it instead.',
      }],
      text: 'Save ally: heal, exhaust, recall.',
    });
  }

  // "If a combat where you are the attacker ends in a tie, recall ALL units" (Symbol of the Solari)
  if (/combat where you are the attacker ends in a tie,?\s*recall ALL units/i.test(text)) {
    abilities.push({
      id: 'static-tie-recall',
      trigger: { kind: 'REPLACEMENT' },
      cost: null,
      condition: { kind: 'COMBAT_TIE_AS_ATTACKER' },
      effects: [{
        type: 'RECALL_BASE',
        target: {
          targetType: 'UNIT',
          location: 'HERE',
          count: 0, upTo: false, scope: 'ALL_UNITS_HERE', filters: [],
        },
      }],
      text: 'On tie as attacker, recall ALL units.',
    });
  }
}

// ════════════════════════════════════════════════════════════════════
// Play restrictions parser
// ════════════════════════════════════════════════════════════════════

function parsePlayRestrictions(text: string, abilities: StructuredAbility[], card: CardDef): void {
  // "Play me only to a battlefield you conquered this turn" (Perched Grimwyrm)
  if (/play me only to a battlefield you conquered this turn/i.test(text)) {
    abilities.push({
      id: 'play-restriction',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'PLAY_RESTRICTION',
        restriction: 'CONQUERED_BATTLEFIELD_THIS_TURN',
        description: 'Can only be played to a battlefield you conquered this turn.',
      }],
      text: 'Play restriction: conquered battlefield only.',
    });
  }
}

// ════════════════════════════════════════════════════════════════════
// Cost modifier parser
// ════════════════════════════════════════════════════════════════════

function parseCostModifiers(text: string, abilities: StructuredAbility[], card: CardDef): void {
  // "I cost X less to play from anywhere other than your hand" (Void Drone)
  if (/I cost.*?less to play from anywhere other than your hand/i.test(text)) {
    abilities.push({
      id: 'cost-modifier',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: { kind: 'NOT_FROM_HAND' },
      effects: [{
        type: 'COST_MODIFIER',
        modifier: 'REDUCE',
        description: 'Costs less to play from anywhere other than hand.',
      }],
      text: 'Cost reduction from non-hand zones.',
    });
  }
}

// ════════════════════════════════════════════════════════════════════
// Replacement effects parser
// ════════════════════════════════════════════════════════════════════

function parseReplacementEffects(text: string, abilities: StructuredAbility[], card: CardDef): void {
  // "If you would reveal cards from a deck, look at the top card first. You may recycle it." (Void Hatchling)
  if (/if you would reveal cards from a deck,?\s*look at the top card first/i.test(text)) {
    abilities.push({
      id: 'replacement-reveal',
      trigger: { kind: 'REPLACEMENT' },
      cost: null,
      condition: { kind: 'WOULD_REVEAL_FROM_DECK' },
      effects: [{
        type: 'LOOK_TOP',
        count: 1,
        mayRecycle: true,
        thenReveal: true,
        description: 'Before revealing, look at top card and may recycle it.',
      }],
      text: 'On reveal: look at top first, may recycle.',
    });
  }

  // "If a friendly unit would die, kill this instead. Heal that unit, exhaust it, and recall it." (Zhonya's Hourglass)
  if (/if a friendly unit would die.*?kill this instead/is.test(text)) {
    abilities.push({
      id: 'replacement-save-ally',
      trigger: { kind: 'REPLACEMENT' },
      cost: null,
      condition: { kind: 'FRIENDLY_UNIT_WOULD_DIE' },
      effects: [{
        type: 'SAVE_ALLY',
        sacrificeSelf: true,
        healTarget: /heal/i.test(text),
        exhaustTarget: /exhaust/i.test(text),
        recallTarget: /recall/i.test(text),
        description: 'If a friendly unit would die, kill this instead.',
      }],
      text: 'Save ally: sacrifice self, heal+exhaust+recall unit.',
    });
  }
}

// ════════════════════════════════════════════════════════════════════
// Spell-specific parsing
// ════════════════════════════════════════════════════════════════════

function parseSpellEffects(text: string, card: CardDef): any[] {
  // Strip the speed/reaction preamble and keyword reminder text
  let effectText = text
    .replace(/\[Reaction\]\s*\(.*?\)\s*/is, '')
    .replace(/\[Action\]\s*\(.*?\)\s*/is, '')
    .replace(/\[Hidden\]\s*\(.*?\)\s*/is, '')
    .replace(/\[Repeat\]\s*\(.*?\)\s*/is, '')
    .replace(/\(Play on your turn or in showdowns\.\)\s*/ig, '')
    .replace(/\(Hide now for.*?later for.*?\.\)\s*/ig, '')
    .replace(/\(You may pay the additional cost to repeat this spell's effect\.\)\s*/ig, '')
    .replace(/\(It (?:doesn't|can't).*?\)\s*/ig, '')
    .replace(/\(Send .*?\)\s*/ig, '')
    .trim();

  if (!effectText) return [{ type: 'MANUAL', description: text }];
  return parseEffectText(effectText, card);
}

// ════════════════════════════════════════════════════════════════════
// Battlefield effects
// ════════════════════════════════════════════════════════════════════

function parseBattlefieldEffects(text: string, card: CardDef): StructuredAbility[] {
  const abilities: StructuredAbility[] = [];

  // ── "When you hold here" ──
  const holdMatch = text.match(/when you hold here,?\s*(.*?)(?:\n|$)/is);
  if (holdMatch) {
    const holdText = holdMatch[1]!.trim();
    const effects = parseEffectText(holdText, card);
    if (effects.length > 0) {
      abilities.push({
        id: 'hold',
        trigger: { kind: 'ON_HOLD_HERE' },
        cost: null,
        condition: null,
        effects,
        text: holdText,
      });
    }
  }

  // ── "When you conquer here" ──
  const conquerMatch = text.match(/when you conquer here,?\s*(.*?)(?:\n|$)/is);
  if (conquerMatch) {
    const conquerText = conquerMatch[1]!.trim();
    const effects = parseEffectText(conquerText, card);
    if (effects.length > 0) {
      abilities.push({
        id: 'conquer',
        trigger: { kind: 'ON_CONQUER_HERE' },
        cost: null,
        condition: null,
        effects,
        text: conquerText,
      });
    }
  }

  // ── "Increase the points needed to win the game by N" (Aspirant's Climb) ──
  const increasePointsMatch = text.match(/increase the points needed to win.*?by\s+(\d+)/i);
  if (increasePointsMatch) {
    abilities.push({
      id: 'victory-score-modifier',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'VICTORY_SCORE_MODIFIER',
        amount: parseInt(increasePointsMatch[1]!, 10),
      }],
      text: increasePointsMatch[0],
    });
  }

  // ── "You may hide an additional card here" (Bandle Tree) ──
  if (/you may hide an additional card here/i.test(text)) {
    abilities.push({
      id: 'extra-hide',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'EXTRA_HIDDEN_SLOT',
        count: 1,
      }],
      text: 'May hide an additional card here.',
    });
  }

  // ── "Players can't score here until their third turn" (Forgotten Monument) ──
  if (/can't score here until/i.test(text)) {
    const turnMatch = text.match(/until their (?:(\w+)|(\d+)(?:rd|th|st|nd)) turn/i);
    const turnNumber = turnMatch?.[2] ? parseInt(turnMatch[2], 10) : turnMatch?.[1] === 'third' ? 3 : 0;
    abilities.push({
      id: 'scoring-restriction',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{
        type: 'SCORING_RESTRICTION',
        untilTurn: turnNumber,
        description: `Players can't score here until turn ${turnNumber}.`,
      }],
      text: `Can't score here until turn ${turnNumber}.`,
    });
  }

  // ── "At the start of each player's first Beginning Phase, channel 1 rune" (Obelisk of Power) ──
  const obeliskMatch = text.match(/at the start of each player's first Beginning Phase,?\s*(.*?)(?:\n|$)/i);
  if (obeliskMatch) {
    const effectText = obeliskMatch[1]!.trim();
    const effects = parseEffectText(effectText, card);
    if (effects.length > 0) {
      abilities.push({
        id: 'first-beginning-phase',
        trigger: { kind: 'AT_START_OF_FIRST_BEGINNING_PHASE' },
        cost: null,
        condition: null,
        effects,
        text: effectText,
      });
    }
  }

  // ── "At the start of each player's Beginning Phase, EFFECT" (Frozen Fortress) ──
  const eachBeginPhaseMatch = text.match(/at the start of each player's Beginning Phase,?\s*(.*?)(?:\s*\(.*?\))?\s*(?:\n|$)/i);
  if (eachBeginPhaseMatch && !obeliskMatch) {
    const effectText = eachBeginPhaseMatch[1]!.trim();
    const effects = parseEffectText(effectText, card);
    if (effects.length > 0) {
      abilities.push({
        id: 'each-beginning-phase',
        trigger: { kind: 'AT_START_OF_EACH_BEGINNING_PHASE' },
        cost: null,
        condition: null,
        effects,
        text: effectText,
      });
    }
  }

  // ── "While you control this battlefield, ..." (Ornn's Forge style) ──
  const whileControlMatch = text.match(/while you control this battlefield,?\s*(.*?)(?:\n|$)/is);
  if (whileControlMatch) {
    const effectText = whileControlMatch[1]!.trim();
    abilities.push({
      id: 'static-while-control',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: { kind: 'CONTROLLER_CONTROLS_BF' },
      effects: [{
        type: 'COST_MODIFIER',
        description: effectText,
        modifier: 'REDUCE_FIRST_GEAR',
      }],
      text: effectText,
    });
  }

  // ── "When a unit moves from here" (Back-Alley Bar) ──
  const moveFromHereMatch = text.match(/when a unit moves from here,?\s*(.*?)(?:\n|$)/i);
  if (moveFromHereMatch) {
    const effectText = moveFromHereMatch[1]!.trim();
    const effects = parseEffectText(effectText, card);
    if (effects.length > 0) {
      abilities.push({
        id: 'on-move-from-here',
        trigger: { kind: 'ON_UNIT_MOVE_FROM_HERE' },
        cost: null,
        condition: null,
        effects,
        text: effectText,
      });
    }
  }

  // ── "When you defend here" (Reaver's Row, Ravenbloom Conservatory) ──
  const defendHereMatch = text.match(/when you defend here,?\s*(.*?)(?:\n|$)/i);
  if (defendHereMatch) {
    const effectText = defendHereMatch[1]!.trim();
    const effects = parseEffectText(effectText, card);
    if (effects.length > 0) {
      abilities.push({
        id: 'on-defend-here',
        trigger: { kind: 'ON_DEFEND_HERE' },
        cost: null,
        condition: null,
        effects,
        text: effectText,
      });
    }
  }

  // ── "When a player chooses a friendly unit here with a spell for the first time each turn" (Dreaming Tree) ──
  const chooseUnitHereMatch = text.match(/when a player chooses a friendly unit here with a spell for the first time each turn,?\s*(.*?)(?:\n|$)/i);
  if (chooseUnitHereMatch) {
    const effectText = chooseUnitHereMatch[1]!.trim();
    const effects = parseEffectText(effectText, card);
    if (effects.length > 0) {
      abilities.push({
        id: 'on-choose-unit-here-first',
        trigger: { kind: 'ON_CHOOSE_FRIENDLY_UNIT_HERE_FIRST' },
        cost: null,
        condition: null,
        effects,
        text: effectText,
      });
    }
  }

  // ── Static effects for battlefields: Units here have +N Might, Bonus Damage, restrictions ──
  // These are handled in the main function through parseEffectText

  // ── "When you conquer here, you must recycle one of your runes" (Sigil of the Storm) ──
  // Already handled by conquer + parseEffectText

  // ── "When you hold here, you may pay E to score" (Power Nexus) ──
  // Already handled by hold + parseEffectText

  // ── Try parseEffectText on each line for static battlefield effects ──
  const bfLines = text.split('\n').map(l => l.trim()).filter(l => l);
  for (const line of bfLines) {
    // Skip already-parsed trigger lines
    if (/^when you (?:hold|conquer|defend) here/i.test(line)) continue;
    if (/^at the start/i.test(line)) continue;
    if (/^while you control/i.test(line)) continue;
    if (/^increase the points/i.test(line)) continue;
    if (/^you may hide/i.test(line)) continue;
    if (/^can't score/i.test(line)) continue;
    if (/^players can't/i.test(line)) continue;
    if (/^when a unit moves/i.test(line)) continue;
    if (/^when a player chooses/i.test(line)) continue;

    const lineEffects = parseEffectText(line, card);
    if (lineEffects.length > 0 && !lineEffects.every(e => e.type === 'MANUAL')) {
      abilities.push({
        id: `bf-static-${abilities.length}`,
        trigger: { kind: 'STATIC' },
        cost: null,
        condition: null,
        effects: lineEffects,
        text: line,
      });
    }
  }

  // Generic battlefield text fallback — only if nothing was parsed
  if (abilities.length === 0 && text.trim()) {
    abilities.push({
      id: 'manual',
      trigger: { kind: 'STATIC' },
      cost: null,
      condition: null,
      effects: [{ type: 'MANUAL', description: text.trim() }],
      text: text.trim(),
    });
  }

  return abilities;
}

// ════════════════════════════════════════════════════════════════════
// Legend abilities
// ════════════════════════════════════════════════════════════════════

function parseLegendAbilities(text: string, card: CardDef): StructuredAbility[] {
  const abilities: StructuredAbility[] = [];

  // ── "At start of your Beginning Phase, draw 1 if ..." (Loose Cannon) ──
  const beginPhaseMatch = text.match(/at start of your Beginning Phase,?\s*(.*?)(?:\n|$)/i);
  if (beginPhaseMatch) {
    const effectText = beginPhaseMatch[1]!.trim();
    const conditionMatch = effectText.match(/draw (\d+) if you have (?:one|(\d+)) or fewer cards? in your hand/i);
    if (conditionMatch) {
      const drawCount = parseInt(conditionMatch[1]!, 10);
      const handThreshold = conditionMatch[2] ? parseInt(conditionMatch[2], 10) : 1;
      abilities.push({
        id: 'legend-beginning-phase',
        trigger: { kind: 'AT_START_OF_BEGINNING_PHASE' },
        cost: null,
        condition: { kind: 'HAND_SIZE_AT_MOST', maximum: handThreshold },
        effects: [{
          type: 'DRAW',
          count: drawCount,
          player: 'CONTROLLER',
        }],
        text: effectText,
      });
      return abilities;
    }
  }

  // ── "When an enemy unit attacks a battlefield you control, ..." (Nine-Tailed Fox) ──
  const enemyAttackBFMatch = text.match(/when an enemy unit attacks a battlefield you control,?\s*(.*?)(?:\n|$)/i);
  if (enemyAttackBFMatch) {
    const effectText = enemyAttackBFMatch[1]!.trim();
    const effects = parseEffectText(effectText, card);
    if (effects.length > 0) {
      abilities.push({
        id: 'legend-enemy-attack-bf',
        trigger: { kind: 'ON_ENEMY_ATTACK_CONTROLLED_BF' },
        cost: null,
        condition: null,
        effects,
        text: effectText,
      });
      return abilities;
    }
  }

  // ── "When you conquer, you may exhaust me to ..." (Void Burrower) ──
  const conquerExhaustMatch = text.match(/when you conquer,?\s*you may exhaust me to\s*(.*?)(?:\n|$)/is);
  if (conquerExhaustMatch) {
    const effectText = conquerExhaustMatch[1]!.trim();
    const effects = parseEffectText(effectText, card);
    if (effects.length > 0) {
      abilities.push({
        id: 'legend-conquer-exhaust',
        trigger: { kind: 'ON_CONQUER' },
        cost: { type: 'EXHAUST_SELF' },
        condition: null,
        effects,
        text: effectText,
      });
      return abilities;
    }
  }

  // ── Parse activated abilities with energy/power cost patterns ──
  // Pattern: "E, E: [Action] — EFFECT" or "E: EFFECT" or ", E: EFFECT"
  // Split legend text into lines, each line is potentially a separate ability
  const lines = text.split('\n').map(l => l.trim()).filter(l => l);

  for (const line of lines) {
    // "Kill a friendly unit or gear, E: [Action] — [Add] E" (Malzahar)
    const killCostMatch = line.match(/kill a friendly (?:unit|unit or gear|gear),?\s*.*?:\s*(?:\[Action\]\s*[—–-]\s*)?(.+)/i);
    if (killCostMatch) {
      const effectText = killCostMatch[1]!.trim();
      const effects = parseEffectText(effectText, card);
      if (effects.length > 0) {
        abilities.push({
          id: 'legend-activated-kill',
          trigger: { kind: 'ACTIVATED' },
          cost: { type: 'KILL_FRIENDLY', additionalEnergy: true },
          condition: null,
          effects,
          text: effectText,
        });
        continue;
      }
    }

    // "Spend N XP, E: EFFECT" legend activated (Voidreaver, Keeper of the Hammer)
    const spendXPMatch = line.match(/^spend (\d+) XP,?\s*.*?:\s*(?:\[Action\]\s*[—–-]\s*)?(.+)/i);
    if (spendXPMatch) {
      const effectText = spendXPMatch[2]!.trim();
      const effects = parseEffectText(effectText, card);
      if (effects.length > 0 && !effects.every((e: any) => e.type === 'MANUAL')) {
        abilities.push({
          id: `legend-activated-xp-${abilities.length}`,
          trigger: { kind: 'ACTIVATED' },
          cost: { type: 'SPEND_XP', amount: parseInt(spendXPMatch[1]!, 10) },
          condition: null,
          effects,
          text: effectText,
        });
        continue;
      }
    }

    // "E, E: EFFECT" or "E: EFFECT" legend activated
    const activatedMatch = line.match(/^(?:.*?,\s*)?:\s*(?:\[Action\]\s*[—–-]\s*)?(.+)/i);
    if (activatedMatch && !/when /i.test(line) && !/while /i.test(line) && !/\[Equip\]/i.test(line)) {
      const effectText = activatedMatch[1]!.trim();
      const effects = parseEffectText(effectText, card);
      // Check for "Use my abilities only while" condition
      const useOnlyMatch = text.match(/use my abilities only while (.*?)(?:\.|$)/i);
      const condition = useOnlyMatch
        ? { kind: 'USE_ONLY_WHILE', description: useOnlyMatch[1]!.trim() }
        : null;
      if (effects.length > 0 && !effects.every((e: any) => e.type === 'MANUAL')) {
        abilities.push({
          id: `legend-activated-${abilities.length}`,
          trigger: { kind: 'ACTIVATED' },
          cost: { type: 'ENERGY_COST' },
          condition,
          effects,
          text: effectText,
        });
        continue;
      }
    }

    // Trigger patterns within individual lines
    const legendTriggerPatterns: [RegExp, string][] = [
      [/when you recycle (?:a rune|one or more),?\s*(?:you may exhaust me to\s*)?(.+)/i, 'ON_RECYCLE_RUNE'],
      [/when one or more enemy units die,?\s*(.+)/i, 'ON_ENEMY_DEATH'],
      [/when you stun (?:one or more )?enemy units?,?\s*(.+)/i, 'ON_STUN_ENEMY'],
      [/when you win a combat,?\s*(.+)/i, 'ON_WIN_COMBAT'],
      [/when you or an ally (?:hold|conquer),?\s*(?:you may exhaust me to\s*)?(.+)/i, 'ON_HOLD_OR_CONQUER'],
      [/when you conquer or hold,?\s*(?:you may exhaust me to\s*)?(.+)/i, 'ON_CONQUER_OR_HOLD'],
      [/when you conquer,?\s*(.+)/i, 'ON_CONQUER'],
      [/when you hold,?\s*(.+)/i, 'ON_HOLD'],
      [/at the start of your Beginning Phase,?\s*(.+)/i, 'AT_START_OF_BEGINNING_PHASE'],
      [/at the end of your turn,?\s*(.+)/i, 'AT_END_OF_TURN'],
      [/when you discard one or more cards?,?\s*(.+)/i, 'ON_DISCARD'],
      [/when you play a card from (?:face down|\[Hidden\]),?\s*(.+)/i, 'ON_PLAY_FROM_HIDDEN'],
      [/when you play a spell (?:that costs?.*?),?\s*(.+)/i, 'ON_PLAY_SPELL'],
      [/when you play a unit,?\s*(.+)/i, 'ON_PLAY_UNIT'],
    ];

    let matched = false;
    for (const [pattern, triggerKind] of legendTriggerPatterns) {
      const match = line.match(pattern);
      if (match) {
        const effectText = match[1]!.trim();
        const exhaustCost = /you may exhaust me to/i.test(line);
        const effects = parseEffectText(effectText, card);
        if (effects.length > 0 && !effects.every((e: any) => e.type === 'MANUAL')) {
          abilities.push({
            id: `legend-${triggerKind.toLowerCase()}-${abilities.length}`,
            trigger: { kind: triggerKind },
            cost: exhaustCost ? { type: 'EXHAUST_SELF' } : null,
            condition: null,
            effects,
            text: effectText,
          });
          matched = true;
          break;
        }
      }
    }
    if (matched) continue;

    // "While your score is within N points" — static condition
    const whileScoreMatch = line.match(/while your score is within (\d+) points? of the Victory Score,?\s*(.*?)(?:\.|$)/i);
    if (whileScoreMatch) {
      const effectText = whileScoreMatch[2]!.trim();
      abilities.push({
        id: `legend-while-score-${abilities.length}`,
        trigger: { kind: 'STATIC' },
        cost: null,
        condition: { kind: 'SCORE_WITHIN', points: parseInt(whileScoreMatch[1]!, 10) },
        effects: [{ type: 'MANUAL', description: effectText }],
        text: effectText,
      });
      continue;
    }

    // "[Level N][>] EFFECT" (Wuju Master, Master Yi)
    const levelMatch = line.match(/\[Level (\d+)\]\[>\]\s*(.+)/i);
    if (levelMatch) {
      const level = parseInt(levelMatch[1]!, 10);
      const effectText = levelMatch[2]!.trim();
      // Parse the effect
      let levelEffects: any[] = [];
      if (/your units have \+(\d+) Might/i.test(effectText)) {
        const mightMatch = effectText.match(/\+(\d+) Might/i);
        levelEffects = [{
          type: 'AURA',
          grantedEffects: [{
            type: 'BUFF_MIGHT',
            amount: mightMatch ? parseInt(mightMatch[1]!, 10) : 1,
            temporary: false,
          }],
          target: { targetType: 'FRIENDLY_UNIT', location: 'ANY', count: 0, upTo: false, scope: 'ALL_FRIENDLY', filters: [] },
          excludeSelf: false,
        }];
      } else if (/your units enter ready/i.test(effectText)) {
        levelEffects = [{
          type: 'AURA',
          grantedEffects: [{ type: 'ENTER_READY' }],
          target: { targetType: 'FRIENDLY_UNIT', location: 'ANY', count: 0, upTo: false, scope: 'ALL_FRIENDLY', filters: [] },
          excludeSelf: false,
        }];
      } else if (/I can't be chosen by enemy/i.test(effectText)) {
        levelEffects = [{
          type: 'GRANT_KEYWORD',
          target: { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] },
          keyword: 'UNTARGETABLE',
          value: null,
          temporary: false,
        }];
      } else if (/I cost.*?less/i.test(effectText)) {
        levelEffects = [{
          type: 'COST_REDUCTION',
          reductionSource: { kind: 'LEVEL', level },
          description: effectText,
        }];
      } else {
        levelEffects = parseEffectText(effectText, card);
      }
      if (levelEffects.length > 0 && !levelEffects.every((e: any) => e.type === 'MANUAL')) {
        abilities.push({
          id: `legend-level-${level}-${abilities.length}`,
          trigger: { kind: 'STATIC' },
          cost: null,
          condition: { kind: 'XP_LEVEL', minimum: level },
          effects: levelEffects,
          text: effectText,
        });
        continue;
      }
    }

    // "You may pay E to hide a card" (Swift Scout)
    if (/you may pay.*?to hide a card/i.test(line)) {
      abilities.push({
        id: `legend-hide-cost-${abilities.length}`,
        trigger: { kind: 'STATIC' },
        cost: null,
        condition: null,
        effects: [{
          type: 'COST_MODIFIER',
          modifier: 'REDUCE_HIDE_COST',
          description: line.trim(),
        }],
        text: line.trim(),
      });
      continue;
    }
  }

  // If we parsed at least one non-manual ability from lines, return
  if (abilities.length > 0) {
    return abilities;
  }

  // ── Default to MANUAL for complex legend abilities ──
  abilities.push({
    id: 'legend-ability',
    trigger: { kind: 'ACTIVATED' },
    cost: null,
    condition: null,
    effects: [{ type: 'MANUAL', description: text.trim() }],
    text: text.trim(),
  });

  return abilities;
}

// ════════════════════════════════════════════════════════════════════
// Target parsing helpers
// ════════════════════════════════════════════════════════════════════

function parseTargetFromText(text: string): any {
  const isFriendly = /friendly/i.test(text);
  const isEnemy = /enemy/i.test(text);
  const isSelf = /\bme\b|\bI\b|\bmyself\b/i.test(text);
  const isHere = /\bhere\b/i.test(text);
  const isBattlefield = /at\s+(?:a\s+)?battlefield/i.test(text);
  const isBase = /at\s+(?:a\s+)?base|in\s+(?:a\s+)?base/i.test(text);
  const isLegend = /\blegend\b/i.test(text);

  if (isSelf) {
    return { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] };
  }

  if (isLegend) {
    return { targetType: 'LEGEND', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] };
  }

  return {
    targetType: isFriendly ? 'FRIENDLY_UNIT' : isEnemy ? 'ENEMY_UNIT' : 'UNIT',
    location: isHere ? 'HERE' : isBattlefield ? 'BATTLEFIELD' : isBase ? 'BASE' : 'ANY',
    count: 1,
    upTo: false,
    scope: null,
    filters: [],
  };
}

function detectAoeScope(text: string): string | null {
  if (/all\s+enemy\s+units\s+(?:here|at a battlefield)/i.test(text)) return 'ALL_ENEMY_HERE';
  if (/all\s+friendly\s+units\s+here/i.test(text)) return 'ALL_FRIENDLY_HERE';
  if (/all\s+units\s+here/i.test(text)) return 'ALL_UNITS_HERE';
  if (/all\s+enemy\s+units/i.test(text)) return 'ALL_ENEMY';
  if (/all\s+friendly\s+units/i.test(text)) return 'ALL_FRIENDLY';
  if (/all\s+units/i.test(text)) return 'ALL_UNITS';
  if (/enemy\s+units/i.test(text)) return 'ALL_ENEMY';
  if (/friendly\s+units/i.test(text)) return 'ALL_FRIENDLY';
  return null;
}

// ════════════════════════════════════════════════════════════════════
// Main: process all cards
// ════════════════════════════════════════════════════════════════════

export function generateAllEffects(cards: CardDef[]): Record<string, StructuredAbility[]> {
  const result: Record<string, StructuredAbility[]> = {};
  const seen = new Set<string>();

  for (const card of cards) {
    // Skip duplicates (alternate art)
    const key = card.name + '|' + (card as any).set;
    if (seen.has(key)) {
      // Copy effects from the first version
      const firstId = Object.keys(result).find(id => {
        const c = cards.find(cc => cc.id === id);
        return c && c.name === card.name && (c as any).set === (card as any).set;
      });
      if (firstId && result[firstId]) {
        result[card.id] = result[firstId];
      }
      continue;
    }
    seen.add(key);

    if (!card.text || !card.text.trim()) continue;
    // Skip runes (no abilities)
    if (card.cardType === 'RUNE') continue;

    const abilities = convertCardToAbilities(card);
    if (abilities.length > 0) {
      result[card.id] = abilities;
    }
  }

  return result;
}
