/**
 * Parse a spell's text into structured effects.
 * Returns what the spell does so the chain resolver can apply it.
 */

export interface SpellEffect {
  type: 'DAMAGE' | 'BUFF_MIGHT' | 'DEBUFF_MIGHT' | 'ASSAULT' | 'SHIELD' |
        'COUNTER' | 'KILL' | 'DRAW' | 'MOVE' | 'HEAL' | 'OTHER';
  amount: number;
  targets: number; // how many targets (e.g., Falling Star = 2)
  targetType: 'UNIT' | 'FRIENDLY_UNIT' | 'ENEMY_UNIT' | 'SPELL' | 'ANY';
  description: string;
}

/**
 * Parse spell text into a list of effects.
 */
export function parseSpellEffects(text: string): SpellEffect[] {
  const effects: SpellEffect[] = [];
  const t = text;

  // Counter spells (Defy, Abandon, Stupefy-counter, Not So Fast)
  if (/counter a spell/i.test(t)) {
    effects.push({
      type: 'COUNTER', amount: 0, targets: 1, targetType: 'SPELL',
      description: 'Counter a spell',
    });
  }

  // Deal X damage — check for multiple instances (Falling Star: "Deal 3 to a unit.\nDeal 3 to a unit.")
  const damageMatches = [...t.matchAll(/deal\s*(\d+)\s*(?:damage\s*)?(?:to)?/gi)];
  if (damageMatches.length > 0) {
    for (const match of damageMatches) {
      const amount = parseInt(match[1]!, 10);
      const isEnemy = /enemy/i.test(t);
      const isFriendly = /friendly/i.test(t);
      effects.push({
        type: 'DAMAGE', amount, targets: 1,
        targetType: isEnemy ? 'ENEMY_UNIT' : isFriendly ? 'FRIENDLY_UNIT' : 'UNIT',
        description: `Deal ${amount} damage`,
      });
    }
  }

  // +X Might buff (Discipline: "+2 Might", Combat Experience: "+1 Might")
  const buffMatches = [...t.matchAll(/\+(\d+)\s*Might/gi)];
  for (const match of buffMatches) {
    if (effects.some(e => e.type === 'DAMAGE')) continue; // don't double-count damage text
    const amount = parseInt(match[1]!, 10);
    effects.push({
      type: 'BUFF_MIGHT', amount, targets: 1, targetType: 'UNIT',
      description: `+${amount} Might`,
    });
  }

  // -X Might debuff (Stupefy: "-1 Might")
  const debuffMatches = [...t.matchAll(/-(\d+)\s*Might/gi)];
  for (const match of debuffMatches) {
    const amount = parseInt(match[1]!, 10);
    effects.push({
      type: 'DEBUFF_MIGHT', amount, targets: 1, targetType: 'UNIT',
      description: `-${amount} Might`,
    });
  }

  // Assault X (Cleave: "[Assault 3]")
  const assaultMatch = t.match(/Assault\s*(\d+)/i);
  if (assaultMatch) {
    effects.push({
      type: 'ASSAULT', amount: parseInt(assaultMatch[1]!, 10), targets: 1,
      targetType: 'FRIENDLY_UNIT',
      description: `Assault ${assaultMatch[1]}`,
    });
  }

  // Shield X
  const shieldMatch = t.match(/Shield\s*(\d+)/i);
  if (shieldMatch) {
    effects.push({
      type: 'SHIELD', amount: parseInt(shieldMatch[1]!, 10), targets: 1,
      targetType: 'FRIENDLY_UNIT',
      description: `Shield ${shieldMatch[1]}`,
    });
  }

  // Kill a unit
  if (/kill a unit|destroy/i.test(t) && !effects.some(e => e.type === 'COUNTER')) {
    effects.push({
      type: 'KILL', amount: 0, targets: 1, targetType: 'UNIT',
      description: 'Kill a unit',
    });
  }

  // Draw cards
  const drawMatch = t.match(/draw\s*(\d+)/i);
  if (drawMatch) {
    effects.push({
      type: 'DRAW', amount: parseInt(drawMatch[1]!, 10), targets: 0, targetType: 'ANY',
      description: `Draw ${drawMatch[1]}`,
    });
  }

  // Challenge: both units deal damage to each other
  if (/they deal damage equal to their Mights? to each other/i.test(t)) {
    effects.push({
      type: 'DAMAGE', amount: -1, targets: 2, // -1 means "equal to might"
      targetType: 'UNIT',
      description: 'Units fight (deal might as damage to each other)',
    });
  }

  // If no effects parsed, mark as other
  if (effects.length === 0) {
    effects.push({
      type: 'OTHER', amount: 0, targets: 0, targetType: 'ANY',
      description: 'Manual resolution needed',
    });
  }

  return effects;
}

/**
 * Check if a spell needs target selection.
 */
export function spellNeedsTarget(effects: SpellEffect[]): boolean {
  return effects.some(e =>
    e.type === 'DAMAGE' || e.type === 'BUFF_MIGHT' || e.type === 'DEBUFF_MIGHT' ||
    e.type === 'ASSAULT' || e.type === 'SHIELD' || e.type === 'KILL' ||
    e.type === 'COUNTER'
  );
}

/**
 * Get total number of targets needed.
 */
export function totalTargetsNeeded(effects: SpellEffect[]): number {
  return effects.reduce((sum, e) => sum + e.targets, 0);
}

/**
 * Check if spell is a counter spell.
 */
export function isCounterSpell(effects: SpellEffect[]): boolean {
  return effects.some(e => e.type === 'COUNTER');
}
