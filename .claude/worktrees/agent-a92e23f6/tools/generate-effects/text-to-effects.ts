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
    [/when you attach an Equipment to me,?\s*(.*?)(?:\n|$)/i, 'ON_ATTACH_EQUIPMENT'],
    [/when you win a combat,?\s*(.*?)(?:\n|$)/i, 'ON_WIN_COMBAT'],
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

  // ── Parse gear activated abilities with exhaust cost ": EFFECT" ──
  if (card.cardType === 'GEAR') {
    // ": [Legion] — EFFECT" or just ": EFFECT"
    const exhaustActivatedMatch = text.match(/^:\s*(?:\[Legion\]\s*[—–-]\s*)?(.*?)(?:\(.*?\))?$/is);
    if (exhaustActivatedMatch && !abilities.some(a => a.trigger.kind === 'ACTIVATED')) {
      const effectText = exhaustActivatedMatch[1]!.trim();
      const effects = parseEffectText(effectText, card);
      if (effects.length > 0) {
        const isLegion = /\[Legion\]/i.test(text);
        abilities.push({
          id: 'activated-exhaust',
          trigger: { kind: 'ACTIVATED' },
          cost: { type: 'EXHAUST_SELF' },
          condition: isLegion ? { kind: 'LEGION', description: 'Must have played another card this turn.' } : null,
          effects,
          text: effectText,
        });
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
        effects.push({
          type: 'READY',
          target: {
            targetType: 'FRIENDLY_UNIT',
            location: 'ANY',
            count,
            upTo,
            scope: null,
            filters: (!isUnit && filterName) ? [{ kind: 'NAME_CONTAINS', value: filterName }] : [],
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

  // ── Damage ──
  const damageMatch = t.match(/deal\s+(\d+)\s+(?:damage\s+)?to\s+(.*?)(?:\.|,|$)/i);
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
      ifTrue: [{
        type: 'KILL',
        target: { targetType: 'ENEMY_UNIT', location: 'ANY', count: 1, upTo: false, scope: null, filters: [] },
      }],
      ifFalse: [{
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
  if (/stun\s+(?:a|an|one|1)\s+(?:enemy\s+)?unit/i.test(t) && !effects.some(e => e.type === 'CONDITIONAL')) {
    const isEnemy = /enemy/i.test(t);
    effects.push({
      type: 'STUN',
      target: {
        targetType: isEnemy ? 'ENEMY_UNIT' : 'UNIT',
        location: /here/i.test(t) ? 'HERE' : (/battlefield/i.test(t) ? 'BATTLEFIELD' : 'ANY'),
        count: 1, upTo: false, scope: null, filters: [],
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
  if (/you score (\d+) point/i.test(t)) {
    const scoreMatch = t.match(/you score (\d+)/i);
    if (scoreMatch) {
      effects.push({
        type: 'SCORE',
        amount: parseInt(scoreMatch[1]!, 10),
        player: 'CONTROLLER',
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
  const tokenMatch = t.match(/play\s+(?:a\s+)?(?:ready\s+)?(\d+)\s+Might\s+(\w+)\s+unit\s+token/i);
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
}

// ════════════════════════════════════════════════════════════════════
// Spell-specific parsing
// ════════════════════════════════════════════════════════════════════

function parseSpellEffects(text: string, card: CardDef): any[] {
  // Strip the speed/reaction preamble
  let effectText = text
    .replace(/\[Reaction\]\s*\(.*?\)\s*/is, '')
    .replace(/\[Action\]\s*\(.*?\)\s*/is, '')
    .replace(/\[Hidden\]\s*\(.*?\)\s*/is, '')
    .replace(/\[Repeat\]\s*\(.*?\)\s*/is, '')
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

  // ── Fallback: parse trigger patterns in legend text ──
  // Check if any standard triggers match
  const triggerPatterns: [RegExp, string][] = [
    [/when you conquer,?\s*(.*?)(?:\n|$)/i, 'ON_CONQUER'],
    [/when you hold,?\s*(.*?)(?:\n|$)/i, 'ON_HOLD'],
    [/at the start of your Beginning Phase,?\s*(.*?)(?:\n|$)/i, 'AT_START_OF_BEGINNING_PHASE'],
    [/at the end of your turn,?\s*(.*?)(?:\n|$)/i, 'AT_END_OF_TURN'],
  ];

  for (const [pattern, triggerKind] of triggerPatterns) {
    const match = text.match(pattern);
    if (match) {
      const effectText = match[1]!.trim();
      const effects = parseEffectText(effectText, card);
      if (effects.length > 0 && !effects.every(e => e.type === 'MANUAL')) {
        abilities.push({
          id: `legend-${triggerKind.toLowerCase()}`,
          trigger: { kind: triggerKind },
          cost: null,
          condition: null,
          effects,
          text: effectText,
        });
        return abilities;
      }
    }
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
