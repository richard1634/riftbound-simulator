import type { BoardState, BoardAction } from '@riftbound/shared';
import { Zone } from '@riftbound/engine';
import type { CardDefinition } from '@riftbound/engine';
import { getEffectiveMight, getBattlefieldMight } from './legalMoves.js';

/**
 * Resolve combat at a battlefield.
 * Returns a list of BoardActions to apply.
 */
export function resolveCombat(
  boardState: BoardState,
  battlefieldId: string,
  attackingPlayerId: string,
  cardDefs: Map<string, CardDefinition>,
): BoardAction[] {
  const actions: BoardAction[] = [];
  const bf = boardState.battlefields.find(b => b.id === battlefieldId);
  if (!bf) return actions;

  const defendingPlayerId = boardState.players.find(p => p.id !== attackingPlayerId)?.id;
  if (!defendingPlayerId) return actions;

  const attackerUnits = bf.units.filter(id => boardState.cards[id]?.ownerId === attackingPlayerId);
  const defenderUnits = bf.units.filter(id => boardState.cards[id]?.ownerId === defendingPlayerId);

  if (attackerUnits.length === 0 || defenderUnits.length === 0) return actions;

  // Calculate combat damage for each side
  // Assault adds to attacker's damage output; defenders deal base might only (Shield is defensive HP, not damage)
  const attackerDamage = getBattlefieldMight(boardState, battlefieldId, attackingPlayerId, cardDefs, true);
  const defenderDamage = getBattlefieldMight(boardState, battlefieldId, defendingPlayerId, cardDefs, false);

  // Sort helper: Tank units take damage first, Backline units take damage last
  const sortByTank = (a: string, b: string) => {
    const cardA = boardState.cards[a];
    const cardB = boardState.cards[b];
    const kw = (c: typeof cardA) => c ? [...c.keywords, ...c.gearKeywords] : [];
    const aIsTank = kw(cardA).some(k => k === 'TANK');
    const bIsTank = kw(cardB).some(k => k === 'TANK');
    const aIsBackline = kw(cardA).some(k => k === 'BACKLINE');
    const bIsBackline = kw(cardB).some(k => k === 'BACKLINE');
    // Tank: -1 (first), Backline: 1 (last), Normal: 0
    const priorityA = aIsTank ? -1 : aIsBackline ? 1 : 0;
    const priorityB = bIsTank ? -1 : bIsBackline ? 1 : 0;
    return priorityA - priorityB;
  };

  // Helper: get a unit's HP (base might + modifiers + Shield when defending)
  const getUnitHP = (unitId: string, isDefending: boolean): number => {
    const card = boardState.cards[unitId];
    if (!card) return 0;
    const def = cardDefs.get(card.definitionId);
    if (!def) return 0;
    let hp = getEffectiveMight(card, def, boardState);
    if (isDefending) {
      const shieldMatch = [...card.keywords, ...card.gearKeywords].find(k => k.startsWith('SHIELD'));
      if (shieldMatch) hp += parseInt(shieldMatch.split(' ')[1] ?? '1', 10);
    }
    return hp;
  };

  // Distribute attacker's damage across defenders (Tank first, then others)
  // Defenders use Shield for HP
  const sortedDefenders = [...defenderUnits].sort(sortByTank);
  let remainingAttackDamage = attackerDamage;
  for (const defId of sortedDefenders) {
    if (remainingAttackDamage <= 0) break;
    const card = boardState.cards[defId];
    if (!card) continue;

    const hp = getUnitHP(defId, true);
    const remainingHealth = Math.max(0, hp - card.damage);
    const damageToApply = Math.min(remainingAttackDamage, remainingHealth);
    if (damageToApply > 0) {
      actions.push({
        type: 'SET_DAMAGE', playerId: attackingPlayerId,
        cardInstanceId: defId, damage: card.damage + damageToApply,
      });
    }
    remainingAttackDamage -= damageToApply;
  }

  // Distribute defender's damage across attackers (Tank first, then others)
  // Attackers do NOT get Assault for HP — Assault is offense only
  const sortedAttackers = [...attackerUnits].sort(sortByTank);
  let remainingDefendDamage = defenderDamage;
  for (const atkId of sortedAttackers) {
    if (remainingDefendDamage <= 0) break;
    const card = boardState.cards[atkId];
    if (!card) continue;

    const hp = getUnitHP(atkId, false);
    const remainingHealth = Math.max(0, hp - card.damage);
    const damageToApply = Math.min(remainingDefendDamage, remainingHealth);
    if (damageToApply > 0) {
      actions.push({
        type: 'SET_DAMAGE', playerId: defendingPlayerId,
        cardInstanceId: atkId, damage: card.damage + damageToApply,
      });
    }
    remainingDefendDamage -= damageToApply;
  }

  return actions;
}

/**
 * Check for dead units and clean up after combat.
 * Returns actions to move dead units to graveyard, heal survivors, and possibly conquer.
 */
export function postCombatCleanup(
  boardState: BoardState,
  battlefieldId: string,
  attackingPlayerId: string,
  cardDefs: Map<string, CardDefinition>,
): BoardAction[] {
  const actions: BoardAction[] = [];
  const bf = boardState.battlefields.find(b => b.id === battlefieldId);
  if (!bf) return actions;

  const defendingPlayerId = boardState.players.find(p => p.id !== attackingPlayerId)?.id;
  if (!defendingPlayerId) return actions;

  let attackersDead = 0;
  let defendersDead = 0;
  let attackersAlive = 0;
  let defendersAlive = 0;

  for (const unitId of bf.units) {
    const card = boardState.cards[unitId];
    if (!card) continue;
    const def = cardDefs.get(card.definitionId);
    if (!def || def.might === null) continue;

    let effectiveMight = getEffectiveMight(card, def, boardState);
    // Shield adds to defender HP (survive more damage), Assault does NOT add to attacker HP
    if (card.ownerId === defendingPlayerId) {
      const shieldMatch = [...card.keywords, ...card.gearKeywords].find(k => k.startsWith('SHIELD'));
      if (shieldMatch) effectiveMight += parseInt(shieldMatch.split(' ')[1] ?? '1', 10);
    }

    if (effectiveMight <= 0 || card.damage >= effectiveMight) {
      // Dead — move to graveyard (0 or negative might = auto-dead)
      actions.push({
        type: 'MOVE_CARD', playerId: card.ownerId, cardInstanceId: unitId,
        toZone: { playerId: card.ownerId, zone: Zone.GRAVEYARD },
      });

      // Deathknell: trigger on-death effects via structured abilities
      const hasDeathknell = def.keywords?.some((k: any) =>
        (typeof k === 'string' ? k : k.keyword) === 'DEATHKNELL');
      if (hasDeathknell && def.structuredAbilities) {
        for (const ability of def.structuredAbilities) {
          if (ability.trigger.kind !== 'ON_DEATH') continue;
          const drawEffect = ability.effects.find((e: any) => e.type === 'DRAW') as any;
          if (drawEffect) {
            const count = typeof drawEffect.count === 'number' ? drawEffect.count : 1;
            actions.push({ type: 'DRAW_CARD', playerId: card.ownerId, count });
          }
        }
      }

      if (card.ownerId === attackingPlayerId) attackersDead++;
      else defendersDead++;
    } else {
      // Alive — heal damage, clear temp effects
      actions.push({ type: 'SET_DAMAGE', playerId: card.ownerId, cardInstanceId: unitId, damage: 0 });
      if (card.mightModifier !== 0) {
        actions.push({ type: 'SET_MIGHT_MODIFIER', playerId: card.ownerId, cardInstanceId: unitId, modifier: 0 });
      }
      // Clear temp keywords
      for (const kw of card.keywords) {
        actions.push({ type: 'REMOVE_KEYWORD', playerId: card.ownerId, cardInstanceId: unitId, keyword: kw });
      }
      if (card.statusMarkers.includes('STUNNED')) {
        actions.push({ type: 'REMOVE_STATUS_MARKER', playerId: card.ownerId, cardInstanceId: unitId, marker: 'STUNNED' });
      }
      if (card.ownerId === attackingPlayerId) attackersAlive++;
      else defendersAlive++;
    }
  }

  // Conquest: if all defenders dead and attackers alive, attacker conquers
  if (defendersAlive === 0 && attackersAlive > 0) {
    actions.push({
      type: 'SET_BATTLEFIELD_CONTROL', playerId: attackingPlayerId,
      battlefieldId, controlledBy: attackingPlayerId,
    });
    // Score 1 point for conquering
    const attacker = boardState.players.find(p => p.id === attackingPlayerId);
    if (attacker) {
      actions.push({
        type: 'SET_SCORE', playerId: attackingPlayerId,
        targetPlayerId: attackingPlayerId, score: attacker.score + 1,
      });
    }
  }

  return actions;
}
