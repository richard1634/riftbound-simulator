import type { GameState, GameConfig } from './state.js';
import { defaultGameConfig } from './state.js';
import type { GameAction } from './action.js';
import type { CardDefinition } from './cards/types.js';
import type { CardInstance } from './types/player.js';
import { emptyResourcePool } from './types/player.js';
import { Phase, TimingState, Zone, CardStatus, Domain } from './types/enums.js';
import { SeededRNG } from './rng.js';
import { applyAction, advancePhases } from './reducer.js';

/**
 * Configuration for creating a new game.
 */
export interface CreateGameOptions {
  /** Unique game ID. */
  id: string;
  /** Random seed for determinism. */
  seed: number;
  /** Player configurations. */
  players: PlayerSetup[];
  /** Game config overrides. */
  config?: Partial<GameConfig>;
}

export interface PlayerSetup {
  id: string;
  name: string;
  legendDefinitionId: string;
  chosenChampionDefinitionId: string;
  domains: [Domain, Domain];
  mainDeckDefinitionIds: string[];
  runeDeckDefinitionIds: string[];
  battlefieldDefinitionIds: string[];
}

/**
 * High-level game manager. Wraps the reducer with convenience methods.
 */
export class Game {
  private state: GameState;
  private readonly cardDefs: ReadonlyMap<string, CardDefinition>;

  constructor(
    options: CreateGameOptions,
    cardDefs: ReadonlyMap<string, CardDefinition>,
  ) {
    this.cardDefs = cardDefs;
    this.state = createInitialState(options, cardDefs);
  }

  /** Get the current game state. */
  getState(): GameState {
    return this.state;
  }

  /** Apply a player action. Returns the new state. */
  applyAction(action: GameAction): GameState {
    this.state = applyAction(this.state, action, this.cardDefs);
    return this.state;
  }

  /** Check if the game is over. */
  isGameOver(): boolean {
    return this.state.phase === Phase.GAME_OVER;
  }

  /** Get the winner's player ID, or null if game isn't over. */
  getWinner(): string | null {
    return this.state.winner;
  }

  /** Get the active player's ID. */
  getActivePlayerId(): string {
    return this.state.players[this.state.activePlayerIndex]!.id;
  }

  /** Start the game — advance from SETUP through ABCD to the first Action phase. */
  start(): GameState {
    if (this.state.phase !== Phase.SETUP) return this.state;

    // Deal starting hands
    let state = this.state;
    const rng = SeededRNG.fromState(state.rngState);

    for (let i = 0; i < state.players.length; i++) {
      const player = state.players[i]!;
      const newDeck = [...player.deck];
      const newHand = [...player.hand];
      const cards = state.config.startingHandSize;

      for (let j = 0; j < cards && newDeck.length > 0; j++) {
        const cardId = newDeck.shift();
        if (cardId) {
          newHand.push(cardId);
          state = {
            ...state,
            cards: {
              ...state.cards,
              [cardId]: { ...state.cards[cardId]!, zone: Zone.HAND },
            },
          };
        }
      }

      const players = state.players.map((p, idx) =>
        idx === i ? { ...p, deck: newDeck, hand: newHand } : p,
      );
      state = { ...state, players };
    }

    // Move to Awaken phase and auto-advance through ABCD
    state = { ...state, phase: Phase.AWAKEN, rngState: rng.getState() };
    state = advancePhases(state);

    this.state = state;
    return this.state;
  }

  /** Load a state (for reconnection or replay). */
  loadState(state: GameState): void {
    this.state = state;
  }
}

/**
 * Create the initial game state from player setups.
 */
function createInitialState(
  options: CreateGameOptions,
  _cardDefs: ReadonlyMap<string, CardDefinition>,
): GameState {
  const rng = new SeededRNG(options.seed);
  const config: GameConfig = { ...defaultGameConfig(), ...options.config };
  const cards: Record<string, CardInstance> = {};
  let instanceCounter = 0;

  function createInstance(
    definitionId: string,
    ownerId: string,
    zone: Zone,
  ): CardInstance {
    const id = `card_${instanceCounter++}`;
    const instance: CardInstance = {
      instanceId: id,
      definitionId,
      ownerId,
      zone,
      status: CardStatus.READY,
      damage: 0,
      attachedTo: null,
      attachments: [],
      battlefieldId: null,
      turnPlayed: null,
    };
    cards[id] = instance;
    return instance;
  }

  const players = options.players.map((setup, index) => {
    // Create and shuffle main deck
    const deckInstances = setup.mainDeckDefinitionIds.map(defId =>
      createInstance(defId, setup.id, Zone.DECK),
    );
    const shuffledDeck = rng.shuffle(deckInstances.map(c => c.instanceId));

    // Create rune deck (shuffled)
    const runeInstances = setup.runeDeckDefinitionIds.map(defId =>
      createInstance(defId, setup.id, Zone.RUNE_DECK),
    );
    const shuffledRuneDeck = rng.shuffle(runeInstances.map(c => c.instanceId));

    // Create legend (always visible)
    createInstance(setup.legendDefinitionId, setup.id, Zone.LEGEND_ZONE);

    return {
      id: setup.id,
      name: setup.name,
      score: 0,
      legendDefinitionId: setup.legendDefinitionId,
      chosenChampionDefinitionId: setup.chosenChampionDefinitionId,
      domains: setup.domains,
      deck: shuffledDeck,
      hand: [] as string[],
      runeDeck: shuffledRuneDeck,
      runePool: [] as string[],
      field: [] as string[],
      base: [] as string[],
      graveyard: [] as string[],
      resources: emptyResourcePool(),
      mainDeckCardsPlayedThisTurn: 0,
      hasChanneled: false,
      hasDrawn: false,
      isGoingSecond: index === 1,
    };
  });

  // Create battlefields (for now, use player 0's battlefields for a 2-player game)
  const allBattlefieldDefs = options.players
    .flatMap(p => p.battlefieldDefinitionIds)
    .filter((id, idx, arr) => arr.indexOf(id) === idx); // dedupe

  // In 2-player, each picks 1 battlefield, we use 2
  const battlefieldDefs = allBattlefieldDefs.slice(0, config.playerCount === 2 ? 2 : 3);

  const battlefields = battlefieldDefs.map((defId, idx) => ({
    id: `bf_${idx}`,
    definitionId: defId,
    controlledBy: null,
    units: [] as string[],
  }));

  return {
    id: options.id,
    seed: options.seed,
    rngState: rng.getState(),
    turn: 1,
    phase: Phase.SETUP,
    timingState: TimingState.NEUTRAL_OPEN,
    activePlayerIndex: 0,
    priorityPlayerIndex: 0,
    consecutivePasses: 0,
    players,
    cards,
    battlefields,
    chain: [],
    showdownBattlefieldId: null,
    log: [],
    actionHistory: [],
    config,
    winner: null,
    mulligansComplete: players.map(() => false),
  };
}
