/**
 * Parse a spell's text into structured effects.
 */

export interface SpellEffect {
  type: 'DAMAGE' | 'BUFF_MIGHT' | 'DEBUFF_MIGHT' | 'ASSAULT' | 'SHIELD' |
        'COUNTER' | 'KILL' | 'DRAW' | 'MOVE' | 'STUN' | 'GANKING' |
        'TANK' | 'DEFLECT' | 'ACCELERATE' | 'TEMPORARY' | 'DOUBLE_MIGHT' |
        'BUFF' | 'OTHER';
  amount: number;
  targets: number;
  targetType: 'UNIT' | 'FRIENDLY_UNIT' | 'ENEMY_UNIT' | 'SPELL' | 'GEAR' | 'ANY';
  temporary: boolean; // "this turn" — cleared at end of turn
  description: string;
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

  const shieldMatch = text.match(/\[Shield\s*(\d*)\]/i);
  if (shieldMatch) keywords.push(shieldMatch[1] ? `SHIELD ${shieldMatch[1]}` : 'SHIELD');

  const assaultMatch = text.match(/\[Assault\s*(\d*)\]/i);
  if (assaultMatch) keywords.push(assaultMatch[1] ? `ASSAULT ${assaultMatch[1]}` : 'ASSAULT');

  return keywords;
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

  // ── Counter spells ──
  if (/counter a spell/i.test(t)) {
    effects.push({ type: 'COUNTER', amount: 0, targets: 1, targetType: 'SPELL', temporary: false, description: 'Counter a spell' });
  }

  // ── Stun ──
  if (/stun\s*(a|an)?\s*(unit|enemy|friendly)/i.test(t) || /\[Stun\]/i.test(t)) {
    const stunTarget = /enemy/i.test(t) ? 'ENEMY_UNIT' as const : 'UNIT' as const;
    effects.push({ type: 'STUN', amount: 0, targets: 1, targetType: stunTarget, temporary: true, description: 'Stun (no combat damage this turn)' });
  }

  // ── Damage — multiple instances for multi-hit spells (Falling Star) ──
  const damageLines = t.split('\n').filter(line => /deal\s*\d+/i.test(line));
  if (damageLines.length > 0) {
    for (const line of damageLines) {
      const match = line.match(/deal\s*(\d+)/i);
      if (match) {
        effects.push({
          type: 'DAMAGE', amount: parseInt(match[1]!, 10), targets: 1,
          targetType: defaultTarget, temporary: false,
          description: `Deal ${match[1]} damage`,
        });
      }
    }
  } else {
    // Single line damage
    const singleDamage = t.match(/deal\s*(\d+)\s*(?:damage\s*)?(?:to)?/i);
    if (singleDamage) {
      effects.push({
        type: 'DAMAGE', amount: parseInt(singleDamage[1]!, 10), targets: 1,
        targetType: defaultTarget, temporary: false,
        description: `Deal ${singleDamage[1]} damage`,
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
    });
  }

  // ── Grant keyword: Shield ──
  const grantShield = t.match(/(?:give|have)\s+.*?\[Shield\s*(\d*)\]/i);
  if (grantShield) {
    const amount = grantShield[1] ? parseInt(grantShield[1], 10) : 1;
    effects.push({
      type: 'SHIELD', amount, targets: 1, targetType: defaultTarget,
      temporary: isTemp, description: `Shield ${amount}${isTemp ? ' (this turn)' : ''}`,
    });
  }

  // ── Grant keyword: Tank ──
  if (/(?:give|have)\s+.*?\[Tank\]/i.test(t)) {
    effects.push({ type: 'TANK', amount: 0, targets: 1, targetType: defaultTarget, temporary: isTemp, description: `Tank${isTemp ? ' (this turn)' : ''}` });
  }

  // ── Grant keyword: Deflect ──
  if (/(?:give|have)\s+.*?\[Deflect\]/i.test(t)) {
    effects.push({ type: 'DEFLECT', amount: 0, targets: 1, targetType: defaultTarget, temporary: isTemp, description: `Deflect${isTemp ? ' (this turn)' : ''}` });
  }

  // ── Grant keyword: Ganking ──
  if (/(?:give|have)\s+.*?\[Ganking\]/i.test(t) || /give.*ganking/i.test(t)) {
    effects.push({ type: 'GANKING', amount: 0, targets: 1, targetType: defaultTarget, temporary: isTemp, description: `Ganking${isTemp ? ' (this turn)' : ''}` });
  }

  // ── Temporary marker ──
  if (/give\s+.*?\[Temporary\]/i.test(t)) {
    effects.push({ type: 'TEMPORARY', amount: 0, targets: 1, targetType: 'UNIT', temporary: false, description: 'Temporary (dies at start of next turn)' });
  }

  // ── +X Might buff ──
  const buffMatches = [...t.matchAll(/\+(\d+)\s*Might/gi)];
  for (const match of buffMatches) {
    if (effects.some(e => e.type === 'DAMAGE' || e.type === 'ASSAULT')) continue;
    effects.push({
      type: 'BUFF_MIGHT', amount: parseInt(match[1]!, 10), targets: 1,
      targetType: defaultTarget, temporary: isTemp,
      description: `+${match[1]} Might${isTemp ? ' (this turn)' : ''}`,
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
    effects.push({
      type: 'DEBUFF_MIGHT', amount: parseInt(match[1]!, 10), targets: 1,
      targetType: defaultTarget, temporary: isTemp,
      description: `-${match[1]} Might${isTemp ? ' (this turn)' : ''}`,
    });
  }

  // ── Double might (Last Stand) ──
  if (/double.*might/i.test(t)) {
    effects.push({ type: 'DOUBLE_MIGHT', amount: 0, targets: 1, targetType: 'FRIENDLY_UNIT', temporary: isTemp, description: 'Double Might' });
  }

  // ── Kill ──
  if (/kill a unit|kill a.*unit at/i.test(t) && !effects.some(e => e.type === 'COUNTER')) {
    effects.push({ type: 'KILL', amount: 0, targets: 1, targetType: 'UNIT', temporary: false, description: 'Kill a unit' });
  }

  // ── Draw ──
  const drawMatch = t.match(/draw\s*(\d+)/i);
  if (drawMatch) {
    effects.push({ type: 'DRAW', amount: parseInt(drawMatch[1]!, 10), targets: 0, targetType: 'ANY', temporary: false, description: `Draw ${drawMatch[1]}` });
  }

  // ── Challenge (both units fight) ──
  if (/deal damage equal to their Mights? to each other/i.test(t)) {
    effects.push({ type: 'DAMAGE', amount: -1, targets: 2, targetType: 'UNIT', temporary: false, description: 'Units fight' });
  }

  if (effects.length === 0) {
    effects.push({ type: 'OTHER', amount: 0, targets: 0, targetType: 'ANY', temporary: false, description: 'Manual resolution needed' });
  }

  return effects;
}

export function totalTargetsNeeded(effects: SpellEffect[]): number {
  return effects.reduce((sum, e) => sum + e.targets, 0);
}

export function isCounterSpell(effects: SpellEffect[]): boolean {
  return effects.some(e => e.type === 'COUNTER');
}
