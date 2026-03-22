import { useEffect } from 'react';
import { Zone } from '@riftbound/engine';
import type { BoardState, BoardAction } from '@riftbound/shared';
import { useGameStore } from '../../state/gameStore.js';

/**
 * Bot that plays on its turn, respecting the phase system.
 */
function useBotPlayer(boardState: BoardState | null, botPlayerId: string) {
  const dispatchBoardAction = useGameStore(s => s.dispatchBoardAction);

  useEffect(() => {
    if (!boardState) return;

    const interval = setInterval(() => {
      const state = useGameStore.getState().boardState;
      if (!state || !state.gameStarted) return;

      const botIdx = state.players.findIndex(p => p.id === botPlayerId);
      if (botIdx === -1) return;

      const isMyTurn = state.activePlayerIndex === botIdx;
      const hasPriority = state.priorityPlayerIndex === botIdx;

      // Handle showdown responses
      if (state.showdown && hasPriority && state.showdown.defendingPlayerId === botPlayerId) {
        dispatchBoardAction({ type: 'RESPOND_SHOWDOWN', playerId: botPlayerId, pass: true });
        return;
      }
      if (state.showdown && state.showdown.phase === 'RESOLVING') {
        dispatchBoardAction({ type: 'RESOLVE_SHOWDOWN', playerId: botPlayerId });
        return;
      }

      if (!isMyTurn) return;

      const bot = state.players[botIdx]!;
      const action = pickBotAction(state, bot, botPlayerId);
      if (action) {
        dispatchBoardAction(action);
      } else {
        dispatchBoardAction({ type: 'PASS_TURN', playerId: botPlayerId });
      }
    }, 1500);

    return () => clearInterval(interval);
  }, [boardState?.id, botPlayerId, dispatchBoardAction]);
}

let botActionCount = 0;

function pickBotAction(state: BoardState, bot: typeof state.players[0], botPlayerId: string): BoardAction | null {
  botActionCount++;

  if (botActionCount > 3) {
    botActionCount = 0;
    return null; // will pass turn
  }

  // Play a card from hand to field
  if (bot.hand.length > 4) {
    const cardId = bot.hand[Math.floor(Math.random() * bot.hand.length)]!;
    return {
      type: 'MOVE_CARD', playerId: botPlayerId, cardInstanceId: cardId,
      toZone: { playerId: botPlayerId, zone: Zone.FIELD },
    };
  }

  // Move a unit to a battlefield
  const unitsAtBase = bot.field.filter(id => !state.cards[id]?.battlefieldId);
  if (unitsAtBase.length > 0 && state.battlefields.length > 0) {
    const unitId = unitsAtBase[Math.floor(Math.random() * unitsAtBase.length)]!;
    const bf = state.battlefields[Math.floor(Math.random() * state.battlefields.length)]!;
    return {
      type: 'MOVE_CARD', playerId: botPlayerId, cardInstanceId: unitId,
      toZone: { playerId: botPlayerId, zone: Zone.FIELD, battlefieldId: bf.id },
    };
  }

  return null;
}

export function useSoloTestMode() {
  const { boardState, roomCode } = useGameStore();
  const isSolo = roomCode === 'SOLO';
  const botPlayerId = boardState?.players[1]?.id ?? '';

  // Auto-pick battlefield for bot
  useEffect(() => {
    if (!isSolo || !boardState) return;
    if (boardState.phase !== 'BATTLEFIELD_SELECT') return;
    if (boardState.battlefieldsChosen[1]) return;

    const cardDefs = useGameStore.getState().cardDefs;
    const battlefields = [...cardDefs.values()].filter(c => c.cardType === 'BATTLEFIELD');
    // Pick one that's not already on the board
    const available = battlefields.filter(bf => !boardState.battlefields.some(b => b.definitionId === bf.id));
    const pick = available[Math.floor(Math.random() * available.length)];

    if (pick) {
      const timer = setTimeout(() => {
        useGameStore.getState().dispatchBoardAction({
          type: 'CHOOSE_BATTLEFIELD', playerId: botPlayerId, battlefieldDefinitionId: pick.id,
        });
      }, 800);
      return () => clearTimeout(timer);
    }
  }, [isSolo, boardState?.phase, boardState?.battlefieldsChosen[1], botPlayerId]);

  // Auto-mulligan for bot
  useEffect(() => {
    if (!isSolo || !boardState) return;
    if (boardState.phase !== 'MULLIGAN') return;
    if (boardState.mulligansComplete[1]) return;

    const timer = setTimeout(() => {
      useGameStore.getState().dispatchBoardAction({
        type: 'MULLIGAN', playerId: botPlayerId, cardInstanceIds: [],
      });
    }, 1000);
    return () => clearTimeout(timer);
  }, [isSolo, boardState?.phase, boardState?.mulligansComplete[1], botPlayerId]);

  useBotPlayer(isSolo ? boardState : null, botPlayerId);
}
