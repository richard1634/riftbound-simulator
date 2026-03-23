import { useEffect, useRef } from 'react';
import type { BoardAction } from '@riftbound/shared';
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

  // Bot responds when it gets chain priority (opponent played a spell and passed priority)
  const chainPriorityPlayerId = useGameStore(s => s.chainPriorityPlayerId);
  useEffect(() => {
    if (!isSolo || soloMode !== 'bot' || !boardState) return;
    if (!chainPriorityPlayerId || chainPriorityPlayerId !== botPlayerId) return;
    if (!botRef.current) return;

    const timer = setTimeout(() => {
      const state = useGameStore.getState().boardState;
      if (!state) return;
      const bot = botRef.current;
      if (!bot) return;

      // Bot decides whether to respond to the chain
      // For now, get the chain cards from GameBoard — we pass empty and let bot check for counters
      const action = bot.chooseAction(state, [{ cardId: 'unknown', targets: [] }]);
      const dispatchBoardAction = useGameStore.getState().dispatchBoardAction;

      if (action && action.type === 'PLAY_SPELL') {
        const cardDefs = useGameStore.getState().cardDefs;
        executeBotAction(action, botPlayerId, state, dispatchBoardAction as (a: BoardAction) => void, cardDefs);
      }

      // Bot passes priority back (whether it played a reaction or not)
      // This is handled by the chain UI — we need to simulate clicking "Pass Priority"
      // The chain priority system uses consecutivePasses — bot needs to pass
      // Since we can't directly access GameBoard's local state, dispatch a custom approach:
      // Just set chainPriority back to the human player
      const humanIdx = state.players.findIndex(p => p.id !== botPlayerId);
      const humanId = state.players[humanIdx]?.id ?? '';
      useGameStore.setState({ chainPriorityPlayerId: humanId });
    }, 1500);

    return () => clearTimeout(timer);
  }, [isSolo, soloMode, chainPriorityPlayerId, botPlayerId]);

  // Bot responds to showdowns when defender
  useEffect(() => {
    if (!isSolo || soloMode !== 'bot' || !boardState) return;
    if (!boardState.showdown) return;

    const sd = boardState.showdown;
    // Bot is defender and it's DECLARED phase — bot should respond
    if (sd.defendingPlayerId === botPlayerId && sd.phase === 'DECLARED') {
      const timer = setTimeout(() => {
        const dispatchBoardAction = useGameStore.getState().dispatchBoardAction;
        // Bot passes on showdown response (basic behavior)
        dispatchBoardAction({ type: 'RESPOND_SHOWDOWN', playerId: botPlayerId, pass: true });
      }, 1500);
      return () => clearTimeout(timer);
    }

    // Bot is attacker and it's RESPONDING phase — bot should pass
    if (sd.attackingPlayerId === botPlayerId && sd.phase === 'RESPONDING') {
      const timer = setTimeout(() => {
        const dispatchBoardAction = useGameStore.getState().dispatchBoardAction;
        dispatchBoardAction({ type: 'RESPOND_SHOWDOWN', playerId: botPlayerId, pass: true });
      }, 1500);
      return () => clearTimeout(timer);
    }
  }, [isSolo, soloMode, boardState?.showdown?.phase, botPlayerId]);
}
