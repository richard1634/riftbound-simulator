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

  // ── Parse "When you play me" ETB ──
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

  // ── Parse triggered abilities ──
  const triggerPatterns: [RegExp, string][] = [
    [/when I attack or defend,?\s*(.*?)(?:\n|$)/i, 'ON_ATTACK_OR_DEFEND'],
    [/when I attack,?\s*(.*?)(?:\n|$)/i, 'ON_ATTACK'],
    [/when I defend,?\s*(.*?)(?:\n|$)/i, 'ON_DEFEND'],
    [/when I conquer or hold,?\s*(.*?)(?:\n|$)/i, 'ON_CONQUER_OR_HOLD'],
    [/when I conquer,?\s*(.*?)(?:\n|$)/i, 'ON_CONQUER'],
    [/when I hold,?\s*(.*?)(?:\n|$)/i, 'ON_HOLD'],
    [/when you conquer here,?\s*(.*?)(?:\n|$)/i, 'ON_CONQUER_HERE'],
    [/when you hold here,?\s*(.*?)(?:\n|$)/i, 'ON_HOLD_HERE'],
    [/when you conquer,?\s*(.*?)(?:\n|$)/i, 'ON_CONQUER'],
    [/when I move,?\s*(.*?)(?:\n|$)/i, 'ON_MOVE'],
    [/when I die,?\s*(.*?)(?:\n|$)/i, 'ON_DEATH'],
    [/when a friendly unit dies,?\s*(.*?)(?:\n|$)/i, 'ON_FRIENDLY_DEATH'],
    [/when you play a spell,?\s*(.*?)(?:\n|$)/i, 'ON_PLAY_SPELL'],
    [/when you attach an Equipment to me,?\s*(.*?)(?:\n|$)/i, 'ON_ATTACH_EQUIPMENT'],
    [/when you win a combat,?\s*(.*?)(?:\n|$)/i, 'ON_WIN_COMBAT'],
    [/at the start of your Beginning Phase,?\s*(.*?)(?:\n|$)/i, 'AT_START_OF_BEGINNING_PHASE'],
  ];

  for (const [pattern, triggerKind] of triggerPatterns) {
    const match = text.match(pattern);
    if (match && triggerKind !== 'ETB') { // Skip ETB, already handled
      // Don't re-parse "When you play me" lines
      if (/when you play me/i.test(match[0]!)) continue;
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

  return keywords;
}

// ════════════════════════════════════════════════════════════════════
// Effect text parser — converts "deal 3 to an enemy unit" etc.
// ════════════════════════════════════════════════════════════════════

function parseEffectText(text: string, card: CardDef): any[] {
  const effects: any[] = [];
  const t = text;
  const isTemp = /this turn/i.test(t);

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

  // ── Deal damage equal to Might ──
  if (/deal damage equal to (?:my|its) Might/i.test(t)) {
    const targetText = t.match(/to\s+(an?\s+(?:enemy|friendly)\s+unit.*?)(?:\.|,|$)/i)?.[1] ?? 'an enemy unit';
    effects.push({
      type: 'DAMAGE',
      target: parseTargetFromText(targetText),
      amount: { kind: 'STAT', stat: 'MIGHT', source: 'SELF' },
      splitAmong: false,
    });
  }

  // ── Buff Might ──
  const buffMatch = t.match(/(?:give|get|have|has)\s+.*?\+(\d+)\s+Might/i);
  if (buffMatch && !effects.some(e => e.type === 'DAMAGE')) {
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

  // ── Kill ──
  if (/kill\s+(?:a|an|one|1)\s+(?:enemy\s+)?(?:unit|gear)/i.test(t) && !effects.some(e => e.type === 'DAMAGE')) {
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

  // ── Stun ──
  if (/stun\s+(?:a|an|one|1)\s+(?:enemy\s+)?unit/i.test(t)) {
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
  if (drawMatch) {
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
  if (/channel\s+(\d+)\s+rune/i.test(t)) {
    const channelMatch = t.match(/channel\s+(\d+)/i);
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
      destination: /here/i.test(t) ? 'HERE' : 'BASE',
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

  // ── If no effects parsed, fallback to MANUAL ──
  if (effects.length === 0 && text.trim()) {
    effects.push({ type: 'MANUAL', description: text.trim() });
  }

  return effects;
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
    .trim();

  if (!effectText) return [{ type: 'MANUAL', description: text }];
  return parseEffectText(effectText, card);
}

// ════════════════════════════════════════════════════════════════════
// Battlefield effects
// ════════════════════════════════════════════════════════════════════

function parseBattlefieldEffects(text: string, card: CardDef): StructuredAbility[] {
  const abilities: StructuredAbility[] = [];

  const holdMatch = text.match(/when you hold here,?\s*(.*?)(?:\n|$)/is);
  if (holdMatch) {
    const effects = parseEffectText(holdMatch[1]!.trim(), card);
    if (effects.length > 0) {
      abilities.push({
        id: 'hold',
        trigger: { kind: 'ON_HOLD_HERE' },
        cost: null,
        condition: null,
        effects,
        text: holdMatch[1]!.trim(),
      });
    }
  }

  const conquerMatch = text.match(/when you conquer here,?\s*(.*?)(?:\n|$)/is);
  if (conquerMatch) {
    const effects = parseEffectText(conquerMatch[1]!.trim(), card);
    if (effects.length > 0) {
      abilities.push({
        id: 'conquer',
        trigger: { kind: 'ON_CONQUER_HERE' },
        cost: null,
        condition: null,
        effects,
        text: conquerMatch[1]!.trim(),
      });
    }
  }

  // Generic battlefield text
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
  // Legends often have activated abilities with cost patterns
  // Most are complex enough to need manual handling
  return [{
    id: 'legend-ability',
    trigger: { kind: 'ACTIVATED' },
    cost: null,
    condition: null,
    effects: [{ type: 'MANUAL', description: text.trim() }],
    text: text.trim(),
  }];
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

  if (isSelf) {
    return { targetType: 'SELF', location: 'ANY', count: 0, upTo: false, scope: 'SELF', filters: [] };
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
  if (/all\s+enemy\s+units\s+here/i.test(text)) return 'ALL_ENEMY_HERE';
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
