/**
 * All possible player actions in the game.
 * This is the complete input alphabet for the game engine reducer.
 */
export type GameAction =
  | PlayCardAction
  | MoveUnitAction
  | ActivateAbilityAction
  | ExhaustRuneAction
  | RecycleRuneAction
  | PassPriorityAction
  | DeclareCombatAction
  | AssignDamageAction
  | EndTurnAction
  | ConcedeAction
  | MulliganAction
  | SelectBattlefieldAction;

export interface PlayCardAction {
  readonly type: 'PLAY_CARD';
  readonly playerId: string;
  readonly cardInstanceId: string;
  readonly targets: readonly string[];
  readonly battlefieldId: string | null;  // where to deploy a unit
}

export interface MoveUnitAction {
  readonly type: 'MOVE_UNIT';
  readonly playerId: string;
  readonly unitInstanceId: string;
  readonly toBattlefieldId: string | null;  // null = return to base
}

export interface ActivateAbilityAction {
  readonly type: 'ACTIVATE_ABILITY';
  readonly playerId: string;
  readonly cardInstanceId: string;
  readonly abilityIndex: number;
  readonly targets: readonly string[];
}

export interface ExhaustRuneAction {
  readonly type: 'EXHAUST_RUNE';
  readonly playerId: string;
  readonly runeInstanceId: string;
}

export interface RecycleRuneAction {
  readonly type: 'RECYCLE_RUNE';
  readonly playerId: string;
  readonly runeInstanceId: string;
}

export interface PassPriorityAction {
  readonly type: 'PASS_PRIORITY';
  readonly playerId: string;
}

export interface DeclareCombatAction {
  readonly type: 'DECLARE_COMBAT';
  readonly playerId: string;
  readonly battlefieldId: string;
}

export interface AssignDamageAction {
  readonly type: 'ASSIGN_DAMAGE';
  readonly playerId: string;
  readonly assignments: readonly DamageAssignment[];
}

export interface DamageAssignment {
  readonly sourceUnitId: string;
  readonly targetUnitId: string;
  readonly amount: number;
}

export interface EndTurnAction {
  readonly type: 'END_TURN';
  readonly playerId: string;
}

export interface ConcedeAction {
  readonly type: 'CONCEDE';
  readonly playerId: string;
}

export interface MulliganAction {
  readonly type: 'MULLIGAN';
  readonly playerId: string;
  readonly cardInstanceIds: readonly string[];  // cards to put back (0-2)
}

export interface SelectBattlefieldAction {
  readonly type: 'SELECT_BATTLEFIELD';
  readonly playerId: string;
  readonly battlefieldDefinitionId: string;
}
