import type { Zone, CardStatus, Domain } from '@riftbound/engine';
import type { BoardAction } from './boardAction.js';

/**
 * The complete board state for a free-play game.
 * This is the shared whiteboard — no rules enforcement, just zones and cards.
 */
export interface BoardState {
  readonly id: string;
  readonly roomCode: string;
  readonly players: readonly [FreePlayPlayerState, FreePlayPlayerState];
  readonly cards: Readonly<Record<string, FreePlayCardInstance>>;
  readonly battlefields: readonly FreePlayBattlefieldState[];
  readonly chain: readonly string[];
  readonly log: readonly BoardLogEntry[];
  readonly actionHistory: readonly BoardAction[];
  readonly nextInstanceId: number;

  // ── Turn & phase tracking ──
  readonly activePlayerIndex: number;
  readonly priorityPlayerIndex: number;       // who currently has priority to act/respond
  readonly turnNumber: number;
  readonly phase: GamePhase;
  readonly showdown: ShowdownState | null;     // non-null when a showdown is active
  readonly retreat: RetreatState | null;       // non-null when a retreat is declared

  // ── Game start flow ──
  readonly gameStarted: boolean;              // false during setup phases
  readonly mulligansComplete: readonly [boolean, boolean];
  readonly battlefieldsChosen: readonly [boolean, boolean];  // have players picked their battlefield?
}

/**
 * Per-player state in free-play mode.
 * Simplified from engine's PlayerState — no resource tracking or turn flags.
 */
export interface FreePlayPlayerState {
  readonly id: string;
  readonly name: string;
  readonly score: number;
  readonly legendDefinitionId: string;
  readonly championDefinitionId: string;
  readonly domains: readonly [Domain, Domain];

  // ── Dedicated slots ──
  readonly legendInstanceId: string;          // always visible, never moves
  readonly championInstanceId: string;        // starts in champion slot, can be played to field

  // ── Zones ──
  readonly deck: readonly string[];
  readonly hand: readonly string[];
  readonly runeDeck: readonly string[];
  readonly runePool: readonly string[];
  readonly field: readonly string[];
  readonly base: readonly string[];
  readonly graveyard: readonly string[];

  // Battlefield definition IDs from the player's deck (for selection phase)
  readonly battlefieldOptions: readonly string[];
}

/**
 * A card instance on the free-play board.
 * Has dedicated fields for common Riftbound mechanics so the UI
 * can render them distinctly (not just generic counters).
 */
export interface FreePlayCardInstance {
  readonly instanceId: string;
  readonly definitionId: string;
  readonly ownerId: string;
  readonly zone: Zone;
  readonly status: CardStatus;
  readonly battlefieldId: string | null;
  readonly faceDown: boolean;
  readonly revealedTo: readonly string[];

  // ── Gear/attachment ──
  readonly attachedTo: string | null;        // instanceId this card is attached to (gear → unit)
  readonly attachments: readonly string[];   // instanceIds attached to this card

  // ── Combat & stats ──
  readonly mightModifier: number;            // temporary +/- buff/debuff (cleared at end of turn)
  readonly permanentMightModifier: number;   // permanent +/- buff/debuff (persists across turns)
  readonly gearMightBonus: number;           // auto-computed sum of attached gear bonuses (DO NOT edit manually)
  readonly damage: number;                   // damage taken this combat/turn

  // ── Markers & status ──
  readonly keywords: readonly string[];      // manually added keywords (e.g., "SHIELD", "TANK")
  readonly gearKeywords: readonly string[];  // auto-added keywords from attached gear (DO NOT edit manually)
  readonly statusMarkers: readonly string[]; // custom status tags (e.g., "STUNNED", "SILENCED", "MARKED")

  // ── Generic counters (for anything not covered above) ──
  readonly counters: Readonly<Record<string, number>>;
}

/**
 * Battlefield state for free-play.
 */
export interface FreePlayBattlefieldState {
  readonly id: string;
  readonly definitionId: string;
  readonly controlledBy: string | null;
  readonly units: readonly string[];
}

/**
 * A log entry for chat and action history.
 */
export interface BoardLogEntry {
  readonly timestamp: number;
  readonly playerIndex: number;
  readonly message: string;
  readonly type: 'action' | 'chat' | 'system';
}

/**
 * Identifies a zone on the board.
 */
export interface ZoneLocation {
  readonly playerId: string;
  readonly zone: Zone;
  readonly battlefieldId?: string;
}

/**
 * Player zone keys for type-safe access.
 */
export type PlayerZoneKey = 'deck' | 'hand' | 'runeDeck' | 'runePool' | 'field' | 'base' | 'graveyard';

/**
 * Simple game phase tracking.
 */
export type GamePhase =
  | 'BATTLEFIELD_SELECT'  // pre-game: each player picks a battlefield
  | 'MULLIGAN'            // pre-game: players choosing cards to put back
  | 'PLAYING';            // active gameplay — turns pass between players

/**
 * Active showdown state.
 */
export interface ShowdownState {
  readonly battlefieldId: string;
  readonly attackingPlayerId: string;
  readonly defendingPlayerId: string;
  readonly phase: 'DECLARED' | 'RESPONDING' | 'RESOLVING';
  readonly consecutivePasses: number;
}

/**
 * Active retreat declaration state.
 * When a player retreats a unit from a battlefield, the opponent gets
 * a response window (priority) to play reaction spells before the
 * unit actually leaves.
 */
export interface RetreatState {
  readonly unitInstanceId: string;
  readonly battlefieldId: string;
  readonly playerId: string;          // who is retreating
  readonly phase: 'DECLARED' | 'RESPONDING' | 'RESOLVING';
  readonly consecutivePasses: number;
}
