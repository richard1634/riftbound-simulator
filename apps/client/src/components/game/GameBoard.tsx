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
import { parseSpellEffects, totalTargetsNeeded, isCounterSpell, parseInnateKeywords } from '../../data/spellParser.js';
import { resolveCombat as resolveCombatFn } from '../../data/combat.js';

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

export function GameBoard() {
  const { boardState, dispatchBoardAction, playerIndex, undo, getCardDef, devMode, toggleDevMode } = useGameStore();
  const [activeDragId, setActiveDragId] = React.useState<string | null>(null);
  const [mulliganSelection, setMulliganSelection] = React.useState<Set<string>>(new Set());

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
    cardId: string; target: any; powerNeeded: number; powerDomain: string; cardOwnerId: string;
  } | null>(null);
  const [targetArrow, setTargetArrow] = React.useState<{ fromId: string; toId: string } | null>(null);
  const [chainPriority, setChainPriorityRaw] = React.useState<number>(0);
  const [consecutivePasses, setConsecutivePasses] = React.useState(0);

  // Sync chain priority to store so DraggableCard can read it
  const setChainPriority = (idx: number) => {
    setChainPriorityRaw(idx);
    const playerId = boardState?.players[idx]?.id ?? null;
    useGameStore.setState({ chainPriorityPlayerId: playerId });
  };

  useSoloTestMode();

  // Track turn number changes to run start-of-turn ABCD
  // Only fires on actual turn changes (PASS_TURN), NOT during showdown priority passing
  const lastTurnRef = React.useRef<string | null>(null); // "turnNumber-activePlayerIndex"
  const gameStartedRef = React.useRef(false);
  React.useEffect(() => {
    if (!boardState || boardState.phase !== 'PLAYING') return;

    const currentPlayerId = boardState.players[boardState.activePlayerIndex]?.id;
    if (!currentPlayerId) return;

    // Don't run ABCD during showdown — showdown just passes priority, not turns
    if (boardState.showdown) return;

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
      const player = boardState.players[boardState.activePlayerIndex]!;

      // A — Awaken: Ready all cards
      dispatchBoardAction({ type: 'UNTAP_ALL', playerId: player.id });

      // B — Beginning: Score 1 point per held battlefield
      let pointsScored = 0;
      for (const bf of boardState.battlefields) {
        if (bf.controlledBy === player.id) pointsScored++;
      }
      if (pointsScored > 0) {
        const newScore = player.score + pointsScored;
        dispatchBoardAction({ type: 'SET_SCORE', playerId: player.id, targetPlayerId: player.id, score: newScore });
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
  }, [setPreviewCard]);
  const handleDragEnd = useCallback((event: DragEndEvent) => {
    setActiveDragId(null);
    if (!boardState || !event.over) return;
    const cardId = event.active.id as string;
    const overId = event.over.id as string;
    const myId = boardState.players[playerIndex]!.id;
    const draggedCard = boardState.cards[cardId];
    const activePlayerId = boardState.players[boardState.activePlayerIndex]!.id;

    const gameMode = useGameStore.getState().gameMode;

    // In enforced mode, block non-spell plays during showdown
    if (gameMode === 'enforced' && boardState.showdown && overId !== 'chain-zone') {
      return; // Only spells to chain allowed during showdown
    }

    // During chain, only the priority player can act, and only with reaction spells
    if (chainCards.length > 0 && draggedCard) {
      const priorityPlayerId = boardState.players[chainPriority]?.id;
      if (draggedCard.ownerId !== priorityPlayerId) return;

      // Only allow reaction spells to the chain during opponent's response
      if (overId === 'chain-zone') {
        const spellDef = getCardDef(draggedCard.definitionId);
        if (spellDef?.cardType === 'SPELL' && spellDef.text) {
          const isReaction = /\[Reaction\]/i.test(spellDef.text);
          if (!isReaction) {
            alert('Only Reaction spells can be played during a chain!');
            return;
          }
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

      // Check energy cost for spells too
      const spellDef = getCardDef(card.definitionId);
      if (spellDef && spellDef.energyCost > 0) {
        const cardOwner = boardState.players.find(p => p.id === card.ownerId)!;
        const readyRunes = cardOwner.runePool.filter(id => {
          const r = boardState.cards[id];
          return r && r.status === 'READY';
        });
        if (readyRunes.length < spellDef.energyCost) {
          alert(`Not enough energy! ${cardOwner.name} needs ${spellDef.energyCost}, has ${readyRunes.length} ready runes.`);
          return;
        }
        for (let i = 0; i < spellDef.energyCost; i++) {
          dispatchBoardAction({ type: 'TAP_CARD', playerId: card.ownerId, cardInstanceId: readyRunes[i]! });
        }
      }

      // Move spell from hand to graveyard (it lives in chain visually until resolved)
      dispatchBoardAction({
        type: 'MOVE_CARD', playerId: card.ownerId, cardInstanceId: cardId,
        toZone: { playerId: card.ownerId, zone: Zone.GRAVEYARD },
      });

      // Parse spell effects
      const chainSpellDef = getCardDef(card.definitionId);
      const effects = chainSpellDef?.text ? parseSpellEffects(chainSpellDef.text) : [];
      const targetsNeeded = totalTargetsNeeded(effects);
      const cardOwnerIdx = boardState.players.findIndex(p => p.id === card.ownerId);
      const opponentIdx = cardOwnerIdx === 0 ? 1 : 0;

      // Add to chain
      setChainCards(prev => [...prev, {
        cardId, targets: [], pendingTargets: targetsNeeded, ownerId: card.ownerId,
      }]);
      setConsecutivePasses(0);
      setChainPriority(opponentIdx);

      // If needs targets, enter targeting mode — apply effects immediately on target select
      if (targetsNeeded > 0) {
        let remaining = targetsNeeded;
        let effectIdx = 0;
        setTimeout(() => {
          setTargetingSpell(cardId);
          useGameStore.setState({
            onTargetSelect: (targetCardId: string) => {
              remaining--;
              setChainCards(prev => prev.map(c => {
                if (c.cardId !== cardId) return c;
                return { ...c, targets: [...c.targets, targetCardId], pendingTargets: remaining };
              }));
              setTargetArrow({ fromId: cardId, toId: targetCardId });

              // Apply the effect immediately so damage/buff shows right away
              const currentState = useGameStore.getState().boardState;
              const tgt = currentState?.cards[targetCardId];
              if (tgt && effects[effectIdx]) {
                const effect = effects[effectIdx]!;
                const tgtDef = getCardDef(tgt.definitionId);
                applyEffect(effect, targetCardId, tgt, tgtDef, card.ownerId);
              }
              effectIdx++;

              if (remaining <= 0) {
                setTargetingSpell(null);
                useGameStore.setState({ onTargetSelect: null });
              }
            }
          });
        }, 100);
      } else {
        // No targets — apply non-targeted effects immediately (like Draw)
        for (const effect of effects) {
          if (effect.type === 'DRAW') {
            dispatchBoardAction({ type: 'DRAW_CARD', playerId: card.ownerId, count: effect.amount });
          }
        }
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

    // Enforced mode rules
    if (gameMode === 'enforced') {
      // Only rune cards can go to rune pool/rune deck
      if (isToRuneZone && !isRune) return;
      // Rune cards can't go to base or field
      if (isRune && isToPlayArea) return;
      // Units from hand must go to field first (not directly to battlefield)
      if (isFromHand && target.battlefieldId && def?.cardType === 'UNIT') {
        alert('Units must be played to your base first, then moved to a battlefield on a later action.');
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

      // Total runes needed: energy + power (power runes get recycled, not just exhausted)
      const totalRunesNeeded = def.energyCost + def.powerCost;
      if (readyRunes.length < totalRunesNeeded) {
        alert(`Not enough runes! ${cardOwner.name} needs ${def.energyCost} energy + ${def.powerCost} power, has ${readyRunes.length} ready runes.`);
        return;
      }

      // Power cost: need to recycle runes matching the card's domain
      if (def.powerCost > 0) {
        const cardDomains = def.domains ?? [];
        const matchingRunes = readyRunes.filter(id => {
          const r = boardState.cards[id];
          const rDef = r ? getCardDef(r.definitionId) : null;
          return rDef?.domains?.some((d: string) => cardDomains.includes(d as any));
        });

        if (matchingRunes.length < def.powerCost) {
          alert(`Not enough matching power runes! Need ${def.powerCost} ${cardDomains.join('/')} rune(s), have ${matchingRunes.length}.`);
          return;
        }

        // If exactly enough matching runes, auto-recycle them
        if (matchingRunes.length === def.powerCost) {
          for (const runeId of matchingRunes) {
            dispatchBoardAction({ type: 'RECYCLE_RUNE', playerId: card!.ownerId, runeInstanceId: runeId });
          }
        } else {
          // Multiple choices — prompt player to select which rune(s) to recycle
          // Store pending play and show rune selection UI
          setPendingPowerPlay({
            cardId, target, powerNeeded: def.powerCost,
            powerDomain: cardDomains.join('/'), cardOwnerId: card!.ownerId,
          });
          return; // Don't play card yet — wait for rune selection
        }
      }

      // Energy cost: exhaust remaining ready runes (after recycling power runes)
      const updatedState = useGameStore.getState().boardState;
      if (updatedState) {
        const updatedOwner = updatedState.players.find(p => p.id === card!.ownerId)!;
        const stillReady = updatedOwner.runePool.filter(id => {
          const r = updatedState.cards[id];
          return r && r.status === 'READY';
        });
        for (let i = 0; i < def.energyCost && i < stillReady.length; i++) {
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
    dispatchBoardAction({
      type: 'MOVE_CARD', playerId: cardOwnerId, cardInstanceId: cardId,
      toZone: { playerId: target.playerId, zone: target.zone, battlefieldId: target.battlefieldId },
      toIndex,
    });

    // Auto-declare showdown when a unit enters a battlefield with enemy units
    if (target.battlefieldId && !boardState.showdown && def?.cardType === 'UNIT') {
      setTimeout(() => {
        const updatedState = useGameStore.getState().boardState;
        if (!updatedState || updatedState.showdown) return;
        const bf = updatedState.battlefields.find(b => b.id === target.battlefieldId);
        if (!bf) return;
        const myUnits = bf.units.filter(id => updatedState.cards[id]?.ownerId === cardOwnerId);
        const enemyUnits = bf.units.filter(id => updatedState.cards[id]?.ownerId !== cardOwnerId);
        if (myUnits.length > 0 && enemyUnits.length > 0) {
          dispatchBoardAction({
            type: 'DECLARE_SHOWDOWN', playerId: cardOwnerId, battlefieldId: target.battlefieldId!,
          });
        }
      }, 200);
    }

    // Auto-exhaust cards on any movement (played from hand or moved between zones)
    if (isToPlayArea || target.battlefieldId || target.zone === Zone.FIELD) {
      dispatchBoardAction({
        type: 'TAP_CARD', playerId: cardOwnerId, cardInstanceId: cardId,
      });

      // Auto-apply innate keywords from the card's text
      if (def?.text && def.cardType === 'UNIT') {
        const innateKeywords = parseInnateKeywords(def.text);
        for (const kw of innateKeywords) {
          dispatchBoardAction({
            type: 'ADD_KEYWORD', playerId: cardOwnerId,
            cardInstanceId: cardId, keyword: kw,
          });
        }

        // Accelerate: card enters exhausted, player must click ACCEL token to pay and ready
      }
    }
  }, [boardState, playerIndex, dispatchBoardAction, getCardDef]);


  // Apply a single spell effect to a target
  const applyEffect = (effect: ReturnType<typeof parseSpellEffects>[0], targetId: string, tgt: any, tgtDef: any, spellOwnerId: string) => {
    switch (effect.type) {
      case 'DAMAGE': {
        const amount = effect.amount === -1
          ? (tgtDef?.might ?? 0) + tgt.mightModifier + tgt.gearMightBonus
          : effect.amount;
        dispatchBoardAction({
          type: 'SET_DAMAGE', playerId: spellOwnerId,
          cardInstanceId: targetId, damage: tgt.damage + amount,
        });
        break;
      }
      case 'BUFF_MIGHT':
        dispatchBoardAction({
          type: 'SET_MIGHT_MODIFIER', playerId: spellOwnerId,
          cardInstanceId: targetId, modifier: tgt.mightModifier + effect.amount,
        });
        break;
      case 'DEBUFF_MIGHT':
        dispatchBoardAction({
          type: 'SET_MIGHT_MODIFIER', playerId: spellOwnerId,
          cardInstanceId: targetId, modifier: tgt.mightModifier - effect.amount,
        });
        break;
      case 'DOUBLE_MIGHT': {
        const currentMight = (tgtDef?.might ?? 0) + tgt.mightModifier + tgt.gearMightBonus;
        dispatchBoardAction({
          type: 'SET_MIGHT_MODIFIER', playerId: spellOwnerId,
          cardInstanceId: targetId, modifier: tgt.mightModifier + currentMight,
        });
        break;
      }
      case 'ASSAULT':
        dispatchBoardAction({
          type: 'SET_MIGHT_MODIFIER', playerId: spellOwnerId,
          cardInstanceId: targetId, modifier: tgt.mightModifier + effect.amount,
        });
        dispatchBoardAction({
          type: 'ADD_KEYWORD', playerId: spellOwnerId,
          cardInstanceId: targetId, keyword: `ASSAULT ${effect.amount}`,
        });
        break;
      case 'SHIELD':
        dispatchBoardAction({
          type: 'ADD_KEYWORD', playerId: spellOwnerId,
          cardInstanceId: targetId, keyword: `SHIELD ${effect.amount}`,
        });
        break;
      case 'TANK':
        dispatchBoardAction({
          type: 'ADD_KEYWORD', playerId: spellOwnerId,
          cardInstanceId: targetId, keyword: 'TANK',
        });
        break;
      case 'DEFLECT':
        dispatchBoardAction({
          type: 'ADD_KEYWORD', playerId: spellOwnerId,
          cardInstanceId: targetId, keyword: 'DEFLECT',
        });
        break;
      case 'GANKING':
        dispatchBoardAction({
          type: 'ADD_KEYWORD', playerId: spellOwnerId,
          cardInstanceId: targetId, keyword: 'GANKING',
        });
        break;
      case 'STUN':
        dispatchBoardAction({
          type: 'ADD_STATUS_MARKER', playerId: spellOwnerId,
          cardInstanceId: targetId, marker: 'STUNNED',
        });
        // Exhaust the stunned unit
        dispatchBoardAction({
          type: 'TAP_CARD', playerId: spellOwnerId, cardInstanceId: targetId,
        });
        break;
      case 'TEMPORARY':
        dispatchBoardAction({
          type: 'ADD_STATUS_MARKER', playerId: spellOwnerId,
          cardInstanceId: targetId, marker: 'TEMPORARY',
        });
        break;
      case 'KILL':
        dispatchBoardAction({
          type: 'MOVE_CARD', playerId: tgt.ownerId, cardInstanceId: targetId,
          toZone: { playerId: tgt.ownerId, zone: Zone.GRAVEYARD },
        });
        break;
      case 'DRAW':
        dispatchBoardAction({
          type: 'DRAW_CARD', playerId: spellOwnerId, count: effect.amount,
        });
        break;
    }
  };

  // Reverse a spell's effects (when countered)
  const reverseSpellEffects = (entry: typeof chainCards[0]) => {
    const spellCard = boardState?.cards[entry.cardId];
    if (!spellCard) return;
    const spellDef = getCardDef(spellCard.definitionId);
    const effects = spellDef?.text ? parseSpellEffects(spellDef.text) : [];

    let effectIdx = 0;
    for (const effect of effects) {
      for (let t = 0; t < effect.targets; t++) {
        const targetId = entry.targets[effectIdx];
        effectIdx++;
        if (!targetId) continue;

        const latestState = useGameStore.getState().boardState;
        const tgt = latestState?.cards[targetId];
        if (!tgt) continue;

        switch (effect.type) {
          case 'DAMAGE': {
            const amount = effect.amount === -1 ? 0 : effect.amount;
            dispatchBoardAction({
              type: 'SET_DAMAGE', playerId: spellCard.ownerId,
              cardInstanceId: targetId, damage: Math.max(0, tgt.damage - amount),
            });
            break;
          }
          case 'BUFF_MIGHT':
          case 'DOUBLE_MIGHT':
            dispatchBoardAction({
              type: 'SET_MIGHT_MODIFIER', playerId: spellCard.ownerId,
              cardInstanceId: targetId, modifier: tgt.mightModifier - effect.amount,
            });
            break;
          case 'ASSAULT':
            dispatchBoardAction({
              type: 'SET_MIGHT_MODIFIER', playerId: spellCard.ownerId,
              cardInstanceId: targetId, modifier: tgt.mightModifier - effect.amount,
            });
            dispatchBoardAction({
              type: 'REMOVE_KEYWORD', playerId: spellCard.ownerId,
              cardInstanceId: targetId, keyword: `ASSAULT ${effect.amount}`,
            });
            break;
          case 'SHIELD':
            dispatchBoardAction({
              type: 'REMOVE_KEYWORD', playerId: spellCard.ownerId,
              cardInstanceId: targetId, keyword: `SHIELD ${effect.amount}`,
            });
            break;
          case 'DEBUFF_MIGHT':
            dispatchBoardAction({
              type: 'SET_MIGHT_MODIFIER', playerId: spellCard.ownerId,
              cardInstanceId: targetId, modifier: tgt.mightModifier + effect.amount,
            });
            break;
          case 'STUN':
            dispatchBoardAction({
              type: 'REMOVE_STATUS_MARKER', playerId: spellCard.ownerId,
              cardInstanceId: targetId, marker: 'STUNNED',
            });
            dispatchBoardAction({
              type: 'UNTAP_CARD', playerId: spellCard.ownerId, cardInstanceId: targetId,
            });
            break;
          case 'TANK':
          case 'DEFLECT':
          case 'GANKING':
            dispatchBoardAction({
              type: 'REMOVE_KEYWORD', playerId: spellCard.ownerId,
              cardInstanceId: targetId, keyword: effect.type,
            });
            break;
          case 'TEMPORARY':
            dispatchBoardAction({
              type: 'REMOVE_STATUS_MARKER', playerId: spellCard.ownerId,
              cardInstanceId: targetId, marker: 'TEMPORARY',
            });
            break;
        }
      }
    }
  };

  // Resolve chain — effects already applied, just handle counters and death
  const resolveChain = () => {
    if (!boardState) return;

    // Check for counter spells — LIFO, last spell resolves first
    const toResolve = [...chainCards].reverse();
    for (const entry of toResolve) {
      const spellCard = boardState.cards[entry.cardId];
      if (!spellCard) continue;
      const spellDef = getCardDef(spellCard.definitionId);
      const effects = spellDef?.text ? parseSpellEffects(spellDef.text) : [];

      if (isCounterSpell(effects)) {
        // Counter targets another spell in the chain — reverse that spell's effects
        for (const targetId of entry.targets) {
          const counteredEntry = chainCards.find(e => e.cardId === targetId);
          if (counteredEntry) {
            reverseSpellEffects(counteredEntry);
          }
        }
      }
    }

    // Check for dead units, then clean up survivors
    setTimeout(() => {
      const finalState = useGameStore.getState().boardState;
      if (!finalState) return;

      for (const [id, card] of Object.entries(finalState.cards)) {
        const def = getCardDef(card.definitionId);
        if (def?.cardType !== 'UNIT') continue;
        if (def.might === null) continue;

        const effectiveMight = (def.might ?? 0) + card.mightModifier + card.gearMightBonus;

        if (card.damage >= effectiveMight && effectiveMight > 0) {
          // Unit is dead — move to graveyard
          if (card.zone === Zone.FIELD || card.zone === Zone.BASE) {
            dispatchBoardAction({
              type: 'MOVE_CARD', playerId: card.ownerId, cardInstanceId: id,
              toZone: { playerId: card.ownerId, zone: Zone.GRAVEYARD },
            });
          }
        } else {
          // Unit survived — clear damage and temporary effects
          // Gear bonuses (gearMightBonus, gearKeywords) persist
          if (card.damage > 0) {
            dispatchBoardAction({
              type: 'SET_DAMAGE', playerId: card.ownerId,
              cardInstanceId: id, damage: 0,
            });
          }
          if (card.mightModifier !== 0) {
            dispatchBoardAction({
              type: 'SET_MIGHT_MODIFIER', playerId: card.ownerId,
              cardInstanceId: id, modifier: 0,
            });
          }
          // Clear temporary keywords (spell-granted, not innate or gear)
          for (const kw of card.keywords) {
            dispatchBoardAction({
              type: 'REMOVE_KEYWORD', playerId: card.ownerId,
              cardInstanceId: id, keyword: kw,
            });
          }
          // Clear stun marker
          if (card.statusMarkers.includes('STUNNED')) {
            dispatchBoardAction({
              type: 'REMOVE_STATUS_MARKER', playerId: card.ownerId,
              cardInstanceId: id, marker: 'STUNNED',
            });
          }
        }
      }
    }, 100);

    setChainCards([]);
    setTargetArrow(null);
    setConsecutivePasses(0);
    useGameStore.setState({ chainPriorityPlayerId: null });
  };

  // End turn: cleanup current player, then pass (useEffect handles start-of-turn for next player)
  const handleEndTurn = () => {
    if (!boardState) return;
    const currentPlayer = boardState.players[boardState.activePlayerIndex]!;

    // End of turn cleanup: heal damage, clear temp effects
    for (const cardId of currentPlayer.field) {
      const card = boardState.cards[cardId];
      if (!card) continue;
      if (card.damage > 0) {
        dispatchBoardAction({ type: 'SET_DAMAGE', playerId: currentPlayer.id, cardInstanceId: cardId, damage: 0 });
      }
      if (card.mightModifier !== 0) {
        dispatchBoardAction({ type: 'SET_MIGHT_MODIFIER', playerId: currentPlayer.id, cardInstanceId: cardId, modifier: 0 });
      }
      for (const kw of card.keywords) {
        dispatchBoardAction({ type: 'REMOVE_KEYWORD', playerId: currentPlayer.id, cardInstanceId: cardId, keyword: kw });
      }
      if (card.statusMarkers.includes('STUNNED')) {
        dispatchBoardAction({ type: 'REMOVE_STATUS_MARKER', playerId: currentPlayer.id, cardInstanceId: cardId, marker: 'STUNNED' });
      }
      if (card.statusMarkers.includes('TEMPORARY')) {
        dispatchBoardAction({
          type: 'MOVE_CARD', playerId: currentPlayer.id, cardInstanceId: cardId,
          toZone: { playerId: currentPlayer.id, zone: Zone.GRAVEYARD },
        });
      }
    }

    // Pass turn — the useEffect watching activePlayerIndex will handle ABCD for next player
    dispatchBoardAction({ type: 'PASS_TURN', playerId: currentPlayer.id });
  };

  if (!boardState) return <div style={s.loading}>Loading...</div>;

  const myPlayer = boardState.players[playerIndex]!;
  const oppIndex = playerIndex === 0 ? 1 : 0;
  const oppPlayer = boardState.players[oppIndex]!;
  const isMyTurn = boardState.activePlayerIndex === playerIndex;
  const activeDragCard = activeDragId ? boardState.cards[activeDragId] : null;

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
      `}</style>
      <div style={s.board} className={targetingSpell ? 'targeting-mode' : ''}>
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
          <button style={s.undoBtn} onClick={undo}>Undo</button>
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
            if (showdown.phase === 'DECLARED') {
              const defName = boardState.players.find(p => p.id === showdown.defendingPlayerId)?.name ?? '?';
              priorityMessage = `${defName} — You may play Reaction spells or Pass`;
              isYourPriority = showdown.defendingPlayerId === myPlayer.id;
            } else if (showdown.phase === 'RESPONDING') {
              const atkName = boardState.players.find(p => p.id === showdown.attackingPlayerId)?.name ?? '?';
              priorityMessage = `${atkName} — You may respond or Pass`;
              isYourPriority = showdown.attackingPlayerId === myPlayer.id;
            } else if (showdown.phase === 'RESOLVING') {
              priorityMessage = 'Both players passed — Combat resolving!';
              isYourPriority = true;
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
            </div>
          );
        })()}

        {/* SHOWDOWN — prominent full-width banner */}
        {boardState.showdown && (() => {
          const sd = boardState.showdown;
          const attackerName = boardState.players.find(p => p.id === sd.attackingPlayerId)?.name ?? '?';
          const defenderName = boardState.players.find(p => p.id === sd.defendingPlayerId)?.name ?? '?';
          const bfDef = getCardDef(boardState.battlefields.find(b => b.id === sd.battlefieldId)?.definitionId ?? '');

          // Determine who has priority
          const priorityPlayer = sd.phase === 'DECLARED' ? defenderName
            : sd.phase === 'RESPONDING' ? attackerName : 'Resolving...';
          const priorityPlayerId = sd.phase === 'DECLARED' ? sd.defendingPlayerId
            : sd.phase === 'RESPONDING' ? sd.attackingPlayerId : '';

          return (
            <div style={s.showdownBanner}>
              <div style={s.showdownTitle}>⚔️ SHOWDOWN ⚔️</div>
              <div style={s.showdownInfo}>
                {bfDef?.name ?? sd.battlefieldId} — {attackerName} (ATK) vs {defenderName} (DEF)
              </div>

              {(sd.phase === 'DECLARED' || sd.phase === 'RESPONDING') && (
                <div style={s.showdownActions}>
                  <span style={s.showdownPriorityText}>Priority: {priorityPlayer}</span>
                  <button style={s.showdownReactBtn} onClick={() => dispatchBoardAction({
                    type: 'RESPOND_SHOWDOWN', playerId: priorityPlayerId, pass: false,
                  })}>Play Reaction</button>
                  <button style={s.showdownPassBtn} onClick={() => dispatchBoardAction({
                    type: 'RESPOND_SHOWDOWN', playerId: priorityPlayerId, pass: true,
                  })}>Pass Priority</button>
                </div>
              )}

              {sd.phase === 'RESOLVING' && (
                <button style={s.reactBtn} onClick={() => {
                  const cardDefs = useGameStore.getState().cardDefs;
                  // Read LATEST state (after chain/spell effects applied)
                  const currentState = useGameStore.getState().boardState;
                  if (!currentState) return;

                  // Step 1: Apply combat damage using latest state (includes spell damage)
                  const combatActions = resolveCombatFn(currentState, sd.battlefieldId, sd.attackingPlayerId, cardDefs);
                  for (const a of combatActions) dispatchBoardAction(a as any);

                  // Step 2: Wait for state to update, then check deaths and cleanup
                  setTimeout(() => {
                    const postState = useGameStore.getState().boardState;
                    if (!postState) return;

                    const bf = postState.battlefields.find(b => b.id === sd.battlefieldId);
                    if (!bf) return;

                    let attackersAlive = 0;
                    let defendersAlive = 0;

                    // Check each unit — kill if damage >= effective might
                    for (const unitId of [...bf.units]) {
                      const card = postState.cards[unitId];
                      if (!card) continue;
                      const def = cardDefs.get(card.definitionId);
                      if (!def || def.might === null) continue;

                      const effectiveMight = (def.might ?? 0) + card.mightModifier + card.gearMightBonus;

                      if (card.damage >= effectiveMight && effectiveMight > 0) {
                        // Dead
                        dispatchBoardAction({
                          type: 'MOVE_CARD', playerId: card.ownerId, cardInstanceId: unitId,
                          toZone: { playerId: card.ownerId, zone: Zone.GRAVEYARD },
                        } as any);
                      } else {
                        // Alive — heal and clear temp effects
                        if (card.damage > 0) dispatchBoardAction({ type: 'SET_DAMAGE', playerId: card.ownerId, cardInstanceId: unitId, damage: 0 } as any);
                        if (card.mightModifier !== 0) dispatchBoardAction({ type: 'SET_MIGHT_MODIFIER', playerId: card.ownerId, cardInstanceId: unitId, modifier: 0 } as any);
                        for (const kw of card.keywords) dispatchBoardAction({ type: 'REMOVE_KEYWORD', playerId: card.ownerId, cardInstanceId: unitId, keyword: kw } as any);
                        if (card.statusMarkers.includes('STUNNED')) dispatchBoardAction({ type: 'REMOVE_STATUS_MARKER', playerId: card.ownerId, cardInstanceId: unitId, marker: 'STUNNED' } as any);

                        if (card.ownerId === sd.attackingPlayerId) attackersAlive++;
                        else defendersAlive++;
                      }
                    }

                    // Conquest: if all defenders dead, attacker conquers
                    if (defendersAlive === 0 && attackersAlive > 0) {
                      dispatchBoardAction({ type: 'SET_BATTLEFIELD_CONTROL', playerId: sd.attackingPlayerId, battlefieldId: sd.battlefieldId, controlledBy: sd.attackingPlayerId } as any);
                      const attacker = postState.players.find(p => p.id === sd.attackingPlayerId);
                      if (attacker) {
                        dispatchBoardAction({ type: 'SET_SCORE', playerId: sd.attackingPlayerId, targetPlayerId: sd.attackingPlayerId, score: attacker.score + 1 } as any);
                      }
                    }

                    // End showdown
                    dispatchBoardAction({ type: 'RESOLVE_SHOWDOWN', playerId: sd.attackingPlayerId });
                  }, 500);
                }}>Resolve Combat</button>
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
                <div style={s.oppSmallPile} onClick={() => dispatchBoardAction({ type: 'DRAW_CARD', playerId: oppPlayer.id, count: 1 })} title="Draw for opponent">
                  <img src="https://cardgamer.com/wp-content/uploads/2025/06/riftbound-blue-cards-1024x576.jpg" alt="Deck" style={s.pileImg} draggable={false} />
                  <div style={s.pileOverlay}>
                    <span style={s.oppPileCount}>{oppPlayer.deck.length}</span>
                    <span style={s.oppPileLabel}>DECK</span>
                  </div>
                </div>
                <DropZone id={`${oppPlayer.id}-graveyard`} style={s.oppSmallPile}>
                  <img src="https://cardgamer.com/wp-content/uploads/2025/06/riftbound-blue-cards-1024x576.jpg" alt="GY" style={s.pileImg} draggable={false} />
                  <div style={s.pileOverlay}>
                    <span style={s.oppPileCount}>{oppPlayer.graveyard.length}</span>
                    <span style={s.oppPileLabel}>GY</span>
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
              <div style={s.logTitle}>Game Log</div>
              {boardState.log.slice(-10).map((entry, i) => (
                <div key={i} style={s.logEntry}>{entry.message}</div>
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
                        {isMyTurn && !boardState.showdown && myUnits.length > 0 && oppUnits.length > 0 && (
                          <button style={s.showdownBtn} onClick={() => dispatchBoardAction({
                            type: 'DECLARE_SHOWDOWN', playerId: myPlayer.id, battlefieldId: bf.id,
                          })}>Showdown!</button>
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
                const effects = def?.text ? parseSpellEffects(def.text) : [];
                const effectSummary = effects.map(e => e.description).join(', ');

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
            {chainCards.length > 0 && !targetingSpell && (
              <div style={s.chainControls}>
                <button style={s.passPriorityBtn} onClick={() => {
                  if (consecutivePasses >= 1) {
                    // Both passed — resolve
                    resolveChain();
                    setConsecutivePasses(0);
                  } else {
                    const otherIdx = chainPriority === 0 ? 1 : 0;
                    setChainPriority(otherIdx);
                    setConsecutivePasses(prev => prev + 1);
                  }
                }}>
                  Pass Priority ({boardState.players[chainPriority]?.name}'s turn)
                </button>
                <button style={s.resolveBtn} onClick={() => { resolveChain(); setConsecutivePasses(0); }}>
                  Resolve Chain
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

            return (
              <div style={s.runeSelectOverlay}>
                <div style={s.runeSelectPrompt}>
                  <div style={s.runeSelectTitle}>Recycle {pp.powerNeeded} {pp.powerDomain} rune(s) for Power</div>
                  <div style={s.runeSelectCards}>
                    {matchingRunes.map(id => {
                      const r = boardState.cards[id];
                      if (!r) return null;
                      return (
                        <div key={id} style={s.runeSelectCard} onClick={() => {
                          dispatchBoardAction({ type: 'RECYCLE_RUNE', playerId: pp.cardOwnerId, runeInstanceId: id });
                          const remaining = pp.powerNeeded - 1;
                          if (remaining <= 0) {
                            // Power paid — now pay energy and play the card
                            setPendingPowerPlay(null);
                            const def = getCardDef(boardState.cards[pp.cardId]?.definitionId ?? '');
                            if (def && def.energyCost > 0) {
                              const updState = useGameStore.getState().boardState;
                              if (updState) {
                                const updOwner = updState.players.find(p => p.id === pp.cardOwnerId)!;
                                const ready = updOwner.runePool.filter(rid => {
                                  const rr = updState.cards[rid];
                                  return rr && rr.status === 'READY';
                                });
                                for (let i = 0; i < def.energyCost && i < ready.length; i++) {
                                  dispatchBoardAction({ type: 'TAP_CARD', playerId: pp.cardOwnerId, cardInstanceId: ready[i]! });
                                }
                              }
                            }
                            // Now play the card
                            dispatchBoardAction({
                              type: 'MOVE_CARD', playerId: pp.cardOwnerId, cardInstanceId: pp.cardId,
                              toZone: { playerId: pp.target.playerId, zone: pp.target.zone, battlefieldId: pp.target.battlefieldId },
                            });
                            dispatchBoardAction({ type: 'TAP_CARD', playerId: pp.cardOwnerId, cardInstanceId: pp.cardId });
                            // Apply innate keywords
                            if (def?.text && def.cardType === 'UNIT') {
                              const innate = parseInnateKeywords(def.text);
                              for (const kw of innate) {
                                dispatchBoardAction({ type: 'ADD_KEYWORD', playerId: pp.cardOwnerId, cardInstanceId: pp.cardId, keyword: kw });
                              }
                              if (innate.includes('ACCELERATE')) {
                                dispatchBoardAction({ type: 'UNTAP_CARD', playerId: pp.cardOwnerId, cardInstanceId: pp.cardId });
                              }
                            }
                          } else {
                            setPendingPowerPlay({ ...pp, powerNeeded: remaining });
                          }
                        }}>
                          <DraggableCard card={r} small />
                        </div>
                      );
                    })}
                  </div>
                  <button style={s.targetCancelBtn} onClick={() => setPendingPowerPlay(null)}>Cancel</button>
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
      <div style={{ ...s.handWrapper, ...(isMyTurn ? {} : s.handDisabled) }}>
        <DropZone id={`${myPlayer.id}-hand`} style={s.handZone}>
          <HandFan cards={myPlayer.hand.map(id => boardState.cards[id]).filter(Boolean)} />
        </DropZone>

        {/* Deck + Graveyard to the right of the hand fan */}
        <div style={s.handSidePiles}>
          <div style={s.handPile} onClick={() => dispatchBoardAction({ type: 'DRAW_CARD', playerId: myPlayer.id, count: 1 })} title="Draw">
            <img src="https://cardgamer.com/wp-content/uploads/2025/06/riftbound-blue-cards-1024x576.jpg" alt="Deck" style={s.pileImg} draggable={false} />
            <div style={s.pileOverlay}>
              <span style={s.handPileCount}>{myPlayer.deck.length}</span>
              <span style={s.handPileLabel}>DECK</span>
            </div>
          </div>
          <DropZone id={`${myPlayer.id}-graveyard`} style={s.handGraveyardPile}>
            <img src="https://cardgamer.com/wp-content/uploads/2025/06/riftbound-blue-cards-1024x576.jpg" alt="GY" style={s.pileImg} draggable={false} />
            <div style={s.pileOverlay}>
              <span style={s.handPileCount}>{myPlayer.graveyard.length}</span>
              <span style={s.handPileLabel}>GY</span>
            </div>
          </DropZone>
        </div>
      </div>

      <DragOverlay>{activeDragCard ? <Card card={activeDragCard} /> : null}</DragOverlay>
      <CardPreview />
      <CardContextMenu />
    </DndContext>
  );
}

/** Single card in the hand fan — pops up and straightens on hover */
function HandCard({ card, angle, rise, overlap, zIndex }: {
  card: any; angle: number; rise: number; overlap: number; zIndex: number;
}) {
  const [hovered, setHovered] = React.useState(false);

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        transform: hovered
          ? `translateY(${-rise - 80}px) rotate(0deg) scale(1.08)`
          : `translateY(${-rise}px) rotate(${angle}deg)`,
        transformOrigin: 'bottom center',
        transition: 'transform 0.25s cubic-bezier(0.34, 1.56, 0.64, 1), margin 0.2s ease, z-index 0s',
        marginLeft: overlap,
        zIndex: hovered ? 100 : zIndex,
        position: 'relative',
        filter: hovered ? 'drop-shadow(0 8px 20px rgba(233,69,96,0.4))' : 'none',
      }}
    >
      <DraggableCard card={card} />
    </div>
  );
}

/** Hand fan — cards arranged in a loose arc, bottom portion hidden off screen */
function HandFan({ cards }: { cards: any[] }) {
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
          />
        );
      })}
    </div>
  );
}

/** Renders cards on a battlefield half — uses regular size cards, overlaps when crowded */
function BattlefieldCards({ cardIds, boardState }: { cardIds: string[]; boardState: any }) {
  const count = cardIds.length;
  if (count === 0) return null;

  const CARD_W = 130;
  const CARD_H = 182;
  const MAX_WIDTH = 550;
  const gap = 6;
  const totalNatural = count * (CARD_W + gap);
  const offset = totalNatural > MAX_WIDTH
    ? Math.max(30, (MAX_WIDTH - CARD_W) / Math.max(count - 1, 1))
    : CARD_W + gap;
  const containerWidth = Math.min(totalNatural, MAX_WIDTH);

  return (
    <div style={{ position: 'relative', height: CARD_H, width: '100%', display: 'flex', justifyContent: 'center' }}>
      <div style={{ position: 'relative', width: containerWidth, height: CARD_H }}>
        {cardIds.map((id, i) => {
          const c = boardState.cards[id];
          if (!c) return null;
          return (
            <div key={id} style={{
              position: 'absolute',
              left: i * offset,
              top: 0,
              zIndex: i,
            }}>
              <DraggableCard card={c} medium />
            </div>
          );
        })}
      </div>
    </div>
  );
}

function getDeckBattlefields() {
  const cardDefs = useGameStore.getState().cardDefs;
  const allBattlefields = [...cardDefs.values()].filter((c: any) => c.cardType === 'BATTLEFIELD');
  return allBattlefields.slice(0, 12);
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
  showdownBanner: {
    padding: '12px 20px', background: 'linear-gradient(135deg, #8e44ad, #c0392b)',
    color: 'white', flexShrink: 0, textAlign: 'center' as const,
    borderBottom: '3px solid #e74c3c',
    animation: 'reactGlow 2s ease-in-out infinite',
  },
  showdownTitle: { fontSize: 20, fontWeight: 900, letterSpacing: 3, marginBottom: 4 },
  showdownInfo: { fontSize: 13, opacity: 0.9, marginBottom: 8 },
  showdownActions: { display: 'flex', gap: 10, justifyContent: 'center', alignItems: 'center' },
  showdownPriorityText: { fontSize: 13, fontWeight: 700, background: 'rgba(0,0,0,0.3)', padding: '4px 12px', borderRadius: 6 },
  showdownReactBtn: {
    padding: '6px 16px', fontSize: 12, fontWeight: 700,
    background: '#e94560', color: 'white', border: 'none', borderRadius: 6,
    cursor: 'pointer',
  },
  showdownPassBtn: {
    padding: '6px 16px', fontSize: 12, fontWeight: 600,
    background: 'rgba(255,255,255,0.15)', color: 'white',
    border: '1px solid rgba(255,255,255,0.4)', borderRadius: 6, cursor: 'pointer',
  },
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
};
