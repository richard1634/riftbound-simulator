/**
 * Simplified action types for the headless game loop.
 *
 * These are what an AI agent submits. The HeadlessGame translates them
 * into the appropriate sequence of BoardActions, handling rune spending
 * and other mechanical details automatically.
 */

export type HeadlessAction =
  | { type: 'PLAY_CARD'; cardInstanceId: string; targetBattlefieldId?: string }
  | { type: 'MOVE_TO_BATTLEFIELD'; unitInstanceId: string; battlefieldId: string }
  | { type: 'DECLARE_SHOWDOWN'; battlefieldId: string }
  | { type: 'DECLARE_RETREAT'; unitInstanceId: string }
  | { type: 'PASS_TURN' }
  | { type: 'PASS_PRIORITY' }
  | { type: 'MULLIGAN'; cardInstanceIds: string[] }
  | { type: 'CHOOSE_BATTLEFIELD'; battlefieldDefinitionId: string }
  | { type: 'CONCEDE' };
