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

  // Calculate total might for each side
  const attackerMight = getBattlefieldMight(boardState, battlefieldId, attackingPlayerId, cardDefs, true);
  const defenderMight = getBattlefieldMight(boardState, battlefieldId, defendingPlayerId, cardDefs, false);

  // Apply damage to defenders from attackers
  // Sort defenders: Tank units must take damage first
  const sortedDefenders = [...defenderUnits].sort((a, b) => {
    const cardA = boardState.cards[a];
    const cardB = boardState.cards[b];
    const aIsTank = cardA && ([...cardA.keywords, ...cardA.gearKeywords].some(k => k === 'TANK'));
    const bIsTank = cardB && ([...cardB.keywords, ...cardB.gearKeywords].some(k => k === 'TANK'));
    if (aIsTank && !bIsTank) return -1;
    if (!aIsTank && bIsTank) return 1;
    return 0;
  });

  // Distribute attacker's damage across defenders (Tank first, then others)
  let remainingAttackDamage = attackerMight;
  for (const defId of sortedDefenders) {
    if (remainingAttackDamage <= 0) break;
    const card = boardState.cards[defId];
    if (!card) continue;
    const def = cardDefs.get(card.definitionId);
    if (!def) continue;

    let effectiveMight = getEffectiveMight(card, def);
    // Shield bonus for defenders
    const shieldMatch = [...card.keywords, ...card.gearKeywords].find(k => k.startsWith('SHIELD'));
    if (shieldMatch) effectiveMight += parseInt(shieldMatch.split(' ')[1] ?? '1', 10);

    // Apply enough damage to kill this unit, then move remaining to next
    const remainingHealth = Math.max(0, effectiveMight - card.damage);
    const damageToApply = Math.min(remainingAttackDamage, remainingHealth);
    if (damageToApply > 0) {
      actions.push({
        type: 'SET_DAMAGE', playerId: attackingPlayerId,
        cardInstanceId: defId, damage: card.damage + damageToApply,
      });
    }
    remainingAttackDamage -= damageToApply;
  }

  // Apply damage to attackers from defenders
  const sortedAttackers = [...attackerUnits].sort((a, b) => {
    const cardA = boardState.cards[a];
    const cardB = boardState.cards[b];
    const aIsTank = cardA && ([...cardA.keywords, ...cardA.gearKeywords].some(k => k === 'TANK'));
    const bIsTank = cardB && ([...cardB.keywords, ...cardB.gearKeywords].some(k => k === 'TANK'));
    if (aIsTank && !bIsTank) return -1;
    if (!aIsTank && bIsTank) return 1;
    return 0;
  });

  let remainingDefendDamage = defenderMight;
  for (const atkId of sortedAttackers) {
    if (remainingDefendDamage <= 0) break;
    const card = boardState.cards[atkId];
    if (!card) continue;
    const def = cardDefs.get(card.definitionId);
    if (!def) continue;

    let effectiveMight = getEffectiveMight(card, def);
    // Assault bonus for attackers
    const assaultMatch = [...card.keywords, ...card.gearKeywords].find(k => k.startsWith('ASSAULT'));
    if (assaultMatch) effectiveMight += parseInt(assaultMatch.split(' ')[1] ?? '1', 10);

    const remainingHealth = Math.max(0, effectiveMight - card.damage);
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

    let effectiveMight = getEffectiveMight(card, def);
    // Add shield for defenders
    if (card.ownerId === defendingPlayerId) {
      const shieldMatch = [...card.keywords, ...card.gearKeywords].find(k => k.startsWith('SHIELD'));
      if (shieldMatch) effectiveMight += parseInt(shieldMatch.split(' ')[1] ?? '1', 10);
    }
    // Add assault for attackers
    if (card.ownerId === attackingPlayerId) {
      const assaultMatch = [...card.keywords, ...card.gearKeywords].find(k => k.startsWith('ASSAULT'));
      if (assaultMatch) effectiveMight += parseInt(assaultMatch.split(' ')[1] ?? '1', 10);
    }

    if (effectiveMight <= 0 || card.damage >= effectiveMight) {
      // Dead — move to graveyard (0 or negative might = auto-dead)
      actions.push({
        type: 'MOVE_CARD', playerId: card.ownerId, cardInstanceId: unitId,
        toZone: { playerId: card.ownerId, zone: Zone.GRAVEYARD },
      });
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
