import type { ZoneLocation } from './boardState.js';

/**
 * All possible board manipulations in free-play mode.
 * These are the atoms of interaction — each one maps to a UI gesture.
 */
export type BoardAction =
  | MoveCardAction
  | TapCardAction
  | UntapCardAction
  | UntapAllAction
  | SetCounterAction
  | SetScoreAction
  | FlipCardAction
  | CreateTokenAction
  | RemoveCardAction
  | ShuffleZoneAction
  | DrawCardAction
  | DrawRuneAction
  | MillCardAction
  | RevealCardAction
  | ReorderZoneAction
  // ── Riftbound gameplay tools ──
  | AttachCardAction
  | DetachCardAction
  | SetMightModifierAction
  | SetPermanentMightModifierAction
  | AddKeywordAction
  | RemoveKeywordAction
  | AddStatusMarkerAction
  | RemoveStatusMarkerAction
  | SetBattlefieldControlAction
  | SetDamageAction
  | PassTurnAction
  | ResetCardAction
  // ── Game flow ──
  | MulliganAction
  | AdvancePhaseAction
  | DeclareShowdownAction
  | RespondShowdownAction
  | ResolveShowdownAction
  | PassPriorityAction
  | ChooseBattlefieldAction
  | RecycleRuneAction
  | DeclareRetreatAction
  | RespondRetreatAction
  | ResolveRetreatAction;

export interface MoveCardAction {
  readonly type: 'MOVE_CARD';
  readonly playerId: string;
  readonly cardInstanceId: string;
  readonly toZone: ZoneLocation;
  readonly toIndex?: number;
}

export interface TapCardAction {
  readonly type: 'TAP_CARD';
  readonly playerId: string;
  readonly cardInstanceId: string;
}

export interface UntapCardAction {
  readonly type: 'UNTAP_CARD';
  readonly playerId: string;
  readonly cardInstanceId: string;
}

export interface UntapAllAction {
  readonly type: 'UNTAP_ALL';
  readonly playerId: string;
}

export interface SetCounterAction {
  readonly type: 'SET_COUNTER';
  readonly playerId: string;
  readonly cardInstanceId: string;
  readonly counterName: string;
  readonly value: number;
}

export interface SetScoreAction {
  readonly type: 'SET_SCORE';
  readonly playerId: string;
  readonly targetPlayerId: string;
  readonly score: number;
}

export interface FlipCardAction {
  readonly type: 'FLIP_CARD';
  readonly playerId: string;
  readonly cardInstanceId: string;
  readonly faceDown: boolean;
}

export interface CreateTokenAction {
  readonly type: 'CREATE_TOKEN';
  readonly playerId: string;
  readonly definitionId: string;
  readonly toZone: ZoneLocation;
}

export interface RemoveCardAction {
  readonly type: 'REMOVE_CARD';
  readonly playerId: string;
  readonly cardInstanceId: string;
}

export interface ShuffleZoneAction {
  readonly type: 'SHUFFLE_ZONE';
  readonly playerId: string;
  readonly zone: 'deck' | 'runeDeck';
  readonly seed: number;
}

export interface DrawCardAction {
  readonly type: 'DRAW_CARD';
  readonly playerId: string;
  readonly count: number;
}

export interface DrawRuneAction {
  readonly type: 'DRAW_RUNE';
  readonly playerId: string;
  readonly count: number;
}

export interface MillCardAction {
  readonly type: 'MILL_CARD';
  readonly playerId: string;
  readonly count: number;
}

export interface RevealCardAction {
  readonly type: 'REVEAL_CARD';
  readonly playerId: string;
  readonly cardInstanceId: string;
  readonly toPlayerIds: readonly string[];
}

export interface ReorderZoneAction {
  readonly type: 'REORDER_ZONE';
  readonly playerId: string;
  readonly zone: 'deck' | 'runeDeck' | 'hand';
  readonly cardInstanceIds: readonly string[];
}

// ── Riftbound gameplay tools ──

/** Attach a gear/equipment card to a unit. Includes stat bonuses that auto-apply. */
export interface AttachCardAction {
  readonly type: 'ATTACH_CARD';
  readonly playerId: string;
  readonly gearInstanceId: string;     // the gear being attached
  readonly targetInstanceId: string;   // the unit receiving the gear
  readonly mightBonus: number;         // might bonus this gear provides (auto-calculated by client from card def)
  readonly keywords: readonly string[]; // keywords this gear grants (e.g., "SHIELD 2")
}

/** Detach a gear/equipment card from a unit. Auto-removes the stat bonuses. */
export interface DetachCardAction {
  readonly type: 'DETACH_CARD';
  readonly playerId: string;
  readonly gearInstanceId: string;
}

/** Adjust the temporary might modifier on a unit (buff/debuff, cleared at end of turn). */
export interface SetMightModifierAction {
  readonly type: 'SET_MIGHT_MODIFIER';
  readonly playerId: string;
  readonly cardInstanceId: string;
  readonly modifier: number;           // e.g., +2 or -1 (added to base might)
}

/** Adjust the permanent might modifier on a unit (persists across turns). */
export interface SetPermanentMightModifierAction {
  readonly type: 'SET_PERMANENT_MIGHT_MODIFIER';
  readonly playerId: string;
  readonly cardInstanceId: string;
  readonly modifier: number;
}

/** Manually add a keyword to a card (e.g., granting Shield or Tank). */
export interface AddKeywordAction {
  readonly type: 'ADD_KEYWORD';
  readonly playerId: string;
  readonly cardInstanceId: string;
  readonly keyword: string;            // e.g., "SHIELD 2", "TANK", "ACCELERATE"
}

/** Remove a manually-added keyword from a card. */
export interface RemoveKeywordAction {
  readonly type: 'REMOVE_KEYWORD';
  readonly playerId: string;
  readonly cardInstanceId: string;
  readonly keyword: string;
}

/** Add a status marker to a card (e.g., STUNNED, SILENCED, MARKED). */
export interface AddStatusMarkerAction {
  readonly type: 'ADD_STATUS_MARKER';
  readonly playerId: string;
  readonly cardInstanceId: string;
  readonly marker: string;
}

/** Remove a status marker from a card. */
export interface RemoveStatusMarkerAction {
  readonly type: 'REMOVE_STATUS_MARKER';
  readonly playerId: string;
  readonly cardInstanceId: string;
  readonly marker: string;
}

/** Toggle battlefield control. */
export interface SetBattlefieldControlAction {
  readonly type: 'SET_BATTLEFIELD_CONTROL';
  readonly playerId: string;
  readonly battlefieldId: string;
  readonly controlledBy: string | null;  // player ID or null for contested/neutral
}

/** Set damage on a unit (tracked separately from might modifier). */
export interface SetDamageAction {
  readonly type: 'SET_DAMAGE';
  readonly playerId: string;
  readonly cardInstanceId: string;
  readonly damage: number;
}

/** Pass the turn to the next player (increments turn counter). */
export interface PassTurnAction {
  readonly type: 'PASS_TURN';
  readonly playerId: string;
}

/** Reset a card to its default state (clear all modifiers, damage, keywords, markers). */
export interface ResetCardAction {
  readonly type: 'RESET_CARD';
  readonly playerId: string;
  readonly cardInstanceId: string;
}

// ── Game flow actions ──

/** Mulligan: put back selected cards, draw replacements. */
export interface MulliganAction {
  readonly type: 'MULLIGAN';
  readonly playerId: string;
  readonly cardInstanceIds: readonly string[];  // cards to put back (0-2)
}

/** Advance through ABCD phases (auto-performs the phase effect). */
export interface AdvancePhaseAction {
  readonly type: 'ADVANCE_PHASE';
  readonly playerId: string;
}

/** Declare a showdown at a battlefield. */
export interface DeclareShowdownAction {
  readonly type: 'DECLARE_SHOWDOWN';
  readonly playerId: string;
  readonly battlefieldId: string;
}

/** Respond to a showdown (play a reaction or pass). */
export interface RespondShowdownAction {
  readonly type: 'RESPOND_SHOWDOWN';
  readonly playerId: string;
  readonly pass: boolean;  // true = pass priority, false = played a reaction (handled separately)
}

/** Resolve the showdown (combat happens). */
export interface ResolveShowdownAction {
  readonly type: 'RESOLVE_SHOWDOWN';
  readonly playerId: string;
}

/** Pass priority to the other player during ACTION phase. */
export interface PassPriorityAction {
  readonly type: 'PASS_PRIORITY';
  readonly playerId: string;
}

/** Choose a battlefield from your deck's 3 options to place on the board. */
export interface ChooseBattlefieldAction {
  readonly type: 'CHOOSE_BATTLEFIELD';
  readonly playerId: string;
  readonly battlefieldDefinitionId: string;
}

/** Recycle a rune: move it from rune pool to bottom of rune deck. */
export interface RecycleRuneAction {
  readonly type: 'RECYCLE_RUNE';
  readonly playerId: string;
  readonly runeInstanceId: string;
}

/** Declare retreat: announce intent to pull a unit off a battlefield. Opponent gets priority to respond. */
export interface DeclareRetreatAction {
  readonly type: 'DECLARE_RETREAT';
  readonly playerId: string;
  readonly cardInstanceId: string;
}

/** Respond to a retreat declaration (play a reaction or pass). */
export interface RespondRetreatAction {
  readonly type: 'RESPOND_RETREAT';
  readonly playerId: string;
  readonly pass: boolean;
}

/** Resolve the retreat (unit leaves the battlefield). */
export interface ResolveRetreatAction {
  readonly type: 'RESOLVE_RETREAT';
  readonly playerId: string;
}

/**
 * Ephemeral actions — broadcast to other clients but not persisted in board state.
 */
export type EphemeralAction =
  | { type: 'DRAW_ARROW'; fromCardId: string; toCardId: string; color?: string }
  | { type: 'CLEAR_ARROWS' }
  | { type: 'PING_CARD'; cardInstanceId: string }
  | { type: 'PING_ZONE'; location: ZoneLocation };
