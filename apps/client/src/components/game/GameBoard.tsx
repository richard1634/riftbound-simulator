import React, { useCallback } from 'react';
import { DndContext, DragOverlay, type DragEndEvent, type DragStartEvent, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { Zone } from '@riftbound/engine';
import { useGameStore } from '../../state/gameStore.js';
import { PlayerArea } from './zones/PlayerArea.js';
import { DropZone } from './zones/DropZone.js';
import { DraggableCard } from './zones/DraggableCard.js';
import { Card } from './cards/Card.js';
import { CardPreview } from './cards/CardPreview.js';
import { CardContextMenu } from './cards/CardContextMenu.js';
import { useSoloTestMode } from './SoloTestMode.js';
import { parseInnateKeywords } from '../../data/spellParser.js';
import { postCombatCleanup } from '../../data/combat.js';
import { getEffectiveMight, getBattlefieldMight, getCostReduction } from '../../data/legalMoves.js';
import { resolveCardEffects, hasStructuredAbilities } from '../../data/effectBridge.js';

/** Check if a card definition has a given keyword — uses structured data first. */
function defHasKeyword(def: any, kw: string): boolean {
  // Check keywords array
  if (def.keywords?.some((k: any) => (typeof k === 'string' ? k === kw : k.keyword === kw))) return true;
  // Check structured abilities for GRANT_KEYWORD effects
  if (def.structuredAbilities?.some((a: any) =>
    a.effects?.some((e: any) => e.type === 'GRANT_KEYWORD' && e.keyword === kw)
  )) return true;
  // Special: ADD keyword = ACTIVATED ability with READY_RUNE effect
  if (kw === 'ADD') {
    return def.structuredAbilities?.some((a: any) =>
      a.trigger?.kind === 'ACTIVATED' &&
      a.effects?.some((e: any) => e.type === 'READY_RUNE')
    ) || false;
  }
  return false;
}

/** Get keyword value from card definition (e.g., Hunt 2 → 2). */
function defKeywordValue(def: any, kw: string): number | null {
  const found = def.keywords?.find((k: any) => (typeof k === 'string' ? k === kw : k.keyword === kw));
  if (!found || typeof found === 'string') return null;
  return found.value ?? null;
}

/** Extract gear-style keyword strings from def.keywords (e.g., 'TANK', 'SHIELD 2'). */
function extractGearKeywords(def: any): string[] {
  if (!def.keywords) return [];
  const result: string[] = [];
  for (const kw of def.keywords) {
    const keyword = typeof kw === 'string' ? kw : kw.keyword;
    const value = typeof kw === 'string' ? null : kw.value;
    if (['TANK', 'DEFLECT', 'GANKING', 'ACCELERATE', 'BACKLINE'].includes(keyword)) {
      result.push(keyword);
    } else if (keyword === 'SHIELD') {
      result.push(value != null ? `SHIELD ${value}` : 'SHIELD');
    } else if (keyword === 'ASSAULT') {
      result.push(value != null ? `ASSAULT ${value}` : 'ASSAULT');
    }
  }
  return result;
}

/** Get spell speed from structured data (keywords or spellSpeed field). */
function getDefSpellSpeed(def: any): 'REACTION' | 'ACTION' | 'REGULAR' {
  if (def.spellSpeed === 'REACTION' || defHasKeyword(def, 'REACTION')) return 'REACTION';
  if (def.spellSpeed === 'ACTION' || defHasKeyword(def, 'ACTION')) return 'ACTION';
  return 'REGULAR';
}

/** Check if a card def has a "play from zone" ability (Nocturne-style reveal-and-play). */
function isNocturneStyle(def: any): boolean {
  // Check structuredAbilities for PLAY_FROM_ZONE or PlayFromHandEffect with deck source
  if (def.structuredAbilities?.some((a: any) =>
    a.effects.some((e: any) => e.type === 'PLAY_FROM_ZONE' && e.fromZone !== 'GRAVEYARD')
  )) return true;
  // Fallback: check card text for the known pattern
  return /look at or reveal me.*you may.*play me/i.test(def.text ?? '');
}

function parseDropZoneId(id: string): { playerId: string; zone: Zone; battlefieldId?: string } | null {
  if (id.startsWith('bf-')) {
    const parts = id.split('-');
    return { playerId: parts[2]!, zone: Zone.FIELD, battlefieldId: `bf_${parts[1]}` };
  }
  const dash = id.indexOf('-');
  if (dash === -1) return null;
  const playerId = id.slice(0, dash);
  const zoneName = id.slice(dash + 1);
  const zoneMap: Record<string, Zone> = {
    hand: Zone.HAND, field: Zone.FIELD, base: Zone.BASE,
    graveyard: Zone.GRAVEYARD, deck: Zone.DECK,
    runePool: Zone.RUNE_POOL, runeDeck: Zone.RUNE_DECK,
  };
  const zone = zoneMap[zoneName];
  if (!zone) return null;
  return { playerId, zone };
}

// Helper to get a card's display name
function cardName(cardId: string): string {
  const state = useGameStore.getState().boardState;
  const card = state?.cards[cardId];
  if (!card) return cardId;
  const def = useGameStore.getState().cardDefs.get(card.definitionId);
  return def?.name ?? cardId;
}

// Helper to get a player's name by id
function playerName(playerId: string): string {
  const state = useGameStore.getState().boardState;
  return state?.players.find(p => p.id === playerId)?.name ?? playerId;
}

export function GameBoard() {
  const { boardState, dispatchBoardAction, playerIndex, undo, getCardDef, devMode, toggleDevMode } = useGameStore();

  /** Returns true if the given playerId belongs to the bot in solo bot mode. */
  const isBotId = (playerId: string): boolean => {
    return useGameStore.getState().soloMode === 'bot' &&
      useGameStore.getState().roomCode === 'SOLO' &&
      playerId === boardState?.players[1]?.id;
  };

  const [activeDragId, setActiveDragId] = React.useState<string | null>(null);
  const [mulliganSelection, setMulliganSelection] = React.useState<Set<string>>(new Set());

  // Client-side game log for spell/chain/combat events
  const [clientLog, setClientLog] = React.useState<string[]>([]);
  const gameLog = React.useCallback((msg: string) => {
    setClientLog(prev => [...prev.slice(-50), msg]);
  }, []);

  // Spell chain + targeting state
  const [chainCards, setChainCards] = React.useState<{
    cardId: string;
    targets: string[]; // card instance IDs this spell targets
    pendingTargets: number; // how many more targets needed
    ownerId: string;
  }[]>([]);
  const [targetingSpell, setTargetingSpell] = React.useState<string | null>(null);
  // Pending card play that needs rune recycling for power cost
  const [pendingPowerPlay, setPendingPowerPlay] = React.useState<{
    cardId: string; target: any; powerNeeded: number; powerDomain: string; cardOwnerId: string; selectedRuneIds: string[];
  } | null>(null);
  const [targetArrow, setTargetArrow] = React.useState<{ fromId: string; toId: string } | null>(null);

  // Sync chain targets to store so Card component can show highlights
  React.useEffect(() => {
    const allTargets = chainCards.flatMap(c => c.targets);
    useGameStore.setState({ chainTargetedCards: allTargets });
  }, [chainCards]);
  const [chainPriority, setChainPriorityRaw] = React.useState<number>(0);
  const [consecutivePasses, setConsecutivePasses] = React.useState(0);

  // Queued showdown to declare after prompts close
  const [queuedShowdown, setQueuedShowdown] = React.useState<{
    battlefieldId: string; attackerId: string; cardId: string;
  } | null>(null);

  // Pending discard prompt (for move triggers, ETB effects that require discarding)
  const [pendingDiscard, setPendingDiscard] = React.useState<{
    playerId: string;
    count: number;
    selected: string[];
    onComplete: () => void;
    sourceName?: string; // which card triggered this discard
  } | null>(null);

  // Repeat prompt state — shown after a [Repeat] spell resolves
  const [repeatPrompt, setRepeatPrompt] = React.useState<{
    spellDefId: string;
    spellName: string;
    ownerId: string;
    energyCost: number;
    powerCost: number;
    targets: string[];
    triggerKind: string;
    discountSources: string[];
  } | null>(null);

  // Deck peek & graveyard viewer state
  const [deckPeek, setDeckPeek] = React.useState<{
    playerId: string;
    revealed: string[];   // card instance IDs revealed so far
    maxPeek: number;      // max cards to peek (1 for Vision, 3 for Stacked Deck, etc)
    mode: 'browse' | 'vision' | 'pick1'; // browse = free draw/recycle, vision = may recycle top, pick1 = pick 1 draw rest recycle
    sourceName?: string;  // which card triggered this peek
  } | null>(null);
  const [graveyardView, setGraveyardView] = React.useState<{
    playerId: string;
    filter?: string; // optional cardType filter like 'SPELL', 'GEAR'
    maxEnergyCost?: number; // optional max energy cost filter
    selectMode?: 'return-to-hand' | 'play-from-trash' | 'recycle'; // clicking returns to hand, plays, or recycles
    recycleAfterPlay?: boolean; // if true, recycle the card after playing it
    sourceName?: string; // which card triggered this graveyard selection
    selectCount?: number; // how many cards to select (default 1)
    onSelectComplete?: () => void; // callback after all selections made
  } | null>(null);

  // Rune payment picker — for Nocturne-style "play from deck for 1 power" effects
  const [pendingRunePayment, setPendingRunePayment] = React.useState<{
    cardId: string;        // the card to play after payment
    cardName: string;
    playerId: string;
    readyRunes: { runeId: string; name: string; domain: string }[];
  } | null>(null);

  // Combat damage assignment state
  const [damageAssignment, setDamageAssignment] = React.useState<{
    battlefieldId: string;
    attackingPlayerId: string;
    phase: 'attacker' | 'defender'; // who is assigning damage
    assigningPlayerId: string; // the player currently assigning
    totalDamage: number;
    targets: { unitId: string; name: string; hp: number; assigned: number }[];
    onComplete: (assignments: Record<string, number>) => void;
  } | null>(null);

  // Hand disruption overlay — opponent reveals hand, player picks a card
  const [handDisruption, setHandDisruption] = React.useState<{
    sourcePlayerId: string;
    targetPlayerId: string;
    count: number;
    selected: string[];
    mode: 'DISCARD' | 'RECYCLE';
  } | null>(null);

  // Save-ally registrations — cards that can prevent friendly units from dying
  const saveAllyRef = React.useRef<{ playerId: string; sourceCardId: string; mode: 'SACRIFICE' | 'KEEP'; description: string }[]>([]);

  // Board flags: temporary state flags set by card effects (e.g., "opponents can't play cards this turn")
  const boardFlagsRef = React.useRef<Record<string, { playerId: string; duration: string; setOnTurn: number; amount?: number }>>({});
  // Extra turn: if set, this player gets an extra turn after the current one
  const extraTurnRef = React.useRef<string | null>(null);
  // Turn counter for tracking board flag durations
  const turnCountRef = React.useRef(0);

  // Sync chain priority to store so DraggableCard can read it
  const setChainPriority = (idx: number) => {
    setChainPriorityRaw(idx);
    const playerId = boardState?.players[idx]?.id ?? null;
    useGameStore.setState({ chainPriorityPlayerId: playerId });
  };

  useSoloTestMode();

  // React to pendingGraveyardPick from store (set by Card.tsx equip handler)
  const pendingGraveyardPick = useGameStore(s => s.pendingGraveyardPick);
  React.useEffect(() => {
    if (!pendingGraveyardPick) return;
    setGraveyardView({
      playerId: pendingGraveyardPick.playerId,
      selectMode: pendingGraveyardPick.selectMode as any,
      selectCount: pendingGraveyardPick.selectCount,
      sourceName: pendingGraveyardPick.sourceName,
      filter: pendingGraveyardPick.filter,
    });
    useGameStore.setState({ pendingGraveyardPick: null });
  }, [pendingGraveyardPick]);

  // ── Queued showdown: fires after prompts close ──
  React.useEffect(() => {
    if (!queuedShowdown || !boardState) return;
    // Wait for prompts to close
    if (pendingDiscard || deckPeek) return;
    if (boardState.showdown) { setQueuedShowdown(null); return; }

    const { battlefieldId, attackerId, cardId: sdCardId } = queuedShowdown;
    setQueuedShowdown(null);

    gameLog(`⚔️ Showdown declared at ${battlefieldId} by ${playerName(attackerId)} (${cardName(sdCardId)} entered)`);
    dispatchBoardAction({ type: 'DECLARE_SHOWDOWN', playerId: attackerId, battlefieldId });

    // Fire attack/defend triggers
    const sdState = useGameStore.getState().boardState;
    if (sdState) {
      const sdBf = sdState.battlefields.find(b => b.id === battlefieldId);
      if (sdBf) {
        const defenderId = sdState.players.find(p => p.id !== attackerId)?.id;
        for (const uid of sdBf.units) {
          const uc = sdState.cards[uid];
          if (!uc) continue;
          if (uc.ownerId === attackerId) fireTrigger('ON_ATTACK', uid, uc.ownerId);
          else if (defenderId && uc.ownerId === defenderId) fireTrigger('ON_DEFEND', uid, uc.ownerId);
          fireTrigger('ON_ATTACK_OR_DEFEND', uid, uc.ownerId);
        }
      }
    }
  }, [queuedShowdown, pendingDiscard, deckPeek, boardState?.showdown]);

  // ── Shared helper: correctly dispatch resolveCardEffects results ──
  // Handles pendingDiscard (defers actions), pendingPredict/Vision (opens deck peek),
  // and needsTargets (enters targeting mode). Used by fireTrigger, ETB, and CAST paths.
  const handleEffectResult = (result: ReturnType<typeof resolveCardEffects>, sourceOwnerId: string, sourceCardId: string, logPrefix?: string) => {
    // Board flag: PREVENT_SPELL_DAMAGE — filter out all SET_DAMAGE actions from spells/abilities
    if (boardFlagsRef.current['PREVENT_SPELL_DAMAGE']) {
      const before = result.actions.length;
      result.actions = result.actions.filter(a => a.type !== 'SET_DAMAGE');
      if (result.actions.length < before) {
        gameLog(`  ⛔ Spell/ability damage prevented (Unyielding Spirit)`);
      }
    }

    // BONUS_DAMAGE_ZONE: increase damage to units at battlefields with bonus damage
    if (boardState) {
      const cdefs = useGameStore.getState().cardDefs;
      const bonusZones = new Map<string, number>();
      for (const bf of boardState.battlefields) {
        const bfDef = cdefs.get(bf.definitionId);
        if (!bfDef) continue;
        for (const a of (bfDef as any).structuredAbilities ?? []) {
          for (const e of a.effects ?? []) {
            if (e.type === 'BONUS_DAMAGE_ZONE') {
              bonusZones.set(bf.id, (bonusZones.get(bf.id) ?? 0) + (e.amount ?? 1));
            }
          }
        }
      }
      if (bonusZones.size > 0) {
        result.actions = result.actions.map(a => {
          if (a.type !== 'SET_DAMAGE') return a;
          const targetCard = boardState.cards[(a as any).cardInstanceId];
          if (!targetCard?.battlefieldId) return a;
          const bonus = bonusZones.get(targetCard.battlefieldId);
          if (!bonus) return a;
          return { ...a, damage: (a as any).damage + bonus };
        });
      }
    }

    if (result.pendingDiscard && !pendingDiscard) {
      const deferredActions = result.actions;
      // Auto-resolve for bot: discard lowest-cost cards from hand
      const isBotDiscard = isBotId(result.pendingDiscard.playerId);
      if (isBotDiscard) {
        const discardPlayer = useGameStore.getState().boardState?.players.find(p => p.id === result.pendingDiscard!.playerId);
        if (discardPlayer) {
          const cdefs = useGameStore.getState().cardDefs;
          const handScored = discardPlayer.hand.map(id => {
            const c = useGameStore.getState().boardState?.cards[id];
            const d = c ? cdefs.get(c.definitionId) : null;
            return { id, cost: d?.energyCost ?? 0 };
          }).sort((a, b) => a.cost - b.cost); // lowest cost first (discard cheapest)
          const toDiscard = handScored.slice(0, result.pendingDiscard.count);
          for (const card of toDiscard) {
            dispatchBoardAction({ type: 'MOVE_CARD', playerId: result.pendingDiscard.playerId,
              cardInstanceId: card.id, toZone: { playerId: result.pendingDiscard.playerId, zone: Zone.GRAVEYARD } });
          }
          gameLog(`🤖 Bot discards ${toDiscard.length} card(s)`);
          for (const action of deferredActions) dispatchBoardAction(action);
        }
      } else {
        // Discard needed — defer ALL other actions until discard completes
        const srcDef = useGameStore.getState().cardDefs.get(boardState?.cards[sourceCardId]?.definitionId ?? '');
        const capturedActions = [...deferredActions]; // defensive copy
        setPendingDiscard({
          playerId: result.pendingDiscard.playerId,
          count: result.pendingDiscard.count,
          selected: [],
          sourceName: srcDef?.name ?? cardName(sourceCardId),
          onComplete: () => {
            console.log('[DEFERRED] Dispatching', capturedActions.length, 'deferred actions after discard');
            for (const action of capturedActions) {
              console.log('[DEFERRED] action:', action.type, action);
              dispatchBoardAction(action);
            }
          },
        });
      }
    } else if (!result.pendingDiscard) {
      // No discard — dispatch actions immediately
      for (const action of result.actions) dispatchBoardAction(action);
    }

    if (logPrefix && result.log.length > 0) {
      gameLog(`${logPrefix}: ${result.log.join(', ')}`);
    }

    if (result.pendingPredict) {
      const pp = result.pendingPredict;
      const peekPlayer = useGameStore.getState().boardState?.players.find(p => p.id === pp.playerId);
      if (peekPlayer && peekPlayer.deck.length > 0) {
        const topCards = peekPlayer.deck.slice(0, Math.min(pp.peekCount, peekPlayer.deck.length));
        // Auto-resolve for bot: pick the highest-cost card to draw, recycle the rest
        if (isBotId(pp.playerId)) {
          const cdefs = useGameStore.getState().cardDefs;
          // Bot picks the card with highest energy cost (most valuable)
          const scored = topCards.map(id => {
            const c = useGameStore.getState().boardState?.cards[id];
            const d = c ? cdefs.get(c.definitionId) : null;
            return { id, cost: d?.energyCost ?? 0 };
          }).sort((a, b) => b.cost - a.cost);
          const picked = scored[0]?.id;
          if (picked) {
            dispatchBoardAction({ type: 'MOVE_CARD', playerId: pp.playerId, cardInstanceId: picked,
              toZone: { playerId: pp.playerId, zone: Zone.HAND } });
            for (const card of topCards) {
              if (card !== picked) {
                dispatchBoardAction({ type: 'MOVE_CARD', playerId: pp.playerId, cardInstanceId: card,
                  toZone: { playerId: pp.playerId, zone: Zone.DECK } });
              }
            }
            gameLog(`🤖 Bot picks a card from top ${topCards.length}`);
          }
        } else {
          const peekSrcDef = useGameStore.getState().cardDefs.get(boardState?.cards[sourceCardId]?.definitionId ?? '');
          setDeckPeek({ playerId: pp.playerId, revealed: topCards, maxPeek: pp.peekCount, mode: 'pick1', sourceName: peekSrcDef?.name ?? cardName(sourceCardId) });
        }
      }
    }
    if (result.pendingVision) {
      const pv = result.pendingVision;
      const peekPlayer = useGameStore.getState().boardState?.players.find(p => p.id === pv.playerId);
      if (peekPlayer && peekPlayer.deck.length > 0) {
        // Auto-resolve for bot: just recycle the top card (bot doesn't need to see it)
        if (isBotId(pv.playerId)) {
          // Bot keeps the top card (no action needed for vision — it's just peeking)
          gameLog(`🤖 Bot peeks at top card`);
        } else {
          const visSrcDef = useGameStore.getState().cardDefs.get(boardState?.cards[sourceCardId]?.definitionId ?? '');
          setDeckPeek({ playerId: pv.playerId, revealed: [peekPlayer.deck[0]!], maxPeek: 1, mode: 'vision', sourceName: visSrcDef?.name ?? cardName(sourceCardId) });
        }
      }
    }

    // PLAY_FROM_TRASH: open graveyard viewer with play mode
    if (result.pendingPlayFromTrash) {
      const pft = result.pendingPlayFromTrash;
      const isBotPft = isBotId(pft.playerId);
      if (isBotPft) {
        // Bot picks the highest-cost matching card from graveyard to play
        const cdefs = useGameStore.getState().cardDefs;
        const botPlayer = useGameStore.getState().boardState?.players.find(p => p.id === pft.playerId);
        if (botPlayer) {
          const maxCost = pft.maxEnergyCost >= 999 ? Infinity : pft.maxEnergyCost;
          const candidates = botPlayer.graveyard
            .map(id => ({ id, card: useGameStore.getState().boardState?.cards[id] }))
            .filter(({ card }) => {
              if (!card) return false;
              const d = cdefs.get(card.definitionId);
              if (!d) return false;
              if (pft.cardFilter && pft.cardFilter !== 'ANY' && d.cardType !== pft.cardFilter) return false;
              if (maxCost !== Infinity && (d.energyCost ?? 0) > maxCost) return false;
              return true;
            })
            .map(({ id, card }) => {
              const d = cdefs.get(card!.definitionId);
              return { id, cost: d?.energyCost ?? 0 };
            })
            .sort((a, b) => b.cost - a.cost);
          if (candidates.length > 0) {
            dispatchBoardAction({ type: 'MOVE_CARD', playerId: pft.playerId, cardInstanceId: candidates[0]!.id,
              toZone: { playerId: pft.playerId, zone: Zone.FIELD } });
            gameLog(`🤖 Bot plays a card from graveyard`);
          }
        }
      } else {
        const maxEnergyCost = pft.maxEnergyCost >= 999 ? undefined : pft.maxEnergyCost;
        const pftSrcDef = useGameStore.getState().cardDefs.get(boardState?.cards[sourceCardId]?.definitionId ?? '');
        setGraveyardView({
          playerId: pft.playerId,
          filter: pft.cardFilter,
          maxEnergyCost,
          selectMode: 'play-from-trash',
          sourceName: pftSrcDef?.name ?? cardName(sourceCardId),
        });
        gameLog(`${pftSrcDef?.name ?? 'Effect'}: Choose a ${pft.cardFilter.toLowerCase()} from graveyard to play`);
      }
    }

    // RETURN_FROM_TRASH: open graveyard viewer with return mode
    if (result.pendingReturnFromTrash) {
      const rft = result.pendingReturnFromTrash;
      const isBotRft = isBotId(rft.playerId);
      if (isBotRft) {
        // Bot picks the highest-cost matching card from graveyard to return
        const cdefs = useGameStore.getState().cardDefs;
        const botPlayer = useGameStore.getState().boardState?.players.find(p => p.id === rft.playerId);
        if (botPlayer) {
          const candidates = botPlayer.graveyard
            .map(id => ({ id, card: useGameStore.getState().boardState?.cards[id] }))
            .filter(({ card }) => {
              if (!card) return false;
              const d = cdefs.get(card.definitionId);
              if (!d) return false;
              if (rft.cardFilter && rft.cardFilter !== 'ANY' && d.cardType !== rft.cardFilter) return false;
              return true;
            })
            .map(({ id, card }) => {
              const d = cdefs.get(card!.definitionId);
              return { id, cost: d?.energyCost ?? 0 };
            })
            .sort((a, b) => b.cost - a.cost);
          if (candidates.length > 0) {
            const toZone = rft.to === 'HAND' ? Zone.HAND : Zone.FIELD;
            dispatchBoardAction({ type: 'MOVE_CARD', playerId: rft.playerId, cardInstanceId: candidates[0]!.id,
              toZone: { playerId: rft.playerId, zone: toZone } });
            gameLog(`🤖 Bot returns a card from graveyard`);
          }
        }
      } else {
        const rftSrcDef = useGameStore.getState().cardDefs.get(boardState?.cards[sourceCardId]?.definitionId ?? '');
        setGraveyardView({
          playerId: rft.playerId,
          filter: rft.cardFilter,
          selectMode: 'return-to-hand',
          sourceName: rftSrcDef?.name ?? cardName(sourceCardId),
        });
        gameLog(`${rftSrcDef?.name ?? 'Effect'}: Choose a ${rft.cardFilter.toLowerCase()} from graveyard to return to ${rft.to.toLowerCase()}`);
      }
    }

    // SET_BOARD_FLAG: store temporary board-wide flag
    if (result.pendingBoardFlag) {
      const bf = result.pendingBoardFlag;
      boardFlagsRef.current = {
        ...boardFlagsRef.current,
        [bf.flag]: { playerId: bf.playerId, duration: bf.duration, setOnTurn: turnCountRef.current, amount: bf.amount },
      };
      gameLog(`Board flag set: ${bf.flag.replace(/_/g, ' ').toLowerCase()}`);
    }

    // EXTRA_TURN: flag that this player gets another turn
    if (result.pendingExtraTurn) {
      extraTurnRef.current = result.pendingExtraTurn.playerId;
      gameLog(`${result.pendingExtraTurn.playerId} will take an extra turn!`);
    }

    // HAND_DISRUPTION: open opponent hand viewer overlay
    if (result.pendingHandDisruption) {
      const hd = result.pendingHandDisruption;
      setHandDisruption({
        sourcePlayerId: hd.sourcePlayerId,
        targetPlayerId: hd.targetPlayerId,
        count: hd.count,
        selected: [],
        mode: hd.mode,
      });
      gameLog(`Hand disruption: ${playerName(hd.targetPlayerId)} reveals hand`);
    }

    // SAVE_ALLY: register a save-ally effect
    if (result.pendingSaveAlly) {
      const sa = result.pendingSaveAlly;
      saveAllyRef.current = [...saveAllyRef.current, sa];
      gameLog(`Save ally registered: ${cardName(sa.sourceCardId)} — ${sa.description}`);
    }

    // BANISH_AND_REPLAY: fire ETB for replayed units
    if (result.pendingBanishReplay) {
      const br = result.pendingBanishReplay;
      for (const replayedId of br.replayedCardIds) {
        const replayedCard = useGameStore.getState().boardState?.cards[replayedId];
        if (!replayedCard) continue;
        const replayedDef = useGameStore.getState().cardDefs.get(replayedCard.definitionId);
        if (!replayedDef) continue;
        const cardDefs = useGameStore.getState().cardDefs;
        // Fire innate keywords
        if (hasStructuredAbilities(cardDefs, replayedDef.id, 'ALWAYS')) {
          const kwResult = resolveCardEffects({
            boardState: useGameStore.getState().boardState!, cardDefs,
            sourceCardId: replayedId, sourceOwnerId: replayedCard.ownerId, triggerKind: 'ALWAYS',
          });
          for (const a of kwResult.actions) dispatchBoardAction(a);
        }
        // Fire ETB
        if (hasStructuredAbilities(cardDefs, replayedDef.id, 'ETB')) {
          const etbResult = resolveCardEffects({
            boardState: useGameStore.getState().boardState!, cardDefs,
            sourceCardId: replayedId, sourceOwnerId: replayedCard.ownerId, triggerKind: 'ETB',
          });
          handleEffectResult(etbResult, replayedCard.ownerId, replayedId, `ETB (Replay): ${replayedDef.name}`);
        }
        gameLog(`${replayedDef.name} re-enters play — ETB triggers fire`);
      }
    }

    // Targeting (but NOT if discard is handling it)
    if (result.needsTargets && !result.pendingDiscard) {
      // Auto-resolve for bot: pick the best valid target automatically
      if (isBotId(sourceOwnerId)) {
        const validIds = result.validTargetIds;
        if (validIds.length > 0) {
          // Bot picks the highest-might enemy unit, or first valid target
          const cdefs = useGameStore.getState().cardDefs;
          const freshState = useGameStore.getState().boardState!;
          const scored = validIds.map(id => {
            const c = freshState.cards[id];
            const d = c ? cdefs.get(c.definitionId) : null;
            const isEnemy = c && c.ownerId !== sourceOwnerId;
            const might = d?.might ?? 0;
            return { id, score: (isEnemy ? 100 : 0) + might };
          }).sort((a, b) => b.score - a.score);
          const picked = scored.slice(0, result.remainingTargets).map(s => s.id);
          const targetResult = resolveCardEffects({
            boardState: freshState, cardDefs: cdefs,
            sourceCardId, sourceOwnerId,
            triggerKind: 'CAST', selectedTargets: picked,
          });
          for (const action of targetResult.actions) dispatchBoardAction(action);
          if (targetResult.log.length > 0) {
            gameLog(`  🤖 Bot auto-targets: ${picked.map(id => cardName(id)).join(', ')}`);
          }
        }
      } else {
        setTargetingSpell(sourceCardId);
        let remaining = result.remainingTargets;
        useGameStore.setState({
          onTargetSelect: (targetCardId: string) => {
            const freshState = useGameStore.getState().boardState!;
            const cardDefs = useGameStore.getState().cardDefs;

            // Feature 6: Deflect — targeting an enemy unit with DEFLECT costs 1 extra energy
            const targetCard = freshState.cards[targetCardId];
            if (targetCard && targetCard.ownerId !== sourceOwnerId) {
              const hasDeflect = targetCard.keywords.includes('DEFLECT') || targetCard.gearKeywords.includes('DEFLECT');
              if (hasDeflect) {
                const casterOwner = freshState.players.find(p => p.id === sourceOwnerId);
                if (casterOwner) {
                  const readyRune = casterOwner.runePool.find(id => {
                    const r = freshState.cards[id];
                    return r && r.status === 'READY';
                  });
                  if (!readyRune) {
                    alert('Target has Deflect! You need 1 extra ready rune to target it, but have none.');
                    return;
                  }
                  dispatchBoardAction({ type: 'TAP_CARD', playerId: sourceOwnerId, cardInstanceId: readyRune });
                  gameLog(`Deflect: paid 1 extra energy to target ${cardName(targetCardId)}`);
                }
              }
            }

            remaining--;
            const targetResult = resolveCardEffects({
              boardState: useGameStore.getState().boardState!, cardDefs,
              sourceCardId, sourceOwnerId,
              triggerKind: 'CAST', selectedTargets: [targetCardId],
            });
            for (const action of targetResult.actions) dispatchBoardAction(action);
            if (remaining <= 0) {
              setTargetingSpell(null);
              useGameStore.setState({ onTargetSelect: null });
            }
          },
        });
      }
    }
  };

  // Play a Nocturne-style card from the deck peek for 1 power (recycle chosen rune)
  const playNocturneFromDeck = (cardId: string, cDef: any, playerId: string, runeId: string) => {
    // Pay power cost: recycle chosen rune
    dispatchBoardAction({ type: 'RECYCLE_RUNE', playerId, runeInstanceId: runeId });
    // Move from deck to field (exhausted)
    dispatchBoardAction({ type: 'MOVE_CARD', playerId, cardInstanceId: cardId,
      toZone: { playerId, zone: Zone.FIELD } });
    dispatchBoardAction({ type: 'TAP_CARD', playerId, cardInstanceId: cardId });
    gameLog(`Played ${cDef.name} from deck for 1 power!`);
    // Fire innate keywords + ETB
    const cardDefs = useGameStore.getState().cardDefs;
    if (hasStructuredAbilities(cardDefs, cDef.id, 'ALWAYS')) {
      const kwResult = resolveCardEffects({ boardState: useGameStore.getState().boardState!, cardDefs, sourceCardId: cardId, sourceOwnerId: playerId, triggerKind: 'ALWAYS' });
      for (const a of kwResult.actions) dispatchBoardAction(a);
    }
    if (hasStructuredAbilities(cardDefs, cDef.id, 'ETB')) {
      const etbResult = resolveCardEffects({ boardState: useGameStore.getState().boardState!, cardDefs, sourceCardId: cardId, sourceOwnerId: playerId, triggerKind: 'ETB' });
      handleEffectResult(etbResult, playerId, cardId, `ETB: ${cDef.name}`);
    }
    // Remove from peek revealed, keep open for remaining picks
    setDeckPeek(prev => {
      if (!prev) return null;
      const remaining = prev.revealed.filter(id => id !== cardId);
      if (remaining.length === 0) return null;
      return { ...prev, revealed: remaining };
    });
    setPendingRunePayment(null);
  };

  // ── Trigger dispatch helpers ──
  const fireTrigger = (triggerKind: string, sourceCardId: string, sourceOwnerId: string) => {
    const cardDefs = useGameStore.getState().cardDefs;
    const currentState = useGameStore.getState().boardState;
    if (!currentState) return;
    const card = currentState.cards[sourceCardId];
    if (!card) return;

    // Fire trigger on the card itself
    const def = cardDefs.get(card.definitionId);
    if (def && hasStructuredAbilities(cardDefs, def.id, triggerKind)) {
      const result = resolveCardEffects({
        boardState: currentState, cardDefs, sourceCardId, sourceOwnerId, triggerKind,
      });
      handleEffectResult(result, sourceOwnerId, sourceCardId, `  ⚡ ${def.name} ${triggerKind}`);
    }

    // Also fire trigger on attached gear (e.g., Last Rites ON_CONQUER/ON_HOLD)
    if (card.attachments?.length) {
      for (const gearId of card.attachments) {
        const gearCard = currentState.cards[gearId];
        if (!gearCard) continue;
        const gearDef = cardDefs.get(gearCard.definitionId);
        if (!gearDef || !hasStructuredAbilities(cardDefs, gearDef.id, triggerKind)) continue;
        const gearResult = resolveCardEffects({
          boardState: useGameStore.getState().boardState!, cardDefs,
          sourceCardId: gearId, sourceOwnerId: gearCard.ownerId, triggerKind,
        });
        handleEffectResult(gearResult, gearCard.ownerId, gearId, `  ⚡ ${gearDef.name} ${triggerKind}`);
      }
    }
  };

  const fireGlobalTrigger = (triggerKind: string, playerId?: string, battlefieldId?: string) => {
    const cardDefs = useGameStore.getState().cardDefs;
    const currentState = useGameStore.getState().boardState;
    if (!currentState) return;

    // Check unit/gear cards on field/base
    for (const [id, card] of Object.entries(currentState.cards)) {
      if (card.zone !== Zone.FIELD && card.zone !== Zone.BASE) continue;
      if (playerId && card.ownerId !== playerId) continue;
      if (battlefieldId && card.battlefieldId !== battlefieldId) continue;
      const def = cardDefs.get(card.definitionId);
      if (!def) continue;
      if (!hasStructuredAbilities(cardDefs, def.id, triggerKind)) continue;
      const result = resolveCardEffects({
        boardState: useGameStore.getState().boardState!, cardDefs,
        sourceCardId: id, sourceOwnerId: card.ownerId, triggerKind,
      });
      handleEffectResult(result, card.ownerId, id, `  ⚡ ${def.name} ${triggerKind}`);
    }

    // Check battlefield cards for _HERE triggers (e.g., ON_CONQUER_HERE, ON_HOLD_HERE)
    if (triggerKind.endsWith('_HERE') && battlefieldId) {
      const bf = currentState.battlefields.find(b => b.id === battlefieldId);
      if (bf) {
        const bfDef = cardDefs.get(bf.definitionId);
        if (bfDef?.structuredAbilities?.length) {
          const ownerId = playerId ?? bf.controlledBy ?? currentState.players[currentState.activePlayerIndex]?.id ?? '';
          // Battlefield isn't in boardState.cards, so we resolve its abilities directly
          const matchingAbilities = (bfDef.structuredAbilities as any[]).filter(
            (a: any) => a.trigger?.kind === triggerKind
          );
          for (const ability of matchingAbilities) {
            for (const effect of ability.effects ?? []) {
              if (effect.type === 'LOOK_TOP') {
                const peekCount = effect.count ?? 2;
                const peekPlayer = useGameStore.getState().boardState?.players.find(p => p.id === ownerId);
                if (peekPlayer && peekPlayer.deck.length > 0) {
                  const topCards = peekPlayer.deck.slice(0, Math.min(peekCount, peekPlayer.deck.length));
                  if (isBotId(ownerId)) {
                    // Bot auto-resolves: recycle all peeked cards if mayRecycle, else keep
                    if (effect.mayRecycle) {
                      for (const cId of topCards) {
                        dispatchBoardAction({ type: 'MOVE_CARD', playerId: ownerId, cardInstanceId: cId,
                          toZone: { playerId: ownerId, zone: Zone.DECK } });
                      }
                      gameLog(`🤖 Bot recycles ${topCards.length} cards from top (${bfDef.name})`);
                    }
                  } else {
                    // Show deck peek — mode depends on mayRecycle
                    setDeckPeek({
                      playerId: ownerId, revealed: topCards, maxPeek: peekCount,
                      mode: effect.mayRecycle ? 'browse' : 'browse',
                      sourceName: bfDef.name,
                    });
                    gameLog(`⚡ ${bfDef.name} ${triggerKind}: look at top ${topCards.length} cards`);
                  }
                }
              } else if (effect.type === 'PLAY_FROM_TRASH') {
                const maxCost = effect.maxEnergyCost ?? 999;
                const cardFilter = effect.cardFilter ?? 'ANY';
                if (isBotId(ownerId)) {
                  // Bot auto-picks highest-cost card from graveyard
                  const cdefs = useGameStore.getState().cardDefs;
                  const botPlayer = useGameStore.getState().boardState?.players.find(p => p.id === ownerId);
                  if (botPlayer) {
                    const candidates = botPlayer.graveyard
                      .map(id => ({ id, card: useGameStore.getState().boardState?.cards[id] }))
                      .filter(({ card }) => {
                        if (!card) return false;
                        const d = cdefs.get(card.definitionId);
                        if (!d) return false;
                        if (cardFilter !== 'ANY' && d.cardType !== cardFilter) return false;
                        if (maxCost < 999 && (d.energyCost ?? 0) > maxCost) return false;
                        return true;
                      })
                      .map(({ id, card }) => ({ id, cost: cdefs.get(card!.definitionId)?.energyCost ?? 0 }))
                      .sort((a, b) => b.cost - a.cost);
                    if (candidates.length > 0) {
                      dispatchBoardAction({ type: 'MOVE_CARD', playerId: ownerId, cardInstanceId: candidates[0]!.id,
                        toZone: { playerId: ownerId, zone: Zone.FIELD } });
                      gameLog(`🤖 Bot plays a card from graveyard (${bfDef.name})`);
                    }
                  }
                } else {
                  setGraveyardView({
                    playerId: ownerId, filter: cardFilter !== 'ANY' ? cardFilter : undefined,
                    maxEnergyCost: maxCost < 999 ? maxCost : undefined,
                    selectMode: 'play-from-trash', sourceName: bfDef.name,
                  });
                  gameLog(`⚡ ${bfDef.name} ${triggerKind}: choose a card from graveyard to play`);
                }
              }
              // Other effect types from battlefields can be added here as needed
            }
          }
        }
      }
    }
  };

  // ── Priority state: who has priority right now? ──
  const priorityState = React.useMemo<'yours' | 'theirs' | null>(() => {
    if (!boardState) return null;
    const myId = boardState.players[0]?.id; // player 0 is always "me" in this component

    // Showdown priority
    if (boardState.showdown && boardState.showdown.phase !== 'RESOLVING') {
      return boardState.players[boardState.priorityPlayerIndex]?.id === myId ? 'yours' : 'theirs';
    }
    // Retreat priority
    if (boardState.retreat && boardState.retreat.phase !== 'RESOLVING') {
      return boardState.players[boardState.priorityPlayerIndex]?.id === myId ? 'yours' : 'theirs';
    }
    // Chain priority
    const chainPriorityId = useGameStore.getState().chainPriorityPlayerId;
    if (chainPriorityId && chainCards.length > 0) {
      return chainPriorityId === myId ? 'yours' : 'theirs';
    }
    return null;
  }, [boardState?.showdown?.phase, boardState?.retreat?.phase, boardState?.priorityPlayerIndex, chainCards.length]);

  // ── Spacebar to pass priority ──
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      // Don't fire if typing in an input
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (!boardState) return;
      e.preventDefault();

      const myId = boardState.players[0]?.id;

      // Chain resolution takes priority over showdown/retreat passing.
      // If spells are on the chain, resolve them first before passing showdown priority.
      const chainPriorityId = useGameStore.getState().chainPriorityPlayerId;
      if (chainCards.length > 0 && !targetingSpell) {
        // During showdown/retreat with chain: resolve chain via priority passing
        if (chainPriorityId === myId) {
          if (consecutivePasses >= 1) {
            resolveTopOfChain();
          } else {
            const otherIdx = chainPriority === 0 ? 1 : 0;
            setChainPriority(otherIdx);
            setConsecutivePasses(prev => prev + 1);
          }
          return;
        }
      }

      // Showdown: pass priority (only when no chain is active)
      if (boardState.showdown && boardState.showdown.phase !== 'RESOLVING') {
        const prioId = boardState.players[boardState.priorityPlayerIndex]?.id;
        if (prioId === myId) {
          dispatchBoardAction({ type: 'RESPOND_SHOWDOWN', playerId: prioId, pass: true });
          return;
        }
      }

      // Retreat: pass priority (only when no chain is active)
      if (boardState.retreat && boardState.retreat.phase !== 'RESOLVING') {
        const prioId = boardState.players[boardState.priorityPlayerIndex]?.id;
        if (prioId === myId) {
          dispatchBoardAction({ type: 'RESPOND_RETREAT', playerId: prioId, pass: true });
          return;
        }
      }

      // End turn: spacebar when it's your turn and no showdown/retreat/chain active
      if (boardState.activePlayerIndex === playerIndex && !boardState.showdown && !boardState.retreat && chainCards.length === 0) {
        handleEndTurn();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [boardState?.showdown?.phase, boardState?.retreat?.phase, boardState?.priorityPlayerIndex, boardState?.activePlayerIndex, chainCards.length, consecutivePasses, chainPriority, targetingSpell, playerIndex]);

  // React to bot playing a spell — add it to the chain and give priority to human
  const botSpellPlayed = useGameStore(s => s.botSpellPlayed);
  React.useEffect(() => {
    if (!botSpellPlayed || !boardState) return;

    const { cardId, targets, ownerId } = botSpellPlayed;
    const botCardDef = getCardDef(boardState.cards[cardId]?.definitionId ?? '');

    // Give priority to the human player BEFORE clearing the signal
    // This prevents the bot's interval from firing before chainPriorityPlayerId is set
    const humanIdx = boardState.players.findIndex(p => p.id !== ownerId);
    if (humanIdx !== -1) {
      setChainPriority(humanIdx);
    }

    // Clear the signal after priority is set
    useGameStore.setState({ botSpellPlayed: null });

    // Only spell cards can go on the chain — reject units/gear
    if (!botCardDef || botCardDef.cardType !== 'SPELL') return;

    // Add bot's spell to the chain — effects resolve when chain resolves, not eagerly
    const targetNames = targets.map(t => cardName(t)).join(', ');
    gameLog(`🤖 ${playerName(ownerId)} plays ${cardName(cardId)}${targetNames ? ` → ${targetNames}` : ''} to chain`);
    setChainCards(prev => [...prev, { cardId, targets, pendingTargets: 0, ownerId }]);
    setConsecutivePasses(0);
  }, [botSpellPlayed]);

  // React to bot passing chain priority — auto-resolve since bot declined to respond
  const botChainPassCounter = useGameStore(s => s.botChainPassCounter);
  const botPassRef = React.useRef(botChainPassCounter);
  React.useEffect(() => {
    if (botChainPassCounter === botPassRef.current) return;
    botPassRef.current = botChainPassCounter;

    if (chainCards.length === 0) return;

    // Bot passed — no pending targets means top of chain can resolve
    const hasPending = chainCards.some(c => c.pendingTargets > 0);
    if (!hasPending) {
      resolveTopOfChain();
    } else {
      // Still needs targets — pass priority back to human
      const otherIdx = chainPriority === 0 ? 1 : 0;
      setChainPriority(otherIdx);
      setConsecutivePasses(prev => prev + 1);
    }
  }, [botChainPassCounter]);

  // Feature 1 (cont.): React to pendingRevealETB from Card.tsx — fire ETB when a hidden card is revealed
  const pendingRevealETB = useGameStore(s => s.pendingRevealETB);
  React.useEffect(() => {
    if (!pendingRevealETB || !boardState) return;
    useGameStore.setState({ pendingRevealETB: null });
    const { cardId: revealCardId, ownerId: revealOwnerId } = pendingRevealETB;
    const revealCard = boardState.cards[revealCardId];
    if (!revealCard) return;
    const revealDef = getCardDef(revealCard.definitionId);
    if (!revealDef) return;
    const cardDefs = useGameStore.getState().cardDefs;
    // Fire innate keywords if not already applied
    if (hasStructuredAbilities(cardDefs, revealDef.id, 'ALWAYS')) {
      const kwResult = resolveCardEffects({
        boardState: useGameStore.getState().boardState!, cardDefs,
        sourceCardId: revealCardId, sourceOwnerId: revealOwnerId, triggerKind: 'ALWAYS',
      });
      for (const action of kwResult.actions) dispatchBoardAction(action);
    }
    // Fire ETB on reveal
    if (hasStructuredAbilities(cardDefs, revealDef.id, 'ETB')) {
      const etbResult = resolveCardEffects({
        boardState: useGameStore.getState().boardState!, cardDefs,
        sourceCardId: revealCardId, sourceOwnerId: revealOwnerId, triggerKind: 'ETB',
      });
      handleEffectResult(etbResult, revealOwnerId, revealCardId, `ETB (Revealed): ${revealDef.name}`);
    }
    gameLog(`${revealDef.name} revealed! ETB triggers fire.`);
  }, [pendingRevealETB]);

  // Auto-resolve showdown when human is winning and bot has already passed
  React.useEffect(() => {
    if (!boardState?.showdown) return;
    const sd = boardState.showdown;

    // Auto-resolve combat when RESOLVING phase is reached
    if (sd.phase === 'RESOLVING') {
      gameLog(`⚔️ Showdown RESOLVING at ${sd.battlefieldId} — ${playerName(sd.attackingPlayerId)} vs ${playerName(sd.defendingPlayerId)}`);

      // Clear any remaining chain spells (effects already applied eagerly)
      if (chainCards.length > 0) {
        gameLog(`  ⛓️ Clearing ${chainCards.length} chain spell(s)...`);
        setChainCards([]);
        setTargetArrow(null);
        useGameStore.setState({ chainPriorityPlayerId: null });
      }

      const cardDefs = useGameStore.getState().cardDefs;

      // Helper: apply damage assignments and then run cleanup
      const applyDamageAndCleanup = (
        attackerAssignments: Record<string, number>, // attacker's damage → defender units
        defenderAssignments: Record<string, number>, // defender's damage → attacker units
      ) => {
        const state = useGameStore.getState().boardState;
        if (!state) return;
        gameLog(`  💥 Applying combat damage...`);

        // Apply attacker's damage to defenders
        for (const [unitId, dmg] of Object.entries(attackerAssignments)) {
          if (dmg <= 0) continue;
          const card = state.cards[unitId];
          if (!card) continue;
          gameLog(`    ${cardName(unitId)} takes ${dmg} damage`);
          dispatchBoardAction({ type: 'SET_DAMAGE', playerId: sd.attackingPlayerId, cardInstanceId: unitId, damage: card.damage + dmg });
        }
        // Apply defender's damage to attackers
        for (const [unitId, dmg] of Object.entries(defenderAssignments)) {
          if (dmg <= 0) continue;
          const card = state.cards[unitId];
          if (!card) continue;
          gameLog(`    ${cardName(unitId)} takes ${dmg} damage`);
          dispatchBoardAction({ type: 'SET_DAMAGE', playerId: sd.defendingPlayerId, cardInstanceId: unitId, damage: card.damage + dmg });
        }

        // Cleanup deaths and conquer
        setTimeout(() => {
          const postState = useGameStore.getState().boardState;
          if (!postState) return;
          let cleanupActions = postCombatCleanup(postState, sd.battlefieldId, sd.attackingPlayerId, cardDefs);

          // Board flag: ALL_DAMAGE_KILLS — any damaged unit on the battlefield dies
          if (boardFlagsRef.current['ALL_DAMAGE_KILLS']) {
            const sdBf = postState.battlefields.find(b => b.id === sd.battlefieldId);
            if (sdBf) {
              const alreadyDying = new Set(cleanupActions
                .filter(a => (a as any).type === 'MOVE_CARD' && (a as any).toZone?.zone === Zone.GRAVEYARD)
                .map(a => (a as any).cardInstanceId));
              for (const uid of sdBf.units) {
                if (alreadyDying.has(uid)) continue;
                const uc = postState.cards[uid];
                if (uc && uc.damage > 0) {
                  cleanupActions.push({
                    type: 'MOVE_CARD', playerId: uc.ownerId, cardInstanceId: uid,
                    toZone: { playerId: uc.ownerId, zone: Zone.GRAVEYARD },
                  } as any);
                  gameLog(`  ALL_DAMAGE_KILLS: ${cardName(uid)} dies from any damage`);
                }
              }
            }
          }

          // Identify dying units before dispatching cleanup
          const dyingUnits: { id: string; ownerId: string }[] = [];
          const savedUnits = new Set<string>();
          const dyingOwners = new Set<string>();
          for (const a of cleanupActions) {
            if ((a as any).type === 'MOVE_CARD' && (a as any).toZone?.zone === Zone.GRAVEYARD) {
              const uid = (a as any).cardInstanceId;
              const uc = postState.cards[uid];
              if (uc) {
                // Check SAVE_ALLY before counting as dying
                const saveIdx = saveAllyRef.current.findIndex(sa => sa.playerId === uc.ownerId && sa.sourceCardId !== uid);
                if (saveIdx >= 0) {
                  const sa = saveAllyRef.current[saveIdx]!;
                  // Save: heal + exhaust + recall to base
                  dispatchBoardAction({ type: 'SET_DAMAGE', playerId: uc.ownerId, cardInstanceId: uid, damage: 0 });
                  dispatchBoardAction({ type: 'TAP_CARD', playerId: uc.ownerId, cardInstanceId: uid });
                  dispatchBoardAction({
                    type: 'MOVE_CARD', playerId: uc.ownerId, cardInstanceId: uid,
                    toZone: { playerId: uc.ownerId, zone: Zone.FIELD },
                  });
                  gameLog(`    Save ally: ${cardName(sa.sourceCardId)} saves ${cardName(uid)}!`);
                  if (sa.mode === 'SACRIFICE') {
                    const saveSource = postState.cards[sa.sourceCardId];
                    if (saveSource) {
                      dispatchBoardAction({
                        type: 'MOVE_CARD', playerId: saveSource.ownerId, cardInstanceId: sa.sourceCardId,
                        toZone: { playerId: saveSource.ownerId, zone: Zone.GRAVEYARD },
                      });
                      gameLog(`    ${cardName(sa.sourceCardId)} sacrificed`);
                    }
                  }
                  saveAllyRef.current = saveAllyRef.current.filter((_, i) => i !== saveIdx);
                  savedUnits.add(uid);
                } else {
                  dyingUnits.push({ id: uid, ownerId: uc.ownerId });
                  dyingOwners.add(uc.ownerId);
                }
              }
            }
          }

          // Fire ON_DEATH for each dying unit before cleanup
          for (const du of dyingUnits) {
            fireTrigger('ON_DEATH', du.id, du.ownerId);
          }
          // Fire ON_FRIENDLY_DEATH globally for each owner who lost units
          for (const ownerId of dyingOwners) {
            fireGlobalTrigger('ON_FRIENDLY_DEATH', ownerId);
          }
          // Track if any enemy unit died this turn (for cost reduction like Spoils of War)
          if (dyingUnits.length > 0) {
            useGameStore.setState({ enemyDiedThisTurn: true });
          }

          // Check for conquest/hold before cleanup
          let conquestHappened = false;

          // Detach gear from dying units — return gear to field before unit goes to graveyard
          for (const a of cleanupActions) {
            if ((a as any).type === 'MOVE_CARD' && (a as any).toZone?.zone === Zone.GRAVEYARD) {
              const uid = (a as any).cardInstanceId;
              if (savedUnits.has(uid)) continue;
              const dyingCard = useGameStore.getState().boardState?.cards[uid];
              if (dyingCard?.attachments?.length) {
                for (const gearId of dyingCard.attachments) {
                  dispatchBoardAction({ type: 'DETACH_CARD', playerId: dyingCard.ownerId, gearInstanceId: gearId });
                  gameLog(`    🔧 ${cardName(gearId)} detached — returns to field`);
                }
              }
            }
          }

          for (const a of cleanupActions) {
            if ((a as any).type === 'MOVE_CARD' && (a as any).toZone?.zone === Zone.GRAVEYARD) {
              const uid = (a as any).cardInstanceId;
              if (savedUnits.has(uid)) continue; // Already saved — skip the graveyard move
              gameLog(`    💀 ${cardName(uid)} dies`);
            } else if ((a as any).type === 'SET_BATTLEFIELD_CONTROL') {
              gameLog(`    🏴 ${playerName((a as any).controlledBy)} conquers ${(a as any).battlefieldId}!`);
              conquestHappened = true;
            } else if ((a as any).type === 'SET_SCORE') {
              gameLog(`    ⭐ ${playerName((a as any).targetPlayerId)} scores! (${(a as any).score} points)`);
            }
            // Skip dispatching graveyard moves for saved units
            if ((a as any).type === 'MOVE_CARD' && (a as any).toZone?.zone === Zone.GRAVEYARD && savedUnits.has((a as any).cardInstanceId)) {
              continue;
            }
            dispatchBoardAction(a as any);
          }

          // Post-cleanup triggers
          const afterState = useGameStore.getState().boardState;
          if (afterState) {
            const afterBf = afterState.battlefields.find(b => b.id === sd.battlefieldId);
            if (afterBf) {
              // Surviving attackers
              const survivingAttackers = afterBf.units.filter(id => afterState.cards[id]?.ownerId === sd.attackingPlayerId);
              const survivingDefenders = afterBf.units.filter(id => afterState.cards[id]?.ownerId === sd.defendingPlayerId);

              if (conquestHappened) {
                // ON_CONQUER for surviving attackers
                for (const uid of survivingAttackers) {
                  fireTrigger('ON_CONQUER', uid, sd.attackingPlayerId);
                }
                // ON_CONQUER_HERE for the battlefield
                fireGlobalTrigger('ON_CONQUER_HERE', undefined, sd.battlefieldId);
              } else if (survivingDefenders.length > 0 && !conquestHappened) {
                // ON_HOLD for surviving defenders
                for (const uid of survivingDefenders) {
                  fireTrigger('ON_HOLD', uid, sd.defendingPlayerId);
                }
                // ON_HOLD_HERE for the battlefield
                fireGlobalTrigger('ON_HOLD_HERE', undefined, sd.battlefieldId);
              }

              // ON_WIN_COMBAT for the winning side's surviving units
              const winningSide = conquestHappened ? survivingAttackers : survivingDefenders;
              const winningPlayerId = conquestHappened ? sd.attackingPlayerId : sd.defendingPlayerId;
              for (const uid of winningSide) {
                fireTrigger('ON_WIN_COMBAT', uid, winningPlayerId);
              }

              // Feature 7: Hunt XP — surviving units with [Hunt N] gain N XP after conquest/hold
              const allSurvivors = [...survivingAttackers, ...survivingDefenders];
              for (const uid of allSurvivors) {
                const huntCard = afterState.cards[uid];
                if (!huntCard) continue;
                const huntDef = cardDefs.get(huntCard.definitionId);
                if (!huntDef?.text) continue;
                const hasHunt = defHasKeyword(huntDef, 'HUNT');
                if (hasHunt) {
                  const huntN = defKeywordValue(huntDef, 'HUNT') ?? 1;
                  const currentXP = huntCard.counters?.XP ?? 0;
                  dispatchBoardAction({
                    type: 'SET_COUNTER', playerId: huntCard.ownerId,
                    cardInstanceId: uid, counterName: 'XP', value: currentXP + huntN,
                  });
                  gameLog(`  Hunt: ${huntDef.name} gains ${huntN} XP (now ${currentXP + huntN})`);
                }
              }
            }
          }

          gameLog(`  ✅ Showdown resolved`);
          dispatchBoardAction({ type: 'RESOLVE_SHOWDOWN', playerId: sd.attackingPlayerId });
        }, 500);
      };

      // Helper to get unit HP
      const getUnitHP = (unitId: string, isDefending: boolean): number => {
        const state = useGameStore.getState().boardState;
        if (!state) return 0;
        const card = state.cards[unitId];
        if (!card) return 0;
        const def = cardDefs.get(card.definitionId);
        if (!def) return 0;
        let hp = getEffectiveMight(card, def, state);
        if (isDefending) {
          const shieldMatch = [...card.keywords, ...card.gearKeywords].find(k => k.startsWith('SHIELD'));
          if (shieldMatch) hp += parseInt(shieldMatch.split(' ')[1] ?? '1', 10);
        }
        return Math.max(0, hp - card.damage);
      };

      // Small delay to let chain resolution apply, then run combat
      setTimeout(() => {
        const currentState = useGameStore.getState().boardState;
        if (!currentState) return;
        const bf = currentState.battlefields.find(b => b.id === sd.battlefieldId);
        if (!bf) return;

        const defenderUnits = bf.units.filter(id => currentState.cards[id]?.ownerId === sd.defendingPlayerId);
        const attackerUnits = bf.units.filter(id => currentState.cards[id]?.ownerId === sd.attackingPlayerId);
        const attackerDamage = getBattlefieldMight(currentState, sd.battlefieldId, sd.attackingPlayerId, cardDefs, true);
        const defenderDamage = getBattlefieldMight(currentState, sd.battlefieldId, sd.defendingPlayerId, cardDefs, false);

        // If only 1 target on each side, or no combat, auto-resolve
        if (defenderUnits.length <= 1 && attackerUnits.length <= 1) {
          // Auto-assign: all damage to the single target
          const atkAssign: Record<string, number> = {};
          const defAssign: Record<string, number> = {};
          if (defenderUnits.length === 1) atkAssign[defenderUnits[0]!] = attackerDamage;
          if (attackerUnits.length === 1) defAssign[attackerUnits[0]!] = defenderDamage;
          applyDamageAndCleanup(atkAssign, defAssign);
          return;
        }

        // Multiple units on at least one side — each side assigns their own damage
        const myId = boardState.players[playerIndex]?.id;

        const startAttackerAssignment = () => {
          if (defenderUnits.length <= 1) {
            // Only 1 defender — auto-assign attacker damage
            const atkAssign: Record<string, number> = {};
            if (defenderUnits.length === 1) atkAssign[defenderUnits[0]!] = attackerDamage;
            startDefenderAssignment(atkAssign);
            return;
          }

          // If attacker is the bot, auto-assign (prioritize Tank, then spread)
          const attackerIsBot = sd.attackingPlayerId !== myId;
          if (attackerIsBot) {
            const atkAssign: Record<string, number> = {};
            const sortedDefs = [...defenderUnits].sort((a, b) => {
              const ca = currentState.cards[a];
              const cb = currentState.cards[b];
              const aT = ca?.keywords.includes('TANK') || ca?.gearKeywords.includes('TANK') ? 0 : 1;
              const bT = cb?.keywords.includes('TANK') || cb?.gearKeywords.includes('TANK') ? 0 : 1;
              return aT - bT;
            });
            let rem = attackerDamage;
            for (const uid of sortedDefs) {
              if (rem <= 0) break;
              const hp = getUnitHP(uid, true);
              const assign = Math.min(rem, hp);
              atkAssign[uid] = assign;
              rem -= assign;
            }
            startDefenderAssignment(atkAssign);
            return;
          }

          // Human is the attacker — show damage assignment UI
          const targets = defenderUnits.map(id => ({
            unitId: id,
            name: cardName(id),
            hp: getUnitHP(id, true),
            assigned: 0,
          }));

          setDamageAssignment({
            battlefieldId: sd.battlefieldId,
            attackingPlayerId: sd.attackingPlayerId,
            phase: 'attacker',
            assigningPlayerId: sd.attackingPlayerId,
            totalDamage: attackerDamage,
            targets,
            onComplete: (assignments) => {
              setDamageAssignment(null);
              startDefenderAssignment(assignments);
            },
          });
        };

        const startDefenderAssignment = (attackerAssignments: Record<string, number>) => {
          if (attackerUnits.length <= 1) {
            // Only 1 attacker — auto-assign defender damage
            const defAssign: Record<string, number> = {};
            if (attackerUnits.length === 1) defAssign[attackerUnits[0]!] = defenderDamage;
            applyDamageAndCleanup(attackerAssignments, defAssign);
            return;
          }

          // In solo/bot mode, auto-assign defender (bot) damage across attackers
          const defenderIsBot = sd.defendingPlayerId !== myId;
          if (defenderIsBot) {
            const defAssign: Record<string, number> = {};
            const sortedTargets = [...attackerUnits].sort((a, b) => {
              const ca = currentState.cards[a];
              const cb = currentState.cards[b];
              const aHasTank = ca?.keywords.includes('TANK') || ca?.gearKeywords.includes('TANK') ? 0 : 1;
              const bHasTank = cb?.keywords.includes('TANK') || cb?.gearKeywords.includes('TANK') ? 0 : 1;
              return aHasTank - bHasTank;
            });
            let remaining = defenderDamage;
            for (const uid of sortedTargets) {
              if (remaining <= 0) break;
              const hp = getUnitHP(uid, false);
              const assign = Math.min(remaining, hp);
              defAssign[uid] = assign;
              remaining -= assign;
            }
            applyDamageAndCleanup(attackerAssignments, defAssign);
            return;
          }

          const targets = attackerUnits.map(id => ({
            unitId: id,
            name: cardName(id),
            hp: getUnitHP(id, false),
            assigned: 0,
          }));

          setDamageAssignment({
            battlefieldId: sd.battlefieldId,
            attackingPlayerId: sd.attackingPlayerId,
            phase: 'defender',
            assigningPlayerId: sd.defendingPlayerId,
            totalDamage: defenderDamage,
            targets,
            onComplete: (assignments) => {
              setDamageAssignment(null);
              applyDamageAndCleanup(attackerAssignments, assignments);
            },
          });
        };

        startAttackerAssignment();
      }, chainCards.length > 0 ? 200 : 0);
      return;
    }

    // Human must manually pass priority — no auto-pass
  }, [boardState?.showdown?.phase, boardState?.showdown?.consecutivePasses, boardState?.priorityPlayerIndex]);

  // Auto-resolve retreat when RESOLVING phase is reached
  React.useEffect(() => {
    if (!boardState?.retreat) return;
    const rt = boardState.retreat;

    if (rt.phase === 'RESOLVING') {
      const unitName = cardName(rt.unitInstanceId);
      gameLog(`Retreat RESOLVING — ${unitName} leaves the battlefield`);

      // Clear any remaining chain spells
      if (chainCards.length > 0) {
        setChainCards([]);
        setTargetArrow(null);
        useGameStore.setState({ chainPriorityPlayerId: null });
      }

      setTimeout(() => {
        dispatchBoardAction({ type: 'RESOLVE_RETREAT', playerId: rt.playerId });
        gameLog(`Retreat resolved — ${unitName} returned to base`);
      }, chainCards.length > 0 ? 200 : 0);
    }
  }, [boardState?.retreat?.phase, boardState?.retreat?.consecutivePasses, boardState?.priorityPlayerIndex]);

  // Track turn number changes to run start-of-turn ABCD
  // Only fires on actual turn changes (PASS_TURN), NOT during showdown priority passing
  const lastTurnRef = React.useRef<string | null>(null); // "turnNumber-activePlayerIndex"
  const gameStartedRef = React.useRef(false);
  React.useEffect(() => {
    if (!boardState || boardState.phase !== 'PLAYING') return;

    const currentPlayerId = boardState.players[boardState.activePlayerIndex]?.id;
    if (!currentPlayerId) return;

    // Don't run ABCD during showdown/retreat — those just pass priority, not turns
    if (boardState.showdown || boardState.retreat) return;

    const turnKey = `${boardState.turnNumber}-${boardState.activePlayerIndex}`;

    // First time game starts
    if (!gameStartedRef.current) {
      gameStartedRef.current = true;
      lastTurnRef.current = turnKey;
      // Turn 1, Player 1: Channel 2 runes, no draw
      dispatchBoardAction({ type: 'DRAW_RUNE', playerId: currentPlayerId, count: 2 });
      return;
    }

    // Turn actually changed — run start-of-turn for the new active player
    if (lastTurnRef.current !== turnKey) {
      lastTurnRef.current = turnKey;
      // Reset per-turn counters for both players
      useGameStore.setState({ cardsPlayedThisTurn: {}, holdingScoreThisTurn: {}, enemyDiedThisTurn: false, sealPower: {} });
      const player = boardState.players[boardState.activePlayerIndex]!;

      // A — Awaken: Ready all cards
      dispatchBoardAction({ type: 'UNTAP_ALL', playerId: player.id });
      fireGlobalTrigger('AT_START_OF_BEGINNING_PHASE', player.id);

      // B — Beginning: Score 1 point per held battlefield
      let pointsScored = 0;
      for (const bf of boardState.battlefields) {
        if (bf.controlledBy === player.id) pointsScored++;
      }
      if (pointsScored > 0) {
        const newScore = player.score + pointsScored;
        dispatchBoardAction({ type: 'SET_SCORE', playerId: player.id, targetPlayerId: player.id, score: newScore });
        // Track holding score for cost reduction (Needlessly Large Yordle)
        const prev = useGameStore.getState().holdingScoreThisTurn;
        useGameStore.setState({ holdingScoreThisTurn: { ...prev, [player.id]: pointsScored } });
        if (newScore >= 8) {
          setTimeout(() => alert(`${player.name} wins with ${newScore} points!`), 100);
        }
      }

      // C — Channel runes (3 for second player on turn 1, else 2)
      const isSecondPlayerFirstTurn = boardState.turnNumber === 1 && boardState.activePlayerIndex === 1;
      const runeCount = isSecondPlayerFirstTurn ? 3 : 2;
      dispatchBoardAction({ type: 'DRAW_RUNE', playerId: player.id, count: runeCount });

      // D — Draw 1 card (first player skips on turn 1)
      const isFirstPlayerFirstTurn = boardState.turnNumber === 1 && boardState.activePlayerIndex === 0;
      if (!isFirstPlayerFirstTurn) {
        dispatchBoardAction({ type: 'DRAW_CARD', playerId: player.id, count: 1 });
      }
    }
  }, [boardState?.phase, boardState?.activePlayerIndex, boardState?.turnNumber, boardState?.showdown]);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const { setPreviewCard } = useGameStore();
  const handleDragStart = useCallback((e: DragStartEvent) => {
    setActiveDragId(e.active.id as string);
    setPreviewCard(null); // dismiss preview during drag
    useGameStore.setState({ activeDragId: e.active.id as string });
  }, [setPreviewCard]);
  const handleDragEnd = useCallback((event: DragEndEvent) => {
    setActiveDragId(null);
    useGameStore.setState({ activeDragId: null });
    if (!boardState || !event.over) return;
    const cardId = event.active.id as string;
    const overId = event.over.id as string;
    const myId = boardState.players[playerIndex]!.id;
    const draggedCard = boardState.cards[cardId];
    const activePlayerId = boardState.players[boardState.activePlayerIndex]!.id;

    const gameMode = useGameStore.getState().gameMode;

    // Gear dragged onto a unit card → equip (attach)
    if (overId.startsWith('card-drop-') && draggedCard) {
      const targetCardId = overId.replace('card-drop-', '');
      const targetCard = boardState.cards[targetCardId];
      const dragDef = getCardDef(draggedCard.definitionId);
      const targetDef = targetCard ? getCardDef(targetCard.definitionId) : null;

      if (dragDef?.cardType === 'GEAR' && targetDef?.cardType === 'UNIT'
          && targetCard && targetCard.ownerId === draggedCard.ownerId
          && draggedCard.zone !== Zone.HAND) {
        // Check additional equip costs before attaching
        const equipAbility = (dragDef as any).structuredAbilities?.find((a: any) =>
          a.cost?.type === 'EQUIP' ||
          (a.trigger?.kind === 'ACTIVATED' && a.effects?.some((e: any) =>
            e.type === 'ATTACH_TO_UNIT' || e.type === 'ATTACH_EQUIPMENT'))
        );
        const equipCost = equipAbility?.cost;
        const recycleFromAdditional = equipCost?.additional?.find((a: any) =>
          a.kind === 'RECYCLE_RUNE' || a.kind === 'RECYCLE_FROM_TRASH' || a.kind === 'DISCARD')?.count ?? 0;
        const recycleCount = equipCost?.recycleCount ?? recycleFromAdditional;
        const equipPowerCost = equipCost?.equipPowerCost ?? equipCost?.power ?? 0;

        // Check recycle cost
        if (recycleCount > 0) {
          const owner = boardState.players.find(p => p.id === draggedCard.ownerId);
          if (!owner || owner.graveyard.length < recycleCount) {
            gameLog(`Cannot equip ${dragDef.name}: need ${recycleCount} card(s) in trash to recycle (have ${owner?.graveyard.length ?? 0})`);
            return;
          }
        }

        // Check power cost
        if (equipPowerCost > 0) {
          const gearDomains = dragDef.domains ?? [];
          const sp = useGameStore.getState().sealPower;
          let sealCanCover = 0;
          for (const dom of gearDomains) sealCanCover += (sp[dom as string] ?? 0);
          sealCanCover += (sp['GENERIC'] ?? 0);
          const owner = boardState.players.find(p => p.id === draggedCard.ownerId);
          const recyclableMatching = owner?.runePool.filter(id => {
            const r = boardState.cards[id];
            if (!r) return false;
            const rDef = getCardDef(r.definitionId);
            return rDef?.domains?.some((d: string) => gearDomains.includes(d as any));
          }) ?? [];
          if (sealCanCover + recyclableMatching.length < equipPowerCost) {
            gameLog(`Cannot equip ${dragDef.name}: need ${equipPowerCost} ${gearDomains.join('/')} power`);
            return;
          }
          // Pay power cost: seal power first, then rune recycle
          let remaining = equipPowerCost;
          const curSeal = { ...useGameStore.getState().sealPower };
          for (const dom of gearDomains) {
            while (remaining > 0 && (curSeal[dom as string] ?? 0) > 0) {
              curSeal[dom as string]!--;
              remaining--;
            }
          }
          while (remaining > 0 && (curSeal['GENERIC'] ?? 0) > 0) {
            curSeal['GENERIC']!--;
            remaining--;
          }
          useGameStore.setState({ sealPower: curSeal });
          if (remaining > 0) {
            for (let i = 0; i < remaining && i < recyclableMatching.length; i++) {
              dispatchBoardAction({ type: 'RECYCLE_RUNE', playerId: draggedCard.ownerId, runeInstanceId: recyclableMatching[i]! });
            }
          }
        }

        // Gear on field being attached to unit
        const gearMight = dragDef.might ?? 0;
        const gearKeywords = extractGearKeywords(dragDef);
        dispatchBoardAction({
          type: 'ATTACH_CARD', playerId: draggedCard.ownerId,
          gearInstanceId: cardId, targetInstanceId: targetCardId,
          mightBonus: gearMight, keywords: gearKeywords,
        });
        gameLog(`${dragDef.name} equipped to ${targetDef.name}`);

        // Pay recycle-from-trash cost — open graveyard picker
        if (recycleCount > 0) {
          setTimeout(() => {
            useGameStore.setState({
              pendingGraveyardPick: {
                playerId: draggedCard.ownerId,
                selectMode: 'recycle',
                selectCount: recycleCount,
                sourceName: dragDef.name,
              },
            });
          }, 100);
        }
        return;
      }

      // Not a gear→unit equip — fall through to zone-based drop handling.
      // Resolve the target card's zone as the drop target instead.
      if (targetCard) {
        const fallbackZone = targetCard.zone === Zone.FIELD || targetCard.zone === Zone.BASE
          ? `${targetCard.ownerId}-field`
          : targetCard.battlefieldId
            ? (() => {
                const bfIdx = boardState.battlefields.findIndex(b => b.id === targetCard.battlefieldId);
                return bfIdx >= 0 ? `bf-${bfIdx}-${targetCard.ownerId}` : null;
              })()
            : null;
        if (fallbackZone) {
          // Re-dispatch with the resolved zone ID
          handleDragEnd({ ...event, over: { ...event.over!, id: fallbackZone } } as DragEndEvent);
          return;
        }
      }
    }

    // In enforced mode, block non-spell plays during showdown or retreat
    // Exception: Ambush units and Quick-Draw gear can be played
    if (gameMode === 'enforced' && (boardState.showdown || boardState.retreat) && overId !== 'chain-zone') {
      const enfDragDef = draggedCard ? getCardDef(draggedCard.definitionId) : null;
      const isAmbush = enfDragDef?.cardType === 'UNIT' && defHasKeyword(enfDragDef, 'AMBUSH');
      const isQuickDraw = enfDragDef?.cardType === 'GEAR' && defHasKeyword(enfDragDef, 'QUICK_DRAW');
      if (!isAmbush && !isQuickDraw) {
        return; // Only spells to chain, Ambush units, or Quick-Draw gear allowed during showdown/retreat
      }
    }

    // Determine spell speed from structured data (keywords/spellSpeed field)
    const getActualSpellSpeed = (def: any): 'REACTION' | 'ACTION' | 'REGULAR' => {
      if (!def) return 'REGULAR';
      return getDefSpellSpeed(def);
    };

    // During showdown, only Reaction and Action spells can be played (plus Ambush units and Quick-Draw gear)
    if (boardState.showdown && boardState.showdown.phase !== 'RESOLVING' && draggedCard) {
      const priorityPlayerId = boardState.players[boardState.priorityPlayerIndex]?.id;
      if (draggedCard.ownerId !== priorityPlayerId) return;

      if (overId === 'chain-zone') {
        const spellDef = getCardDef(draggedCard.definitionId);
        if (!spellDef || spellDef.cardType !== 'SPELL') {
          alert('Only spells can be played during a showdown!');
          return;
        }
        const speed = getActualSpellSpeed(spellDef);
        if (speed === 'REGULAR') {
          alert('Only Reaction and Action spells can be played during a showdown!');
          return;
        }
      }

      // Feature 4: Ambush — allow UNIT with [Ambush] to be played directly to contested battlefield during showdown
      const ambushDef = getCardDef(draggedCard.definitionId);
      const targetZone = parseDropZoneId(overId);
      if (ambushDef && ambushDef.cardType === 'UNIT' && defHasKeyword(ambushDef, 'AMBUSH') && draggedCard.zone === Zone.HAND && targetZone?.battlefieldId) {
        // Allow — will be handled in the normal play path below
      }
      // Feature 5: Quick-Draw — allow GEAR with [Quick-Draw] to be played during showdown
      else if (ambushDef && ambushDef.cardType === 'GEAR' && defHasKeyword(ambushDef, 'QUICK_DRAW') && draggedCard.zone === Zone.HAND && (targetZone?.zone === Zone.FIELD || targetZone?.zone === Zone.BASE)) {
        // Allow — will be handled below
      }
      else if (overId !== 'chain-zone') {
        return; // Block non-spell, non-Ambush, non-Quick-Draw plays during showdown
      }
    }
    // During retreat, only Reaction and Action spells (plus Quick-Draw gear)
    else if (boardState.retreat && boardState.retreat.phase !== 'RESOLVING' && draggedCard) {
      const priorityPlayerId = boardState.players[boardState.priorityPlayerIndex]?.id;
      if (draggedCard.ownerId !== priorityPlayerId) return;

      if (overId === 'chain-zone') {
        const spellDef = getCardDef(draggedCard.definitionId);
        if (!spellDef || spellDef.cardType !== 'SPELL') {
          alert('Only spells can be played during a retreat!');
          return;
        }
        const speed = getActualSpellSpeed(spellDef);
        if (speed === 'REGULAR') {
          alert('Only Reaction and Action spells can be played during a retreat!');
          return;
        }
      }

      // Feature 5: Quick-Draw gear during retreat
      const qdDef = getCardDef(draggedCard.definitionId);
      const qdTarget = parseDropZoneId(overId);
      if (qdDef && qdDef.cardType === 'GEAR' && defHasKeyword(qdDef, 'QUICK_DRAW') && draggedCard.zone === Zone.HAND && (qdTarget?.zone === Zone.FIELD || qdTarget?.zone === Zone.BASE)) {
        // Allow
      } else if (overId !== 'chain-zone') {
        return; // Block non-spell, non-Quick-Draw plays during retreat
      }
    }
    // During chain (outside showdown), Reaction spells for responding player, Action+Reaction for active player
    else if (chainCards.length > 0 && draggedCard) {
      const priorityPlayerId = boardState.players[chainPriority]?.id;
      if (draggedCard.ownerId !== priorityPlayerId) return;

      if (overId === 'chain-zone') {
        const spellDef = getCardDef(draggedCard.definitionId);
        if (!spellDef || spellDef.cardType !== 'SPELL') {
          alert('Only spells can be played to the chain!');
          return;
        }
        const speed = getActualSpellSpeed(spellDef);
        const isActivePlayer = draggedCard.ownerId === activePlayerId;
        if (!isActivePlayer && speed !== 'REACTION') {
          alert('Only Reaction spells can be played in response to a chain!');
          return;
        }
        if (isActivePlayer && speed === 'REGULAR') {
          alert('Only Reaction and Action spells can be played to the chain!');
          return;
        }
      }
    } else if (!chainCards.length && gameMode === 'enforced') {
      // Normal turn — only active player can act (enforced mode)
      if (draggedCard && draggedCard.ownerId !== activePlayerId) return;
    }


    // Dropping into the chain zone — play spell to chain
    if (overId === 'chain-zone') {
      const card = boardState.cards[cardId];
      if (!card) return;

      // Only spells can go to chain
      const spellDef = getCardDef(card.definitionId);
      if (!spellDef || spellDef.cardType !== 'SPELL') return;
      // Must be from hand
      if (card.zone !== Zone.HAND) return;

      // Check rune cost for spells (energyCost is total, powerCost is domain-matching subset)
      if (spellDef && (spellDef.energyCost > 0 || spellDef.powerCost > 0)) {
        const cardOwner = boardState.players.find(p => p.id === card.ownerId)!;
        const readyRunes = cardOwner.runePool.filter(id => {
          const r = boardState.cards[id];
          return r && r.status === 'READY';
        });
        const allPoolRunes = cardOwner.runePool;

        // Cost reduction from structured abilities (Legion, auras, etc.)
        const spellCostReduction = getCostReduction(spellDef, boardState, card.ownerId, useGameStore.getState().cardDefs);
        // Board flag discount: NEXT_SPELL_COSTS_LESS
        let boardFlagDiscount = 0;
        const nextSpellCostFlag = boardFlagsRef.current['NEXT_SPELL_COSTS_LESS'];
        if (nextSpellCostFlag && nextSpellCostFlag.playerId === card.ownerId) {
          boardFlagDiscount = nextSpellCostFlag.amount ?? 1;
        }
        const spellEffectiveEnergy = Math.max(0, spellDef.energyCost - spellCostReduction - boardFlagDiscount);
        const spellPowerCost = spellDef.powerCost ?? 0;

        // Energy check: ready runes needed = energy - power (recycled runes cover both)
        const spellEnergyAfterPower = Math.max(0, spellEffectiveEnergy - spellPowerCost);
        if (readyRunes.length < spellEnergyAfterPower) {
          alert(`Not enough runes! ${cardOwner.name} needs ${spellEffectiveEnergy} energy (${spellPowerCost} power), has ${readyRunes.length} ready runes.`);
          return;
        }

        // Power cost: consume seal power first, then recycle matching domain runes (ready OR exhausted)
        let spellRunesRecycled = 0;
        if (spellPowerCost > 0) {
          const spellDomains = spellDef.domains ?? [];

          // Consume available seal power: domain-specific first, then GENERIC (Gold)
          let spellPowerRemaining = spellPowerCost;
          const currentSealPower = { ...useGameStore.getState().sealPower };
          for (const dom of spellDomains) {
            while (spellPowerRemaining > 0 && (currentSealPower[dom] ?? 0) > 0) {
              currentSealPower[dom]!--;
              spellPowerRemaining--;
              gameLog(`Seal power consumed: 1 ${dom}`);
            }
          }
          while (spellPowerRemaining > 0 && (currentSealPower['GENERIC'] ?? 0) > 0) {
            currentSealPower['GENERIC']!--;
            spellPowerRemaining--;
            gameLog(`Gold power consumed: 1 generic`);
          }
          useGameStore.setState({ sealPower: currentSealPower });

          // Remaining power: recycle matching runes (ready + exhausted)
          if (spellPowerRemaining > 0) {
            const matchingRunes = allPoolRunes.filter(id => {
              const r = boardState.cards[id];
              if (!r) return false;
              const rDef = r ? getCardDef(r.definitionId) : null;
              return rDef?.domains?.some((d: string) => spellDomains.includes(d as any));
            });

            if (matchingRunes.length < spellPowerRemaining) {
              alert(`Not enough matching power sources! Need ${spellPowerRemaining} more ${spellDomains.join('/')} rune(s) to recycle. (Tip: tap a seal first.)`);
              return;
            }

            const readyMatching = matchingRunes.filter(id => boardState.cards[id]?.status === 'READY');
            const exhaustedMatching = matchingRunes.filter(id => boardState.cards[id]?.status !== 'READY');
            const sortedMatching = [...readyMatching, ...exhaustedMatching];

            for (let i = 0; i < spellPowerRemaining && i < sortedMatching.length; i++) {
              dispatchBoardAction({ type: 'RECYCLE_RUNE', playerId: card.ownerId, runeInstanceId: sortedMatching[i]! });
              spellRunesRecycled++;
            }
          }
        }
        // Energy cost: exhaust remaining ready runes (minus those recycled for power)
        const spellEnergyOnly = Math.max(0, spellEffectiveEnergy - spellRunesRecycled);
        const updatedRunes = useGameStore.getState().boardState?.players.find(p => p.id === card.ownerId)?.runePool.filter(id => {
          const r = useGameStore.getState().boardState?.cards[id];
          return r && r.status === 'READY';
        }) ?? [];
        for (let i = 0; i < spellEnergyOnly && i < updatedRunes.length; i++) {
          dispatchBoardAction({ type: 'TAP_CARD', playerId: card.ownerId, cardInstanceId: updatedRunes[i]! });
        }
      }

      // Consume one-shot spell board flags
      {
        const costFlag = boardFlagsRef.current['NEXT_SPELL_COSTS_LESS'];
        if (costFlag && costFlag.playerId === card.ownerId) {
          delete boardFlagsRef.current['NEXT_SPELL_COSTS_LESS'];
          gameLog(`Board flag consumed: next spell costs less`);
        }
      }
      // NEXT_SPELL_BONUS_DAMAGE: will be consumed when the spell resolves
      // NEXT_SPELL_REPEAT: will be consumed when the spell resolves

      // Move spell from hand to graveyard (it lives in chain visually until resolved)
      dispatchBoardAction({
        type: 'MOVE_CARD', playerId: card.ownerId, cardInstanceId: cardId,
        toZone: { playerId: card.ownerId, zone: Zone.GRAVEYARD },
      });

      // Spell leaving hand is a discard event — fire ON_DISCARD globally (Jinx, etc.)
      fireGlobalTrigger('ON_DISCARD', card.ownerId);

      // Track cards played from hand (for Legion keyword)
      {
        const prev = useGameStore.getState().cardsPlayedThisTurn;
        useGameStore.setState({ cardsPlayedThisTurn: { ...prev, [card.ownerId]: (prev[card.ownerId] ?? 0) + 1 } });
      }

      // Probe structured engine to check if this spell needs targets
      const cardDefs = useGameStore.getState().cardDefs;
      const chainSpellDef = getCardDef(card.definitionId);
      const probeResult = chainSpellDef && hasStructuredAbilities(cardDefs, chainSpellDef.id, 'CAST')
        ? resolveCardEffects({
            boardState: useGameStore.getState().boardState!, cardDefs,
            sourceCardId: cardId, sourceOwnerId: card.ownerId,
            triggerKind: 'CAST',
          })
        : null;
      const targetsNeeded = probeResult?.needsTargets ? probeResult.remainingTargets : 0;
      const cardOwnerIdx = boardState.players.findIndex(p => p.id === card.ownerId);

      // Add to chain — caster keeps priority to play more spells before passing
      gameLog(`🃏 ${playerName(card.ownerId)} plays ${cardName(cardId)} to chain`);
      setChainCards(prev => [...prev, {
        cardId, targets: [], pendingTargets: targetsNeeded, ownerId: card.ownerId,
      }]);
      setConsecutivePasses(0);
      setChainPriority(cardOwnerIdx);
      fireGlobalTrigger('ON_PLAY_SPELL', card.ownerId);

      // During a showdown, notify board state that a reaction was played (resets consecutive passes)
      if (boardState.showdown && boardState.showdown.phase !== 'RESOLVING') {
        dispatchBoardAction({
          type: 'RESPOND_SHOWDOWN', playerId: card.ownerId, pass: false,
        });
      }

      // During a retreat, notify board state that a reaction was played (resets consecutive passes)
      if (boardState.retreat && boardState.retreat.phase !== 'RESOLVING') {
        dispatchBoardAction({
          type: 'RESPOND_RETREAT', playerId: card.ownerId, pass: false,
        });
      }

      // No eager effect application — effects resolve when spell resolves off the chain.
      // If targets needed, enter targeting mode using the engine's validTargetIds.
      if (targetsNeeded > 0 && probeResult) {
        let remaining = targetsNeeded;
        const validIds = new Set(probeResult.validTargetIds);
        setTimeout(() => {
          setTargetingSpell(cardId);
          useGameStore.setState({
            onTargetSelect: (targetCardId: string) => {
              // Validate target is in the engine's valid set
              if (validIds.size > 0 && !validIds.has(targetCardId)) {
                alert('Invalid target for this spell!');
                return;
              }

              remaining--;
              setChainCards(prev => prev.map(c => {
                if (c.cardId !== cardId) return c;
                return { ...c, targets: [...c.targets, targetCardId], pendingTargets: remaining };
              }));
              setTargetArrow({ fromId: cardId, toId: targetCardId });
              gameLog(`  → Target: ${cardName(targetCardId)}`);

              if (remaining <= 0) {
                setTargetingSpell(null);
                useGameStore.setState({ onTargetSelect: null });
              }
            }
          });
        }, 100);
      }
      return;
    }

    const target = parseDropZoneId(overId);
    if (!target) return;

    const card = boardState.cards[cardId];
    const def = card ? getCardDef(card.definitionId) : null;
    const isRune = def?.cardType === 'RUNE';
    const isFromHand = card?.zone === Zone.HAND;
    const isToPlayArea = target.zone === Zone.FIELD || target.zone === Zone.BASE;
    const isToRuneZone = target.zone === Zone.RUNE_POOL || target.zone === Zone.RUNE_DECK;

    // Zone legality checks (always enforced regardless of mode)
    if (card && def) {
      // Runes can only go to rune zones (pool, rune deck)
      if (isRune && !isToRuneZone && target.zone !== Zone.GRAVEYARD) return;
      // Non-rune cards cannot go to rune zones
      if (!isRune && isToRuneZone) return;
      // Rune cards cannot go to main deck, battlefield, hand, field
      if (isRune && (target.zone === Zone.DECK || isToPlayArea || target.battlefieldId || target.zone === Zone.HAND)) return;
      // Non-rune cards cannot go to rune deck
      if (!isRune && target.zone === Zone.RUNE_DECK) return;
      // Spells cannot go to battlefield/field/base — they go to chain only
      if (def.cardType === 'SPELL' && (isToPlayArea || target.battlefieldId)) return;
    }

    // Enforced mode rules
    if (gameMode === 'enforced') {
      // Units from hand must go to field first (not directly to battlefield)
      // Exception: cards with "You may play me to an open/occupied battlefield"
      if (isFromHand && target.battlefieldId && def?.cardType === 'UNIT') {
        const canPlayDirect = def.structuredAbilities?.some((a: any) =>
          a.effects.some((e: any) => e.type === 'PLAY_RESTRICTION_OVERRIDE')
        ) ?? false;
        if (!canPlayDirect) {
          alert('Units must be played to your base first, then moved to a battlefield on a later action.');
          return;
        }
      }
    }

    // Board flag check: "opponents can't play cards this turn"
    if (gameMode === 'enforced' && isFromHand && card) {
      const cantPlayFlag = boardFlagsRef.current['OPPONENTS_CANT_PLAY_CARDS'];
      if (cantPlayFlag && cantPlayFlag.playerId !== card.ownerId) {
        gameLog(`Blocked: opponents can't play cards this turn!`);
        return;
      }
    }

    // Cost check: energy (exhaust runes) + power (recycle matching domain rune) — enforced mode only
    if (gameMode === 'enforced' && isFromHand && isToPlayArea && def && (def.energyCost > 0 || def.powerCost > 0)) {
      const cardOwner = boardState.players.find(p => p.id === card!.ownerId)!;
      const readyRunes = cardOwner.runePool.filter(id => {
        const r = boardState.cards[id];
        return r && r.status === 'READY';
      });
      // All runes in pool (ready OR exhausted) — exhausted runes can still be recycled for power
      const allPoolRunes = cardOwner.runePool;

      // Cost reduction from structured abilities (Legion, cards played, trash, auras, etc.)
      const costReduction = getCostReduction(def, boardState, card!.ownerId, useGameStore.getState().cardDefs);
      const effectiveEnergyCost = Math.max(0, def.energyCost - costReduction);
      const effectivePowerCost = def.powerCost;

      // Energy check: only READY runes can be exhausted for energy.
      // But power-recycled runes also count toward energy, so check:
      // readyRunes >= energyCost - powerCost (since recycled runes cover both)
      const energyAfterPower = Math.max(0, effectiveEnergyCost - effectivePowerCost);
      if (readyRunes.length < energyAfterPower) {
        const discountNote = costReduction > 0 ? ` (-${costReduction} reduction)` : '';
        alert(`Not enough runes! ${cardOwner.name} needs ${effectiveEnergyCost}${discountNote} total (${effectivePowerCost} power), has ${readyRunes.length} ready runes.`);
        return;
      }

      // Track how many runes were recycled to calculate remaining energy correctly
      let runesRecycledForPower = 0;

      // Power cost: consume seal power first, then recycle matching domain runes (ready OR exhausted)
      if (effectivePowerCost > 0) {
        const cardDomains = def.domains ?? [];

        // Consume available seal power: domain-specific first, then GENERIC (Gold)
        let powerRemaining = def.powerCost;
        const currentSealPower = { ...useGameStore.getState().sealPower };
        for (const dom of cardDomains) {
          while (powerRemaining > 0 && (currentSealPower[dom] ?? 0) > 0) {
            currentSealPower[dom]!--;
            powerRemaining--;
            gameLog(`Seal power consumed: 1 ${dom}`);
          }
        }
        while (powerRemaining > 0 && (currentSealPower['GENERIC'] ?? 0) > 0) {
          currentSealPower['GENERIC']!--;
          powerRemaining--;
          gameLog(`Gold power consumed: 1 generic`);
        }
        useGameStore.setState({ sealPower: currentSealPower });

        // Remaining power: recycle matching runes (ready + exhausted)
        if (powerRemaining > 0) {
          const matchingRunes = allPoolRunes.filter(id => {
            const r = boardState.cards[id];
            if (!r) return false;
            const rDef = r ? getCardDef(r.definitionId) : null;
            return rDef?.domains?.some((d: string) => cardDomains.includes(d as any));
          });

          if (matchingRunes.length < powerRemaining) {
            alert(`Not enough matching power sources! Need ${powerRemaining} more ${cardDomains.join('/')} rune(s) to recycle. (Tip: tap a seal first.)`);
            return;
          }

          const readyMatching = matchingRunes.filter(id => boardState.cards[id]?.status === 'READY');
          const exhaustedMatching = matchingRunes.filter(id => boardState.cards[id]?.status !== 'READY');
          const sortedMatching = [...readyMatching, ...exhaustedMatching];

          const distinctDomains = new Set(sortedMatching.map(id => {
            const r = boardState.cards[id];
            const rDef = r ? getCardDef(r.definitionId) : null;
            return rDef?.domains?.[0] ?? '';
          }));
          if (sortedMatching.length <= powerRemaining || distinctDomains.size <= 1) {
            for (let i = 0; i < powerRemaining && i < sortedMatching.length; i++) {
              dispatchBoardAction({ type: 'RECYCLE_RUNE', playerId: card!.ownerId, runeInstanceId: sortedMatching[i]! });
              runesRecycledForPower++;
            }
          } else {
            setPendingPowerPlay({
              cardId, target, powerNeeded: powerRemaining,
              powerDomain: cardDomains.join('/'), cardOwnerId: card!.ownerId, selectedRuneIds: [],
            });
            return;
          }
        }
      }

      if (costReduction > 0) {
        gameLog(`Cost reduced! ${def.name} costs ${effectiveEnergyCost} instead of ${def.energyCost}`);
      }

      // Energy cost: exhaust ready runes (minus those already recycled for power)
      const energyOnly = Math.max(0, effectiveEnergyCost - runesRecycledForPower);
      const updatedState = useGameStore.getState().boardState;
      if (updatedState) {
        const updatedOwner = updatedState.players.find(p => p.id === card!.ownerId)!;
        const stillReady = updatedOwner.runePool.filter(id => {
          const r = updatedState.cards[id];
          return r && r.status === 'READY';
        });
        for (let i = 0; i < energyOnly && i < stillReady.length; i++) {
          dispatchBoardAction({ type: 'TAP_CARD', playerId: card!.ownerId, cardInstanceId: stillReady[i]! });
        }
      }
    }

    // Enforced movement rules
    if (gameMode === 'enforced') {
      // Moving to battlefield: unit must be ready (not exhausted)
      if (target.battlefieldId && card && card.status === 'EXHAUSTED' && !isFromHand) {
        alert('This unit is exhausted and cannot move until readied next turn.');
        return;
      }
      // Moving between battlefields: need Ganking keyword
      if (target.battlefieldId && card?.battlefieldId && card.battlefieldId !== target.battlefieldId) {
        const hasGanking = card.keywords.includes('GANKING') || card.gearKeywords.includes('GANKING');
        if (!hasGanking) {
          alert('Units need the Ganking keyword to move between battlefields. Move back to base first.');
          return;
        }
      }
    }

    // Dragging to rune deck puts card on top (index 0)
    const cardOwnerId = card?.ownerId ?? myId;
    const toIndex = target.zone === Zone.RUNE_DECK ? 0 : undefined;

    // In enforced mode, dragging a unit OFF a battlefield triggers a retreat declaration
    if (gameMode === 'enforced' && card?.battlefieldId && !target.battlefieldId && def?.cardType === 'UNIT') {
      dispatchBoardAction({
        type: 'DECLARE_RETREAT', playerId: cardOwnerId, cardInstanceId: cardId,
      });
      return;
    }

    dispatchBoardAction({
      type: 'MOVE_CARD', playerId: cardOwnerId, cardInstanceId: cardId,
      toZone: { playerId: target.playerId, zone: target.zone, battlefieldId: target.battlefieldId },
      toIndex,
    });

    // Move triggers (not from hand)
    if (!isFromHand && def?.cardType === 'UNIT' && (isToPlayArea || target.battlefieldId)) {
      fireTrigger('ON_MOVE', cardId, cardOwnerId);
      if (target.battlefieldId) {
        fireTrigger('ON_MOVE_TO_BATTLEFIELD', cardId, cardOwnerId);
      }
    }

    // Discard from hand to graveyard
    if (isFromHand && target.zone === Zone.GRAVEYARD) {
      fireTrigger('ON_DISCARD', cardId, cardOwnerId);
      fireTrigger('ON_DISCARD_SELF', cardId, cardOwnerId);
      // Fire ON_DISCARD globally for field cards that react to discards (Jinx, etc.)
      fireGlobalTrigger('ON_DISCARD', cardOwnerId);
    }

    // Death: unit moved from field/base to graveyard (not from hand)
    if (!isFromHand && target.zone === Zone.GRAVEYARD && def?.cardType === 'UNIT'
        && (card?.zone === Zone.FIELD || card?.zone === Zone.BASE)) {
      fireTrigger('ON_DEATH', cardId, cardOwnerId);
      fireGlobalTrigger('ON_FRIENDLY_DEATH', cardOwnerId);
    }

    // Track cards played from hand (for Legion keyword)
    if (isFromHand && isToPlayArea) {
      const prev = useGameStore.getState().cardsPlayedThisTurn;
      useGameStore.setState({ cardsPlayedThisTurn: { ...prev, [cardOwnerId]: (prev[cardOwnerId] ?? 0) + 1 } });
    }

    // Showdown is NOT auto-declared when units enter a battlefield.
    // The player must click the "Showdown!" button when ready, allowing
    // them to move multiple units to the battlefield first.

    // Auto-exhaust cards on movement — but NOT when staying in the same zone (e.g. base to base rearranging)
    const stayingInBase = !isFromHand && !card?.battlefieldId && !target.battlefieldId
      && (card?.zone === Zone.FIELD || card?.zone === Zone.BASE)
      && (target.zone === Zone.FIELD || target.zone === Zone.BASE);
    if ((isToPlayArea || target.battlefieldId || target.zone === Zone.FIELD) && !stayingInBase) {
      // Board flag: NEXT_UNIT_ENTERS_READY — skip exhaustion for units played
      let unitEntersReady = false;
      if (isFromHand && def?.cardType === 'UNIT') {
        const enterReadyFlag = boardFlagsRef.current['NEXT_UNIT_ENTERS_READY'];
        if (enterReadyFlag && enterReadyFlag.playerId === cardOwnerId) {
          unitEntersReady = true;
          // Only consume flag if it's a one-shot (no duration). THIS_TURN flags persist.
          if (!enterReadyFlag.duration || enterReadyFlag.duration !== 'THIS_TURN') {
            delete boardFlagsRef.current['NEXT_UNIT_ENTERS_READY'];
          }
          gameLog(`${def.name} enters ready! (${enterReadyFlag.duration === 'THIS_TURN' ? 'all units this turn' : 'one-shot'})`);
        }
      }

      // Gear enters play untapped (ready) — skip exhaustion
      if (def?.cardType !== 'GEAR' && !unitEntersReady) {
        dispatchBoardAction({
          type: 'TAP_CARD', playerId: cardOwnerId, cardInstanceId: cardId,
        });
      }

      // Feature 1: Hidden — offer to play unit face-down when it has [Hidden]
      let playedFaceDown = false;
      if (isFromHand && def?.cardType === 'UNIT' && defHasKeyword(def, 'HIDDEN')) {
        if (confirm(`${def.name} has [Hidden]. Play it face-down?`)) {
          dispatchBoardAction({ type: 'FLIP_CARD', playerId: cardOwnerId, cardInstanceId: cardId, faceDown: true });
          playedFaceDown = true;
          gameLog(`${def.name} played face-down (Hidden)`);
        }
      }

      // Feature 2: Equip — gear with [Equip] plays to field and can be equipped later via ability button on the card
      if (isFromHand && def?.cardType === 'GEAR' && defHasKeyword(def, 'EQUIP')) {
        gameLog(`${def.name} enters play — use its Equip ability to attach to a unit`);
      }

      // Feature 5 (Quick-Draw): gear with [Quick-Draw] played during showdown/retreat enters targeting to attach
      if (isFromHand && def?.cardType === 'GEAR' && defHasKeyword(def, 'QUICK_DRAW') && (boardState.showdown || boardState.retreat)) {
        const qdGearId = cardId;
        const qdGearDef = def;
        const qdGearMight = qdGearDef.might ?? 0;
        const qdGearKeywords = parseInnateKeywords(qdGearDef);
        gameLog(`${qdGearDef.name} Quick-Draw! Select a friendly unit to equip`);
        setTargetingSpell(qdGearId);
        useGameStore.setState({
          onTargetSelect: (targetCardId: string) => {
            const targetCard = useGameStore.getState().boardState?.cards[targetCardId];
            if (!targetCard || targetCard.ownerId !== cardOwnerId) {
              alert('Must equip to a friendly unit!');
              return;
            }
            dispatchBoardAction({
              type: 'ATTACH_CARD', playerId: cardOwnerId,
              gearInstanceId: qdGearId, targetInstanceId: targetCardId,
              mightBonus: qdGearMight, keywords: qdGearKeywords,
            });
            gameLog(`${qdGearDef.name} Quick-Draw equipped to ${cardName(targetCardId)}`);
            setTargetingSpell(null);
            useGameStore.setState({ onTargetSelect: null });
          },
        });
      }

      // Seal energy: when gear with [Add] is played, untap a matching rune
      if (def?.cardType === 'GEAR' && defHasKeyword(def, 'ADD')) {
        const gearDomains = def.domains ?? [];
        const gearOwner = boardState.players.find(p => p.id === cardOwnerId);
        if (gearOwner) {
          const exhaustedMatchingRune = gearOwner.runePool.find(id => {
            const r = boardState.cards[id];
            if (!r || r.status !== 'EXHAUSTED') return false;
            const rDef = getCardDef(r.definitionId);
            return rDef?.domains?.some((d: string) => gearDomains.includes(d as any));
          });
          if (exhaustedMatchingRune) {
            dispatchBoardAction({ type: 'UNTAP_CARD', playerId: cardOwnerId, cardInstanceId: exhaustedMatchingRune });
            gameLog(`Seal: ${def.name} untaps a ${(def.domains ?? []).join('/')} rune`);
          }
        }
      }

      // Apply innate keywords + ETB effects via structured engine or legacy parser
      if (def?.text && (def.cardType === 'UNIT' || def.cardType === 'GEAR')) {
        const cardDefs = useGameStore.getState().cardDefs;

        // ── Apply innate keywords (ALWAYS trigger) ──
        if (hasStructuredAbilities(cardDefs, def.id, 'ALWAYS')) {
          const kwResult = resolveCardEffects({
            boardState: useGameStore.getState().boardState!,
            cardDefs, sourceCardId: cardId, sourceOwnerId: cardOwnerId,
            triggerKind: 'ALWAYS',
          });
          for (const action of kwResult.actions) dispatchBoardAction(action);
        } else {
          // Legacy: parse keywords from text
          const innateKeywords = parseInnateKeywords(def);
          for (const kw of innateKeywords) {
            dispatchBoardAction({ type: 'ADD_KEYWORD', playerId: cardOwnerId, cardInstanceId: cardId, keyword: kw });
          }
        }

        // ── ETB triggers — only when played from hand, skip if played face-down (Hidden) ──
        if (isFromHand && !playedFaceDown) {
          try {
            const currentState = useGameStore.getState().boardState!;

            const hasEngine = hasStructuredAbilities(cardDefs, def.id, 'ETB');
            if (hasEngine) {
              const result = resolveCardEffects({
                boardState: currentState, cardDefs,
                sourceCardId: cardId, sourceOwnerId: cardOwnerId,
                triggerKind: 'ETB',
              });
              handleEffectResult(result, cardOwnerId, cardId, `ETB: ${def.name}`);
            }
            // No legacy ETB fallback — if no structured ETB, the card simply has no ETB effect.
          } catch (err) {
            console.error('[ETB ERROR]', err);
          }

          // Vision keyword: look at top card of deck, may recycle it
          const hasVision = defHasKeyword(def, 'VISION');
          if (hasVision) {
            const visionPlayer = useGameStore.getState().boardState?.players.find(p => p.id === cardOwnerId);
            if (visionPlayer && visionPlayer.deck.length > 0) {
              const isBotVision = isBotId(cardOwnerId);
              if (isBotVision) {
                gameLog(`🤖 Bot peeks at top card (Vision: ${def.name})`);
              } else {
                const topCard = visionPlayer.deck[0]!;
                setDeckPeek({ playerId: cardOwnerId, revealed: [topCard], maxPeek: 1, mode: 'vision', sourceName: `${def.name} (Vision)` });
                gameLog(`Vision: ${def.name} — peek at top card of deck`);
              }
            }
          }

          // ETB: "Return a [type] from trash" and "Play from trash" — read from structuredAbilities
          if (def.structuredAbilities) {
            const etbTriggers = ['ETB', 'ON_ETB_OR_HOLD', 'ON_ETB_OR_CONQUER'];
            const etbAbilities = def.structuredAbilities.filter((a: any) => etbTriggers.includes(a.trigger.kind));
            let hasReturnFromTrash = false;
            const isBotEtb = isBotId(cardOwnerId);
            for (const ab of etbAbilities) {
              for (const eff of ab.effects) {
                if ((eff as any).type === 'RETURN_FROM_TRASH') {
                  hasReturnFromTrash = true;
                  const cardFilter = (eff as any).cardFilter ?? 'UNIT';
                  if (isBotEtb) {
                    // Bot auto-picks highest-cost matching card from graveyard
                    const cdefs = useGameStore.getState().cardDefs;
                    const botPlayer = useGameStore.getState().boardState?.players.find(p => p.id === cardOwnerId);
                    if (botPlayer) {
                      const candidates = botPlayer.graveyard
                        .map(id => ({ id, card: useGameStore.getState().boardState?.cards[id] }))
                        .filter(({ card }) => {
                          if (!card) return false;
                          const d = cdefs.get(card.definitionId);
                          return d && (cardFilter === 'ANY' || d.cardType === cardFilter);
                        })
                        .map(({ id, card }) => ({ id, cost: cdefs.get(card!.definitionId)?.energyCost ?? 0 }))
                        .sort((a, b) => b.cost - a.cost);
                      if (candidates.length > 0) {
                        dispatchBoardAction({ type: 'MOVE_CARD', playerId: cardOwnerId, cardInstanceId: candidates[0]!.id,
                          toZone: { playerId: cardOwnerId, zone: Zone.HAND } });
                        gameLog(`🤖 Bot returns a card from graveyard (${def.name})`);
                      }
                    }
                  } else {
                    setGraveyardView({ playerId: cardOwnerId, filter: cardFilter, selectMode: 'return-to-hand', sourceName: def.name });
                    gameLog(`${def.name}: choose a ${cardFilter.toLowerCase()} from graveyard`);
                  }
                } else if ((eff as any).type === 'PLAY_FROM_TRASH' && !hasReturnFromTrash) {
                  const cardFilter = (eff as any).cardFilter ?? 'UNIT';
                  const maxEnergyCost = (eff as any).maxEnergyCost ?? undefined;
                  const shouldRecycle = (eff as any).description?.toLowerCase().includes('recycle') ?? false;
                  if (isBotEtb) {
                    // Bot auto-picks highest-cost matching card from graveyard to play
                    const cdefs = useGameStore.getState().cardDefs;
                    const botPlayer = useGameStore.getState().boardState?.players.find(p => p.id === cardOwnerId);
                    if (botPlayer) {
                      const candidates = botPlayer.graveyard
                        .map(id => ({ id, card: useGameStore.getState().boardState?.cards[id] }))
                        .filter(({ card }) => {
                          if (!card) return false;
                          const d = cdefs.get(card.definitionId);
                          if (!d) return false;
                          if (cardFilter !== 'ANY' && d.cardType !== cardFilter) return false;
                          if (maxEnergyCost != null && (d.energyCost ?? 0) > maxEnergyCost) return false;
                          return true;
                        })
                        .map(({ id, card }) => ({ id, cost: cdefs.get(card!.definitionId)?.energyCost ?? 0 }))
                        .sort((a, b) => b.cost - a.cost);
                      if (candidates.length > 0) {
                        dispatchBoardAction({ type: 'MOVE_CARD', playerId: cardOwnerId, cardInstanceId: candidates[0]!.id,
                          toZone: { playerId: cardOwnerId, zone: Zone.FIELD } });
                        gameLog(`🤖 Bot plays a card from graveyard (${def.name})`);
                      }
                    }
                  } else {
                    setGraveyardView({
                      playerId: cardOwnerId, filter: cardFilter, maxEnergyCost,
                      selectMode: 'play-from-trash', recycleAfterPlay: shouldRecycle,
                    });
                    gameLog(`ETB: ${def.name} — choose a ${cardFilter.toLowerCase()}${maxEnergyCost != null ? ` (cost ≤ ${maxEnergyCost})` : ''} from graveyard to play`);
                  }
                }
              }
            }

            // "Look at top N cards" ETB — from LOOK_TOP effect in structured abilities
            if (!hasVision) {
              for (const ab of etbAbilities) {
                const lookEffect = ab.effects.find((e: any) => e.type === 'LOOK_TOP') as any;
                if (lookEffect) {
                  const peekCount = lookEffect.count ?? 3;
                  const peekPlayer = useGameStore.getState().boardState?.players.find(p => p.id === cardOwnerId);
                  if (peekPlayer && peekPlayer.deck.length > 0) {
                    const topCards = peekPlayer.deck.slice(0, Math.min(peekCount, peekPlayer.deck.length));
                    // Auto-resolve for bot player
                    const isBotOwner = isBotId(cardOwnerId);
                    if (isBotOwner) {
                      // Bot picks highest-cost card, recycles the rest
                      const cdefs = useGameStore.getState().cardDefs;
                      const scored = topCards.map(id => {
                        const c = useGameStore.getState().boardState?.cards[id];
                        const d = c ? cdefs.get(c.definitionId) : null;
                        return { id, cost: d?.energyCost ?? 0 };
                      }).sort((a, b) => b.cost - a.cost);
                      const picked = scored[0]?.id;
                      if (picked) {
                        dispatchBoardAction({ type: 'MOVE_CARD', playerId: cardOwnerId, cardInstanceId: picked,
                          toZone: { playerId: cardOwnerId, zone: Zone.HAND } });
                        for (const card of topCards) {
                          if (card !== picked) {
                            dispatchBoardAction({ type: 'MOVE_CARD', playerId: cardOwnerId, cardInstanceId: card,
                              toZone: { playerId: cardOwnerId, zone: Zone.DECK } });
                          }
                        }
                        gameLog(`🤖 Bot picks a card from top ${topCards.length} (ETB)`);
                      }
                    } else {
                      // Check if any sibling effect suggests "pick 1" (DRAW or REVEAL_TOP + draw)
                      const hasPick = ab.effects.some((e: any) => e.type === 'DRAW' || e.type === 'REVEAL_TOP');
                      setDeckPeek({
                        playerId: cardOwnerId,
                        revealed: topCards,
                        maxPeek: peekCount,
                        mode: hasPick ? 'pick1' : 'browse',
                        sourceName: def.name,
                      });
                      gameLog(`ETB: ${def.name} — look at top ${topCards.length} cards`);
                    }
                  }
                  break;
                }
              }
            }
          }

          // Feature 3: Weaponmaster — after ETB, check if unit has [Weaponmaster] to auto-equip unattached gear
          if (def.cardType === 'UNIT' && defHasKeyword(def, 'WEAPONMASTER')) {
            const wmState = useGameStore.getState().boardState;
            if (wmState) {
              const wmOwner = wmState.players.find(p => p.id === cardOwnerId);
              if (wmOwner) {
                // Find unattached GEAR cards on field/base belonging to this player
                const unattachedGear = [...wmOwner.field, ...wmOwner.base].filter(gId => {
                  const gc = wmState.cards[gId];
                  if (!gc || gc.ownerId !== cardOwnerId) return false;
                  const gDef = getCardDef(gc.definitionId);
                  if (!gDef || gDef.cardType !== 'GEAR') return false;
                  return !gc.attachedTo; // not already attached
                });
                if (unattachedGear.length > 0) {
                  if (isBotId(cardOwnerId)) {
                    // Bot auto-equips the first unattached gear
                    const gearId = unattachedGear[0]!;
                    const gDef = getCardDef(wmState.cards[gearId]!.definitionId);
                    if (gDef) {
                      const wmMight = gDef.might ?? 0;
                      const wmKw = parseInnateKeywords(gDef);
                      dispatchBoardAction({
                        type: 'ATTACH_CARD', playerId: cardOwnerId,
                        gearInstanceId: gearId, targetInstanceId: cardId,
                        mightBonus: wmMight, keywords: wmKw,
                      });
                      gameLog(`🤖 Weaponmaster: ${gDef.name} auto-equipped to ${def.name}`);
                    }
                  } else {
                    const unitIdForWm = cardId;
                    gameLog(`Weaponmaster: ${def.name} — select a gear to attach`);
                    setTargetingSpell(unitIdForWm);
                    useGameStore.setState({
                      onTargetSelect: (gearTargetId: string) => {
                        const gc = useGameStore.getState().boardState?.cards[gearTargetId];
                        if (!gc || gc.ownerId !== cardOwnerId) {
                          alert('Must select your own unattached gear!');
                          return;
                        }
                        const gDef = getCardDef(gc.definitionId);
                        if (!gDef || gDef.cardType !== 'GEAR') {
                          alert('Must select a gear card!');
                          return;
                        }
                        const wmMight = gDef.might ?? 0;
                        const wmKw = parseInnateKeywords(gDef);
                        dispatchBoardAction({
                          type: 'ATTACH_CARD', playerId: cardOwnerId,
                          gearInstanceId: gearTargetId, targetInstanceId: unitIdForWm,
                          mightBonus: wmMight, keywords: wmKw,
                        });
                        gameLog(`Weaponmaster: ${gDef.name} equipped to ${def.name}`);
                        setTargetingSpell(null);
                        useGameStore.setState({ onTargetSelect: null });
                      },
                    });
                  }
                }
              }
            }
          }

          // ON_PLAY_UNIT trigger after ETB processing
          fireGlobalTrigger('ON_PLAY_UNIT', cardOwnerId);
        }
      }
    }
  }, [boardState, playerIndex, dispatchBoardAction, getCardDef]);


  // Resolve the TOP spell on the chain (LIFO — last played resolves first).
  // Effects are NOT eagerly applied — they resolve here via resolveCardEffects('CAST').
  // Counter spells just remove the countered spell (no reversal needed since nothing was applied).
  // When chain is empty, do a death check cleanup.
  const resolveTopOfChain = () => {
    if (!boardState || chainCards.length === 0) return;

    const topEntry = chainCards[chainCards.length - 1]!;
    const spellCard = boardState.cards[topEntry.cardId];
    const spellDef = spellCard ? getCardDef(spellCard.definitionId) : null;
    const cardDefs = useGameStore.getState().cardDefs;

    // Check if this is a counter spell via structured abilities
    const isCounter = spellDef?.structuredAbilities?.some(a =>
      a.effects.some((e: any) => e.type === 'COUNTER')
    ) ?? false;

    if (isCounter) {
      // Counter spell: the countered spell's effects were never applied, so just remove both
      const counteredCardId = topEntry.targets[0];
      const counteredEntry = chainCards.find(e => e.cardId === counteredCardId);
      if (counteredEntry) {
        gameLog(`🚫 ${cardName(topEntry.cardId)} counters ${cardName(counteredCardId!)}`);
        setChainCards(prev => prev.filter(e => e.cardId !== topEntry.cardId && e.cardId !== counteredCardId));
      } else {
        gameLog(`✅ ${cardName(topEntry.cardId)} resolves (counter — no valid target)`);
        setChainCards(prev => prev.filter(e => e.cardId !== topEntry.cardId));
      }
    } else {
      // Normal spell: remove from chain, then resolve effects through structured engine
      gameLog(`✅ ${cardName(topEntry.cardId)} resolves`);
      setChainCards(prev => prev.slice(0, -1));

      // Resolve CAST effects through structured engine
      const castResult = resolveCardEffects({
        boardState: useGameStore.getState().boardState!, cardDefs,
        sourceCardId: topEntry.cardId, sourceOwnerId: topEntry.ownerId,
        triggerKind: 'CAST', selectedTargets: topEntry.targets,
      });

      handleEffectResult(castResult, topEntry.ownerId, topEntry.cardId, `  CAST: ${spellDef?.name ?? '?'}`);

      // Board flag: NEXT_SPELL_BONUS_DAMAGE — deal 1 extra damage from this spell
      const bonusDmgFlag = boardFlagsRef.current['NEXT_SPELL_BONUS_DAMAGE'];
      if (bonusDmgFlag && bonusDmgFlag.playerId === topEntry.ownerId) {
        // If the spell dealt damage to targets, deal 1 bonus damage to each target
        for (const tid of topEntry.targets) {
          const tCard = useGameStore.getState().boardState?.cards[tid];
          if (tCard && tCard.zone === Zone.FIELD) {
            dispatchBoardAction({ type: 'SET_DAMAGE', playerId: topEntry.ownerId, cardInstanceId: tid, damage: tCard.damage + 1 });
            gameLog(`  Bonus damage: +1 to ${cardName(tid)}`);
          }
        }
        delete boardFlagsRef.current['NEXT_SPELL_BONUS_DAMAGE'];
        gameLog(`Board flag consumed: next spell bonus damage`);
      }

      // Track if we need repeat prompt (show repeat AFTER peek closes)
      let showRepeat = false;
      if (spellDef && defHasKeyword(spellDef, 'REPEAT')) {
        showRepeat = true;
      }

      // Board flag: NEXT_SPELL_REPEAT — give this spell [Repeat] even if it doesn't have it
      const repeatFlag = boardFlagsRef.current['NEXT_SPELL_REPEAT'];
      if (repeatFlag && repeatFlag.playerId === topEntry.ownerId && !showRepeat) {
        showRepeat = true;
        delete boardFlagsRef.current['NEXT_SPELL_REPEAT'];
        gameLog(`Board flag consumed: next spell has [Repeat]`);
      }

      if (showRepeat && spellDef) {
        if (!deckPeek) {
          const freshState = useGameStore.getState().boardState;
          const freshOwner = freshState?.players.find(p => p.id === topEntry.ownerId);
          const freshReady = freshOwner?.runePool.filter(id => {
            const r = freshState?.cards[id];
            return r && r.status === 'READY';
          }) ?? [];

          // Check for repeat cost discounts (Ezreal Prodigy, Marai Spire, OPTIONAL_ADDITIONAL_COST)
          let repeatDiscount = 0;
          const discountSources: string[] = [];
          if (freshState && freshOwner) {
            const cardDefs = useGameStore.getState().cardDefs;
            for (const [, fc] of Object.entries(freshState.cards)) {
              if (fc.ownerId !== topEntry.ownerId) continue;
              if (fc.zone !== Zone.FIELD && fc.zone !== Zone.BASE) continue;
              const fcDef = cardDefs.get(fc.definitionId);
              if (!fcDef?.structuredAbilities) continue;
              for (const ab of fcDef.structuredAbilities) {
                if (ab.trigger.kind !== 'STATIC') continue;
                for (const eff of ab.effects) {
                  // COST_MODIFIER_AURA with REPEAT_COSTS
                  if ((eff as any).type === 'COST_MODIFIER_AURA' && (eff as any).appliesTo === 'REPEAT_COSTS') {
                    const amt = Math.abs((eff as any).amount ?? 1);
                    repeatDiscount += amt;
                    discountSources.push(`${fcDef.name} (-${amt})`);
                  }
                  // OPTIONAL_ADDITIONAL_COST (Ezreal Prodigy — reduces optional/repeat costs)
                  if ((eff as any).type === 'OPTIONAL_ADDITIONAL_COST' && (eff as any).costDescription?.includes('cost')) {
                    repeatDiscount += 1;
                    discountSources.push(`${fcDef.name} (-1)`);
                  }
                }
              }
            }
          }

          const repeatEnergyCost = Math.max(0, (spellDef.energyCost ?? 0) - repeatDiscount);
          const repeatPowerCost = Math.max(0, (spellDef.powerCost ?? 0) - repeatDiscount);

          // If the spell owner is a bot, auto-decide repeat (don't show prompt to human)
          if (isBotId(topEntry.ownerId)) {
            if (freshReady.length >= repeatEnergyCost) {
              // Bot auto-pays and repeats
              const allRunes = freshOwner?.runePool ?? [];
              const spellDomains = spellDef.domains ?? [];
              // Pay power cost first (prefer exhausted runes)
              let remaining = repeatPowerCost;
              const matching = allRunes.filter(id => {
                const r = freshState?.cards[id];
                const rDef = r ? getCardDef(r.definitionId) : null;
                return rDef?.domains?.some((d: string) => spellDomains.includes(d as any));
              }).sort((a, b) => {
                const sa = freshState?.cards[a]?.status === 'READY' ? 1 : 0;
                const sb = freshState?.cards[b]?.status === 'READY' ? 1 : 0;
                return sa - sb; // exhausted first
              });
              for (let i = 0; i < remaining && i < matching.length; i++) {
                dispatchBoardAction({ type: 'RECYCLE_RUNE', playerId: topEntry.ownerId, runeInstanceId: matching[i]! });
              }
              // Pay energy cost
              const energyOnly = Math.max(0, repeatEnergyCost - repeatPowerCost);
              const readyAfter = (freshOwner?.runePool ?? []).filter(id => {
                const r = useGameStore.getState().boardState?.cards[id];
                return r && r.status === 'READY';
              });
              for (let i = 0; i < energyOnly && i < readyAfter.length; i++) {
                dispatchBoardAction({ type: 'TAP_CARD', playerId: topEntry.ownerId, cardInstanceId: readyAfter[i]! });
              }
              // Re-resolve spell
              const spellCardEntry = Object.entries(freshState!.cards).find(([, c]) =>
                c.definitionId === spellDef.id && c.ownerId === topEntry.ownerId
              );
              if (spellCardEntry) {
                const result = resolveCardEffects({
                  boardState: useGameStore.getState().boardState!, cardDefs: useGameStore.getState().cardDefs,
                  sourceCardId: spellCardEntry[0], sourceOwnerId: topEntry.ownerId,
                  triggerKind: 'CAST', selectedTargets: topEntry.targets,
                });
                handleEffectResult(result, topEntry.ownerId, spellCardEntry[0], `🔁 ${spellDef.name} repeated (bot)`);
              }
              gameLog(`🤖 Bot repeats ${spellDef.name}`);
            }
          } else if (freshReady.length >= repeatEnergyCost) {
            setRepeatPrompt({
              spellDefId: spellDef.id,
              spellName: spellDef.name,
              ownerId: topEntry.ownerId,
              energyCost: repeatEnergyCost,
              powerCost: repeatPowerCost,
              targets: topEntry.targets,
              triggerKind: 'CAST',
              discountSources,
            });
            if (repeatDiscount > 0) {
              gameLog(`  💎 Repeat cost reduced by ${repeatDiscount} (${spellDef.energyCost} → ${repeatEnergyCost}) from: ${discountSources.join(', ')}`);
            }
          }
        }
      }
    }

    setTargetArrow(null);
    setConsecutivePasses(0);
  };

  // Auto-continue resolving chain: when chain has cards and consecutivePasses is 0
  // (just finished resolving a spell), keep resolving without requiring new passes
  React.useEffect(() => {
    if (chainCards.length === 0) return;
    // Only auto-continue if passes were just reset (a spell just resolved)
    // and no spell needs targeting
    const hasPending = chainCards.some(c => c.pendingTargets > 0);
    if (hasPending) return;
    // Check that nobody currently has explicit chain priority (fresh after resolve)
    if (consecutivePasses !== 0) return;
    // Auto-resolve next spell after a short delay for visual feedback
    const timer = setTimeout(() => {
      resolveTopOfChain();
    }, 500);
    return () => clearTimeout(timer);
  }, [chainCards.length, consecutivePasses]);

  // Check if chain is now empty — if so, run death check cleanup
  React.useEffect(() => {
    if (chainCards.length > 0) return;
    // Chain just became empty — do cleanup
    setTimeout(() => {
      const finalState = useGameStore.getState().boardState;
      if (!finalState) return;

      // Board flag: ALL_DAMAGE_KILLS — any damaged unit dies
      const allDamageKills = !!boardFlagsRef.current['ALL_DAMAGE_KILLS'];

      const dyingOwners = new Set<string>();
      for (const [id, card] of Object.entries(finalState.cards)) {
        const def = getCardDef(card.definitionId);
        if (def?.cardType !== 'UNIT') continue;
        if (def.might === null) continue;

        const effectiveMight = (def.might ?? 0) + card.mightModifier + card.gearMightBonus;
        const shouldDie = effectiveMight <= 0 || card.damage >= effectiveMight
          || (allDamageKills && card.damage > 0);

        if (shouldDie) {
          if (card.zone === Zone.FIELD || card.zone === Zone.BASE) {
            // Check SAVE_ALLY: can a friendly card prevent this death?
            let saved = false;
            const saveIdx = saveAllyRef.current.findIndex(sa => sa.playerId === card.ownerId && sa.sourceCardId !== id);
            if (saveIdx >= 0) {
              const sa = saveAllyRef.current[saveIdx]!;
              // Save the unit: heal damage, recall to base
              dispatchBoardAction({ type: 'SET_DAMAGE', playerId: card.ownerId, cardInstanceId: id, damage: 0 });
              dispatchBoardAction({ type: 'TAP_CARD', playerId: card.ownerId, cardInstanceId: id });
              dispatchBoardAction({
                type: 'MOVE_CARD', playerId: card.ownerId, cardInstanceId: id,
                toZone: { playerId: card.ownerId, zone: Zone.FIELD },
              });
              gameLog(`Save ally: ${cardName(sa.sourceCardId)} saves ${cardName(id)}!`);
              // If SACRIFICE mode, kill the save source
              if (sa.mode === 'SACRIFICE') {
                const saveSource = finalState.cards[sa.sourceCardId];
                if (saveSource) {
                  dispatchBoardAction({
                    type: 'MOVE_CARD', playerId: saveSource.ownerId, cardInstanceId: sa.sourceCardId,
                    toZone: { playerId: saveSource.ownerId, zone: Zone.GRAVEYARD },
                  });
                  gameLog(`${cardName(sa.sourceCardId)} is sacrificed to save ${cardName(id)}`);
                }
              }
              // Remove the save-ally registration (one-shot)
              saveAllyRef.current = saveAllyRef.current.filter((_, i) => i !== saveIdx);
              saved = true;
            }

            if (!saved) {
              // Detach gear before unit goes to graveyard — gear returns to field
              if (card.attachments?.length) {
                for (const gearId of card.attachments) {
                  dispatchBoardAction({ type: 'DETACH_CARD', playerId: card.ownerId, gearInstanceId: gearId });
                  gameLog(`  🔧 ${cardName(gearId)} detached — returns to field`);
                }
              }
              fireTrigger('ON_DEATH', id, card.ownerId);
              dyingOwners.add(card.ownerId);
              gameLog(`💀 ${cardName(id)} dies (${card.damage} damage, ${effectiveMight} effective might${allDamageKills ? ', ALL_DAMAGE_KILLS active' : ''})`);
              dispatchBoardAction({
                type: 'MOVE_CARD', playerId: card.ownerId, cardInstanceId: id,
                toZone: { playerId: card.ownerId, zone: Zone.GRAVEYARD },
              });
            }
          }
        }
      }
      for (const ownerId of dyingOwners) {
        fireGlobalTrigger('ON_FRIENDLY_DEATH', ownerId);
      }
    }, 100);
    useGameStore.setState({ chainPriorityPlayerId: null });
  }, [chainCards.length === 0]);

  // End turn: cleanup current player, then pass (useEffect handles start-of-turn for next player)
  const handleEndTurn = () => {
    if (!boardState) return;
    const currentPlayer = boardState.players[boardState.activePlayerIndex]!;

    // End of turn cleanup: heal damage, clear "this turn" effects for ALL units
    // Per rules: damage clears and temp effects expire at end of each turn
    for (const player of boardState.players) {
      for (const cardId of [...player.field, ...player.base]) {
        const card = boardState.cards[cardId];
        if (!card) continue;
        if (card.damage > 0) {
          dispatchBoardAction({ type: 'SET_DAMAGE', playerId: card.ownerId, cardInstanceId: cardId, damage: 0 });
        }
        if (card.mightModifier !== 0) {
          dispatchBoardAction({ type: 'SET_MIGHT_MODIFIER', playerId: card.ownerId, cardInstanceId: cardId, modifier: 0 });
        }
        for (const kw of card.keywords) {
          dispatchBoardAction({ type: 'REMOVE_KEYWORD', playerId: card.ownerId, cardInstanceId: cardId, keyword: kw });
        }
        if (card.statusMarkers.includes('STUNNED')) {
          dispatchBoardAction({ type: 'REMOVE_STATUS_MARKER', playerId: card.ownerId, cardInstanceId: cardId, marker: 'STUNNED' });
        }
        if (card.statusMarkers.includes('TEMPORARY')) {
          dispatchBoardAction({
            type: 'MOVE_CARD', playerId: card.ownerId, cardInstanceId: cardId,
            toZone: { playerId: card.ownerId, zone: Zone.GRAVEYARD },
          });
        }
      }
    }

    // Clear expired board flags (THIS_TURN duration)
    const currentTurn = turnCountRef.current;
    const newFlags: typeof boardFlagsRef.current = {};
    for (const [flag, data] of Object.entries(boardFlagsRef.current)) {
      if (data.duration === 'THIS_TURN' && data.setOnTurn <= currentTurn) continue; // expired
      newFlags[flag] = data;
    }
    boardFlagsRef.current = newFlags;
    turnCountRef.current = currentTurn + 1;

    // Clear save-ally registrations at end of turn (they are per-card presence, not per-turn, but
    // cards that left play would have stale entries)
    saveAllyRef.current = saveAllyRef.current.filter(sa => {
      const c = useGameStore.getState().boardState?.cards[sa.sourceCardId];
      return c && (c.zone === Zone.FIELD || c.zone === Zone.BASE);
    });

    // Pass turn — the useEffect watching activePlayerIndex will handle ABCD for next player
    dispatchBoardAction({ type: 'PASS_TURN', playerId: currentPlayer.id });
  };

  if (!boardState) return <div style={s.loading}>Loading...</div>;

  const myPlayer = boardState.players[playerIndex]!;
  const oppIndex = playerIndex === 0 ? 1 : 0;
  const oppPlayer = boardState.players[oppIndex]!;
  const isMyTurn = boardState.activePlayerIndex === playerIndex;
  const activeDragCard = activeDragId ? boardState.cards[activeDragId] : null;

  // All hand cards are always interactive — drag validation handles illegal plays
  const playableCardIds = React.useMemo(() => {
    return new Set(myPlayer.hand);
  }, [myPlayer.hand]);

  // ── Battlefield Selection Phase ──
  if (boardState.phase === 'BATTLEFIELD_SELECT' && !boardState.battlefieldsChosen[playerIndex]) {
    // Get this player's 3 battlefield options from their deck
    const myDeckBattlefields = getDeckBattlefields();

    return (
      <div style={s.setupScreen}>
        <h2 style={s.setupTitle}>Choose Your Battlefield</h2>
        <p style={s.setupSub}>Pick one battlefield from your deck to place on the board.</p>
        <div style={s.bfChoices}>
          {myDeckBattlefields.map(bf => (
            <div key={bf.id} style={s.bfChoice} onClick={() => dispatchBoardAction({
              type: 'CHOOSE_BATTLEFIELD', playerId: myPlayer.id, battlefieldDefinitionId: bf.id,
            })}>
              {bf.imageUrl && <img src={bf.imageUrl + '?w=300'} alt={bf.name} style={s.bfChoiceImg} />}
              <div style={s.bfChoiceName}>{bf.name}</div>
              {bf.text && <div style={s.bfChoiceText}>{bf.text}</div>}
            </div>
          ))}
        </div>
      </div>
    );
  }
  if (boardState.phase === 'BATTLEFIELD_SELECT') {
    return <div style={s.setupScreen}><h2 style={s.setupTitle}>Waiting for opponent to choose battlefield...</h2></div>;
  }

  // ── Mulligan Phase ──
  if (boardState.phase === 'MULLIGAN' && !boardState.mulligansComplete[playerIndex]) {
    const handCards = myPlayer.hand.map(id => boardState.cards[id]).filter(Boolean);
    const toggleMulligan = (id: string) => {
      const next = new Set(mulliganSelection);
      if (next.has(id)) next.delete(id); else if (next.size < 2) next.add(id);
      setMulliganSelection(next);
    };
    const confirmMulligan = () => {
      dispatchBoardAction({ type: 'MULLIGAN', playerId: myPlayer.id, cardInstanceIds: [...mulliganSelection] });
      setMulliganSelection(new Set());
    };
    return (
      <div style={s.setupScreen}>
        <h2 style={s.setupTitle}>Opening Hand</h2>
        <p style={s.setupSub}>Select up to 2 cards to put back, then draw replacements.</p>
        <div style={s.mulliganCards}>
          {handCards.map(c => c && (
            <div key={c.instanceId} onClick={() => toggleMulligan(c.instanceId)}
              style={{ ...s.mulliganCard, ...(mulliganSelection.has(c.instanceId) ? s.mulliganSelected : {}) }}>
              <Card card={c} />
              {mulliganSelection.has(c.instanceId) && <div style={s.mulliganX}>PUT BACK</div>}
            </div>
          ))}
        </div>
        <button style={s.setupBtn} onClick={confirmMulligan}>
          {mulliganSelection.size === 0 ? 'Keep Hand' : `Mulligan ${mulliganSelection.size}`}
        </button>
      </div>
    );
  }
  if (boardState.phase === 'MULLIGAN') {
    return <div style={s.setupScreen}><h2 style={s.setupTitle}>Waiting for opponent to mulligan...</h2></div>;
  }

  // ── Main Game Board ──
  return (
    <DndContext sensors={sensors} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
      <style>{`
        @keyframes reactGlow {
          0%, 100% { box-shadow: 0 0 8px rgba(233,69,96,0.4); }
          50% { box-shadow: 0 0 20px rgba(233,69,96,0.8), 0 0 40px rgba(233,69,96,0.3); }
        }
        @keyframes targetPulse {
          0%, 100% { border-color: rgba(233,69,96,0.3); }
          50% { border-color: rgba(233,69,96,1); }
        }
        @keyframes priorityGlow {
          0%, 100% { box-shadow: 0 0 6px rgba(255,255,255,0.2); border-color: rgba(255,255,255,0.3); }
          50% { box-shadow: 0 0 18px rgba(255,255,255,0.5), 0 0 35px rgba(255,255,255,0.15); border-color: rgba(255,255,255,0.8); }
        }
        @keyframes showdownBorder {
          0%, 100% { box-shadow: inset 0 0 30px rgba(200,40,40,0.2), inset 0 0 60px rgba(200,40,40,0.05); border-color: rgba(200,40,40,0.4); }
          50% { box-shadow: inset 0 0 50px rgba(200,40,40,0.35), inset 0 0 100px rgba(200,40,40,0.1); border-color: rgba(200,40,40,0.7); }
        }
        .targeting-mode { cursor: crosshair !important; }
        .targeting-mode * { cursor: crosshair !important; }
        .targeting-mode [data-card-id] {
          animation: targetPulse 1s ease-in-out infinite;
          border-width: 3px !important;
        }
        .targeting-mode [data-card-id]:hover {
          transform: scale(1.05);
          box-shadow: 0 0 20px rgba(233,69,96,0.6);
          z-index: 50;
        }
        .priority-yours [data-card-id] {
          animation: priorityGlow 2.5s ease-in-out infinite;
        }
        .priority-waiting [data-card-id] {
          opacity: 0.5;
          filter: brightness(0.7);
        }
        .showdown-active {
          border: 3px solid rgba(200,40,40,0.4);
          animation: showdownBorder 3s ease-in-out infinite;
        }
      `}</style>
      <div style={s.board} className={[
        targetingSpell ? 'targeting-mode' : '',
        boardState.showdown ? 'showdown-active' : '',
      ].filter(Boolean).join(' ')}>
        {/* Turn bar */}
        <div style={s.turnBar}>
          <span style={s.turnLabel}>Turn {boardState.turnNumber}</span>
          <span style={{ ...s.turnTag, background: isMyTurn ? '#27ae60' : '#c0392b' }}>
            {isMyTurn ? 'YOUR TURN' : `${oppPlayer.name}'s Turn`}
          </span>
          {boardState.showdown && (
            <span style={{ ...s.turnTag, background: '#c0392b', animation: 'reactGlow 1.5s ease-in-out infinite' }}>
              ⚔️ SHOWDOWN IN PROGRESS
            </span>
          )}
          <div style={{ flex: 1 }} />
          {isMyTurn && <button style={s.endTurnBtn} onClick={() => handleEndTurn()}>End Turn</button>}
          {!isMyTurn && <span style={s.waitLabel}>Waiting...</span>}
          <button style={{ ...s.undoBtn, ...(devMode ? { background: '#e94560', color: 'white' } : {}) }}
            onClick={toggleDevMode}>
            {devMode ? 'DEV ON' : 'DEV'}
          </button>
        </div>

        {/* Priority indicator — always visible when someone has priority to respond */}
        {(() => {
          const chainPriorityId = useGameStore.getState().chainPriorityPlayerId;
          const showdown = boardState.showdown;
          let priorityMessage = '';
          let isYourPriority = false;

          if (showdown) {
            if (showdown.phase === 'RESOLVING') {
              priorityMessage = 'Both players passed — Combat resolving!';
              isYourPriority = true;
            } else {
              const prioName = boardState.players[boardState.priorityPlayerIndex]?.name ?? '?';
              const prioId = boardState.players[boardState.priorityPlayerIndex]?.id ?? '';
              priorityMessage = `${prioName} — You may play spells or Pass`;
              isYourPriority = prioId === myPlayer.id;
            }
          } else if (boardState.retreat) {
            const retreat = boardState.retreat;
            if (retreat.phase === 'RESOLVING') {
              priorityMessage = 'Both players passed — Retreat resolving!';
              isYourPriority = true;
            } else {
              const prioName = boardState.players[boardState.priorityPlayerIndex]?.name ?? '?';
              const prioId = boardState.players[boardState.priorityPlayerIndex]?.id ?? '';
              priorityMessage = `${prioName} — Respond to retreat or Pass`;
              isYourPriority = prioId === myPlayer.id;
            }
          } else if (chainPriorityId && chainCards.length > 0) {
            const prioName = boardState.players.find(p => p.id === chainPriorityId)?.name ?? '?';
            priorityMessage = `${prioName} has priority — Play Reaction spells or Pass`;
            isYourPriority = chainPriorityId === myPlayer.id;
          }

          if (!priorityMessage) return null;

          return (
            <div style={{
              ...s.priorityBar,
              background: isYourPriority
                ? 'linear-gradient(90deg, #27ae60, #2ecc71)'
                : 'linear-gradient(90deg, #e74c3c, #c0392b)',
              animation: isYourPriority ? 'reactGlow 1s ease-in-out infinite' : undefined,
            }}>
              <span style={s.priorityIcon}>{isYourPriority ? '🟢' : '🔴'}</span>
              <span style={s.priorityMessage}>
                {isYourPriority ? 'YOUR PRIORITY — ' : ''}{priorityMessage}
              </span>
              {isYourPriority && <span style={s.priorityHint}>[SPACE] to pass</span>}
            </div>
          );
        })()}

        {/* SHOWDOWN — compact floating pill (screen border glows red via .showdown-active) */}
        {boardState.showdown && (() => {
          const sd = boardState.showdown;
          const attackerName = boardState.players.find(p => p.id === sd.attackingPlayerId)?.name ?? '?';
          const defenderName = boardState.players.find(p => p.id === sd.defendingPlayerId)?.name ?? '?';
          const bfDef = getCardDef(boardState.battlefields.find(b => b.id === sd.battlefieldId)?.definitionId ?? '');
          const priorityPlayerId = sd.phase === 'RESOLVING' ? ''
            : boardState.players[boardState.priorityPlayerIndex]?.id ?? '';
          const isMyPriority = priorityPlayerId === myPlayer.id;

          return (
            <div style={s.showdownPill}>
              <span style={s.showdownPillIcon}>SHOWDOWN</span>
              <span style={s.showdownPillDetail}>
                {bfDef?.name ?? sd.battlefieldId} — {attackerName} vs {defenderName}
              </span>
              {(sd.phase === 'DECLARED' || sd.phase === 'RESPONDING') && isMyPriority && (
                <button style={s.showdownPillPass} onClick={() => dispatchBoardAction({
                  type: 'RESPOND_SHOWDOWN', playerId: priorityPlayerId, pass: true,
                })}>Pass [SPACE]</button>
              )}
              {sd.phase === 'RESOLVING' && (
                <span style={s.showdownPillResolving}>Resolving...</span>
              )}
            </div>
          );
        })()}

        {/* RETREAT — compact pill */}
        {boardState.retreat && (() => {
          const rt = boardState.retreat;
          const retreatingPlayerName = boardState.players.find(p => p.id === rt.playerId)?.name ?? '?';
          const unitDef = getCardDef(boardState.cards[rt.unitInstanceId]?.definitionId ?? '');
          const bfDef = getCardDef(boardState.battlefields.find(b => b.id === rt.battlefieldId)?.definitionId ?? '');
          const priorityPlayerId = rt.phase === 'RESOLVING' ? ''
            : boardState.players[boardState.priorityPlayerIndex]?.id ?? '';
          const isMyPriority = priorityPlayerId === myPlayer.id;

          return (
            <div style={{ ...s.showdownPill, background: 'rgba(44,62,80,0.95)' }}>
              <span style={s.showdownPillIcon}>RETREAT</span>
              <span style={s.showdownPillDetail}>
                {retreatingPlayerName} retreats {unitDef?.name ?? '?'} from {bfDef?.name ?? rt.battlefieldId}
              </span>
              {(rt.phase === 'DECLARED' || rt.phase === 'RESPONDING') && isMyPriority && (
                <button style={s.showdownPillPass} onClick={() => dispatchBoardAction({
                  type: 'RESPOND_RETREAT', playerId: priorityPlayerId, pass: true,
                })}>Pass [SPACE]</button>
              )}

              {rt.phase === 'RESOLVING' && (
                <span style={{ fontSize: 13, opacity: 0.8 }}>Retreat resolving...</span>
              )}
            </div>
          );
        })()}

        {/* Board content */}
        <div style={s.mainContent}>
          {/* Opponent area — full width */}
          {/* Opponent area */}
          <PlayerArea player={oppPlayer} boardState={boardState} />

          {/* Opponent hand (centered) + deck/gy (anchored right) */}
          <div style={s.oppHandRow}>
            {devMode && (
              <div style={s.oppHandPiles}>
                <div style={s.oppSmallPile} onClick={() => {
                  if (useGameStore.getState().gameMode === 'enforced') return;
                  dispatchBoardAction({ type: 'DRAW_CARD', playerId: oppPlayer.id, count: 1 });
                }} title={useGameStore.getState().gameMode === 'enforced' ? 'Draws are automatic in enforced mode' : 'Draw for opponent'}>
                  <img src="/back_normal_card.png" alt="Deck" style={s.pileImg} draggable={false} />
                  <div style={s.pileOverlay}>
                    <span style={s.oppPileCount}>{oppPlayer.deck.length}</span>
                    <span style={s.oppPileLabel}>DECK</span>
                  </div>
                </div>
                <DropZone id={`${oppPlayer.id}-graveyard`} style={s.oppSmallPile}>
                  <div style={{ width: '100%', height: '100%', cursor: 'pointer' }}
                    onClick={() => setGraveyardView({ playerId: oppPlayer.id })}
                    title="View opponent graveyard"
                  >
                    <img src="/back_normal_card.png" alt="GY" style={s.pileImg} draggable={false} />
                    <div style={s.pileOverlay}>
                      <span style={s.oppPileCount}>{oppPlayer.graveyard.length}</span>
                      <span style={s.oppPileLabel}>GY</span>
                    </div>
                  </div>
                </DropZone>
              </div>
            )}

            {/* Centered hand with overlapping cards */}
            <div style={s.oppHandCenter}>
              {devMode ? (
                (() => {
                  const cards = oppPlayer.hand.map(id => boardState.cards[id]).filter(Boolean);
                  const count = cards.length;
                  const CARD_W = 70;
                  const gap = 4;
                  const maxW = 500;
                  const natural = count * (CARD_W + gap) - gap;
                  const needsOverlap = natural > maxW;
                  const offset = needsOverlap ? Math.max(20, (maxW - CARD_W) / Math.max(count - 1, 1)) : CARD_W + gap;

                  if (!needsOverlap) {
                    return (
                      <div style={{ display: 'flex', gap }}>
                        {cards.map(c => c && <DraggableCard key={c.instanceId} card={c} small />)}
                      </div>
                    );
                  }
                  return (
                    <div style={{ position: 'relative', height: 98, width: Math.min(natural, maxW) }}>
                      {cards.map((c, i) => c && (
                        <div key={c.instanceId} style={{ position: 'absolute', left: i * offset, top: 0, zIndex: i }}>
                          <DraggableCard card={c} small />
                        </div>
                      ))}
                    </div>
                  );
                })()
              ) : (
                <div style={{ display: 'flex', gap: 2 }}>
                  {Array.from({ length: oppPlayer.hand.length }, (_, i) => <div key={i} style={s.oppCardBack} />)}
                </div>
              )}
              <span style={s.handCount}>{oppPlayer.hand.length}</span>
            </div>

            <div style={{ flex: 1 }} />
          </div>

          {/* Battlefields row: log on left, battlefields center */}
          <div style={s.bfRow}>
            {/* Game log — left of battlefields */}
            <div style={s.logPanelInline}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                <div style={s.logTitle}>Game Log</div>
                <button style={s.undoBtn} onClick={undo}>Undo</button>
              </div>
              {[
                ...boardState.log.slice(-10).map(e => e.message),
                ...clientLog.slice(-15),
              ].slice(-20).map((msg, i) => (
                <div key={i} style={s.logEntry}>{msg}</div>
              ))}
            </div>

          <div style={s.battlefields}>
              {boardState.battlefields.map((bf, bfIdx) => {
                const bfDef = getCardDef(bf.definitionId);
                const myUnits = bf.units.filter(id => boardState.cards[id]?.ownerId === myPlayer.id);
                const oppUnits = bf.units.filter(id => boardState.cards[id]?.ownerId === oppPlayer.id);
                const controllerName = bf.controlledBy ? boardState.players.find(p => p.id === bf.controlledBy)?.name ?? '?' : 'Neutral';

                return (
                  <div key={bf.id} style={s.battlefield}>
                    {/* Cropped background image — clip top 15% and bottom 25% to hide card title/text */}
                    {bfDef?.imageUrl && (
                      <div style={{
                        position: 'absolute', inset: 0, overflow: 'hidden', zIndex: 0,
                      }}>
                        <img
                          src={bfDef.imageUrl + (bfDef.imageUrl.includes('?') ? '&w=600' : '?w=600')}
                          alt=""
                          draggable={false}
                          style={{
                            position: 'absolute',
                            width: '100%',
                            top: '-15%',
                            height: '140%',
                            objectFit: 'cover',
                            objectPosition: 'center 40%',
                          }}
                        />
                      </div>
                    )}
                    <div style={s.bfOverlay}>
                      {/* Top bar: name + controls */}
                      <div style={s.bfHeader}>
                        <span style={s.bfName}>{bfDef?.name ?? `BF ${bfIdx + 1}`}</span>
                        <span style={s.bfControl}>{controllerName}</span>
                        <button style={s.bfBtn} onClick={() => dispatchBoardAction({
                          type: 'SET_BATTLEFIELD_CONTROL', playerId: myPlayer.id, battlefieldId: bf.id,
                          controlledBy: bf.controlledBy === myPlayer.id ? null : myPlayer.id,
                        })}>{bf.controlledBy === myPlayer.id ? 'Release' : 'Claim'}</button>
                        {isMyTurn && !boardState.showdown && myUnits.length > 0 && (
                          <button style={s.showdownBtn} onClick={() => {
                            dispatchBoardAction({
                              type: 'DECLARE_SHOWDOWN', playerId: myPlayer.id, battlefieldId: bf.id,
                            });
                            gameLog(`⚔️ Showdown declared at ${bf.id} by ${playerName(myPlayer.id)}`);
                            // Fire attack/defend triggers for all units at this battlefield
                            const sdState = useGameStore.getState().boardState;
                            if (sdState) {
                              const sdBf = sdState.battlefields.find(b => b.id === bf.id);
                              if (sdBf) {
                                const defenderId = sdState.players.find(p => p.id !== myPlayer.id)?.id;
                                for (const uid of sdBf.units) {
                                  const uc = sdState.cards[uid];
                                  if (!uc) continue;
                                  if (uc.ownerId === myPlayer.id) fireTrigger('ON_ATTACK', uid, uc.ownerId);
                                  else if (defenderId && uc.ownerId === defenderId) fireTrigger('ON_DEFEND', uid, uc.ownerId);
                                  fireTrigger('ON_ATTACK_OR_DEFEND', uid, uc.ownerId);
                                }
                              }
                            }
                          }}>Showdown!</button>
                        )}
                      </div>

                      {/* Card areas */}
                      <DropZone id={`bf-${bfIdx}-${oppPlayer.id}`} style={s.bfHalf}>
                        <BattlefieldCards cardIds={oppUnits} boardState={boardState} />
                      </DropZone>
                      <div style={s.bfDivider}>VS</div>
                      <DropZone id={`bf-${bfIdx}-${myPlayer.id}`} style={s.bfHalf}>
                        <BattlefieldCards cardIds={myUnits} boardState={boardState} />
                      </DropZone>

                      {/* Bottom bar: full description, never cut off */}
                      {bfDef?.text && (
                        <div style={s.bfFooter}>{bfDef.text}</div>
                      )}
                    </div>
                  </div>
                );
              })}
              {boardState.battlefields.length === 0 && <div style={s.noBattlefields}>No battlefields yet</div>}
          </div>

          {/* Spell Chain / Stack zone — right of battlefields */}
          <div style={s.chainZone}>
            <div style={s.chainTitle}>CHAIN ({chainCards.length})</div>
            <DropZone id={`chain-zone`} style={s.chainDropArea}>
              {chainCards.map(entry => {
                const c = boardState.cards[entry.cardId];
                if (!c) return null;
                const def = getCardDef(c.definitionId);
                const effectSummary = def?.text?.split('\n')[0] ?? '';

                return (
                  <div key={entry.cardId} style={s.chainCard}>
                    <DraggableCard card={c} small />
                    <div style={s.chainCardName}>{def?.name}</div>
                    <div style={s.chainEffectLabel}>{effectSummary}</div>
                    {entry.targets.map((tid, i) => {
                      const tDef = boardState.cards[tid] ? getCardDef(boardState.cards[tid]!.definitionId) : null;
                      return <div key={i} style={s.chainTargetLabel}>→ {tDef?.name ?? '?'}</div>;
                    })}
                    {entry.pendingTargets > 0 && !targetingSpell && (
                      <button style={s.targetBtn} onClick={() => {
                        setTargetingSpell(entry.cardId);
                        setTargetArrow(null);
                        useGameStore.setState({
                          onTargetSelect: (targetCardId: string) => {
                            setTargetArrow({ fromId: entry.cardId, toId: targetCardId });
                            setChainCards(prev => prev.map(ch => {
                              if (ch.cardId !== entry.cardId) return ch;
                              const newTargets = [...ch.targets, targetCardId];
                              return { ...ch, targets: newTargets, pendingTargets: ch.pendingTargets - 1 };
                            }));
                            // Check if still needs more
                            const remaining = entry.pendingTargets - 1;
                            if (remaining <= 0) {
                              setTargetingSpell(null);
                              useGameStore.setState({ onTargetSelect: null });
                            }
                          }
                        });
                      }}>Target ({entry.pendingTargets} left)</button>
                    )}
                  </div>
                );
              })}
              {chainCards.length === 0 && <div style={s.chainEmpty}>Drag spells here</div>}
            </DropZone>

            {/* Chain controls — just Pass Priority + Resolve */}
            {chainCards.length > 0 && !targetingSpell && !boardState.showdown && (
              <div style={s.chainControls}>
                <button style={s.passPriorityBtn} onClick={() => {
                  if (consecutivePasses >= 1) {
                    // Both passed — resolve top spell on chain
                    resolveTopOfChain();
                  } else {
                    const otherIdx = chainPriority === 0 ? 1 : 0;
                    setChainPriority(otherIdx);
                    setConsecutivePasses(prev => prev + 1);
                  }
                }}>
                  Pass Priority ({boardState.players[chainPriority]?.name}'s turn)
                </button>
              </div>
            )}
          </div>
          </div>

          {/* Targeting overlay — when selecting a target, show prompt */}
          {targetingSpell && (() => {
            const spellCard = boardState.cards[targetingSpell];
            const spellDef = spellCard ? getCardDef(spellCard.definitionId) : null;
            return (
              <div style={s.targetOverlay}>
                <div style={s.targetPrompt}>
                  <div style={s.targetIcon}>🎯</div>
                  <div>
                    <div style={s.targetTitle}>SELECT A TARGET</div>
                    <div style={s.targetSpellName}>{spellDef?.name ?? 'Spell'}</div>
                  </div>
                  <button style={s.targetCancelBtn} onClick={() => { setTargetingSpell(null); setTargetArrow(null); useGameStore.setState({ onTargetSelect: null }); }}>Cancel</button>
                </div>
              </div>
            );
          })()}

          {/* Rune selection for power cost */}
          {pendingPowerPlay && (() => {
            const pp = pendingPowerPlay;
            const owner = boardState.players.find(p => p.id === pp.cardOwnerId);
            if (!owner) return null;
            const matchingRunes = owner.runePool.filter(id => {
              const r = boardState.cards[id];
              if (!r || r.status !== 'READY') return false;
              const rDef = getCardDef(r.definitionId);
              const cardDef = getCardDef(boardState.cards[pp.cardId]?.definitionId ?? '');
              const cardDomains = cardDef?.domains ?? [];
              return rDef?.domains?.some((d: string) => cardDomains.includes(d as any));
            });
            const selectedCount = pp.selectedRuneIds.length;
            const allSelected = selectedCount >= pp.powerNeeded;

            return (
              <div style={s.runeSelectOverlay}>
                <div style={s.runeSelectPrompt}>
                  <div style={s.runeSelectTitle}>Select {pp.powerNeeded} {pp.powerDomain} rune(s) for Power ({selectedCount}/{pp.powerNeeded})</div>
                  <div style={s.runeSelectCards}>
                    {matchingRunes.map(id => {
                      const r = boardState.cards[id];
                      if (!r) return null;
                      const isSelected = pp.selectedRuneIds.includes(id);
                      return (
                        <div key={id} style={{
                          ...s.runeSelectCard,
                          borderColor: isSelected ? '#e94560' : 'transparent',
                          opacity: !isSelected && allSelected ? 0.4 : 1,
                        }} onClick={() => {
                          if (isSelected) {
                            // Deselect
                            setPendingPowerPlay({ ...pp, selectedRuneIds: pp.selectedRuneIds.filter(rid => rid !== id) });
                          } else if (!allSelected) {
                            // Select
                            const newSelected = [...pp.selectedRuneIds, id];
                            if (newSelected.length >= pp.powerNeeded) {
                              // All selected — auto-commit
                              // We need to use the updated selectedRuneIds, so set state then commit
                              const finalPp = { ...pp, selectedRuneIds: newSelected };
                              // Batch recycle all selected runes
                              for (const runeId of finalPp.selectedRuneIds) {
                                dispatchBoardAction({ type: 'RECYCLE_RUNE', playerId: finalPp.cardOwnerId, runeInstanceId: runeId });
                              }
                              setPendingPowerPlay(null);
                              const def = getCardDef(boardState.cards[finalPp.cardId]?.definitionId ?? '');
                              if (def && def.energyCost > 0) {
                                const updState = useGameStore.getState().boardState;
                                if (updState) {
                                  const updOwner = updState.players.find(p => p.id === finalPp.cardOwnerId)!;
                                  const ready = updOwner.runePool.filter(rid => {
                                    const rr = updState.cards[rid];
                                    return rr && rr.status === 'READY';
                                  });
                                  const eOnly = def.energyCost - def.powerCost;
                                  for (let ei = 0; ei < eOnly && ei < ready.length; ei++) {
                                    dispatchBoardAction({ type: 'TAP_CARD', playerId: finalPp.cardOwnerId, cardInstanceId: ready[ei]! });
                                  }
                                }
                              }
                              dispatchBoardAction({
                                type: 'MOVE_CARD', playerId: finalPp.cardOwnerId, cardInstanceId: finalPp.cardId,
                                toZone: { playerId: finalPp.target.playerId, zone: finalPp.target.zone, battlefieldId: finalPp.target.battlefieldId },
                              });
                              dispatchBoardAction({ type: 'TAP_CARD', playerId: finalPp.cardOwnerId, cardInstanceId: finalPp.cardId });
                              // Apply innate keywords + ETB (same logic as commitPowerPlay)
                              if (def?.text && (def.cardType === 'UNIT' || def.cardType === 'GEAR')) {
                                const freshCardDefs = useGameStore.getState().cardDefs;
                                if (hasStructuredAbilities(freshCardDefs, def.id, 'ALWAYS')) {
                                  const kwResult = resolveCardEffects({
                                    boardState: useGameStore.getState().boardState!, cardDefs: freshCardDefs,
                                    sourceCardId: finalPp.cardId, sourceOwnerId: finalPp.cardOwnerId, triggerKind: 'ALWAYS',
                                  });
                                  for (const a of kwResult.actions) dispatchBoardAction(a);
                                } else {
                                  const innate = parseInnateKeywords(def);
                                  for (const kw of innate) {
                                    dispatchBoardAction({ type: 'ADD_KEYWORD', playerId: finalPp.cardOwnerId, cardInstanceId: finalPp.cardId, keyword: kw });
                                  }
                                }
                                if (hasStructuredAbilities(freshCardDefs, def.id, 'ETB')) {
                                  const etbResult = resolveCardEffects({
                                    boardState: useGameStore.getState().boardState!, cardDefs: freshCardDefs,
                                    sourceCardId: finalPp.cardId, sourceOwnerId: finalPp.cardOwnerId, triggerKind: 'ETB',
                                  });
                                  handleEffectResult(etbResult, finalPp.cardOwnerId, finalPp.cardId, `ETB: ${def.name}`);
                                }
                                // No legacy ETB fallback — if no structured ETB, the card simply has no ETB effect.
                              }
                            } else {
                              setPendingPowerPlay({ ...pp, selectedRuneIds: newSelected });
                            }
                          }
                        }}>
                          <Card card={r} small />
                        </div>
                      );
                    })}
                  </div>
                  <button style={s.targetCancelBtn} onClick={() => setPendingPowerPlay(null)}>Cancel</button>
                </div>
              </div>
            );
          })()}

          {/* Discard prompt overlay */}
          {pendingDiscard && (() => {
            const pd = pendingDiscard;
            const owner = boardState.players.find(p => p.id === pd.playerId);
            if (!owner) return null;
            const remaining = pd.count - pd.selected.length;
            const handCards = owner.hand.filter(id => !pd.selected.includes(id));
            return (
              <div style={s.runeSelectOverlay}>
                <div style={s.runeSelectPrompt}>
                  <div style={s.runeSelectTitle}>{pd.sourceName ? `${pd.sourceName}: ` : ''}Discard {remaining} card{remaining !== 1 ? 's' : ''} from hand</div>
                  <div style={s.runeSelectCards}>
                    {handCards.map(id => {
                      const c = boardState.cards[id];
                      if (!c) return null;
                      return (
                        <div key={id} style={s.runeSelectCard} onClick={() => {
                          const newSelected = [...pd.selected, id];
                          dispatchBoardAction({
                            type: 'MOVE_CARD', playerId: pd.playerId, cardInstanceId: id,
                            toZone: { playerId: pd.playerId, zone: Zone.GRAVEYARD },
                          });
                          gameLog(`  🗑️ Discarded ${cardName(id)}`);
                          if (newSelected.length >= pd.count) {
                            setPendingDiscard(null);
                            pd.onComplete();
                            // Fire ON_DISCARD for each discarded card + globally for reactive cards (Jinx)
                            for (const discardedId of newSelected) {
                              fireTrigger('ON_DISCARD', discardedId, pd.playerId);
                              fireTrigger('ON_DISCARD_SELF', discardedId, pd.playerId);
                            }
                            fireGlobalTrigger('ON_DISCARD', pd.playerId);
                          } else {
                            setPendingDiscard({ ...pd, selected: newSelected });
                          }
                        }}>
                          <Card card={c} small />
                        </div>
                      );
                    })}
                  </div>
                  {pd.selected.length > 0 && (
                    <div style={{ color: '#aaa', fontSize: 12, marginTop: 4 }}>
                      Discarded: {pd.selected.length} / {pd.count}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {/* Repeat prompt overlay — only show to the spell owner */}
          {repeatPrompt && boardState?.players[playerIndex]?.id === repeatPrompt.ownerId && (() => {
            const rp = repeatPrompt;
            return (
              <div style={s.runeSelectOverlay}>
                <div style={s.runeSelectPrompt}>
                  <div style={s.runeSelectTitle}>Repeat {rp.spellName}?</div>
                  <div style={{ color: '#aaa', fontSize: 13, margin: '8px 0' }}>
                    Pay {rp.energyCost} energy{rp.powerCost > 0 ? ` + ${rp.powerCost} power` : ''} to repeat the effect.
                    {rp.discountSources.length > 0 && (
                      <div style={{ fontSize: 11, color: '#2ecc71', marginTop: 4 }}>
                        Discount from: {rp.discountSources.join(', ')}
                      </div>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
                    <button style={{ ...s.peekDrawBtn, padding: '8px 20px', fontSize: 14 }} onClick={() => {
                      // Pay the cost
                      const currentState = useGameStore.getState().boardState;
                      if (!currentState) { setRepeatPrompt(null); return; }
                      const owner = currentState.players.find(p => p.id === rp.ownerId);
                      if (!owner) { setRepeatPrompt(null); return; }

                      const readyRunes = owner.runePool.filter(id => {
                        const r = currentState.cards[id];
                        return r && r.status === 'READY';
                      });

                      // Pay power cost (recycle matching domain runes — prefer exhausted first)
                      const repeatDef = getCardDef(rp.spellDefId);
                      const spellDomains = repeatDef?.domains ?? [];
                      let runesUsed = 0;
                      if (rp.powerCost > 0) {
                        const allMatchingRunes = owner.runePool.filter(id => {
                          const r = currentState.cards[id];
                          if (!r) return false;
                          const rDef = getCardDef(r.definitionId);
                          return rDef?.domains?.some((d: string) => spellDomains.includes(d as any));
                        }).sort((a, b) => {
                          // Exhausted runes first (prefer recycling already-tapped runes)
                          const sa = currentState.cards[a]?.status === 'READY' ? 1 : 0;
                          const sb = currentState.cards[b]?.status === 'READY' ? 1 : 0;
                          return sa - sb;
                        });
                        for (let i = 0; i < rp.powerCost && i < allMatchingRunes.length; i++) {
                          dispatchBoardAction({ type: 'RECYCLE_RUNE', playerId: rp.ownerId, runeInstanceId: allMatchingRunes[i]! });
                          runesUsed++;
                        }
                      }

                      // Pay energy cost (exhaust remaining runes)
                      const energyOnly = Math.max(0, rp.energyCost - rp.powerCost);
                      const remainingReady = owner.runePool.filter(id => {
                        const r = useGameStore.getState().boardState?.cards[id];
                        return r && r.status === 'READY';
                      });
                      for (let i = 0; i < energyOnly && i < remainingReady.length; i++) {
                        dispatchBoardAction({ type: 'TAP_CARD', playerId: rp.ownerId, cardInstanceId: remainingReady[i]! });
                      }

                      // Re-resolve the spell effects through structured engine
                      const freshState = useGameStore.getState().boardState;
                      const resolveDef = getCardDef(rp.spellDefId);
                      if (freshState && resolveDef) {
                        const cardDefs = useGameStore.getState().cardDefs;
                        const spellCardEntry = Object.entries(freshState.cards).find(([, c]) =>
                          c.definitionId === rp.spellDefId && c.ownerId === rp.ownerId
                        );
                        if (spellCardEntry) {
                          const result = resolveCardEffects({
                            boardState: useGameStore.getState().boardState!, cardDefs,
                            sourceCardId: spellCardEntry[0], sourceOwnerId: rp.ownerId,
                            triggerKind: 'CAST', selectedTargets: rp.targets,
                          });
                          handleEffectResult(result, rp.ownerId, spellCardEntry[0], `🔁 ${rp.spellName} repeated`);
                        }
                      }

                      // Close repeat prompt — user can't repeat again until they finish the peek
                      setRepeatPrompt(null);
                    }}>Yes, Repeat ({rp.energyCost}E{rp.powerCost > 0 ? ` + ${rp.powerCost}P` : ''})</button>
                    <button style={{ ...s.targetCancelBtn, padding: '8px 20px', fontSize: 14 }} onClick={() => setRepeatPrompt(null)}>No</button>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Hand disruption overlay — opponent reveals hand, player picks a card */}
          {handDisruption && (() => {
            const hd = handDisruption;
            const targetPlayer = boardState.players.find(p => p.id === hd.targetPlayerId);
            if (!targetPlayer) return null;
            const handCards = targetPlayer.hand.map(id => boardState.cards[id]).filter(Boolean);
            const remaining = hd.count - hd.selected.length;
            return (
              <div style={s.runeSelectOverlay}>
                <div style={s.runeSelectPrompt}>
                  <div style={s.runeSelectTitle}>
                    Hand Disruption — {playerName(hd.targetPlayerId)}'s Hand (pick {remaining} to {hd.mode === 'RECYCLE' ? 'recycle' : 'discard'})
                  </div>
                  <div style={s.runeSelectCards}>
                    {handCards.map(c => {
                      if (!c) return null;
                      const isSelected = hd.selected.includes(c.instanceId);
                      return (
                        <div key={c.instanceId} style={{
                          ...s.runeSelectCard,
                          borderColor: isSelected ? '#e94560' : 'transparent',
                          opacity: isSelected ? 0.4 : 1,
                        }} onClick={() => {
                          if (isSelected) return;
                          // Discard or recycle the selected card
                          const destZone = hd.mode === 'RECYCLE' ? Zone.DECK : Zone.GRAVEYARD;
                          dispatchBoardAction({
                            type: 'MOVE_CARD', playerId: hd.targetPlayerId, cardInstanceId: c.instanceId,
                            toZone: { playerId: hd.targetPlayerId, zone: destZone },
                          });
                          const action = hd.mode === 'RECYCLE' ? 'recycled' : 'discarded';
                          gameLog(`Hand disruption: ${action} ${cardName(c.instanceId)} from ${playerName(hd.targetPlayerId)}'s hand`);
                          const newSelected = [...hd.selected, c.instanceId];
                          if (newSelected.length >= hd.count) {
                            setHandDisruption(null);
                          } else {
                            setHandDisruption({ ...hd, selected: newSelected });
                          }
                        }}>
                          <Card card={c} small />
                        </div>
                      );
                    })}
                    {handCards.length === 0 && (
                      <div style={{ color: '#aaa', padding: 20 }}>Opponent's hand is empty.</div>
                    )}
                  </div>
                  <button style={s.targetCancelBtn} onClick={() => setHandDisruption(null)}>Cancel</button>
                </div>
              </div>
            );
          })()}

          {/* Arrow display */}
          {targetArrow && (
            <div style={s.arrowDisplay}>
              {(() => {
                const fromDef = boardState.cards[targetArrow.fromId] ? getCardDef(boardState.cards[targetArrow.fromId]!.definitionId) : null;
                const toDef = boardState.cards[targetArrow.toId] ? getCardDef(boardState.cards[targetArrow.toId]!.definitionId) : null;
                return <span>{fromDef?.name ?? '?'} → {toDef?.name ?? '?'}</span>;
              })()}
              <button style={s.targetCancelBtn} onClick={() => setTargetArrow(null)}>Clear</button>
            </div>
          )}

          {/* My area */}
          <PlayerArea player={myPlayer} boardState={boardState} />
        </div>
      </div>


      {/* Score — fixed bottom left */}
      <div style={s.scorePanelFixed}>
        <div style={s.scoreSide}>
          <div style={s.scorePlayerName}>{myPlayer.name}</div>
          <div style={s.scoreRow}>
            <button style={s.scoreBtn} onClick={() => dispatchBoardAction({ type: 'SET_SCORE', playerId: myPlayer.id, targetPlayerId: myPlayer.id, score: myPlayer.score - 1 })}>-</button>
            <div style={s.scoreNum}>{myPlayer.score}</div>
            <button style={s.scoreBtn} onClick={() => dispatchBoardAction({ type: 'SET_SCORE', playerId: myPlayer.id, targetPlayerId: myPlayer.id, score: myPlayer.score + 1 })}>+</button>
          </div>
        </div>
        <div style={s.scoreVs}>vs</div>
        <div style={s.scoreSide}>
          <div style={s.scorePlayerName}>{oppPlayer.name}</div>
          <div style={s.scoreRow}>
            <button style={s.scoreBtn} onClick={() => dispatchBoardAction({ type: 'SET_SCORE', playerId: myPlayer.id, targetPlayerId: oppPlayer.id, score: oppPlayer.score - 1 })}>-</button>
            <div style={s.scoreNum}>{oppPlayer.score}</div>
            <button style={s.scoreBtn} onClick={() => dispatchBoardAction({ type: 'SET_SCORE', playerId: myPlayer.id, targetPlayerId: oppPlayer.id, score: oppPlayer.score + 1 })}>+</button>
          </div>
        </div>
      </div>

      {/* Hand + deck/graveyard — fixed to bottom of viewport */}
      <div
        style={{ ...s.handWrapper, ...((isMyTurn || priorityState === 'yours') ? {} : s.handDisabled) }}
        className={priorityState === 'yours' ? 'priority-yours' : priorityState === 'theirs' ? 'priority-waiting' : ''}
      >
        <DropZone id={`${myPlayer.id}-hand`} style={s.handZone}>
          <HandFan cards={myPlayer.hand.map(id => boardState.cards[id]).filter(Boolean)} playableIds={playableCardIds} />
        </DropZone>

        {/* Deck + Graveyard to the right of the hand fan */}
        <div style={s.handSidePiles}>
          <div style={{ ...s.handPile, cursor: 'pointer' }}
            onClick={() => {
              if (useGameStore.getState().gameMode === 'enforced') {
                // In enforced mode, open peek UI instead of drawing
                setDeckPeek({ playerId: myPlayer.id, revealed: [], maxPeek: myPlayer.deck.length, mode: 'browse' });
              } else {
                dispatchBoardAction({ type: 'DRAW_CARD', playerId: myPlayer.id, count: 1 });
              }
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              setDeckPeek({ playerId: myPlayer.id, revealed: [], maxPeek: myPlayer.deck.length, mode: 'browse' });
            }}
            title={useGameStore.getState().gameMode === 'enforced' ? 'Click to peek at deck' : 'Click to draw, right-click to peek'}
          >
            <img src="/back_normal_card.png" alt="Deck" style={s.pileImg} draggable={false} />
            <div style={s.pileOverlay}>
              <span style={s.handPileCount}>{myPlayer.deck.length}</span>
              <span style={s.handPileLabel}>DECK</span>
            </div>
          </div>
          <DropZone id={`${myPlayer.id}-graveyard`} style={s.handGraveyardPile}>
            <div style={{ width: '100%', height: '100%', cursor: 'pointer' }}
              onClick={() => setGraveyardView({ playerId: myPlayer.id })}
              title="View graveyard"
            >
              <img src="/back_normal_card.png" alt="GY" style={s.pileImg} draggable={false} />
              <div style={s.pileOverlay}>
                <span style={s.handPileCount}>{myPlayer.graveyard.length}</span>
                <span style={s.handPileLabel}>GY</span>
              </div>
            </div>
          </DropZone>
        </div>
      </div>

      <DragOverlay>{activeDragCard ? <Card card={activeDragCard} /> : null}</DragOverlay>
      <CardPreview />
      <CardContextMenu />

      {/* ── Deck Peek Overlay ── */}
      {deckPeek && (() => {
        const peekPlayer = boardState.players.find(p => p.id === deckPeek.playerId);
        if (!peekPlayer) return null;
        const deckCards = peekPlayer.deck;
        const canPeekMore = deckPeek.revealed.length < deckPeek.maxPeek && deckPeek.revealed.length < deckCards.length;
        const imgSrc = (defId: string) => {
          const d = getCardDef(defId);
          return d?.imageUrl ? d.imageUrl + (d.imageUrl.includes('?') ? '&w=200' : '?w=200') : '';
        };

        return (
          <div style={s.peekOverlay} onClick={() => setDeckPeek(null)}>
            <div style={s.peekPanel} onClick={e => e.stopPropagation()}>
              <div style={s.peekHeader}>
                <span style={s.peekTitle}>
                  {deckPeek.sourceName ? `${deckPeek.sourceName}: ` : ''}
                  {deckPeek.mode === 'vision' ? 'Vision — Top of Deck' :
                   deckPeek.mode === 'pick1' ? 'Pick 1 to Draw' :
                   `Deck (${deckCards.length} cards)`}
                </span>
                {deckPeek.mode !== 'pick1' && (
                  <button style={s.peekCloseBtn} onClick={() => setDeckPeek(null)}>Close</button>
                )}
              </div>

              {/* Revealed cards */}
              <div style={s.peekCards}>
                {deckPeek.revealed.length === 0 && (
                  <div style={s.peekEmpty}>No cards revealed yet. Click "Peek" to see the top card.</div>
                )}
                {deckPeek.revealed.map((cardId) => {
                  const c = boardState.cards[cardId];
                  if (!c) return null;
                  const cDef = getCardDef(c.definitionId);
                  return (
                    <div key={cardId} style={s.peekCardSlot}>
                      <div style={s.peekCardImg}>
                        <img src={imgSrc(c.definitionId)} alt={cDef?.name ?? '?'} style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 6 }} />
                      </div>
                      <div style={s.peekCardName}>{cDef?.name ?? '?'}</div>
                      <div style={s.peekCardMeta}>{cDef?.cardType} {cDef?.energyCost ? `(${cDef.energyCost}E)` : ''}</div>
                      {/* Nocturne-style: "As you look at or reveal me, you may play me for N power" */}
                      {cDef && isNocturneStyle(cDef) && (
                        <button style={{ ...s.peekDrawBtn, background: '#8e44ad', marginBottom: 4 }} onClick={() => {
                          // Gather all ready runes for the player to choose which to pay with
                          const owner = boardState.players.find(p => p.id === deckPeek.playerId);
                          if (!owner) return;
                          const readyRunes: { runeId: string; name: string; domain: string }[] = [];
                          for (const rid of owner.runePool) {
                            const r = boardState.cards[rid];
                            if (!r || r.status !== 'READY') continue;
                            const rDef = getCardDef(r.definitionId);
                            readyRunes.push({ runeId: rid, name: rDef?.name ?? '?', domain: rDef?.domains?.[0] ?? '?' });
                          }
                          if (readyRunes.length === 0) {
                            alert('No ready runes to pay power cost!');
                            return;
                          }
                          // If only one rune, pay immediately
                          if (readyRunes.length === 1) {
                            playNocturneFromDeck(cardId, cDef, deckPeek.playerId, readyRunes[0]!.runeId);
                          } else {
                            // Show rune picker
                            setPendingRunePayment({ cardId, cardName: cDef.name, playerId: deckPeek.playerId, readyRunes });
                          }
                        }}>Play for 1P</button>
                      )}
                      <div style={s.peekCardActions}>
                        {deckPeek.mode === 'pick1' ? (
                          // Hide "Draw This" for Nocturne-style cards — they use "Play for 1P" above
                          cDef && isNocturneStyle(cDef) ? null : (
                          <button style={s.peekDrawBtn} onClick={() => {
                            // Move selected card directly to hand
                            dispatchBoardAction({ type: 'MOVE_CARD', playerId: deckPeek.playerId, cardInstanceId: cardId,
                              toZone: { playerId: deckPeek.playerId, zone: Zone.HAND } });
                            // Recycle all other revealed cards to bottom of deck
                            const remaining = deckPeek.revealed.filter(id => id !== cardId);
                            for (const rId of remaining) {
                              dispatchBoardAction({ type: 'MOVE_CARD', playerId: deckPeek.playerId, cardInstanceId: rId,
                                toZone: { playerId: deckPeek.playerId, zone: Zone.DECK } });
                            }
                            gameLog(`Picked ${cDef?.name ?? '?'}, recycled ${remaining.length} card(s)`);
                            setDeckPeek(null);
                          }}>Draw This</button>)
                        ) : (
                          <>
                            <button style={s.peekDrawBtn} onClick={() => {
                              dispatchBoardAction({ type: 'MOVE_CARD', playerId: deckPeek.playerId, cardInstanceId: cardId,
                                toZone: { playerId: deckPeek.playerId, zone: Zone.HAND } });
                              gameLog(`Drew ${cDef?.name ?? '?'} from deck peek`);
                              const remainingAfterDraw = deckPeek.revealed.filter(id => id !== cardId);
                              if (deckPeek.mode === 'browse' && remainingAfterDraw.length === 1) {
                                // Auto-recycle the last remaining card in browse mode
                                const lastId = remainingAfterDraw[0]!;
                                const lastDef = getCardDef(boardState.cards[lastId]?.definitionId ?? '');
                                dispatchBoardAction({ type: 'MOVE_CARD', playerId: deckPeek.playerId, cardInstanceId: lastId,
                                  toZone: { playerId: deckPeek.playerId, zone: Zone.DECK } });
                                gameLog(`Auto-recycled ${lastDef?.name ?? '?'} to bottom of deck`);
                                setDeckPeek(null);
                              } else {
                                setDeckPeek(prev => prev ? { ...prev, revealed: remainingAfterDraw } : null);
                              }
                            }}>Draw</button>
                            <button style={s.peekRecycleBtn} onClick={() => {
                              // Move to bottom of deck (recycle = put on bottom)
                              dispatchBoardAction({ type: 'MOVE_CARD', playerId: deckPeek.playerId, cardInstanceId: cardId,
                                toZone: { playerId: deckPeek.playerId, zone: Zone.DECK } });
                              gameLog(`Recycled ${cDef?.name ?? '?'} to bottom of deck`);
                              const remainingAfter = deckPeek.revealed.filter(id => id !== cardId);
                              if (remainingAfter.length === 0) {
                                setDeckPeek(null);
                              } else if (deckPeek.mode === 'browse' && remainingAfter.length === 1) {
                                // Auto-recycle last remaining card in browse mode
                                const lastId = remainingAfter[0]!;
                                const lastDef = getCardDef(boardState.cards[lastId]?.definitionId ?? '');
                                dispatchBoardAction({ type: 'MOVE_CARD', playerId: deckPeek.playerId, cardInstanceId: lastId,
                                  toZone: { playerId: deckPeek.playerId, zone: Zone.DECK } });
                                gameLog(`Auto-recycled ${lastDef?.name ?? '?'} to bottom of deck`);
                                setDeckPeek(null);
                              } else {
                                setDeckPeek(prev => prev ? { ...prev, revealed: remainingAfter } : null);
                              }
                            }}>Recycle</button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Peek button */}
              <div style={s.peekFooter}>
                {canPeekMore && (
                  <button style={s.peekBtn} onClick={() => {
                    const currentDeck = useGameStore.getState().boardState?.players.find(p => p.id === deckPeek.playerId)?.deck ?? [];
                    // Next card to reveal = top of deck that hasn't been revealed yet
                    const alreadyRevealed = new Set(deckPeek.revealed);
                    const nextCard = currentDeck.find(id => !alreadyRevealed.has(id));
                    if (nextCard) {
                      setDeckPeek(prev => prev ? { ...prev, revealed: [...prev.revealed, nextCard] } : null);
                    }
                  }}>
                    Peek ({deckPeek.revealed.length}/{Math.min(deckPeek.maxPeek, deckCards.length)})
                  </button>
                )}
                {deckPeek.mode === 'vision' && deckPeek.revealed.length > 0 && (
                  <button style={s.peekCloseBtn} onClick={() => {
                    gameLog('Vision: left card on top of deck');
                    setDeckPeek(null);
                  }}>Leave on Top</button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── Rune Payment Picker (for Nocturne-style play from deck) ── */}
      {pendingRunePayment && (
        <div style={s.peekOverlay} onClick={() => setPendingRunePayment(null)}>
          <div style={{ ...s.peekPanel, maxWidth: 500 }} onClick={e => e.stopPropagation()}>
            <div style={s.peekHeader}>
              <span style={s.peekTitle}>Choose a rune to pay 1 power for {pendingRunePayment.cardName}</span>
            </div>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', padding: 16, justifyContent: 'center' }}>
              {pendingRunePayment.readyRunes.map(rune => (
                <button key={rune.runeId} onClick={() => {
                  const cDef = getCardDef(boardState.cards[pendingRunePayment.cardId]?.definitionId ?? '');
                  if (cDef) {
                    playNocturneFromDeck(pendingRunePayment.cardId, cDef, pendingRunePayment.playerId, rune.runeId);
                  }
                }} style={{
                  padding: '10px 18px', borderRadius: 8, border: '2px solid #8e44ad',
                  background: '#1a1a2e', color: 'white', cursor: 'pointer', fontSize: 14, fontWeight: 600,
                  display: 'flex', flexDirection: 'column' as const, alignItems: 'center', gap: 4,
                  minWidth: 100,
                }}>
                  <span style={{ fontSize: 12, color: '#aaa' }}>{rune.domain}</span>
                  <span>{rune.name}</span>
                </button>
              ))}
            </div>
            <div style={{ textAlign: 'center', padding: '0 16px 16px' }}>
              <button onClick={() => setPendingRunePayment(null)} style={{
                padding: '6px 16px', borderRadius: 6, border: 'none',
                background: '#555', color: 'white', cursor: 'pointer', fontSize: 13,
              }}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Graveyard Viewer Overlay ── */}
      {graveyardView && (() => {
        const gvPlayer = boardState.players.find(p => p.id === graveyardView.playerId);
        if (!gvPlayer) return null;
        const isMyGraveyard = graveyardView.playerId === myPlayer.id;
        const gyCards = gvPlayer.graveyard.map(id => boardState.cards[id]).filter((c): c is NonNullable<typeof c> => !!c);
        const filteredCards = gyCards.filter(c => {
          const d = getCardDef(c.definitionId);
          if (!d) return false;
          if (graveyardView.filter && d.cardType !== graveyardView.filter) return false;
          if (graveyardView.maxEnergyCost !== undefined && (d.energyCost ?? 0) > graveyardView.maxEnergyCost) return false;
          return true;
        });
        const imgSrc = (defId: string) => {
          const d = getCardDef(defId);
          return d?.imageUrl ? d.imageUrl + (d.imageUrl.includes('?') ? '&w=200' : '?w=200') : '';
        };

        return (
          <div style={s.peekOverlay} onClick={() => setGraveyardView(null)}>
            <div style={{ ...s.peekPanel, maxWidth: 700, maxHeight: '80vh' }} onClick={e => e.stopPropagation()}>
              <div style={s.peekHeader}>
                <span style={s.peekTitle}>
                  {graveyardView.sourceName ? `${graveyardView.sourceName}: ` : ''}
                  {graveyardView.selectMode === 'return-to-hand' ? 'Choose card to return to hand'
                    : graveyardView.selectMode === 'recycle' ? 'Choose card(s) to recycle'
                    : graveyardView.selectMode === 'play-from-trash' ? 'Choose card to play'
                    : `${isMyGraveyard ? 'Your' : `${gvPlayer.name}'s`} Graveyard`}
                  {' '}({filteredCards.length} available)
                  {graveyardView.filter && ` — ${graveyardView.filter}s only`}
                </span>
                <button style={s.peekCloseBtn} onClick={() => setGraveyardView(null)}>Close</button>
              </div>
              <div style={s.gyGrid}>
                {filteredCards.length === 0 && (
                  <div style={s.peekEmpty}>Graveyard is empty.</div>
                )}
                {filteredCards.map(c => {
                  const cDef = getCardDef(c.definitionId);
                  return (
                    <div key={c.instanceId} style={s.gyCard}
                      onMouseEnter={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        setPreviewCard(c.instanceId, rect.left + rect.width / 2, rect.top);
                      }}
                      onMouseLeave={() => setPreviewCard(null)}
                    >
                      <img src={imgSrc(c.definitionId)} alt={cDef?.name ?? '?'} style={s.gyCardImg} />
                      <div style={s.gyCardName}>{cDef?.name ?? '?'}</div>
                      <div style={s.gyCardType}>{cDef?.cardType} {cDef?.energyCost ? `${cDef.energyCost}E` : ''}</div>
                      {isMyGraveyard && graveyardView.selectMode === 'play-from-trash' && (
                        <button style={s.gyReturnBtn} onClick={() => {
                          // Play the card: move to field (units/gear) or resolve as spell
                          if (cDef?.cardType === 'SPELL') {
                            // Move spell to graveyard (stays there) and resolve its CAST effects
                            const cardDefs = useGameStore.getState().cardDefs;
                            if (hasStructuredAbilities(cardDefs, cDef.id, 'CAST')) {
                              const castResult = resolveCardEffects({
                                boardState: useGameStore.getState().boardState!, cardDefs,
                                sourceCardId: c.instanceId, sourceOwnerId: graveyardView.playerId,
                                triggerKind: 'CAST',
                              });
                              handleEffectResult(castResult, graveyardView.playerId, c.instanceId, `Played ${cDef.name} from trash`);
                            }
                            gameLog(`Played ${cDef.name} from graveyard`);
                          } else {
                            // Unit/gear: move to field
                            dispatchBoardAction({
                              type: 'MOVE_CARD', playerId: graveyardView.playerId, cardInstanceId: c.instanceId,
                              toZone: { playerId: graveyardView.playerId, zone: Zone.FIELD },
                            });
                            gameLog(`Played ${cDef?.name ?? '?'} from graveyard to field`);
                          }
                          // Recycle after play if specified (Fizz)
                          if (graveyardView.recycleAfterPlay) {
                            setTimeout(() => {
                              dispatchBoardAction({
                                type: 'MOVE_CARD', playerId: graveyardView.playerId, cardInstanceId: c.instanceId,
                                toZone: { playerId: graveyardView.playerId, zone: Zone.DECK },
                              });
                              gameLog(`Recycled ${cDef?.name ?? '?'} after playing from trash`);
                            }, 100);
                          }
                          setGraveyardView(null);
                        }}>Play</button>
                      )}
                      {isMyGraveyard && graveyardView.selectMode === 'return-to-hand' && (
                        <button style={s.gyReturnBtn} onClick={() => {
                          dispatchBoardAction({
                            type: 'MOVE_CARD', playerId: graveyardView.playerId, cardInstanceId: c.instanceId,
                            toZone: { playerId: graveyardView.playerId, zone: Zone.HAND },
                          });
                          // Reset card state: ready + clear damage
                          dispatchBoardAction({ type: 'UNTAP_CARD', playerId: graveyardView.playerId, cardInstanceId: c.instanceId });
                          if (c.damage > 0) dispatchBoardAction({ type: 'SET_DAMAGE', playerId: graveyardView.playerId, cardInstanceId: c.instanceId, damage: 0 });
                          gameLog(`Returned ${cDef?.name ?? '?'} from graveyard to hand`);
                          setGraveyardView(null);
                        }}>To Hand</button>
                      )}
                      {isMyGraveyard && graveyardView.selectMode === 'recycle' && (
                        <button style={{ ...s.gyReturnBtn, background: '#8e44ad' }} onClick={() => {
                          dispatchBoardAction({
                            type: 'MOVE_CARD', playerId: graveyardView.playerId, cardInstanceId: c.instanceId,
                            toZone: { playerId: graveyardView.playerId, zone: Zone.DECK },
                          });
                          gameLog(`Recycled ${cDef?.name ?? '?'} from graveyard`);
                          const remaining = (graveyardView.selectCount ?? 1) - 1;
                          if (remaining <= 0) {
                            graveyardView.onSelectComplete?.();
                            setGraveyardView(null);
                          } else {
                            setGraveyardView({ ...graveyardView, selectCount: remaining });
                          }
                        }}>Recycle</button>
                      )}
                      {isMyGraveyard && !graveyardView.selectMode && (
                        <button style={s.gyReturnBtn} onClick={() => {
                          dispatchBoardAction({
                            type: 'MOVE_CARD', playerId: graveyardView.playerId, cardInstanceId: c.instanceId,
                            toZone: { playerId: graveyardView.playerId, zone: Zone.HAND },
                          });
                          // Reset card state: ready + clear damage
                          dispatchBoardAction({ type: 'UNTAP_CARD', playerId: graveyardView.playerId, cardInstanceId: c.instanceId });
                          if (c.damage > 0) dispatchBoardAction({ type: 'SET_DAMAGE', playerId: graveyardView.playerId, cardInstanceId: c.instanceId, damage: 0 });
                          gameLog(`Returned ${cDef?.name ?? '?'} from graveyard to hand`);
                        }}>To Hand</button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── Damage Assignment Overlay ── */}
      {damageAssignment && (() => {
        const da = damageAssignment;
        const remaining = da.totalDamage - da.targets.reduce((sum, t) => sum + t.assigned, 0);
        const imgSrc = (unitId: string) => {
          const c = boardState.cards[unitId];
          const d = c ? getCardDef(c.definitionId) : null;
          return d?.imageUrl ? d.imageUrl + (d.imageUrl.includes('?') ? '&w=200' : '?w=200') : '';
        };

        return (
          <div style={s.peekOverlay}>
            <div style={{ ...s.peekPanel, maxWidth: 650 }}>
              <div style={s.peekHeader}>
                <span style={{ ...s.peekTitle, color: '#e94560' }}>
                  {da.phase === 'attacker' ? 'Assign Attack Damage' : 'Assign Defense Damage'}
                  {' — '}{playerName(da.assigningPlayerId)}
                </span>
                <span style={{ fontSize: 14, fontWeight: 700, color: remaining > 0 ? '#e94560' : '#27ae60' }}>
                  {remaining} damage left
                </span>
              </div>
              <div style={{ fontSize: 12, color: '#888', textAlign: 'center' }}>
                Click + / - to distribute {da.totalDamage} total damage across enemy units. Tank units must be assigned damage first.
              </div>
              <div style={s.peekCards}>
                {da.targets.map((t, i) => (
                  <div key={t.unitId} style={{ ...s.peekCardSlot, width: 140 }}>
                    <div style={s.peekCardImg}>
                      <img src={imgSrc(t.unitId)} alt={t.name} style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 6 }} />
                    </div>
                    <div style={s.peekCardName}>{t.name}</div>
                    <div style={s.peekCardMeta}>HP: {t.hp}</div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
                      <button style={s.dmgBtn} onClick={() => {
                        setDamageAssignment(prev => {
                          if (!prev) return null;
                          const targets = [...prev.targets];
                          if (targets[i]!.assigned > 0) {
                            targets[i] = { ...targets[i]!, assigned: targets[i]!.assigned - 1 };
                          }
                          return { ...prev, targets };
                        });
                      }}>-</button>
                      <span style={{ fontSize: 18, fontWeight: 800, color: t.assigned >= t.hp ? '#e94560' : '#fff', minWidth: 30, textAlign: 'center' }}>
                        {t.assigned}
                      </span>
                      <button style={s.dmgBtn} onClick={() => {
                        setDamageAssignment(prev => {
                          if (!prev) return null;
                          const currRemaining = prev.totalDamage - prev.targets.reduce((sum, x) => sum + x.assigned, 0);
                          if (currRemaining <= 0) return prev;
                          const targets = [...prev.targets];
                          targets[i] = { ...targets[i]!, assigned: targets[i]!.assigned + 1 };
                          return { ...prev, targets };
                        });
                      }}>+</button>
                    </div>
                    {t.assigned >= t.hp && <div style={{ fontSize: 10, color: '#e94560', fontWeight: 700 }}>LETHAL</div>}
                  </div>
                ))}
              </div>
              <div style={s.peekFooter}>
                <button
                  style={{ ...s.peekBtn, background: remaining === 0 ? '#27ae60' : '#e94560' }}
                  onClick={() => {
                    const assignments: Record<string, number> = {};
                    for (const t of da.targets) assignments[t.unitId] = t.assigned;
                    da.onComplete(assignments);
                  }}
                >
                  {remaining === 0 ? 'Confirm Damage' : `Confirm (${remaining} unassigned)`}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

    </DndContext>
  );
}

/** Single card in the hand fan — pops up and straightens on hover */
function HandCard({ card, angle, rise, overlap, zIndex, dimmed }: {
  card: any; angle: number; rise: number; overlap: number; zIndex: number; dimmed?: boolean;
}) {
  const [hovered, setHovered] = React.useState(false);

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        transform: hovered && !dimmed
          ? `translateY(${-rise - 80}px) rotate(0deg) scale(1.08)`
          : `translateY(${-rise}px) rotate(${angle}deg)`,
        transformOrigin: 'bottom center',
        transition: 'transform 0.25s cubic-bezier(0.34, 1.56, 0.64, 1), margin 0.2s ease, z-index 0s',
        marginLeft: overlap,
        zIndex: hovered && !dimmed ? 100 : zIndex,
        position: 'relative',
        filter: dimmed ? 'brightness(0.6) saturate(0.5)'
          : hovered ? 'drop-shadow(0 8px 20px rgba(233,69,96,0.4))' : 'none',
      }}
    >
      <DraggableCard card={card} />
    </div>
  );
}

/** Hand fan — cards arranged in a loose arc, bottom portion hidden off screen */
function HandFan({ cards, playableIds }: { cards: any[]; playableIds?: Set<string> }) {
  const count = cards.length;
  if (count === 0) return null;

  // Tighter arc as more cards are added
  const MAX_SPREAD = 35;
  const anglePerCard = Math.max(1, 5 - count * 0.35);
  const totalAngle = Math.min(MAX_SPREAD, count * anglePerCard);
  const startAngle = -totalAngle / 2;
  const angleStep = count > 1 ? totalAngle / (count - 1) : 0;

  // More overlap as hand grows
  const overlap = Math.min(110, Math.max(30, 15 + count * 7));

  // Subtle arc rise
  const ARC_RISE = Math.max(5, 18 - count);

  // Only show the top portion of cards — bottom is clipped
  const VISIBLE_HEIGHT = 130;

  return (
    <div style={{
      display: 'flex', justifyContent: 'center', alignItems: 'flex-end',
      height: VISIBLE_HEIGHT, position: 'relative', width: '100%',
      overflow: 'visible',
    }}>
      {cards.map((c, i) => {
        if (!c) return null;
        const angle = count > 1 ? startAngle + i * angleStep : 0;
        const normalized = count > 1 ? (i - (count - 1) / 2) / ((count - 1) / 2 || 1) : 0;
        const rise = ARC_RISE * (1 - normalized * normalized);

        return (
          <HandCard
            key={c.instanceId}
            card={c}
            angle={angle}
            rise={rise}
            overlap={i === 0 ? 0 : -overlap}
            zIndex={i}
            dimmed={playableIds ? !playableIds.has(c.instanceId) : false}
          />
        );
      })}
    </div>
  );
}

/** Renders cards on a battlefield half — uses regular size cards, overlaps when crowded */
function BattlefieldCards({ cardIds, boardState }: { cardIds: string[]; boardState: any }) {
  const count = cardIds.length;
  const [hoveredIdx, setHoveredIdx] = React.useState<number | null>(null);
  if (count === 0) return null;

  const CARD_W = 90;
  const CARD_H = 126;
  const MAX_WIDTH = 500;
  const gap = 6;
  const totalNatural = count * (CARD_W + gap);
  // Ensure minimum offset shows the might badge (top-right corner) — at least 45px
  const offset = totalNatural > MAX_WIDTH
    ? Math.max(45, (MAX_WIDTH - CARD_W) / Math.max(count - 1, 1))
    : CARD_W + gap;
  const containerWidth = Math.min(totalNatural, count * offset + CARD_W);

  return (
    <div style={{ position: 'relative', height: CARD_H, width: '100%', display: 'flex', justifyContent: 'center' }}>
      <div style={{ position: 'relative', width: containerWidth, height: CARD_H }}>
        {cardIds.map((id, i) => {
          const c = boardState.cards[id];
          if (!c) return null;
          return (
            <div key={id}
              onMouseEnter={() => setHoveredIdx(i)}
              onMouseLeave={() => setHoveredIdx(null)}
              style={{
                position: 'absolute',
                left: i * offset,
                top: 0,
                zIndex: hoveredIdx === i ? 100 : i,
                transition: 'transform 0.15s ease, z-index 0s',
                transform: hoveredIdx === i ? 'scale(1.08) translateY(-4px)' : 'none',
                filter: hoveredIdx === i ? 'drop-shadow(0 4px 12px rgba(0,0,0,0.6))' : 'none',
              }}>
              <DraggableCard card={c} small />
            </div>
          );
        })}
      </div>
    </div>
  );
}

function getDeckBattlefields() {
  const store = useGameStore.getState();
  const cardDefs = store.cardDefs;
  const boardState = store.boardState;
  const playerIndex = store.playerIndex;
  const player = boardState?.players[playerIndex];

  if (player?.battlefieldOptions?.length) {
    return player.battlefieldOptions
      .map(id => cardDefs.get(id))
      .filter((c): c is NonNullable<typeof c> => !!c);
  }

  return [...cardDefs.values()].filter((c: any) => c.cardType === 'BATTLEFIELD').slice(0, 3);
}

const s: Record<string, React.CSSProperties> = {
  board: { height: '100vh', display: 'flex', flexDirection: 'column', background: '#0a0a1a' },
  loading: { height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#888' },

  turnBar: {
    display: 'flex', alignItems: 'center', padding: '6px 16px', gap: 10,
    background: '#16213e', borderBottom: '2px solid #0f3460', flexShrink: 0,
  },
  turnLabel: { fontSize: 15, fontWeight: 700, color: '#e0e0e0' },
  turnTag: { padding: '3px 12px', borderRadius: 12, fontSize: 12, fontWeight: 700, color: 'white' },
  waitLabel: { fontSize: 12, color: '#888', fontStyle: 'italic' },
  endTurnBtn: { padding: '6px 18px', borderRadius: 6, border: 'none', cursor: 'pointer', background: '#e94560', color: 'white', fontWeight: 700, fontSize: 13 },
  undoBtn: { padding: '5px 10px', borderRadius: 6, border: '1px solid #333', cursor: 'pointer', background: '#0f3460', color: '#aaa', fontSize: 11 },

  priorityBar: {
    padding: '10px 20px', color: 'white', flexShrink: 0,
    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10,
    fontWeight: 700, fontSize: 15,
    boxShadow: '0 4px 12px rgba(0,0,0,0.4)',
  },
  priorityIcon: { fontSize: 20 },
  priorityMessage: { letterSpacing: 0.5 },
  priorityHint: { fontSize: 11, opacity: 0.8, background: 'rgba(0,0,0,0.3)', padding: '2px 8px', borderRadius: 4, marginLeft: 8 },
  showdownPill: {
    display: 'flex', alignItems: 'center', gap: 10,
    padding: '6px 16px', background: 'rgba(142,68,173,0.95)',
    color: 'white', flexShrink: 0, borderRadius: 8,
    margin: '4px 8px', boxShadow: '0 2px 12px rgba(0,0,0,0.4)',
  },
  showdownPillIcon: { fontSize: 12, fontWeight: 900, letterSpacing: 2, textTransform: 'uppercase' as const },
  showdownPillDetail: { fontSize: 12, opacity: 0.9, flex: 1 },
  showdownPillPass: {
    padding: '4px 12px', fontSize: 11, fontWeight: 600,
    background: 'rgba(255,255,255,0.15)', color: 'white',
    border: '1px solid rgba(255,255,255,0.4)', borderRadius: 4, cursor: 'pointer',
  },
  showdownPillResolving: { fontSize: 12, opacity: 0.7, fontStyle: 'italic' as const },
  reactBtn: { padding: '5px 14px', borderRadius: 6, border: 'none', cursor: 'pointer', background: '#e94560', color: 'white', fontWeight: 700, fontSize: 13 },
  passBtn: { padding: '5px 14px', borderRadius: 6, border: '1px solid rgba(255,255,255,0.3)', cursor: 'pointer', background: 'transparent', color: 'white', fontSize: 12 },
  showdownBtn: { padding: '3px 10px', borderRadius: 4, border: 'none', cursor: 'pointer', background: '#e94560', color: 'white', fontWeight: 700, fontSize: 11 },

  mainContent: { display: 'flex', flexDirection: 'column' as const, flex: 1, overflow: 'auto', paddingBottom: 150 },

  bfRow: { display: 'flex', flex: 1, alignItems: 'stretch', gap: 8, padding: '0 8px' },
  logPanelInline: {
    width: 180, flexShrink: 0, overflowY: 'auto' as const,
    padding: 8, background: 'rgba(17,17,17,0.7)',
    border: '1px solid rgba(255,255,255,0.15)', borderRadius: 8,
    fontSize: 10, color: '#ccc', alignSelf: 'center',
    maxHeight: '100%',
  },
  logTitle: { fontSize: 9, fontWeight: 700, color: 'rgba(255,255,255,0.7)', textTransform: 'uppercase' as const, letterSpacing: 1, marginBottom: 4 },
  logEntry: { padding: '2px 0', borderBottom: '1px solid #222' },
  scorePanelFixed: {
    position: 'fixed' as const, bottom: 8, left: 8, zIndex: 25,
    display: 'flex', alignItems: 'center', gap: 8,
    padding: '8px 12px', background: 'rgba(17,17,17,0.95)',
    border: '1px solid rgba(255,255,255,0.2)', borderRadius: 10,
    boxShadow: '0 4px 16px rgba(0,0,0,0.5)',
    pointerEvents: 'auto' as const,
  },
  scoreSide: { display: 'flex', flexDirection: 'column' as const, alignItems: 'center' },
  scorePlayerName: { fontSize: 9, color: 'rgba(255,255,255,0.7)', marginBottom: 2 },
  scoreRow: { display: 'flex', alignItems: 'center', gap: 4 },
  scoreBtn: {
    width: 22, height: 22, borderRadius: '50%', border: '1px solid #333',
    background: '#0f3460', color: '#e0e0e0', fontSize: 13, cursor: 'pointer',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
  },
  scoreNum: { fontSize: 28, fontWeight: 800, color: '#e94560', lineHeight: 1, minWidth: 30, textAlign: 'center' as const },
  scoreVs: { fontSize: 10, color: '#888' },

  oppHandRow: { display: 'flex', alignItems: 'center', padding: '2px 8px', flexShrink: 0 },
  oppHandCenter: { flex: 2, display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 6 },
  oppCardBack: { width: 30, height: 42, borderRadius: 3, background: 'linear-gradient(135deg, #1a1a3e, #0f3460)', border: '1px solid #333' },
  handCount: { fontSize: 11, color: '#666', marginLeft: 6 },
  oppHandPiles: { display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0 },
  oppSmallPile: {
    width: 65, height: 90, borderRadius: 8, overflow: 'hidden', position: 'relative' as const,
    border: '2px solid rgba(255,255,255,0.3)', cursor: 'pointer',
    boxShadow: '0 2px 8px rgba(0,0,0,0.4)',
  },
  oppPileCount: { fontSize: 20, fontWeight: 800, color: '#fff', textShadow: '0 2px 6px rgba(0,0,0,0.8)' },
  oppPileLabel: { fontSize: 8, color: 'rgba(255,255,255,0.8)', textTransform: 'uppercase' as const, letterSpacing: 1, textShadow: '0 1px 4px rgba(0,0,0,0.8)' },

  battlefields: { display: 'flex', gap: 16, justifyContent: 'center', alignItems: 'stretch', padding: '4px 8px', flex: 1 },
  noBattlefields: { display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#444', fontSize: 14, flex: 1 },
  battlefield: { flex: 1, borderRadius: 12, overflow: 'hidden', border: '2px solid rgba(255,255,255,0.2)', position: 'relative' as const, background: '#111' },
  bfOverlay: { display: 'flex', flexDirection: 'column' as const, height: '100%', background: 'rgba(0,0,0,0.35)', position: 'relative' as const, zIndex: 1 },
  bfHeader: { padding: '3px 10px', fontSize: 12, fontWeight: 700, color: 'white', display: 'flex', alignItems: 'center', gap: 8, background: 'rgba(0,0,0,0.7)', flexShrink: 0 },
  bfName: { fontSize: 13, fontWeight: 700, flexShrink: 0 },
  bfFooter: { padding: '4px 10px', fontSize: 10, lineHeight: 1.4, color: '#ddd', background: 'rgba(0,0,0,0.8)', flexShrink: 0 },
  bfControl: { fontSize: 11, color: '#f39c12', flexShrink: 0, marginLeft: 'auto' },
  bfBtn: { padding: '2px 8px', fontSize: 10, border: '1px solid rgba(255,255,255,0.3)', borderRadius: 4, background: 'rgba(0,0,0,0.4)', color: 'white', cursor: 'pointer' },
  bfHalf: { flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '2px 8px', overflow: 'hidden', minHeight: 0 },
  bfDivider: { textAlign: 'center' as const, color: 'rgba(255,255,255,0.5)', fontSize: 10, fontWeight: 700, padding: '1px 0', background: 'rgba(0,0,0,0.4)', flexShrink: 0 },

  handWrapper: {
    position: 'fixed' as const, bottom: -110, left: 0, right: 0,
    display: 'flex', justifyContent: 'center',
    zIndex: 20, pointerEvents: 'none' as const,
  },
  handZone: {
    display: 'flex', justifyContent: 'center',
    border: 'none', background: 'transparent', padding: 0, minHeight: 0,
    overflow: 'visible', pointerEvents: 'auto' as const,
  },
  handSidePiles: {
    display: 'flex', flexDirection: 'row' as const, gap: 6,
    position: 'absolute' as const, right: 20, bottom: 110,
    pointerEvents: 'auto' as const,
  },
  handPile: {
    width: 90, height: 120, borderRadius: 10, cursor: 'pointer',
    border: '2px solid rgba(255,255,255,0.4)',
    overflow: 'hidden', position: 'relative' as const,
    boxShadow: '0 4px 12px rgba(0,0,0,0.5)',
  },
  handGraveyardPile: {
    width: 90, height: 120, borderRadius: 10,
    border: '2px solid rgba(255,255,255,0.3)',
    overflow: 'hidden', position: 'relative' as const,
    boxShadow: '0 4px 12px rgba(0,0,0,0.5)',
  },
  pileImg: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' },
  pileOverlay: {
    position: 'absolute' as const, inset: 0,
    display: 'flex', flexDirection: 'column' as const, alignItems: 'center', justifyContent: 'center',
    background: 'rgba(0,0,0,0.5)',
  },
  handPileCount: { fontSize: 28, fontWeight: 800, color: '#fff', textShadow: '0 2px 8px rgba(0,0,0,0.8)' },
  handPileLabel: { fontSize: 10, color: 'rgba(255,255,255,0.9)', textTransform: 'uppercase' as const, letterSpacing: 1, textShadow: '0 1px 4px rgba(0,0,0,0.8)' },
  // Chain / spell stack zone
  chainZone: {
    width: 140, flexShrink: 0, display: 'flex', flexDirection: 'column' as const,
    alignItems: 'center', gap: 4, padding: '4px 4px',
  },
  chainTitle: {
    fontSize: 10, fontWeight: 700, color: 'rgba(255,255,255,0.7)',
    textTransform: 'uppercase' as const, letterSpacing: 1,
  },
  chainDropArea: {
    flex: 1, width: '100%', display: 'flex', flexDirection: 'column' as const,
    gap: 6, alignItems: 'center', justifyContent: 'flex-start',
    border: '1px dashed rgba(255,255,255,0.4)', borderRadius: 8,
    padding: 6, overflow: 'auto' as const, minHeight: 100,
  },
  chainCard: {
    display: 'flex', flexDirection: 'column' as const, alignItems: 'center', gap: 2,
  },
  chainCardName: { fontSize: 9, color: 'rgba(255,255,255,0.8)', textAlign: 'center' as const, maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' as const },
  chainEffectLabel: { fontSize: 8, color: '#3498db', textAlign: 'center' as const, fontStyle: 'italic' },
  chainTargetLabel: { fontSize: 8, color: '#f39c12', textAlign: 'center' as const, fontWeight: 600 },
  chainEmpty: { fontSize: 10, color: 'rgba(255,255,255,0.3)', textAlign: 'center' as const, padding: 10 },
  chainControls: { display: 'flex', flexDirection: 'column' as const, gap: 6, alignItems: 'center', padding: 6, borderTop: '1px solid rgba(255,255,255,0.2)' },
  passPriorityBtn: {
    padding: '8px 14px', fontSize: 11, fontWeight: 700, width: '100%',
    background: '#e94560', color: 'white', border: 'none', borderRadius: 6,
    cursor: 'pointer', animation: 'reactGlow 1.5s ease-in-out infinite',
    textAlign: 'center' as const,
  },
  resolveBtn: {
    padding: '2px 8px', fontSize: 8, fontWeight: 700,
    background: '#27ae60', color: 'white', border: 'none', borderRadius: 3,
    cursor: 'pointer',
  },
  targetBtn: {
    padding: '2px 8px', fontSize: 8, fontWeight: 700,
    background: '#e94560', color: 'white', border: 'none', borderRadius: 3,
    cursor: 'pointer',
  },

  // Targeting overlay
  targetOverlay: {
    position: 'fixed' as const, top: 50, left: '50%', transform: 'translateX(-50%)',
    zIndex: 200, pointerEvents: 'none' as const,
  },
  targetPrompt: {
    background: 'rgba(233,69,96,0.95)', color: 'white', padding: '12px 24px',
    borderRadius: 12, fontSize: 13, fontWeight: 700, display: 'flex', gap: 14,
    alignItems: 'center', boxShadow: '0 8px 32px rgba(233,69,96,0.4), 0 4px 16px rgba(0,0,0,0.5)',
    pointerEvents: 'auto' as const, animation: 'reactGlow 1.5s ease-in-out infinite',
  },
  targetIcon: { fontSize: 28 },
  targetTitle: { fontSize: 14, fontWeight: 800, letterSpacing: 1 },
  targetSpellName: { fontSize: 11, opacity: 0.8, marginTop: 2 },
  targetCancelBtn: {
    padding: '4px 12px', fontSize: 10, background: 'rgba(255,255,255,0.2)',
    color: 'white', border: '1px solid rgba(255,255,255,0.4)', borderRadius: 6,
    cursor: 'pointer', marginLeft: 8,
  },

  // Arrow display
  arrowDisplay: {
    position: 'fixed' as const, top: 50, left: '50%', transform: 'translateX(-50%)',
    zIndex: 150, background: 'rgba(142,68,173,0.9)', color: 'white',
    padding: '6px 16px', borderRadius: 8, fontSize: 12, fontWeight: 600,
    display: 'flex', gap: 10, alignItems: 'center',
    boxShadow: '0 4px 12px rgba(0,0,0,0.4)',
  },

  // Rune selection overlay
  runeSelectOverlay: {
    position: 'fixed' as const, inset: 0, background: 'rgba(0,0,0,0.7)',
    display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 300,
  },
  runeSelectPrompt: {
    background: '#16213e', borderRadius: 16, padding: 24,
    border: '2px solid #8e44ad', boxShadow: '0 8px 32px rgba(142,68,173,0.4)',
    display: 'flex', flexDirection: 'column' as const, alignItems: 'center', gap: 16,
  },
  runeSelectTitle: { fontSize: 16, fontWeight: 700, color: '#8e44ad' },
  runeSelectCards: { display: 'flex', gap: 12 },
  runeSelectCard: { cursor: 'pointer', transition: 'transform 0.15s', borderRadius: 8, padding: 4, border: '2px solid transparent' },

  handDisabled: { opacity: 0.5 },

  // Setup screens (battlefield select, mulligan)
  setupScreen: { height: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: '#0a0a1a', gap: 20, padding: 20, overflowY: 'auto' },
  setupTitle: { color: '#e94560', fontSize: 24 },
  setupSub: { color: '#888', fontSize: 14 },
  setupBtn: { padding: '12px 36px', borderRadius: 8, border: 'none', cursor: 'pointer', background: '#e94560', color: 'white', fontWeight: 700, fontSize: 16 },

  // Battlefield selection cards
  bfChoices: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 16, maxWidth: 900, width: '100%', maxHeight: '60vh', overflowY: 'auto', padding: 8 },
  bfChoice: { background: '#16213e', borderRadius: 10, overflow: 'hidden', cursor: 'pointer', border: '2px solid #333', transition: 'border-color 0.15s' },
  bfChoiceImg: { width: '100%', height: 120, objectFit: 'cover' },
  bfChoiceName: { padding: '6px 10px', fontSize: 13, fontWeight: 700, color: '#e0e0e0' },
  bfChoiceText: { padding: '0 10px 8px', fontSize: 10, color: '#888', lineHeight: 1.3 },

  // Mulligan
  mulliganCards: { display: 'flex', gap: 16, flexWrap: 'wrap', justifyContent: 'center' },
  mulliganCard: { position: 'relative', cursor: 'pointer', borderRadius: 10, padding: 4, border: '3px solid transparent', transition: 'border-color 0.15s' },
  mulliganSelected: { borderColor: '#e74c3c' },
  mulliganX: { position: 'absolute', inset: 0, background: 'rgba(231,76,60,0.5)', borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white', fontWeight: 800, fontSize: 14 },

  // Deck peek & graveyard viewer
  peekOverlay: {
    position: 'fixed' as const, inset: 0, background: 'rgba(0,0,0,0.75)',
    display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 400,
  },
  peekPanel: {
    background: '#16213e', borderRadius: 16, padding: 20, minWidth: 320, maxWidth: 600,
    border: '2px solid #3498db', boxShadow: '0 8px 32px rgba(52,152,219,0.3)',
    display: 'flex', flexDirection: 'column' as const, gap: 16, maxHeight: '80vh',
  },
  peekHeader: {
    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
  },
  peekTitle: { fontSize: 16, fontWeight: 700, color: '#3498db' },
  peekCloseBtn: {
    padding: '4px 14px', borderRadius: 6, border: '1px solid rgba(255,255,255,0.3)',
    background: 'transparent', color: '#fff', cursor: 'pointer', fontSize: 12,
  },
  peekCards: {
    display: 'flex', gap: 12, flexWrap: 'wrap' as const, justifyContent: 'center',
    overflowY: 'auto' as const, maxHeight: '50vh',
  },
  peekEmpty: { color: '#666', fontSize: 13, textAlign: 'center' as const, padding: 20 },
  peekCardSlot: {
    display: 'flex', flexDirection: 'column' as const, alignItems: 'center', gap: 6, width: 130,
  },
  peekCardImg: {
    width: 120, height: 168, borderRadius: 6, overflow: 'hidden' as const,
    border: '2px solid rgba(255,255,255,0.3)', background: '#111',
  },
  peekCardName: { fontSize: 11, fontWeight: 700, color: '#fff', textAlign: 'center' as const },
  peekCardMeta: { fontSize: 9, color: '#888' },
  peekCardActions: { display: 'flex', gap: 4 },
  peekDrawBtn: {
    padding: '3px 10px', borderRadius: 4, border: 'none', cursor: 'pointer',
    background: '#27ae60', color: '#fff', fontWeight: 700, fontSize: 10,
  },
  peekRecycleBtn: {
    padding: '3px 10px', borderRadius: 4, border: 'none', cursor: 'pointer',
    background: '#e67e22', color: '#fff', fontWeight: 700, fontSize: 10,
  },
  peekFooter: { display: 'flex', gap: 10, justifyContent: 'center' },
  peekBtn: {
    padding: '6px 20px', borderRadius: 6, border: 'none', cursor: 'pointer',
    background: '#3498db', color: '#fff', fontWeight: 700, fontSize: 13,
  },

  // Graveyard grid
  gyGrid: {
    display: 'flex', flexWrap: 'wrap' as const, gap: 10, justifyContent: 'center',
    overflowY: 'auto' as const, maxHeight: '60vh', padding: '4px 0',
  },
  gyCard: {
    display: 'flex', flexDirection: 'column' as const, alignItems: 'center', gap: 4,
    width: 100, cursor: 'default',
  },
  gyCardImg: {
    width: 90, height: 126, objectFit: 'cover' as const, borderRadius: 6,
    border: '2px solid rgba(255,255,255,0.2)',
  },
  gyCardName: { fontSize: 9, fontWeight: 700, color: '#fff', textAlign: 'center' as const, lineHeight: '1.2' },
  gyCardType: { fontSize: 8, color: '#888' },
  gyReturnBtn: {
    padding: '2px 8px', borderRadius: 3, border: 'none', cursor: 'pointer',
    background: '#8e44ad', color: '#fff', fontWeight: 700, fontSize: 9,
  },

  // Damage assignment
  dmgBtn: {
    width: 28, height: 28, borderRadius: '50%', border: '2px solid rgba(255,255,255,0.4)',
    background: 'rgba(255,255,255,0.1)', color: '#fff', fontWeight: 800, fontSize: 16,
    cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
  },
};
