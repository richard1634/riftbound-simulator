// Core
export { Game } from './game.js';
export type { CreateGameOptions, PlayerSetup } from './game.js';
export { applyAction, advancePhases } from './reducer.js';
export { getLegalActions } from './validator.js';
export { SeededRNG } from './rng.js';

// State
export type { GameState, GameConfig } from './state.js';
export { defaultGameConfig } from './state.js';

// Actions
export type {
  GameAction,
  PlayCardAction,
  MoveUnitAction,
  ActivateAbilityAction,
  ExhaustRuneAction,
  RecycleRuneAction,
  PassPriorityAction,
  DeclareCombatAction,
  AssignDamageAction,
  EndTurnAction,
  ConcedeAction,
  MulliganAction,
  SelectBattlefieldAction,
} from './action.js';

// Types
export {
  Domain,
  CardType,
  Rarity,
  Phase,
  TimingState,
  CardStatus,
  Zone,
  Keyword,
  SpellSpeed,
} from './types/enums.js';
export type {
  CardInstance,
  PlayerState,
  ResourcePool,
} from './types/player.js';
export { emptyResourcePool } from './types/player.js';
export type {
  BattlefieldState,
  ChainEntry,
  LogEntry,
} from './types/zones.js';

// Cards
export type {
  CardDefinition,
  KeywordInstance,
  AbilityDefinition,
  AbilityCost,
  EffectDefinition,
} from './cards/types.js';
export { CardRegistry } from './cards/registry.js';

// State helpers
export {
  updatePlayer,
  updatePlayerById,
  updateCard,
  updateBattlefield,
  getPlayerIndex,
  getActivePlayer,
  getCard,
  getPlayerCards,
  addLogEntry,
  moveCardBetweenZones,
} from './state-helpers.js';
