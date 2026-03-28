/**
 * Parse a spell's text into structured effects.
 */

export type AoeScope =
  | 'ALL_FRIENDLY'
  | 'ALL_ENEMY'
  | 'ALL_UNITS'
  | 'ALL_ENEMY_AT_BF'
  | 'ALL_FRIENDLY_AT_BF'
  | 'ALL_UNITS_AT_BF';

export interface SpellEffect {
  type: 'DAMAGE' | 'BUFF_MIGHT' | 'DEBUFF_MIGHT' | 'ASSAULT' | 'SHIELD' |
        'COUNTER' | 'KILL' | 'DRAW' | 'MOVE' | 'STUN' | 'GANKING' |
        'TANK' | 'DEFLECT' | 'ACCELERATE' | 'TEMPORARY' | 'DOUBLE_MIGHT' |
        'BUFF' | 'BOUNCE_HAND' | 'RECALL_BASE' | 'OTHER';
  amount: number;
  targets: number;
  targetType: 'UNIT' | 'FRIENDLY_UNIT' | 'ENEMY_UNIT' | 'SPELL' | 'GEAR' | 'ANY';
  temporary: boolean; // "this turn" — cleared at end of turn
  description: string;
  minimumMight: number | null;  // e.g., 1 for "to a minimum of 1 Might"
  aoeScope: AoeScope | null;    // non-null = auto-resolve against all matching units
  targetLocation: 'BATTLEFIELD' | 'BASE' | 'ANY'; // where the target must be
}

/**
 * Parse all innate keywords from a unit card's text.
 * These are permanent and applied when the unit enters play.
 */
export function parseInnateKeywords(text: string): string[] {
  const keywords: string[] = [];
  if (/\[Tank\]/i.test(text)) keywords.push('TANK');
  if (/\[Deflect\]/i.test(text)) keywords.push('DEFLECT');
  if (/\[Ganking\]/i.test(text)) keywords.push('GANKING');
  if (/\[Accelerate\]/i.test(text)) keywords.push('ACCELERATE');
  if (/\[Backline\]/i.test(text)) keywords.push('BACKLINE');

  const shieldMatch = text.match(/\[Shield\s*(\d*)\]/i);
  if (shieldMatch) keywords.push(shieldMatch[1] ? `SHIELD ${shieldMatch[1]}` : 'SHIELD');

  const assaultMatch = text.match(/\[Assault\s*(\d*)\]/i);
  if (assaultMatch) keywords.push(assaultMatch[1] ? `ASSAULT ${assaultMatch[1]}` : 'ASSAULT');

  return keywords;
}

/**
 * Detect "to a minimum of N Might" in text.
 */
function parseMinimumMight(text: string): number | null {
  const m = text.match(/to a minimum of (\d+) Might/i);
  return m ? parseInt(m[1]!, 10) : null;
}

/**
 * Detect where a spell's targets must be located.
 */
function detectTargetLocation(text: string): 'BATTLEFIELD' | 'BASE' | 'ANY' {
  // "at a base" / "in a base"
  if (/(?:unit|units)\s+(?:at|in)\s+(?:a\s+)?base/i.test(text)) return 'BASE';
  // "at a battlefield" / "at battlefields" / "in combat" / "here" (during showdown = battlefield)
  if (/(?:unit|units)\s+(?:at|in)\s+(?:a\s+)?(?:battlefield|combat)/i.test(text)) return 'BATTLEFIELD';
  if (/(?:unit|units)\s+(?:here)/i.test(text)) return 'BATTLEFIELD';
  // "a unit" with no location qualifier = any
  return 'ANY';
}

/**
 * Detect AoE scope from text patterns.
 * Returns null for single-target effects.
 */
function detectAoeScope(text: string): AoeScope | null {
  const t = text;

  // "all units at battlefields" / "ALL units at battlefields"
  if (/all\s+units\s+at\s+battlefield/i.test(t)) return 'ALL_UNITS';
  // "to ALL units at battlefields" (Unchecked Power)
  if (/to\s+ALL\s+units/i.test(t)) return 'ALL_UNITS';

  // "all enemy units at a battlefield" / "all enemy units in combat" / "all enemy units here"
  if (/all\s+enemy\s+units\s+(?:at|in|here)/i.test(t)) return 'ALL_ENEMY_AT_BF';

  // "all units at a battlefield"
  if (/all\s+units\s+at\s+a\s+battlefield/i.test(t)) return 'ALL_UNITS_AT_BF';

  // "deal N to all enemy units" (no location qualifier)
  if (/all\s+enemy\s+units/i.test(t)) return 'ALL_ENEMY';

  // "deal N to all units" (no location qualifier)
  if (/deal\s+\d+\s+to\s+all\s+units/i.test(t)) return 'ALL_UNITS';

  // "give friendly units" (plural without "a"/"an" — AoE buff)
  // Must NOT match "give a friendly unit" or "give two friendly units" (handled separately)
  if (/give\s+friendly\s+units\s/i.test(t) && !/give\s+two\s+friendly/i.test(t)) return 'ALL_FRIENDLY';

  // "give enemy units -N Might" (plural — AoE debuff, e.g. Thousand-Tailed Watcher)
  if (/give\s+enemy\s+units\s/i.test(t)) return 'ALL_ENEMY';

  // "give your other units" / "give your units" (AoE friendly buff, e.g. Undertitan)
  if (/give\s+(?:your\s+)?(?:other\s+)?units\s/i.test(t) && !/give\s+enemy/i.test(t)) return 'ALL_FRIENDLY';

  // "enemy units there" (Moonfall, Siphon Power — scoped to a BF)
  if (/enemy\s+units\s+there\s/i.test(t)) return 'ALL_ENEMY_AT_BF';

  return null;
}

/**
 * Parse spell text into a list of effects.
 */
export function parseSpellEffects(text: string): SpellEffect[] {
  const effects: SpellEffect[] = [];
  const t = text;
  const isTemp = /this turn/i.test(t);
  const isEnemy = /enemy/i.test(t);
  const isFriendly = /friendly/i.test(t);
  const defaultTarget = isEnemy ? 'ENEMY_UNIT' as const : isFriendly ? 'FRIENDLY_UNIT' as const : 'UNIT' as const;
  const minimumMight = parseMinimumMight(t);
  const aoeScope = detectAoeScope(t);
  const targetLocation = detectTargetLocation(t);

  // ── Counter spells ──
  if (/counter a spell/i.test(t)) {
    effects.push({ type: 'COUNTER', amount: 0, targets: 1, targetType: 'SPELL', temporary: false, description: 'Counter a spell', minimumMight: null, aoeScope: null, targetLocation: 'ANY' });
  }

  // ── Stun ──
  if (/stun\s*(a|an)?\s*(unit|enemy|friendly)/i.test(t) || /\[Stun\]/i.test(t)) {
    const stunTarget = /enemy/i.test(t) ? 'ENEMY_UNIT' as const : 'UNIT' as const;
    effects.push({ type: 'STUN', amount: 0, targets: 1, targetType: stunTarget, temporary: true, description: 'Stun (no combat damage this turn)', minimumMight: null, aoeScope: null, targetLocation });
  }

  // ── Damage — multiple instances for multi-hit spells (Falling Star) ──
  const damageLines = t.split('\n').filter(line => /deal\s*\d+/i.test(line));
  if (damageLines.length > 0) {
    for (const line of damageLines) {
      const match = line.match(/deal\s*(\d+)/i);
      if (match) {
        const lineAoe = detectAoeScope(line);
        const lineLoc = detectTargetLocation(line);
        effects.push({
          type: 'DAMAGE', amount: parseInt(match[1]!, 10),
          targets: lineAoe ? 0 : 1,
          targetType: defaultTarget, temporary: false,
          description: `Deal ${match[1]} damage${lineAoe ? ' (AoE)' : ''}`,
          minimumMight: null, aoeScope: lineAoe, targetLocation: lineLoc,
        });
      }
    }
  } else {
    // Single line damage
    const singleDamage = t.match(/deal\s*(\d+)\s*(?:damage\s*)?(?:to)?/i);
    if (singleDamage) {
      effects.push({
        type: 'DAMAGE', amount: parseInt(singleDamage[1]!, 10),
        targets: aoeScope ? 0 : 1,
        targetType: defaultTarget, temporary: false,
        description: `Deal ${singleDamage[1]} damage${aoeScope ? ' (AoE)' : ''}`,
        minimumMight: null, aoeScope: aoeScope && (aoeScope.includes('ENEMY') || aoeScope.includes('UNITS')) ? aoeScope : null,
        targetLocation,
      });
    }
  }

  // ── Grant keyword: Assault ──
  const grantAssault = t.match(/(?:give|have)\s+.*?\[Assault\s*(\d*)\]/i);
  if (grantAssault) {
    const amount = grantAssault[1] ? parseInt(grantAssault[1], 10) : 1;
    effects.push({
      type: 'ASSAULT', amount, targets: 1, targetType: defaultTarget,
      temporary: isTemp, description: `Assault ${amount}${isTemp ? ' (this turn)' : ''}`,
      minimumMight: null, aoeScope: null, targetLocation,
    });
  }

  // ── Grant keyword: Shield ──
  const grantShield = t.match(/(?:give|have)\s+.*?\[Shield\s*(\d*)\]/i);
  if (grantShield) {
    const amount = grantShield[1] ? parseInt(grantShield[1], 10) : 1;
    effects.push({
      type: 'SHIELD', amount, targets: 1, targetType: defaultTarget,
      temporary: isTemp, description: `Shield ${amount}${isTemp ? ' (this turn)' : ''}`,
      minimumMight: null, aoeScope: null, targetLocation,
    });
  }

  // ── Grant keyword: Tank ──
  if (/(?:give|have)\s+.*?\[Tank\]/i.test(t)) {
    effects.push({ type: 'TANK', amount: 0, targets: 1, targetType: defaultTarget, temporary: isTemp, description: `Tank${isTemp ? ' (this turn)' : ''}`, minimumMight: null, aoeScope: null, targetLocation });
  }

  // ── Grant keyword: Deflect ──
  if (/(?:give|have)\s+.*?\[Deflect\]/i.test(t)) {
    effects.push({ type: 'DEFLECT', amount: 0, targets: 1, targetType: defaultTarget, temporary: isTemp, description: `Deflect${isTemp ? ' (this turn)' : ''}`, minimumMight: null, aoeScope: null, targetLocation });
  }

  // ── Grant keyword: Ganking ──
  if (/(?:give|have)\s+.*?\[Ganking\]/i.test(t) || /give.*ganking/i.test(t)) {
    effects.push({ type: 'GANKING', amount: 0, targets: 1, targetType: defaultTarget, temporary: isTemp, description: `Ganking${isTemp ? ' (this turn)' : ''}`, minimumMight: null, aoeScope: null, targetLocation });
  }

  // ── Temporary marker ──
  if (/give\s+.*?\[Temporary\]/i.test(t)) {
    effects.push({ type: 'TEMPORARY', amount: 0, targets: 1, targetType: 'UNIT', temporary: false, description: 'Temporary (dies at start of next turn)', minimumMight: null, aoeScope: null, targetLocation });
  }

  // ── +X Might buff ──
  const buffMatches = [...t.matchAll(/\+(\d+)\s*Might/gi)];
  for (const match of buffMatches) {
    if (effects.some(e => e.type === 'DAMAGE' || e.type === 'ASSAULT')) continue;
    const buffAoe = aoeScope && (aoeScope === 'ALL_FRIENDLY' || aoeScope === 'ALL_FRIENDLY_AT_BF') ? aoeScope : null;
    effects.push({
      type: 'BUFF_MIGHT', amount: parseInt(match[1]!, 10),
      targets: buffAoe ? 0 : 1,
      targetType: defaultTarget, temporary: isTemp,
      description: `+${match[1]} Might${isTemp ? ' (this turn)' : ''}${buffAoe ? ' (AoE)' : ''}`,
      minimumMight: null, aoeScope: buffAoe, targetLocation,
    });
  }

  // ── Two targets buff (Back to Back: "Give two friendly units each +2 Might") ──
  if (/give two.*\+(\d+)/i.test(t)) {
    const lastBuff = effects[effects.length - 1];
    if (lastBuff && lastBuff.type === 'BUFF_MIGHT') {
      lastBuff.targets = 2;
      lastBuff.description = `+${lastBuff.amount} Might to 2 units${isTemp ? ' (this turn)' : ''}`;
    }
  }

  // ── -X Might debuff ──
  const debuffMatches = [...t.matchAll(/-(\d+)\s*Might/gi)];
  for (const match of debuffMatches) {
    const debuffAoe = aoeScope && (aoeScope === 'ALL_ENEMY' || aoeScope === 'ALL_ENEMY_AT_BF') ? aoeScope : null;
    effects.push({
      type: 'DEBUFF_MIGHT', amount: parseInt(match[1]!, 10),
      targets: debuffAoe ? 0 : 1,
      targetType: defaultTarget, temporary: isTemp,
      description: `-${match[1]} Might${isTemp ? ' (this turn)' : ''}${minimumMight !== null ? ` (min ${minimumMight})` : ''}${debuffAoe ? ' (AoE)' : ''}`,
      minimumMight,
      aoeScope: debuffAoe, targetLocation,
    });
  }

  // ── Double might (Last Stand) ──
  if (/double.*might/i.test(t)) {
    effects.push({ type: 'DOUBLE_MIGHT', amount: 0, targets: 1, targetType: 'FRIENDLY_UNIT', temporary: isTemp, description: 'Double Might', minimumMight: null, aoeScope: null, targetLocation: 'ANY' });
  }

  // ── Kill ──
  if (/kill a unit|kill a.*unit at|kill an enemy unit/i.test(t) && !effects.some(e => e.type === 'COUNTER')) {
    const killTarget = /enemy/i.test(t) ? 'ENEMY_UNIT' as const : 'UNIT' as const;
    effects.push({ type: 'KILL', amount: 0, targets: 1, targetType: killTarget, temporary: false, description: 'Kill a unit', minimumMight: null, aoeScope: null, targetLocation });
  }

  // ── Return to hand (bounce) ──
  if (/return\s+.*unit.*(?:to|owner).+hand/i.test(t) && !effects.some(e => e.type === 'COUNTER')) {
    const isTwoTargets = /a friendly unit and an enemy unit/i.test(t);
    const bounceTarget = /friendly unit/i.test(t) && !/enemy unit/i.test(t) ? 'FRIENDLY_UNIT' as const
      : /enemy unit/i.test(t) && !/friendly unit/i.test(t) ? 'ENEMY_UNIT' as const
      : 'UNIT' as const;
    effects.push({
      type: 'BOUNCE_HAND', amount: 0, targets: isTwoTargets ? 2 : 1,
      targetType: bounceTarget, temporary: false,
      description: isTwoTargets ? 'Return 2 units to hand' : 'Return unit to hand',
      minimumMight: null, aoeScope: null, targetLocation,
    });
  }

  // ── Move to base (recall) ──
  if (/move\s+.*(?:unit|units).*(?:to\s+(?:its\s+)?base|to\s+base)/i.test(t) && !effects.some(e => e.type === 'BOUNCE_HAND')) {
    const recallCount = t.match(/up to (\d+)/i);
    const count = recallCount ? parseInt(recallCount[1]!, 10) : 1;
    const recallTarget = /friendly/i.test(t) ? 'FRIENDLY_UNIT' as const : 'UNIT' as const;
    effects.push({
      type: 'RECALL_BASE', amount: 0, targets: count,
      targetType: recallTarget, temporary: false,
      description: count > 1 ? `Recall ${count} units to base` : 'Recall unit to base',
      minimumMight: null, aoeScope: null, targetLocation: 'BATTLEFIELD',
    });
  }

  // ── Draw ──
  const drawMatch = t.match(/draw\s*(\d+)/i);
  if (drawMatch) {
    effects.push({ type: 'DRAW', amount: parseInt(drawMatch[1]!, 10), targets: 0, targetType: 'ANY', temporary: false, description: `Draw ${drawMatch[1]}`, minimumMight: null, aoeScope: null, targetLocation: 'ANY' });
  }

  // ── Challenge (both units fight) ──
  if (/deal damage equal to their Mights? to each other/i.test(t)) {
    effects.push({ type: 'DAMAGE', amount: -1, targets: 2, targetType: 'UNIT', temporary: false, description: 'Units fight', minimumMight: null, aoeScope: null, targetLocation: 'ANY' });
  }

  if (effects.length === 0) {
    effects.push({ type: 'OTHER', amount: 0, targets: 0, targetType: 'ANY', temporary: false, description: 'Manual resolution needed', minimumMight: null, aoeScope: null, targetLocation: 'ANY' });
  }

  return effects;
}

/**
 * Parse "When you play me, [effect]" ETB triggers from unit card text.
 * Only returns effects that map to existing types (damage, buff/debuff, stun, kill, draw).
 * Complex ETBs (token creation, conditional, move) return as OTHER.
 */
export function parseUnitETBEffects(text: string): SpellEffect[] {
  // Match "When you play me, <effect text>" — capture everything after up to period or end
  const etbMatch = text.match(/when you play me,?\s*(.*)/is);
  if (!etbMatch) return [];
  const etbText = etbMatch[1]!.trim();
  if (!etbText) return [];
  return parseSpellEffects(etbText);
}

export function totalTargetsNeeded(effects: SpellEffect[]): number {
  return effects.reduce((sum, e) => sum + e.targets, 0);
}

export function isCounterSpell(effects: SpellEffect[]): boolean {
  return effects.some(e => e.type === 'COUNTER');
}
