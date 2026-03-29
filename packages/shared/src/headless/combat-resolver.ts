/**
 * Pure combat resolution for the headless game loop.
 *
 * Resolves showdown damage assignment and post-combat cleanup without any UI.
 * Deterministic: Tank absorbs first, Backline last, Shield adds HP, Assault adds damage.
 */

import type { BoardState } from '../freeplay/boardState.js';
import type { BoardAction } from '../freeplay/boardAction.js';
import { Zone } from '@riftbound/engine';
import type { CardDefinition } from '@riftbound/engine';
import { getEffectiveMight, getBattlefieldMight } from '../freeplay/legalMoves.js';

/**
 * Sum keyword values (Assault, Shield stack per rules 733.2, 740.2).
 * E.g. keywords=['SHIELD', 'SHIELD 2'] → total Shield value = 1 + 2 = 3
 */
function sumKeywordValue(keywords: readonly string[], prefix: string): number {
  let total = 0;
  for (const kw of keywords) {
    if (kw === prefix) { total += 1; continue; }
    if (kw.startsWith(prefix + ' ')) {
      total += parseInt(kw.split(' ')[1] ?? '1', 10);
    }
  }
  return total;
}

/**
 * Resolve combat at a battlefield.
 * Returns a list of BoardActions to apply (SET_DAMAGE for each unit).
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

  // Calculate total damage for each side
  const attackerDamage = getBattlefieldMight(boardState, battlefieldId, attackingPlayerId, cardDefs, true);
  const defenderDamage = getBattlefieldMight(boardState, battlefieldId, defendingPlayerId, cardDefs, false);

  // Sort: TANK first (-1), normal (0), BACKLINE last (1)
  const sortByTank = (a: string, b: string) => {
    const cardA = boardState.cards[a];
    const cardB = boardState.cards[b];
    const kw = (c: typeof cardA) => c ? [...c.keywords, ...c.gearKeywords] : [];
    const aIsTank = kw(cardA).some(k => k === 'TANK');
    const bIsTank = kw(cardB).some(k => k === 'TANK');
    const aIsBackline = kw(cardA).some(k => k === 'BACKLINE');
    const bIsBackline = kw(cardB).some(k => k === 'BACKLINE');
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
      hp += sumKeywordValue([...card.keywords, ...card.gearKeywords], 'SHIELD');
    }
    return hp;
  };

  // Distribute attacker's damage across defenders (Tank first)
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

  // Distribute defender's damage across attackers (Tank first)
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
 * Post-combat cleanup: identify deaths, heal survivors, determine conquest/hold.
 * Returns actions to apply and metadata about the combat result.
 */
export function postCombatCleanup(
  boardState: BoardState,
  battlefieldId: string,
  attackingPlayerId: string,
  cardDefs: Map<string, CardDefinition>,
): { actions: BoardAction[]; conquered: boolean; deadUnitIds: string[]; survivorIds: string[] } {
  const actions: BoardAction[] = [];
  const bf = boardState.battlefields.find(b => b.id === battlefieldId);
  if (!bf) return { actions, conquered: false, deadUnitIds: [], survivorIds: [] };

  const defendingPlayerId = boardState.players.find(p => p.id !== attackingPlayerId)?.id;
  if (!defendingPlayerId) return { actions, conquered: false, deadUnitIds: [], survivorIds: [] };

  let attackersAlive = 0;
  let defendersAlive = 0;
  const deadUnitIds: string[] = [];
  const survivorIds: string[] = [];

  for (const unitId of bf.units) {
    const card = boardState.cards[unitId];
    if (!card) continue;
    const def = cardDefs.get(card.definitionId);
    if (!def || def.might === null) continue;

    let effectiveMight = getEffectiveMight(card, def, boardState);
    // Shield adds to defender HP
    if (card.ownerId === defendingPlayerId) {
      const shieldMatch = [...card.keywords, ...card.gearKeywords].find(k => k.startsWith('SHIELD'));
      if (shieldMatch) effectiveMight += parseInt(shieldMatch.split(' ')[1] ?? '1', 10);
    }

    if (effectiveMight <= 0 || card.damage >= effectiveMight) {
      // Dead — move to graveyard
      deadUnitIds.push(unitId);
      actions.push({
        type: 'MOVE_CARD', playerId: card.ownerId, cardInstanceId: unitId,
        toZone: { playerId: card.ownerId, zone: Zone.GRAVEYARD },
      });

      // Deathknell: auto-draw on death via structured abilities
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

      if (card.ownerId === attackingPlayerId) { /* attackersDead++ */ }
      else { /* defendersDead++ */ }
    } else {
      // Alive — heal and clear temp effects
      survivorIds.push(unitId);
      actions.push({ type: 'SET_DAMAGE', playerId: card.ownerId, cardInstanceId: unitId, damage: 0 });
      if (card.mightModifier !== 0) {
        actions.push({ type: 'SET_MIGHT_MODIFIER', playerId: card.ownerId, cardInstanceId: unitId, modifier: 0 });
      }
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

  // Rule 444.1.a.2: If defenders survive, recall surviving attackers to base
  if (defendersAlive > 0 && attackersAlive > 0) {
    for (const unitId of survivorIds) {
      const card = boardState.cards[unitId];
      if (card && card.ownerId === attackingPlayerId) {
        actions.push({
          type: 'MOVE_CARD', playerId: card.ownerId, cardInstanceId: unitId,
          toZone: { playerId: card.ownerId, zone: Zone.FIELD },
        });
      }
    }
  }

  // Conquest: all defenders dead, attackers alive → attacker takes control
  // Note: scoring is handled by the caller (HeadlessGame) per rules 447-448
  const conquered = defendersAlive === 0 && attackersAlive > 0;
  if (conquered) {
    actions.push({
      type: 'SET_BATTLEFIELD_CONTROL', playerId: attackingPlayerId,
      battlefieldId, controlledBy: attackingPlayerId,
    });
  }

  return { actions, conquered, deadUnitIds, survivorIds };
}
