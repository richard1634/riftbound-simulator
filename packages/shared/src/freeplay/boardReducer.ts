import { Zone, CardStatus } from '@riftbound/engine';
import { SeededRNG } from '@riftbound/engine';
import type {
  BoardState,
  FreePlayPlayerState,
  FreePlayCardInstance,
  PlayerZoneKey,
} from './boardState.js';
import type { BoardAction } from './boardAction.js';

/**
 * Pure board reducer for free-play mode.
 * Shared by both server and client to prevent desync.
 *
 * (state, action) => newState
 */
export function boardReducer(state: BoardState, action: BoardAction): BoardState {
  const newState = applyBoardAction(state, action);
  return {
    ...newState,
    actionHistory: [...newState.actionHistory, action],
  };
}

function applyBoardAction(state: BoardState, action: BoardAction): BoardState {
  switch (action.type) {
    case 'MOVE_CARD': return handleMoveCard(state, action);
    case 'TAP_CARD': return handleTapCard(state, action.cardInstanceId, CardStatus.EXHAUSTED);
    case 'UNTAP_CARD': return handleTapCard(state, action.cardInstanceId, CardStatus.READY);
    case 'UNTAP_ALL': return handleUntapAll(state, action.playerId);
    case 'SET_COUNTER': return handleSetCounter(state, action);
    case 'SET_SCORE': return handleSetScore(state, action);
    case 'FLIP_CARD': return handleFlipCard(state, action);
    case 'CREATE_TOKEN': return handleCreateToken(state, action);
    case 'REMOVE_CARD': return handleRemoveCard(state, action.cardInstanceId);
    case 'SHUFFLE_ZONE': return handleShuffleZone(state, action);
    case 'DRAW_CARD': return handleDrawCards(state, action.playerId, 'deck', 'hand', action.count);
    case 'DRAW_RUNE': return handleDrawCards(state, action.playerId, 'runeDeck', 'runePool', action.count);
    case 'MILL_CARD': return handleDrawCards(state, action.playerId, 'deck', 'graveyard', action.count);
    case 'REVEAL_CARD': return handleRevealCard(state, action);
    case 'REORDER_ZONE': return handleReorderZone(state, action);
    case 'ATTACH_CARD': return handleAttachCard(state, action);
    case 'DETACH_CARD': return handleDetachCard(state, action);
    case 'SET_MIGHT_MODIFIER': return handleSetMightModifier(state, action);
    case 'SET_PERMANENT_MIGHT_MODIFIER': return handleSetPermanentMightModifier(state, action);
    case 'ADD_KEYWORD': return handleAddKeyword(state, action);
    case 'REMOVE_KEYWORD': return handleRemoveKeyword(state, action);
    case 'ADD_STATUS_MARKER': return handleAddStatusMarker(state, action);
    case 'REMOVE_STATUS_MARKER': return handleRemoveStatusMarker(state, action);
    case 'SET_BATTLEFIELD_CONTROL': return handleSetBattlefieldControl(state, action);
    case 'SET_DAMAGE': return handleSetDamage(state, action);
    case 'PASS_TURN': return handlePassTurn(state, action);
    case 'RESET_CARD': return handleResetCard(state, action);
    case 'MULLIGAN': return handleMulligan(state, action);
    case 'ADVANCE_PHASE': return state; // no-op, phases removed
    case 'DECLARE_SHOWDOWN': return handleDeclareShowdown(state, action);
    case 'RESPOND_SHOWDOWN': return handleRespondShowdown(state, action);
    case 'RESOLVE_SHOWDOWN': return handleResolveShowdown(state);
    case 'PASS_PRIORITY': return handlePassPriority(state);
    case 'CHOOSE_BATTLEFIELD': return handleChooseBattlefield(state, action);
    case 'RECYCLE_RUNE': return handleRecycleRune(state, action);
    case 'DECLARE_RETREAT': return handleDeclareRetreat(state, action);
    case 'RESPOND_RETREAT': return handleRespondRetreat(state, action);
    case 'RESOLVE_RETREAT': return handleResolveRetreat(state);
    default: return state;
  }
}

// ── Helpers ──

function getPlayerIndex(state: BoardState, playerId: string): number {
  return state.players.findIndex(p => p.id === playerId);
}

function updatePlayer(
  state: BoardState,
  playerIndex: number,
  updates: Partial<FreePlayPlayerState>,
): BoardState {
  const players = state.players.map((p, i) =>
    i === playerIndex ? { ...p, ...updates } : p,
  ) as [FreePlayPlayerState, FreePlayPlayerState];
  return { ...state, players };
}

function updateCard(
  state: BoardState,
  instanceId: string,
  updates: Partial<FreePlayCardInstance>,
): BoardState {
  const existing = state.cards[instanceId];
  if (!existing) return state;
  return {
    ...state,
    cards: { ...state.cards, [instanceId]: { ...existing, ...updates } },
  };
}

function zoneKeyFromZone(zone: Zone): PlayerZoneKey | null {
  switch (zone) {
    case Zone.DECK: return 'deck';
    case Zone.HAND: return 'hand';
    case Zone.RUNE_DECK: return 'runeDeck';
    case Zone.RUNE_POOL: return 'runePool';
    case Zone.FIELD: return 'field';
    case Zone.BASE: return 'base';
    case Zone.GRAVEYARD: return 'graveyard';
    default: return null;
  }
}

function removeFromCurrentZone(state: BoardState, card: FreePlayCardInstance): BoardState {
  const ownerIdx = getPlayerIndex(state, card.ownerId);
  if (ownerIdx === -1) return state;

  const zoneKey = zoneKeyFromZone(card.zone);
  if (zoneKey) {
    const player = state.players[ownerIdx]!;
    state = updatePlayer(state, ownerIdx, {
      [zoneKey]: player[zoneKey].filter(id => id !== card.instanceId),
    });
  }

  // Remove from battlefield units if applicable
  if (card.battlefieldId) {
    state = {
      ...state,
      battlefields: state.battlefields.map(bf =>
        bf.id === card.battlefieldId
          ? { ...bf, units: bf.units.filter(id => id !== card.instanceId) }
          : bf,
      ),
    };
  }

  // Remove from chain
  if (state.chain.includes(card.instanceId)) {
    state = { ...state, chain: state.chain.filter(id => id !== card.instanceId) };
  }

  return state;
}

function addToZone(
  state: BoardState,
  card: FreePlayCardInstance,
  playerId: string,
  zone: Zone,
  battlefieldId: string | null,
  index?: number,
): BoardState {
  const playerIdx = getPlayerIndex(state, playerId);
  if (playerIdx === -1) return state;

  const zoneKey = zoneKeyFromZone(zone);
  if (zoneKey) {
    const player = state.players[playerIdx]!;
    const arr = [...player[zoneKey]];
    if (index !== undefined && index >= 0 && index <= arr.length) {
      arr.splice(index, 0, card.instanceId);
    } else {
      arr.push(card.instanceId);
    }
    state = updatePlayer(state, playerIdx, { [zoneKey]: arr });
  }

  // Add to battlefield units
  if (battlefieldId) {
    state = {
      ...state,
      battlefields: state.battlefields.map(bf =>
        bf.id === battlefieldId
          ? { ...bf, units: [...bf.units, card.instanceId] }
          : bf,
      ),
    };
  }

  return state;
}

function addLog(state: BoardState, playerIndex: number, message: string): BoardState {
  return {
    ...state,
    log: [...state.log, {
      timestamp: Date.now(),
      playerIndex,
      message,
      type: 'action' as const,
    }],
  };
}

// ── Action Handlers ──

function handleMoveCard(state: BoardState, action: BoardAction & { type: 'MOVE_CARD' }): BoardState {
  const card = state.cards[action.cardInstanceId];
  if (!card) return state;

  const playerIdx = getPlayerIndex(state, action.playerId);

  // Remove from current location
  let newState = removeFromCurrentZone(state, card);

  // Determine face-down state (cards in deck/runeDeck are face-down)
  const faceDown = action.toZone.zone === Zone.DECK || action.toZone.zone === Zone.RUNE_DECK;

  // Update card instance
  newState = updateCard(newState, card.instanceId, {
    zone: action.toZone.zone,
    battlefieldId: action.toZone.battlefieldId ?? null,
    ownerId: action.toZone.playerId,
    faceDown,
  });

  // Add to new location
  newState = addToZone(
    newState,
    newState.cards[card.instanceId]!,
    action.toZone.playerId,
    action.toZone.zone,
    action.toZone.battlefieldId ?? null,
    action.toIndex,
  );

  return addLog(newState, playerIdx, `Moved a card to ${action.toZone.zone}.`);
}

function handleTapCard(state: BoardState, cardInstanceId: string, status: CardStatus): BoardState {
  const card = state.cards[cardInstanceId];
  if (!card) return state;
  return updateCard(state, cardInstanceId, { status });
}

function handleUntapAll(state: BoardState, playerId: string): BoardState {
  const playerIdx = getPlayerIndex(state, playerId);
  if (playerIdx === -1) return state;

  const player = state.players[playerIdx]!;
  let newState = state;

  const allCardIds = [...player.runePool, ...player.field, ...player.base];
  for (const id of allCardIds) {
    const card = newState.cards[id];
    if (card && card.status === CardStatus.EXHAUSTED) {
      newState = updateCard(newState, id, { status: CardStatus.READY });
    }
  }

  return addLog(newState, playerIdx, `${player.name} readied all cards.`);
}

function handleSetCounter(state: BoardState, action: BoardAction & { type: 'SET_COUNTER' }): BoardState {
  const card = state.cards[action.cardInstanceId];
  if (!card) return state;

  const counters = { ...card.counters };
  if (action.value <= 0) {
    delete counters[action.counterName];
  } else {
    counters[action.counterName] = action.value;
  }
  return updateCard(state, action.cardInstanceId, { counters });
}

function handleSetScore(state: BoardState, action: BoardAction & { type: 'SET_SCORE' }): BoardState {
  const idx = getPlayerIndex(state, action.targetPlayerId);
  if (idx === -1) return state;
  const newState = updatePlayer(state, idx, { score: Math.max(0, action.score) });
  return addLog(newState, getPlayerIndex(state, action.playerId), `Score set to ${action.score}.`);
}

function handleFlipCard(state: BoardState, action: BoardAction & { type: 'FLIP_CARD' }): BoardState {
  return updateCard(state, action.cardInstanceId, { faceDown: action.faceDown });
}

function handleCreateToken(state: BoardState, action: BoardAction & { type: 'CREATE_TOKEN' }): BoardState {
  const id = `c${state.nextInstanceId}`;
  const card: FreePlayCardInstance = {
    instanceId: id,
    definitionId: action.definitionId,
    ownerId: action.playerId,
    zone: action.toZone.zone,
    status: CardStatus.READY,
    battlefieldId: action.toZone.battlefieldId ?? null,
    faceDown: false,
    revealedTo: [],
    attachedTo: null,
    attachments: [],
    mightModifier: 0,
    permanentMightModifier: 0,
    gearMightBonus: 0,
    damage: 0,
    keywords: [],
    gearKeywords: [],
    statusMarkers: [],
    counters: {},
  };

  let newState: BoardState = {
    ...state,
    cards: { ...state.cards, [id]: card },
    nextInstanceId: state.nextInstanceId + 1,
  };

  newState = addToZone(newState, card, action.playerId, action.toZone.zone, action.toZone.battlefieldId ?? null);
  return addLog(newState, getPlayerIndex(state, action.playerId), 'Created a token.');
}

function handleRemoveCard(state: BoardState, cardInstanceId: string): BoardState {
  const card = state.cards[cardInstanceId];
  if (!card) return state;

  let newState = removeFromCurrentZone(state, card);
  const { [cardInstanceId]: _, ...remainingCards } = newState.cards;
  return { ...newState, cards: remainingCards };
}

function handleShuffleZone(state: BoardState, action: BoardAction & { type: 'SHUFFLE_ZONE' }): BoardState {
  const playerIdx = getPlayerIndex(state, action.playerId);
  if (playerIdx === -1) return state;

  const player = state.players[playerIdx]!;
  const zoneKey = action.zone === 'deck' ? 'deck' as const : 'runeDeck' as const;
  const rng = new SeededRNG(action.seed);
  const shuffled = rng.shuffle(player[zoneKey]);

  const newState = updatePlayer(state, playerIdx, { [zoneKey]: shuffled });
  return addLog(newState, playerIdx, `${player.name} shuffled their ${action.zone}.`);
}

function handleDrawCards(
  state: BoardState,
  playerId: string,
  fromZone: 'deck' | 'runeDeck',
  toZone: 'hand' | 'runePool' | 'graveyard',
  count: number,
): BoardState {
  const playerIdx = getPlayerIndex(state, playerId);
  if (playerIdx === -1) return state;

  const player = state.players[playerIdx]!;
  const source = [...player[fromZone]];
  const dest = [...player[toZone]];

  const actual = Math.min(count, source.length);
  const drawn = source.splice(0, actual);

  let newState = state;
  for (const id of drawn) {
    dest.push(id);
    const toZoneEnum = toZone === 'hand' ? Zone.HAND : toZone === 'runePool' ? Zone.RUNE_POOL : Zone.GRAVEYARD;
    newState = updateCard(newState, id, {
      zone: toZoneEnum,
      faceDown: false,
    });
  }

  newState = updatePlayer(newState, playerIdx, {
    [fromZone]: source,
    [toZone]: dest,
  });

  const actionName = toZone === 'graveyard' ? 'milled' : 'drew';
  return addLog(newState, playerIdx, `${player.name} ${actionName} ${actual} card(s).`);
}

function handleRevealCard(state: BoardState, action: BoardAction & { type: 'REVEAL_CARD' }): BoardState {
  const card = state.cards[action.cardInstanceId];
  if (!card) return state;

  const revealedTo = [...new Set([...card.revealedTo, ...action.toPlayerIds])];
  return updateCard(state, action.cardInstanceId, { revealedTo });
}

function handleReorderZone(state: BoardState, action: BoardAction & { type: 'REORDER_ZONE' }): BoardState {
  const playerIdx = getPlayerIndex(state, action.playerId);
  if (playerIdx === -1) return state;

  return updatePlayer(state, playerIdx, {
    [action.zone]: action.cardInstanceIds,
  });
}

// ── Riftbound gameplay tool handlers ──

function handleAttachCard(state: BoardState, action: BoardAction & { type: 'ATTACH_CARD' }): BoardState {
  const gear = state.cards[action.gearInstanceId];
  const target = state.cards[action.targetInstanceId];
  if (!gear || !target) return state;

  // Update the gear: point to target + store its contribution so detach can reverse it
  let newState = updateCard(state, action.gearInstanceId, {
    attachedTo: action.targetInstanceId,
    mightModifier: action.mightBonus,            // store "what bonus I provide" for detach
    keywords: [...gear.keywords, ...action.keywords], // store "what keywords I grant" for detach
  });

  // Update the target: add to attachments + auto-apply gear bonuses
  newState = updateCard(newState, action.targetInstanceId, {
    attachments: [...target.attachments, action.gearInstanceId],
    gearMightBonus: target.gearMightBonus + action.mightBonus,
    gearKeywords: [...target.gearKeywords, ...action.keywords],
  });

  const playerIdx = getPlayerIndex(state, action.playerId);
  return addLog(newState, playerIdx, `Attached gear to a unit${action.mightBonus ? ` (+${action.mightBonus} might)` : ''}.`);
}

function handleDetachCard(state: BoardState, action: BoardAction & { type: 'DETACH_CARD' }): BoardState {
  const gear = state.cards[action.gearInstanceId];
  if (!gear || !gear.attachedTo) return state;

  const target = state.cards[gear.attachedTo];
  if (!target) return state;

  // To remove the gear's bonuses, we need to recalculate from remaining attachments.
  // We look up each remaining gear's contribution from the action history.
  // Simpler approach: store the bonus on the gear itself so we can subtract it.
  // We use the gear card's mightModifier field to store "what bonus I provide".

  const gearBonus = gear.mightModifier; // gear's mightModifier stores its contribution
  const gearKeywordsToRemove = new Set(gear.keywords); // gear's keywords stores what it grants

  // Remove from target's attachments + subtract gear bonuses
  let newState = updateCard(state, gear.attachedTo, {
    attachments: target.attachments.filter(id => id !== action.gearInstanceId),
    gearMightBonus: target.gearMightBonus - gearBonus,
    gearKeywords: target.gearKeywords.filter(k => !gearKeywordsToRemove.has(k)),
  });

  // Clear gear's attachedTo
  newState = updateCard(newState, action.gearInstanceId, { attachedTo: null });

  const playerIdx = getPlayerIndex(state, action.playerId);
  return addLog(newState, playerIdx, `Detached gear from a unit${gearBonus ? ` (-${gearBonus} might)` : ''}.`);
}

function handleSetMightModifier(state: BoardState, action: BoardAction & { type: 'SET_MIGHT_MODIFIER' }): BoardState {
  const card = state.cards[action.cardInstanceId];
  if (!card) return state;
  return updateCard(state, action.cardInstanceId, { mightModifier: action.modifier });
}

function handleSetPermanentMightModifier(state: BoardState, action: BoardAction & { type: 'SET_PERMANENT_MIGHT_MODIFIER' }): BoardState {
  const card = state.cards[action.cardInstanceId];
  if (!card) return state;
  return updateCard(state, action.cardInstanceId, { permanentMightModifier: action.modifier });
}

function handleAddKeyword(state: BoardState, action: BoardAction & { type: 'ADD_KEYWORD' }): BoardState {
  const card = state.cards[action.cardInstanceId];
  if (!card) return state;
  if (card.keywords.includes(action.keyword)) return state;
  return updateCard(state, action.cardInstanceId, {
    keywords: [...card.keywords, action.keyword],
  });
}

function handleRemoveKeyword(state: BoardState, action: BoardAction & { type: 'REMOVE_KEYWORD' }): BoardState {
  const card = state.cards[action.cardInstanceId];
  if (!card) return state;
  return updateCard(state, action.cardInstanceId, {
    keywords: card.keywords.filter(k => k !== action.keyword),
  });
}

function handleAddStatusMarker(state: BoardState, action: BoardAction & { type: 'ADD_STATUS_MARKER' }): BoardState {
  const card = state.cards[action.cardInstanceId];
  if (!card) return state;
  if (card.statusMarkers.includes(action.marker)) return state;
  return updateCard(state, action.cardInstanceId, {
    statusMarkers: [...card.statusMarkers, action.marker],
  });
}

function handleRemoveStatusMarker(state: BoardState, action: BoardAction & { type: 'REMOVE_STATUS_MARKER' }): BoardState {
  const card = state.cards[action.cardInstanceId];
  if (!card) return state;
  return updateCard(state, action.cardInstanceId, {
    statusMarkers: card.statusMarkers.filter(m => m !== action.marker),
  });
}

function handleSetBattlefieldControl(state: BoardState, action: BoardAction & { type: 'SET_BATTLEFIELD_CONTROL' }): BoardState {
  const playerIdx = getPlayerIndex(state, action.playerId);
  const newState: BoardState = {
    ...state,
    battlefields: state.battlefields.map(bf =>
      bf.id === action.battlefieldId
        ? { ...bf, controlledBy: action.controlledBy }
        : bf,
    ),
  };
  return addLog(newState, playerIdx, `Battlefield control changed.`);
}

function handleSetDamage(state: BoardState, action: BoardAction & { type: 'SET_DAMAGE' }): BoardState {
  const card = state.cards[action.cardInstanceId];
  if (!card) return state;
  return updateCard(state, action.cardInstanceId, { damage: Math.max(0, action.damage) });
}

function handlePassTurn(state: BoardState, action: BoardAction & { type: 'PASS_TURN' }): BoardState {
  const playerIdx = getPlayerIndex(state, action.playerId);
  const nextPlayerIndex = (state.activePlayerIndex + 1) % state.players.length;
  const nextTurn = nextPlayerIndex === 0 ? state.turnNumber + 1 : state.turnNumber;

  const newState: BoardState = {
    ...state,
    activePlayerIndex: nextPlayerIndex,
    priorityPlayerIndex: nextPlayerIndex,
    turnNumber: nextTurn,
    phase: 'PLAYING',
    showdown: null,
    retreat: null,
  };

  const nextPlayer = state.players[nextPlayerIndex]!;
  return addLog(newState, playerIdx, `Turn passed to ${nextPlayer.name}. (Turn ${nextTurn})`);
}

function handleResetCard(state: BoardState, action: BoardAction & { type: 'RESET_CARD' }): BoardState {
  const card = state.cards[action.cardInstanceId];
  if (!card) return state;
  return updateCard(state, action.cardInstanceId, {
    mightModifier: 0,
    permanentMightModifier: 0,
    gearMightBonus: 0,
    damage: 0,
    keywords: [],
    gearKeywords: [],
    statusMarkers: [],
    counters: {},
    status: CardStatus.READY,
  });
}

// ── Game flow handlers ──

function handleMulligan(state: BoardState, action: BoardAction & { type: 'MULLIGAN' }): BoardState {
  const playerIdx = getPlayerIndex(state, action.playerId);
  if (playerIdx === -1) return state;

  const player = state.players[playerIdx]!;
  const cardsToReturn = action.cardInstanceIds;

  if (cardsToReturn.length > 2) return state; // max 2 mulligan
  if (cardsToReturn.length === 0) {
    // Keep hand as-is
    const mulligans = [...state.mulligansComplete] as [boolean, boolean];
    mulligans[playerIdx] = true;
    let newState: BoardState = { ...state, mulligansComplete: mulligans };
    newState = addLog(newState, playerIdx, `${player.name} keeps their hand.`);

    // If both done, start the game
    if (mulligans[0] && mulligans[1]) {
      newState = { ...newState, gameStarted: true, phase: 'PLAYING' };
      newState = addLog(newState, -1, 'Game begins!');
    }
    return newState;
  }

  // Put selected cards on bottom of deck, draw replacements
  let newState = state;
  const newDeck = [...player.deck];
  const newHand = [...player.hand];

  for (const cardId of cardsToReturn) {
    const idx = newHand.indexOf(cardId);
    if (idx === -1) continue;
    newHand.splice(idx, 1);
    newDeck.push(cardId); // put on bottom
    newState = updateCard(newState, cardId, { zone: Zone.DECK, faceDown: true });
  }

  // Draw replacements
  const drawCount = cardsToReturn.length;
  for (let i = 0; i < drawCount && newDeck.length > 0; i++) {
    const cardId = newDeck.shift()!;
    newHand.push(cardId);
    newState = updateCard(newState, cardId, { zone: Zone.HAND, faceDown: false });
  }

  newState = updatePlayer(newState, playerIdx, { deck: newDeck, hand: newHand });

  const mulligans = [...state.mulligansComplete] as [boolean, boolean];
  mulligans[playerIdx] = true;
  newState = { ...newState, mulligansComplete: mulligans };
  newState = addLog(newState, playerIdx, `${player.name} mulliganed ${cardsToReturn.length} card(s).`);

  // If both done, start the game
  if (mulligans[0] && mulligans[1]) {
    newState = { ...newState, gameStarted: true, phase: 'PLAYING' };
    newState = addLog(newState, -1, 'Game begins!');
  }

  return newState;
}

function handleDeclareShowdown(state: BoardState, action: BoardAction & { type: 'DECLARE_SHOWDOWN' }): BoardState {
  // Only one showdown at a time
  if (state.showdown) return state;

  const playerIdx = getPlayerIndex(state, action.playerId);
  const otherIdx = playerIdx === 0 ? 1 : 0;

  const showdown = {
    battlefieldId: action.battlefieldId,
    attackingPlayerId: action.playerId,
    defendingPlayerId: state.players[otherIdx]!.id,
    phase: 'DECLARED' as const,
    consecutivePasses: 0,
  };

  let newState: BoardState = {
    ...state,
    showdown,
    priorityPlayerIndex: playerIdx, // attacker gets priority first
  };

  return addLog(newState, playerIdx, `SHOWDOWN declared at ${action.battlefieldId}! ${state.players[playerIdx]!.name} has priority.`);
}

function handleRespondShowdown(state: BoardState, action: BoardAction & { type: 'RESPOND_SHOWDOWN' }): BoardState {
  if (!state.showdown) return state;
  const playerIdx = getPlayerIndex(state, action.playerId);
  const otherIdx = playerIdx === 0 ? 1 : 0;

  if (action.pass) {
    const newPasses = state.showdown.consecutivePasses + 1;

    // Both players passed consecutively — move to resolving
    if (newPasses >= 2) {
      let newState: BoardState = {
        ...state,
        showdown: { ...state.showdown, phase: 'RESOLVING', consecutivePasses: newPasses },
        priorityPlayerIndex: state.activePlayerIndex,
      };
      return addLog(newState, playerIdx, `${state.players[playerIdx]!.name} passes — showdown resolving.`);
    }

    // One player passed — give priority to the other player to react or also pass
    let newState: BoardState = {
      ...state,
      showdown: { ...state.showdown, phase: 'RESPONDING', consecutivePasses: newPasses },
      priorityPlayerIndex: otherIdx,
    };
    return addLog(newState, playerIdx, `${state.players[playerIdx]!.name} passes priority.`);
  } else {
    // Player played a reaction — reset consecutive passes, priority to other player
    let newState: BoardState = {
      ...state,
      showdown: { ...state.showdown, phase: 'RESPONDING', consecutivePasses: 0 },
      priorityPlayerIndex: otherIdx,
    };
    return addLog(newState, playerIdx, `${state.players[playerIdx]!.name} responds to showdown!`);
  }
}

function handleResolveShowdown(state: BoardState): BoardState {
  if (!state.showdown) return state;

  // Clear showdown — combat damage is applied manually in free-play
  let newState: BoardState = {
    ...state,
    showdown: null,
    priorityPlayerIndex: state.activePlayerIndex,
  };

  return addLog(newState, state.activePlayerIndex, `Showdown resolved. Apply combat damage manually.`);
}

function handlePassPriority(state: BoardState): BoardState {
  const otherIdx = state.priorityPlayerIndex === 0 ? 1 : 0;
  let newState: BoardState = {
    ...state,
    priorityPlayerIndex: otherIdx,
  };
  return addLog(newState, state.priorityPlayerIndex, `${state.players[state.priorityPlayerIndex]!.name} passes priority.`);
}

function handleChooseBattlefield(state: BoardState, action: BoardAction & { type: 'CHOOSE_BATTLEFIELD' }): BoardState {
  const playerIdx = getPlayerIndex(state, action.playerId);
  if (playerIdx === -1) return state;

  // Don't allow duplicate battlefields
  if (state.battlefields.some(bf => bf.definitionId === action.battlefieldDefinitionId)) {
    return state;
  }

  const newBf = {
    id: `bf_${state.battlefields.length}`,
    definitionId: action.battlefieldDefinitionId,
    controlledBy: null as string | null,
    units: [] as string[],
  };

  const chosen = [...state.battlefieldsChosen] as [boolean, boolean];
  chosen[playerIdx] = true;

  let newState: BoardState = {
    ...state,
    battlefields: [...state.battlefields, newBf],
    battlefieldsChosen: chosen,
  };

  const player = state.players[playerIdx]!;
  newState = addLog(newState, playerIdx, `${player.name} chose a battlefield.`);

  // If both have chosen (2 battlefields placed), proceed to mulligan
  if (chosen[0] && chosen[1]) {
    newState = { ...newState, phase: 'MULLIGAN' };
    newState = addLog(newState, -1, 'Battlefields set. Mulligan phase begins.');
  }

  return newState;
}

function handleRecycleRune(state: BoardState, action: BoardAction & { type: 'RECYCLE_RUNE' }): BoardState {
  const playerIdx = getPlayerIndex(state, action.playerId);
  if (playerIdx === -1) return state;

  const player = state.players[playerIdx]!;
  const card = state.cards[action.runeInstanceId];
  if (!card || card.zone !== Zone.RUNE_POOL) return state;

  // Remove from rune pool, add to bottom of rune deck
  const newRunePool = player.runePool.filter(id => id !== action.runeInstanceId);
  const newRuneDeck = [...player.runeDeck, action.runeInstanceId];

  let newState = updatePlayer(state, playerIdx, {
    runePool: newRunePool,
    runeDeck: newRuneDeck,
  });
  newState = updateCard(newState, action.runeInstanceId, {
    zone: Zone.RUNE_DECK,
    faceDown: true,
    status: CardStatus.READY,
  });

  return addLog(newState, playerIdx, `${player.name} recycled a rune.`);
}

// ── Retreat handlers ──

function handleDeclareRetreat(state: BoardState, action: BoardAction & { type: 'DECLARE_RETREAT' }): BoardState {
  // Can't declare retreat during an active showdown or another retreat
  if (state.showdown || state.retreat) return state;

  const card = state.cards[action.cardInstanceId];
  if (!card || !card.battlefieldId) return state;

  const playerIdx = getPlayerIndex(state, action.playerId);
  const otherIdx = playerIdx === 0 ? 1 : 0;

  const retreat = {
    unitInstanceId: action.cardInstanceId,
    battlefieldId: card.battlefieldId,
    playerId: action.playerId,
    phase: 'DECLARED' as const,
    consecutivePasses: 0,
  };

  let newState: BoardState = {
    ...state,
    retreat,
    priorityPlayerIndex: otherIdx, // opponent gets priority to respond first
  };

  return addLog(newState, playerIdx, `${state.players[playerIdx]!.name} declares retreat from ${card.battlefieldId}. ${state.players[otherIdx]!.name} has priority to respond.`);
}

function handleRespondRetreat(state: BoardState, action: BoardAction & { type: 'RESPOND_RETREAT' }): BoardState {
  if (!state.retreat) return state;
  const playerIdx = getPlayerIndex(state, action.playerId);
  const otherIdx = playerIdx === 0 ? 1 : 0;

  if (action.pass) {
    const newPasses = state.retreat.consecutivePasses + 1;

    // Both players passed consecutively — retreat resolves
    if (newPasses >= 2) {
      let newState: BoardState = {
        ...state,
        retreat: { ...state.retreat, phase: 'RESOLVING', consecutivePasses: newPasses },
        priorityPlayerIndex: state.activePlayerIndex,
      };
      return addLog(newState, playerIdx, `${state.players[playerIdx]!.name} passes — retreat resolving.`);
    }

    // One player passed — give priority to the other
    let newState: BoardState = {
      ...state,
      retreat: { ...state.retreat, phase: 'RESPONDING', consecutivePasses: newPasses },
      priorityPlayerIndex: otherIdx,
    };
    return addLog(newState, playerIdx, `${state.players[playerIdx]!.name} passes priority.`);
  } else {
    // Player played a reaction — reset consecutive passes, priority to other player
    let newState: BoardState = {
      ...state,
      retreat: { ...state.retreat, phase: 'RESPONDING', consecutivePasses: 0 },
      priorityPlayerIndex: otherIdx,
    };
    return addLog(newState, playerIdx, `${state.players[playerIdx]!.name} responds to retreat!`);
  }
}

function handleResolveRetreat(state: BoardState): BoardState {
  if (!state.retreat) return state;

  const card = state.cards[state.retreat.unitInstanceId];
  if (!card) {
    // Card no longer exists (maybe killed by a reaction) — just clear retreat
    return { ...state, retreat: null, priorityPlayerIndex: state.activePlayerIndex };
  }

  const playerIdx = getPlayerIndex(state, state.retreat.playerId);

  // Move unit from battlefield back to field (not hand — field is the off-battlefield zone)
  // Reset to READY since it's leaving combat
  let newState = removeFromCurrentZone(state, card);
  newState = updateCard(newState, card.instanceId, {
    zone: Zone.FIELD,
    battlefieldId: null,
    status: CardStatus.READY,
  });
  newState = addToZone(newState, newState.cards[card.instanceId]!, card.ownerId, Zone.FIELD, null);

  // Clear retreat state
  newState = {
    ...newState,
    retreat: null,
    priorityPlayerIndex: state.activePlayerIndex,
  };

  return addLog(newState, playerIdx, `Unit retreated from battlefield.`);
}
