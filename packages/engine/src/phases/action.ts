import type { GameState } from '../state.js';
import type { GameAction } from '../action.js';
import { Phase, TimingState, Zone, CardStatus, CardType } from '../types/enums.js';
import {
  getPlayerIndex,
  updatePlayer,
  updateCard,
  updateBattlefield,
  moveCardBetweenZones,
  addLogEntry,
} from '../state-helpers.js';
import type { CardDefinition } from '../cards/types.js';
import type { PlayerState } from '../types/player.js';

/**
 * Calculate effective energy cost using structured COST_REDUCTION abilities.
 * Mirrors the logic in shared/freeplay/legalMoves.ts getCostReduction.
 */
function getEffectiveEnergyCost(def: CardDefinition, player: PlayerState): number {
  let reduction = 0;
  let minimumCost: number | undefined;

  for (const ability of (def as any).structuredAbilities ?? []) {
    // Check conditions (e.g., LEGION requires cards played > 0)
    if (ability.condition?.kind === 'LEGION' && player.mainDeckCardsPlayedThisTurn === 0) continue;

    for (const effect of ability.effects ?? []) {
      if (effect.type !== 'COST_REDUCTION') continue;
      const amount = effect.amount ?? 1;

      switch (effect.reductionSource?.kind) {
        case 'CARDS_PLAYED_THIS_TURN':
          reduction += amount * player.mainDeckCardsPlayedThisTurn;
          break;
        case 'CARDS_IN_TRASH':
          reduction += amount * player.graveyard.length;
          break;
        case 'LEGION':
          reduction += amount;
          break;
      }

      if (effect.minimumCost != null) {
        minimumCost = minimumCost != null ? Math.max(minimumCost, effect.minimumCost) : effect.minimumCost;
      }
    }
  }

  if (minimumCost != null) {
    const baseCost = def.energyCost ?? 0;
    const maxReduction = baseCost - minimumCost;
    reduction = Math.min(reduction, Math.max(0, maxReduction));
  }

  return Math.max(0, (def.energyCost ?? 0) - reduction);
}

/**
 * Process an action during the Action Phase.
 * This is where the main player interaction happens.
 */
export function processAction(
  state: GameState,
  action: GameAction,
  cardDefs: ReadonlyMap<string, CardDefinition>,
): GameState {
  switch (action.type) {
    case 'EXHAUST_RUNE':
      return handleExhaustRune(state, action.playerId, action.runeInstanceId);
    case 'RECYCLE_RUNE':
      return handleRecycleRune(state, action.playerId, action.runeInstanceId);
    case 'PLAY_CARD':
      return handlePlayCard(state, action.playerId, action.cardInstanceId, cardDefs);
    case 'MOVE_UNIT':
      return handleMoveUnit(state, action.playerId, action.unitInstanceId, action.toBattlefieldId);
    case 'PASS_PRIORITY':
      return handlePassPriority(state);
    case 'END_TURN':
      return { ...state, phase: Phase.END };
    case 'CONCEDE':
      return handleConcede(state, action.playerId);
    default:
      return state;
  }
}

function handleExhaustRune(
  state: GameState,
  playerId: string,
  runeInstanceId: string,
): GameState {
  const playerIndex = getPlayerIndex(state, playerId);
  if (playerIndex === -1) return state;

  const player = state.players[playerIndex]!;
  const card = state.cards[runeInstanceId];
  if (!card || card.status !== CardStatus.READY || card.zone !== Zone.RUNE_POOL) return state;

  let newState = updateCard(state, runeInstanceId, { status: CardStatus.EXHAUSTED });
  newState = updatePlayer(newState, playerIndex, {
    resources: {
      ...player.resources,
      energy: player.resources.energy + 1,
    },
  });

  return addLogEntry(newState, `${player.name} exhausts a rune for 1 energy.`);
}

function handleRecycleRune(
  state: GameState,
  playerId: string,
  runeInstanceId: string,
): GameState {
  const playerIndex = getPlayerIndex(state, playerId);
  if (playerIndex === -1) return state;

  const player = state.players[playerIndex]!;
  const card = state.cards[runeInstanceId];
  if (!card || card.zone !== Zone.RUNE_POOL) return state;

  // Move rune from pool back to bottom of rune deck
  let newState = moveCardBetweenZones(state, playerId, runeInstanceId, 'runePool', 'runeDeck');
  newState = updateCard(newState, runeInstanceId, {
    zone: Zone.RUNE_DECK,
    status: CardStatus.READY,
  });

  // Grant 1 power in each of the player's domains
  const newPower = { ...player.resources.power };
  for (const domain of player.domains) {
    newPower[domain] = (newPower[domain] ?? 0) + 1;
  }

  newState = updatePlayer(newState, playerIndex, {
    resources: {
      ...player.resources,
      power: newPower,
    },
  });

  return addLogEntry(
    newState,
    `${player.name} recycles a rune for 1 power (${player.domains.join('/')}).`,
  );
}

function handlePlayCard(
  state: GameState,
  playerId: string,
  cardInstanceId: string,
  cardDefs: ReadonlyMap<string, CardDefinition>,
): GameState {
  const playerIndex = getPlayerIndex(state, playerId);
  if (playerIndex === -1) return state;

  const player = state.players[playerIndex]!;
  const card = state.cards[cardInstanceId];
  if (!card || card.zone !== Zone.HAND) return state;

  const def = cardDefs.get(card.definitionId);
  if (!def) return state;

  // Calculate cost reduction from structured COST_REDUCTION abilities
  const effectiveEnergyCost = getEffectiveEnergyCost(def, player);

  // Check energy cost
  if (player.resources.energy < effectiveEnergyCost) return state;

  // Check power cost
  let totalPower = 0;
  for (const domain of player.domains) {
    totalPower += player.resources.power[domain] ?? 0;
  }
  if (totalPower < def.powerCost) return state;

  // Deduct energy cost (using reduced cost)
  let newState = updatePlayer(state, playerIndex, {
    resources: {
      ...player.resources,
      energy: player.resources.energy - effectiveEnergyCost,
    },
    mainDeckCardsPlayedThisTurn: player.mainDeckCardsPlayedThisTurn + 1,
  });

  // Deduct power cost (from player's domains, proportionally)
  if (def.powerCost > 0) {
    const updatedPlayer = newState.players[playerIndex]!;
    const newPower = { ...updatedPlayer.resources.power };
    let remaining = def.powerCost;
    for (const domain of player.domains) {
      const available = newPower[domain] ?? 0;
      const deduct = Math.min(available, remaining);
      newPower[domain] = available - deduct;
      remaining -= deduct;
      if (remaining <= 0) break;
    }
    newState = updatePlayer(newState, playerIndex, {
      resources: { ...updatedPlayer.resources, power: newPower },
    });
  }

  // Place the card based on type
  if (def.cardType === CardType.UNIT) {
    // Units go to the field, exhausted (unless Accelerate keyword)
    const hasAccelerate = def.keywords.some(k => k.keyword === 'ACCELERATE');
    newState = moveCardBetweenZones(newState, playerId, cardInstanceId, 'hand', 'field');
    newState = updateCard(newState, cardInstanceId, {
      zone: Zone.FIELD,
      status: hasAccelerate ? CardStatus.READY : CardStatus.EXHAUSTED,
      battlefieldId: null, // starts at base
      turnPlayed: state.turn,
    });
    newState = addLogEntry(newState, `${player.name} plays unit: ${def.name}.`);
  } else if (def.cardType === CardType.SPELL) {
    // Spells go to graveyard after resolving (simplified for now)
    newState = moveCardBetweenZones(newState, playerId, cardInstanceId, 'hand', 'graveyard');
    newState = updateCard(newState, cardInstanceId, { zone: Zone.GRAVEYARD });
    newState = addLogEntry(newState, `${player.name} casts spell: ${def.name}.`);
  } else if (def.cardType === CardType.GEAR) {
    // Gear goes to base
    newState = moveCardBetweenZones(newState, playerId, cardInstanceId, 'hand', 'base');
    newState = updateCard(newState, cardInstanceId, {
      zone: Zone.BASE,
      status: CardStatus.READY,
      turnPlayed: state.turn,
    });
    newState = addLogEntry(newState, `${player.name} plays gear: ${def.name}.`);
  }

  return newState;
}

function handleMoveUnit(
  state: GameState,
  playerId: string,
  unitInstanceId: string,
  toBattlefieldId: string | null,
): GameState {
  const playerIndex = getPlayerIndex(state, playerId);
  if (playerIndex === -1) return state;

  const player = state.players[playerIndex]!;
  const card = state.cards[unitInstanceId];
  if (!card || card.zone !== Zone.FIELD || card.status !== CardStatus.READY) return state;

  let newState = state;

  // Remove unit from current battlefield
  if (card.battlefieldId) {
    const currentBf = state.battlefields.find(bf => bf.id === card.battlefieldId);
    if (currentBf) {
      newState = updateBattlefield(newState, currentBf.id, {
        units: currentBf.units.filter(id => id !== unitInstanceId),
      });
    }
  }

  // Add unit to target battlefield
  if (toBattlefieldId) {
    const targetBf = newState.battlefields.find(bf => bf.id === toBattlefieldId);
    if (targetBf) {
      newState = updateBattlefield(newState, toBattlefieldId, {
        units: [...targetBf.units, unitInstanceId],
      });
    }
  }

  // Exhaust the unit after moving
  newState = updateCard(newState, unitInstanceId, {
    battlefieldId: toBattlefieldId,
    status: CardStatus.EXHAUSTED,
  });

  const dest = toBattlefieldId ? `battlefield ${toBattlefieldId}` : 'base';
  newState = addLogEntry(newState, `${player.name} moves a unit to ${dest}.`);

  return newState;
}

function handlePassPriority(state: GameState): GameState {
  const newPasses = state.consecutivePasses + 1;

  // If all players have passed in sequence, resolve chain or end action phase
  if (newPasses >= state.players.length) {
    if (state.chain.length > 0) {
      // Resolve top of chain (TODO: implement chain resolution)
      return {
        ...state,
        consecutivePasses: 0,
        chain: state.chain.slice(0, -1),
        timingState: state.chain.length <= 1 ? TimingState.NEUTRAL_OPEN : state.timingState,
      };
    }
  }

  // Pass priority to next player
  const nextPriority = (state.priorityPlayerIndex + 1) % state.players.length;
  return {
    ...state,
    consecutivePasses: newPasses,
    priorityPlayerIndex: nextPriority,
  };
}

function handleConcede(state: GameState, playerId: string): GameState {
  // In 2-player, the other player wins
  const otherPlayer = state.players.find(p => p.id !== playerId);
  if (!otherPlayer) return state;

  return {
    ...state,
    phase: Phase.GAME_OVER,
    winner: otherPlayer.id,
  };
}
