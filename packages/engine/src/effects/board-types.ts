/**
 * Lightweight board state interfaces for the effect resolver.
 * These mirror @riftbound/shared types without creating a circular dependency.
 * The client maps the full BoardState to these interfaces when calling the resolver.
 */

import type { Zone, CardStatus } from '../types/enums.js';

/** Minimal board state the resolver needs. */
export interface ResolverBoardState {
  readonly players: readonly [ResolverPlayerState, ResolverPlayerState];
  readonly cards: Readonly<Record<string, ResolverCardInstance>>;
  readonly battlefields: readonly ResolverBattlefieldState[];
  readonly showdown: { readonly battlefieldId: string } | null;
}

/** Minimal player state. */
export interface ResolverPlayerState {
  readonly id: string;
  readonly name: string;
  readonly score: number;
  readonly hand: readonly string[];
  readonly deck: readonly string[];
  readonly field: readonly string[];
  readonly base: readonly string[];
  readonly graveyard: readonly string[];
  readonly runePool: readonly string[];
  readonly runeDeck: readonly string[];
}

/** Minimal card instance. */
export interface ResolverCardInstance {
  readonly instanceId: string;
  readonly definitionId: string;
  readonly ownerId: string;
  readonly zone: Zone;
  readonly status: CardStatus;
  readonly battlefieldId: string | null;
  readonly mightModifier: number;
  readonly permanentMightModifier: number;
  readonly gearMightBonus: number;
  readonly damage: number;
  readonly keywords: readonly string[];
  readonly gearKeywords: readonly string[];
  readonly statusMarkers: readonly string[];
  readonly attachments: readonly string[];
  readonly attachedTo: string | null;
  readonly counters: Readonly<Record<string, number>>;
}

/** Minimal battlefield state. */
export interface ResolverBattlefieldState {
  readonly id: string;
  readonly definitionId: string;
  readonly controlledBy: string | null;
  readonly units: readonly string[];
}

/**
 * Board actions the resolver can produce.
 * These match the BoardAction types from @riftbound/shared.
 */
export type ResolverAction =
  | { readonly type: 'SET_DAMAGE'; readonly playerId: string; readonly cardInstanceId: string; readonly damage: number }
  | { readonly type: 'SET_MIGHT_MODIFIER'; readonly playerId: string; readonly cardInstanceId: string; readonly modifier: number }
  | { readonly type: 'SET_PERMANENT_MIGHT_MODIFIER'; readonly playerId: string; readonly cardInstanceId: string; readonly modifier: number }
  | { readonly type: 'MOVE_CARD'; readonly playerId: string; readonly cardInstanceId: string; readonly toZone: { readonly playerId: string; readonly zone: Zone; readonly battlefieldId?: string } }
  | { readonly type: 'TAP_CARD'; readonly playerId: string; readonly cardInstanceId: string }
  | { readonly type: 'UNTAP_CARD'; readonly playerId: string; readonly cardInstanceId: string }
  | { readonly type: 'ADD_KEYWORD'; readonly playerId: string; readonly cardInstanceId: string; readonly keyword: string }
  | { readonly type: 'REMOVE_KEYWORD'; readonly playerId: string; readonly cardInstanceId: string; readonly keyword: string }
  | { readonly type: 'ADD_STATUS_MARKER'; readonly playerId: string; readonly cardInstanceId: string; readonly marker: string }
  | { readonly type: 'REMOVE_STATUS_MARKER'; readonly playerId: string; readonly cardInstanceId: string; readonly marker: string }
  | { readonly type: 'DRAW_CARD'; readonly playerId: string; readonly count: number }
  | { readonly type: 'DRAW_RUNE'; readonly playerId: string; readonly count: number }
  | { readonly type: 'SET_SCORE'; readonly playerId: string; readonly targetPlayerId: string; readonly score: number }
  | { readonly type: 'CREATE_TOKEN'; readonly playerId: string; readonly definitionId: string; readonly toZone: { readonly playerId: string; readonly zone: Zone; readonly battlefieldId?: string } }
  | { readonly type: 'REMOVE_CARD'; readonly playerId: string; readonly cardInstanceId: string }
  | { readonly type: 'RECYCLE_RUNE'; readonly playerId: string; readonly runeInstanceId: string }
  | { readonly type: 'SET_COUNTER'; readonly playerId: string; readonly cardInstanceId: string; readonly counterName: string; readonly value: number };
