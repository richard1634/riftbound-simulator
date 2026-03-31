export type {
  BoardState,
  FreePlayPlayerState,
  FreePlayCardInstance,
  FreePlayBattlefieldState,
  BoardLogEntry,
  ZoneLocation,
  PlayerZoneKey,
  GamePhase,
  ShowdownState,
  RetreatState,
} from './boardState.js';

export type {
  BoardAction,
  MoveCardAction,
  TapCardAction,
  UntapCardAction,
  UntapAllAction,
  SetCounterAction,
  SetScoreAction,
  FlipCardAction,
  CreateTokenAction,
  RemoveCardAction,
  ShuffleZoneAction,
  DrawCardAction,
  DrawRuneAction,
  MillCardAction,
  RevealCardAction,
  ReorderZoneAction,
  AttachCardAction,
  DetachCardAction,
  SetMightModifierAction,
  AddKeywordAction,
  RemoveKeywordAction,
  AddStatusMarkerAction,
  RemoveStatusMarkerAction,
  SetBattlefieldControlAction,
  SetDamageAction,
  PassTurnAction,
  ResetCardAction,
  MulliganAction,
  AdvancePhaseAction,
  DeclareShowdownAction,
  RespondShowdownAction,
  ResolveShowdownAction,
  PassPriorityAction,
  ChooseBattlefieldAction,
  RecycleRuneAction,
  DeclareRetreatAction,
  RespondRetreatAction,
  ResolveRetreatAction,
  EphemeralAction,
} from './boardAction.js';

export type { DeckList } from './deckList.js';

export type {
  FreePlayClientMessage,
  FreePlayServerMessage,
} from './protocol.js';

export { boardReducer } from './boardReducer.js';
export { createInitialBoard } from './initialBoard.js';
export { getEffectiveStats } from './cardUtils.js';
export type { CardStats, EffectiveCardStats } from './cardUtils.js';
export { getTokenDefinitions, registerTokenDefinitions } from './tokenDefinitions.js';

// Legal moves (headless-friendly, no React dependencies)
export {
  getLegalMoves,
  getCostReduction,
  getEffectiveMight,
  getBattlefieldMight,
  getVictoryScore,
} from './legalMoves.js';
export type { LegalMove, LegalMoveContext } from './legalMoves.js';

// Headless game loop (AI training)
export {
  applyActions,
  executeAwaken,
  executeBeginning,
  executeChannel,
  executeDraw,
  executeStartOfTurn,
  executeFirstTurnSetup,
  executeEndOfTurnCleanup,
} from '../headless/turn-orchestrator.js';

export {
  resolveCombat,
  postCombatCleanup,
} from '../headless/combat-resolver.js';

export {
  fireTrigger,
  fireGlobalTrigger,
} from '../headless/trigger-dispatcher.js';

export { HeadlessGame } from '../headless/headless-game.js';
export type { HeadlessGameResult, GameEvent } from '../headless/headless-game.js';
export type { HeadlessAction } from '../headless/headless-action.js';
export { checkInvariants, InvariantViolation } from '../headless/invariants.js';
