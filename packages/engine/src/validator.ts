import type { GameState } from './state.js';
import type { GameAction } from './action.js';
import type { CardDefinition } from './cards/types.js';
import { Phase, TimingState, CardStatus, CardType } from './types/enums.js';

/**
 * Enumerate all legal actions for a given player.
 * Critical for both UI (highlighting valid targets) and bot training (action space).
 */
export function getLegalActions(
  state: GameState,
  playerId: string,
  cardDefs: ReadonlyMap<string, CardDefinition>,
): GameAction[] {
  const actions: GameAction[] = [];

  if (state.phase === Phase.GAME_OVER) return actions;
  if (state.phase !== Phase.ACTION) return actions;

  const playerIndex = state.players.findIndex(p => p.id === playerId);
  if (playerIndex === -1) return actions;

  // Only the priority player can act
  if (playerIndex !== state.priorityPlayerIndex) return actions;

  const player = state.players[playerIndex]!;

  // Always can pass priority
  actions.push({ type: 'PASS_PRIORITY', playerId });

  // Always can end turn (if it's the active player)
  if (playerIndex === state.activePlayerIndex) {
    actions.push({ type: 'END_TURN', playerId });
  }

  // Always can concede
  actions.push({ type: 'CONCEDE', playerId });

  // In NEUTRAL_OPEN, the active player can take full actions
  if (state.timingState === TimingState.NEUTRAL_OPEN && playerIndex === state.activePlayerIndex) {
    // Exhaust runes for energy
    for (const runeId of player.runePool) {
      const card = state.cards[runeId];
      if (card && card.status === CardStatus.READY) {
        actions.push({ type: 'EXHAUST_RUNE', playerId, runeInstanceId: runeId });
      }
    }

    // Recycle runes for power
    for (const runeId of player.runePool) {
      const card = state.cards[runeId];
      if (card) {
        actions.push({ type: 'RECYCLE_RUNE', playerId, runeInstanceId: runeId });
      }
    }

    // Play cards from hand (if affordable)
    for (const cardId of player.hand) {
      const card = state.cards[cardId];
      if (!card) continue;

      const def = cardDefs.get(card.definitionId);
      if (!def) continue;

      // Check if player can afford it
      if (player.resources.energy >= def.energyCost) {
        let totalPower = 0;
        for (const domain of player.domains) {
          totalPower += player.resources.power[domain] ?? 0;
        }

        if (totalPower >= def.powerCost) {
          if (def.cardType === CardType.UNIT) {
            // Units can be played to base (no battlefield specified)
            actions.push({
              type: 'PLAY_CARD',
              playerId,
              cardInstanceId: cardId,
              targets: [],
              battlefieldId: null,
            });
          } else {
            actions.push({
              type: 'PLAY_CARD',
              playerId,
              cardInstanceId: cardId,
              targets: [],
              battlefieldId: null,
            });
          }
        }
      }
    }

    // Move units
    for (const unitId of player.field) {
      const card = state.cards[unitId];
      if (!card || card.status !== CardStatus.READY) continue;

      // Can move to any battlefield
      for (const bf of state.battlefields) {
        if (card.battlefieldId !== bf.id) {
          actions.push({
            type: 'MOVE_UNIT',
            playerId,
            unitInstanceId: unitId,
            toBattlefieldId: bf.id,
          });
        }
      }

      // Can return to base
      if (card.battlefieldId !== null) {
        actions.push({
          type: 'MOVE_UNIT',
          playerId,
          unitInstanceId: unitId,
          toBattlefieldId: null,
        });
      }
    }

    // Declare combat at contested battlefields
    for (const bf of state.battlefields) {
      const playerUnits = bf.units.filter(id => {
        const c = state.cards[id];
        return c && c.ownerId === playerId;
      });
      const opponentUnits = bf.units.filter(id => {
        const c = state.cards[id];
        return c && c.ownerId !== playerId;
      });

      if (playerUnits.length > 0 && opponentUnits.length > 0) {
        actions.push({
          type: 'DECLARE_COMBAT',
          playerId,
          battlefieldId: bf.id,
        });
      }
    }
  }

  return actions;
}
