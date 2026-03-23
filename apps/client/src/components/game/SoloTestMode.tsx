import { useEffect, useRef } from 'react';
import { useGameStore } from '../../state/gameStore.js';
import { SmartBot, executeBotAction } from './SmartBot.js';

/**
 * Hook that runs the smart bot when it's the bot's turn.
 * Only active when soloMode === 'bot'.
 */
export function useSoloTestMode() {
  const { boardState, roomCode } = useGameStore();
  const isSolo = roomCode === 'SOLO';
  const soloMode = useGameStore(s => s.soloMode);
  const botPlayerId = boardState?.players[1]?.id ?? '';
  const botRef = useRef<SmartBot | null>(null);

  // Initialize bot
  useEffect(() => {
    if (!isSolo || soloMode !== 'bot') return;
    const cardDefs = useGameStore.getState().cardDefs;
    botRef.current = new SmartBot(botPlayerId, cardDefs);
  }, [isSolo, soloMode, botPlayerId]);

  // Auto-pick battlefield for bot
  useEffect(() => {
    if (!isSolo || !boardState || soloMode !== 'bot') return;
    if (boardState.phase !== 'BATTLEFIELD_SELECT') return;
    if (boardState.battlefieldsChosen[1]) return;

    const cardDefs = useGameStore.getState().cardDefs;
    const battlefields = [...cardDefs.values()].filter(c => c.cardType === 'BATTLEFIELD');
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
  }, [isSolo, boardState?.phase, boardState?.battlefieldsChosen[1], botPlayerId, soloMode]);

  // Auto-mulligan for bot
  useEffect(() => {
    if (!isSolo || !boardState || soloMode !== 'bot') return;
    if (boardState.phase !== 'MULLIGAN') return;
    if (boardState.mulligansComplete[1]) return;

    const timer = setTimeout(() => {
      useGameStore.getState().dispatchBoardAction({
        type: 'MULLIGAN', playerId: botPlayerId, cardInstanceIds: [],
      });
    }, 1000);
    return () => clearTimeout(timer);
  }, [isSolo, boardState?.phase, boardState?.mulligansComplete[1], botPlayerId, soloMode]);

  // Bot plays its turn
  useEffect(() => {
    if (!isSolo || !boardState || soloMode !== 'bot') return;
    if (!boardState.gameStarted) return;
    if (!botRef.current) return;

    const botIdx = boardState.players.findIndex(p => p.id === botPlayerId);
    const isMyTurn = boardState.activePlayerIndex === botIdx;

    if (!isMyTurn) return;

    const interval = setInterval(() => {
      const state = useGameStore.getState().boardState;
      if (!state) return;

      const bot = botRef.current;
      if (!bot) return;

      const currentBotIdx = state.players.findIndex(p => p.id === botPlayerId);
      if (state.activePlayerIndex !== currentBotIdx) {
        clearInterval(interval);
        return;
      }

      const chainCards: any[] = []; // Bot doesn't track chain cards — uses empty for normal turns
      const action = bot.chooseAction(state, chainCards);

      if (!action) {
        // No action — pass turn
        const dispatchBoardAction = useGameStore.getState().dispatchBoardAction;
        dispatchBoardAction({ type: 'PASS_TURN', playerId: botPlayerId });
        clearInterval(interval);
        return;
      }

      if (action.type === 'PASS_TURN') {
        const dispatchBoardAction = useGameStore.getState().dispatchBoardAction;
        // End turn triggers auto-channel for next player (handled by GameBoard)
        dispatchBoardAction({ type: 'PASS_TURN', playerId: botPlayerId });
        clearInterval(interval);
        bot.resetTurn();
        return;
      }

      const cardDefs = useGameStore.getState().cardDefs;
      const dispatchBoardAction = useGameStore.getState().dispatchBoardAction;
      executeBotAction(action, botPlayerId, state, dispatchBoardAction, cardDefs);

    }, 2000); // 2 second delay between bot actions

    return () => clearInterval(interval);
  }, [isSolo, boardState?.activePlayerIndex, boardState?.gameStarted, botPlayerId, soloMode]);

  // Manual mode — no bot needed
  // Bot also handles showdown responses (when chain is active, not implemented yet in this hook)
}
