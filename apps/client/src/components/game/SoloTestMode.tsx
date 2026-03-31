import { useEffect, useMemo, useRef } from 'react';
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

  // Initialize bot early (useMemo) so it's available for battlefield/mulligan decisions
  const botRef = useRef<SmartBot | null>(null);
  const cardDefs = useGameStore(s => s.cardDefs);
  useMemo(() => {
    if (!isSolo || soloMode !== 'bot' || !botPlayerId) return;
    botRef.current = new SmartBot(botPlayerId, cardDefs);
  }, [isSolo, soloMode, botPlayerId, cardDefs]);

  // Auto-pick battlefield for bot (strategic selection)
  useEffect(() => {
    if (!isSolo || !boardState || soloMode !== 'bot') return;
    if (boardState.phase !== 'BATTLEFIELD_SELECT') return;
    if (boardState.battlefieldsChosen[1]) return;

    const bot = botRef.current;
    const botPlayer = boardState.players[1];
    const botOptions = botPlayer?.battlefieldOptions ?? [];

    const timer = setTimeout(() => {
      let pick: string | null = null;

      if (bot) {
        pick = bot.chooseBattlefield(boardState, [...botOptions]);
      }

      // Fallback: random pick
      if (!pick) {
        const available = botOptions
          .map(id => cardDefs.get(id))
          .filter((c): c is NonNullable<typeof c> => !!c)
          .filter(bf => !boardState.battlefields.some(b => b.definitionId === bf.id));
        const random = available[Math.floor(Math.random() * available.length)];
        pick = random?.id ?? null;
      }

      if (pick) {
        useGameStore.getState().dispatchBoardAction({
          type: 'CHOOSE_BATTLEFIELD', playerId: botPlayerId, battlefieldDefinitionId: pick,
        });
      }
    }, 800);
    return () => clearTimeout(timer);
  }, [isSolo, boardState?.phase, boardState?.battlefieldsChosen[1], botPlayerId, soloMode]);

  // Auto-mulligan for bot (smart card evaluation)
  useEffect(() => {
    if (!isSolo || !boardState || soloMode !== 'bot') return;
    if (boardState.phase !== 'MULLIGAN') return;
    if (boardState.mulligansComplete[1]) return;

    const timer = setTimeout(() => {
      const bot = botRef.current;
      let mulliganCards: string[] = [];

      if (bot) {
        const currentState = useGameStore.getState().boardState;
        if (currentState) {
          mulliganCards = bot.chooseMulliganCards(currentState);
        }
      }

      useGameStore.getState().dispatchBoardAction({
        type: 'MULLIGAN', playerId: botPlayerId, cardInstanceIds: mulliganCards,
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

      // Don't take turn actions during a showdown, retreat, or active chain priority
      if (state.showdown || state.retreat) return;
      const chainPrio = useGameStore.getState().chainPriorityPlayerId;
      if (chainPrio) return; // Chain is active — wait for it to resolve
      // Also wait if bot just played a spell (GameBoard hasn't processed it yet)
      if (useGameStore.getState().botSpellPlayed) return;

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
        dispatchBoardAction({ type: 'PASS_TURN', playerId: botPlayerId });
        clearInterval(interval);
        bot.resetTurn();
        return;
      }

      const defs = useGameStore.getState().cardDefs;
      const dispatchBoardAction = useGameStore.getState().dispatchBoardAction;
      executeBotAction(action, botPlayerId, state, dispatchBoardAction, defs);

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
      const action = bot.chooseAction(state, [{ cardId: 'unknown', targets: [] }]);
      const dispatchBoardAction = useGameStore.getState().dispatchBoardAction;

      if (action && action.type === 'PLAY_SPELL') {
        const defs = useGameStore.getState().cardDefs;
        executeBotAction(action, botPlayerId, state, dispatchBoardAction as (a: BoardAction) => void, defs);
      }

      // Signal GameBoard to process a chain pass (bot can't access local chain state directly)
      useGameStore.setState(s => ({ botChainPassCounter: s.botChainPassCounter + 1 }));
    }, 1500);

    return () => clearTimeout(timer);
  }, [isSolo, soloMode, chainPriorityPlayerId, botPlayerId]);

  // Bot responds to showdowns — plays reaction spells or passes
  useEffect(() => {
    if (!isSolo || soloMode !== 'bot' || !boardState) return;
    if (!boardState.showdown) return;
    if (boardState.showdown.phase === 'RESOLVING') return;

    // Check if bot has priority
    const botIdx = boardState.players.findIndex(p => p.id === botPlayerId);
    if (boardState.priorityPlayerIndex !== botIdx) return;

    const timer = setTimeout(() => {
      const currentState = useGameStore.getState().boardState;
      if (!currentState?.showdown || currentState.showdown.phase === 'RESOLVING') return;
      const bot = botRef.current;
      const dispatchBoardAction = useGameStore.getState().dispatchBoardAction;

      if (bot) {
        const reaction = bot.chooseShowdownReaction(currentState);
        if (reaction.type === 'PLAY_SPELL') {
          const defs = useGameStore.getState().cardDefs;
          executeBotAction(reaction, botPlayerId, currentState, dispatchBoardAction, defs);
          return; // Don't pass — we played a spell (priority will shift back)
        }
      }

      // Pass priority
      dispatchBoardAction({
        type: 'RESPOND_SHOWDOWN',
        playerId: botPlayerId,
        pass: true,
      });
    }, 1500);
    return () => clearTimeout(timer);
  }, [isSolo, soloMode, boardState?.showdown?.phase, boardState?.showdown?.consecutivePasses, boardState?.priorityPlayerIndex, botPlayerId]);

  // Bot responds to retreats — plays reaction spells or passes
  useEffect(() => {
    if (!isSolo || soloMode !== 'bot' || !boardState) return;
    if (!boardState.retreat) return;
    if (boardState.retreat.phase === 'RESOLVING') return;

    // Check if bot has priority
    const botIdx = boardState.players.findIndex(p => p.id === botPlayerId);
    if (boardState.priorityPlayerIndex !== botIdx) return;

    const timer = setTimeout(() => {
      const currentState = useGameStore.getState().boardState;
      if (!currentState?.retreat || currentState.retreat.phase === 'RESOLVING') return;
      const bot = botRef.current;
      const dispatchBoardAction = useGameStore.getState().dispatchBoardAction;

      if (bot) {
        const reaction = bot.chooseRetreatReaction(currentState);
        if (reaction.type === 'PLAY_SPELL') {
          const defs = useGameStore.getState().cardDefs;
          executeBotAction(reaction, botPlayerId, currentState, dispatchBoardAction, defs);
          return;
        }
      }

      // Pass priority
      dispatchBoardAction({
        type: 'RESPOND_RETREAT',
        playerId: botPlayerId,
        pass: true,
      });
    }, 1500);
    return () => clearTimeout(timer);
  }, [isSolo, soloMode, boardState?.retreat?.phase, boardState?.retreat?.consecutivePasses, boardState?.priorityPlayerIndex, botPlayerId]);
}
