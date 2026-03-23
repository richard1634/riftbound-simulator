import type { BoardState, BoardAction } from '@riftbound/shared';
import { Zone } from '@riftbound/engine';
import type { CardDefinition } from '@riftbound/engine';
import { getLegalMoves, getBattlefieldMight, type LegalMove } from '../../data/legalMoves.js';
import { parseSpellEffects, isCounterSpell, parseInnateKeywords } from '../../data/spellParser.js';
// combat resolution now handled by GameBoard showdown UI, not bot
import { useGameStore } from '../../state/gameStore.js';

/**
 * Smart bot that makes legal moves with basic strategy.
 */
export class SmartBot {
  private botPlayerId: string;
  private cardDefs: Map<string, CardDefinition>;
  private actionsTaken = 0;
  private maxActionsPerTurn = 8;

  constructor(botPlayerId: string, cardDefs: Map<string, CardDefinition>) {
    this.botPlayerId = botPlayerId;
    this.cardDefs = cardDefs;
  }

  /**
   * Called when it's the bot's turn to act.
   * Returns the next action to take, or null if done.
   */
  chooseAction(boardState: BoardState, chainCards: any[]): BotAction | null {
    const inChain = chainCards.length > 0;
    const hasPriority = true; // If we're being asked, we have priority

    const moves = getLegalMoves(boardState, this.botPlayerId, this.cardDefs, inChain, hasPriority);

    if (moves.length === 0) return null;

    // During chain: respond with counter or buff, or pass
    if (inChain) {
      return this.respondToChain(boardState, moves, chainCards);
    }

    // Normal turn
    if (this.actionsTaken >= this.maxActionsPerTurn) {
      this.actionsTaken = 0;
      return { type: 'PASS_TURN' };
    }

    const action = this.chooseTurnAction(boardState, moves);
    if (action) this.actionsTaken++;
    return action;
  }

  /**
   * Reset action counter for new turn.
   */
  resetTurn() {
    this.actionsTaken = 0;
  }

  private respondToChain(boardState: BoardState, moves: LegalMove[], chainCards: any[]): BotAction | null {
    // Check if any of our units are being targeted
    const lastChainEntry = chainCards[chainCards.length - 1];
    if (!lastChainEntry) return { type: 'PASS_PRIORITY' };

    const lastSpell = boardState.cards[lastChainEntry.cardId];
    if (!lastSpell || lastSpell.ownerId === this.botPlayerId) {
      // Our own spell — just pass
      return { type: 'PASS_PRIORITY' };
    }

    // Check if we have a counter spell
    const counterMoves = moves.filter(m => {
      if (m.type !== 'PLAY_SPELL' || !m.cardId) return false;
      const card = boardState.cards[m.cardId];
      if (!card) return false;
      const def = this.cardDefs.get(card.definitionId);
      if (!def?.text) return false;
      return isCounterSpell(parseSpellEffects(def.text));
    });

    if (counterMoves.length > 0) {
      const counter = counterMoves[0]!;
      return {
        type: 'PLAY_SPELL',
        cardId: counter.cardId!,
        targetCardId: lastChainEntry.cardId, // Target the opponent's spell
        energyRunes: counter.runeIdsForEnergy ?? [],
        powerRune: counter.runeIdForPower,
      };
    }

    // Check if we have a buff spell to save our targeted unit
    const targetedUnits = lastChainEntry.targets ?? [];
    const myTargeted = targetedUnits.filter((id: string) => boardState.cards[id]?.ownerId === this.botPlayerId);

    if (myTargeted.length > 0) {
      const buffMoves = moves.filter(m => {
        if (m.type !== 'PLAY_SPELL' || !m.cardId) return false;
        const card = boardState.cards[m.cardId];
        if (!card) return false;
        const def = this.cardDefs.get(card.definitionId);
        if (!def?.text) return false;
        const effects = parseSpellEffects(def.text);
        return effects.some(e => e.type === 'BUFF_MIGHT' || e.type === 'SHIELD');
      });

      if (buffMoves.length > 0) {
        return {
          type: 'PLAY_SPELL',
          cardId: buffMoves[0]!.cardId!,
          targetCardId: myTargeted[0],
          energyRunes: buffMoves[0]!.runeIdsForEnergy ?? [],
          powerRune: buffMoves[0]!.runeIdForPower,
        };
      }
    }

    return { type: 'PASS_PRIORITY' };
  }

  private chooseTurnAction(boardState: BoardState, moves: LegalMove[]): BotAction | null {
    const player = boardState.players.find(p => p.id === this.botPlayerId)!;

    // 1. Play champion if not yet played and affordable
    const champMove = moves.find(m => m.type === 'PLAY_CHAMPION');
    if (champMove) {
      return {
        type: 'PLAY_UNIT',
        cardId: champMove.cardId!,
        energyRunes: champMove.runeIdsForEnergy ?? [],
        powerRune: champMove.runeIdForPower,
      };
    }

    // 2. Play units (prioritize highest might)
    const unitMoves = moves.filter(m => m.type === 'PLAY_UNIT');
    if (unitMoves.length > 0 && player.field.filter(id => !boardState.cards[id]?.battlefieldId).length < 4) {
      // Sort by might (play strongest first)
      const sorted = unitMoves.sort((a, b) => {
        const defA = boardState.cards[a.cardId!] ? this.cardDefs.get(boardState.cards[a.cardId!]!.definitionId) : null;
        const defB = boardState.cards[b.cardId!] ? this.cardDefs.get(boardState.cards[b.cardId!]!.definitionId) : null;
        return (defB?.might ?? 0) - (defA?.might ?? 0);
      });
      const move = sorted[0]!;
      return {
        type: 'PLAY_UNIT',
        cardId: move.cardId!,
        energyRunes: move.runeIdsForEnergy ?? [],
        powerRune: move.runeIdForPower,
      };
    }

    // 3. Move units to battlefields (spread them out)
    const moveToBf = moves.filter(m => m.type === 'MOVE_TO_BATTLEFIELD');
    if (moveToBf.length > 0) {
      // Prefer the battlefield where we have fewer units
      const bfCounts: Record<string, number> = {};
      for (const bf of boardState.battlefields) {
        bfCounts[bf.id] = bf.units.filter(id => boardState.cards[id]?.ownerId === this.botPlayerId).length;
      }
      const sorted = moveToBf.sort((a, b) =>
        (bfCounts[a.targetBattlefieldId!] ?? 0) - (bfCounts[b.targetBattlefieldId!] ?? 0)
      );
      return {
        type: 'MOVE_TO_BATTLEFIELD',
        cardId: sorted[0]!.cardId!,
        battlefieldId: sorted[0]!.targetBattlefieldId!,
      };
    }

    // 4. Declare showdown if we have advantage
    const showdownMoves = moves.filter(m => m.type === 'DECLARE_SHOWDOWN');
    for (const sm of showdownMoves) {
      const myMight = getBattlefieldMight(boardState, sm.targetBattlefieldId!, this.botPlayerId, this.cardDefs, true);
      const oppId = boardState.players.find(p => p.id !== this.botPlayerId)?.id ?? '';
      const oppMight = getBattlefieldMight(boardState, sm.targetBattlefieldId!, oppId, this.cardDefs, false);

      if (myMight > oppMight) {
        return {
          type: 'DECLARE_SHOWDOWN',
          battlefieldId: sm.targetBattlefieldId!,
        };
      }
    }

    // 5. Play damage spells on enemy units
    const spellMoves = moves.filter(m => m.type === 'PLAY_SPELL');
    for (const sm of spellMoves) {
      const card = boardState.cards[sm.cardId!];
      if (!card) continue;
      const def = this.cardDefs.get(card.definitionId);
      if (!def?.text) continue;
      const effects = parseSpellEffects(def.text);
      const hasDamage = effects.some(e => e.type === 'DAMAGE');
      if (hasDamage) {
        // Find an enemy unit to target
        const oppId = boardState.players.find(p => p.id !== this.botPlayerId)?.id ?? '';
        const oppPlayer = boardState.players.find(p => p.id === oppId);
        if (!oppPlayer) continue;
        const enemyUnits = oppPlayer.field.filter(id => {
          const c = boardState.cards[id];
          return c && c.zone === Zone.FIELD;
        });
        if (enemyUnits.length > 0) {
          return {
            type: 'PLAY_SPELL',
            cardId: sm.cardId!,
            targetCardId: enemyUnits[0],
            energyRunes: sm.runeIdsForEnergy ?? [],
            powerRune: sm.runeIdForPower,
          };
        }
      }
    }

    // 6. No good moves — pass
    return { type: 'PASS_TURN' };
  }
}

/**
 * Action the bot wants to perform.
 */
export type BotAction =
  | { type: 'PLAY_UNIT'; cardId: string; energyRunes: string[]; powerRune?: string | null }
  | { type: 'PLAY_SPELL'; cardId: string; targetCardId?: string; energyRunes: string[]; powerRune?: string | null }
  | { type: 'MOVE_TO_BATTLEFIELD'; cardId: string; battlefieldId: string }
  | { type: 'DECLARE_SHOWDOWN'; battlefieldId: string }
  | { type: 'PASS_TURN' }
  | { type: 'PASS_PRIORITY' };

/**
 * Execute a bot action by dispatching board actions.
 */
export function executeBotAction(
  action: BotAction,
  botPlayerId: string,
  boardState: BoardState,
  dispatchBoardAction: (a: BoardAction) => void,
  cardDefs: Map<string, CardDefinition>,
) {
  switch (action.type) {
    case 'PLAY_UNIT': {
      // Pay power cost (recycle rune)
      if (action.powerRune) {
        dispatchBoardAction({ type: 'RECYCLE_RUNE', playerId: botPlayerId, runeInstanceId: action.powerRune });
      }
      // Pay energy cost (exhaust runes)
      for (const runeId of action.energyRunes) {
        dispatchBoardAction({ type: 'TAP_CARD', playerId: botPlayerId, cardInstanceId: runeId });
      }
      // Play the card to field
      dispatchBoardAction({
        type: 'MOVE_CARD', playerId: botPlayerId, cardInstanceId: action.cardId,
        toZone: { playerId: botPlayerId, zone: Zone.FIELD },
      });
      // Exhaust the played card
      dispatchBoardAction({ type: 'TAP_CARD', playerId: botPlayerId, cardInstanceId: action.cardId });
      // Apply innate keywords
      const card = boardState.cards[action.cardId];
      const def = card ? cardDefs.get(card.definitionId) : null;
      if (def?.text && def.cardType === 'UNIT') {
        const keywords = parseInnateKeywords(def.text);
        for (const kw of keywords) {
          dispatchBoardAction({ type: 'ADD_KEYWORD', playerId: botPlayerId, cardInstanceId: action.cardId, keyword: kw });
        }
        // Accelerate: pay 1 extra energy to enter ready
        if (keywords.includes('ACCELERATE')) {
          // Check if bot has a ready rune to pay
          const latestState = useGameStore.getState().boardState ?? boardState;
          const botPlayer = latestState.players?.find((p: any) => p.id === botPlayerId);
          if (botPlayer) {
            const readyRune = botPlayer.runePool.find((id: string) => {
              const r = latestState.cards[id];
              return r && r.status === 'READY';
            });
            if (readyRune) {
              dispatchBoardAction({ type: 'TAP_CARD', playerId: botPlayerId, cardInstanceId: readyRune });
              dispatchBoardAction({ type: 'UNTAP_CARD', playerId: botPlayerId, cardInstanceId: action.cardId });
            }
            // If can't pay, unit stays exhausted
          }
        }
      }
      break;
    }
    case 'PLAY_SPELL': {
      // Pay costs
      if (action.powerRune) {
        dispatchBoardAction({ type: 'RECYCLE_RUNE', playerId: botPlayerId, runeInstanceId: action.powerRune });
      }
      for (const runeId of action.energyRunes) {
        dispatchBoardAction({ type: 'TAP_CARD', playerId: botPlayerId, cardInstanceId: runeId });
      }
      // Move to graveyard
      dispatchBoardAction({
        type: 'MOVE_CARD', playerId: botPlayerId, cardInstanceId: action.cardId,
        toZone: { playerId: botPlayerId, zone: Zone.GRAVEYARD },
      });
      // Apply effects to target
      if (action.targetCardId) {
        const card = boardState.cards[action.cardId];
        const def = card ? cardDefs.get(card.definitionId) : null;
        if (def?.text) {
          const effects = parseSpellEffects(def.text);
          const tgt = boardState.cards[action.targetCardId];
          for (const effect of effects) {
            if (effect.targets === 0) continue;
            switch (effect.type) {
              case 'DAMAGE':
                if (tgt) dispatchBoardAction({
                  type: 'SET_DAMAGE', playerId: botPlayerId,
                  cardInstanceId: action.targetCardId, damage: tgt.damage + effect.amount,
                });
                break;
              case 'BUFF_MIGHT':
              case 'ASSAULT':
                if (tgt) dispatchBoardAction({
                  type: 'SET_MIGHT_MODIFIER', playerId: botPlayerId,
                  cardInstanceId: action.targetCardId, modifier: tgt.mightModifier + effect.amount,
                });
                break;
              case 'DEBUFF_MIGHT':
                if (tgt) dispatchBoardAction({
                  type: 'SET_MIGHT_MODIFIER', playerId: botPlayerId,
                  cardInstanceId: action.targetCardId, modifier: tgt.mightModifier - effect.amount,
                });
                break;
              case 'STUN':
                dispatchBoardAction({ type: 'ADD_STATUS_MARKER', playerId: botPlayerId, cardInstanceId: action.targetCardId, marker: 'STUNNED' });
                dispatchBoardAction({ type: 'TAP_CARD', playerId: botPlayerId, cardInstanceId: action.targetCardId });
                break;
              case 'KILL':
                if (tgt) dispatchBoardAction({
                  type: 'MOVE_CARD', playerId: tgt.ownerId, cardInstanceId: action.targetCardId,
                  toZone: { playerId: tgt.ownerId, zone: Zone.GRAVEYARD },
                });
                break;
            }
          }
        }
      }
      break;
    }
    case 'MOVE_TO_BATTLEFIELD': {
      dispatchBoardAction({
        type: 'MOVE_CARD', playerId: botPlayerId, cardInstanceId: action.cardId,
        toZone: { playerId: botPlayerId, zone: Zone.FIELD, battlefieldId: action.battlefieldId },
      });
      dispatchBoardAction({ type: 'TAP_CARD', playerId: botPlayerId, cardInstanceId: action.cardId });
      break;
    }
    case 'DECLARE_SHOWDOWN': {
      // Just declare — DON'T auto-resolve. The showdown UI handles priority.
      // Human defender gets React/Pass buttons. Bot will respond via SoloTestMode hooks.
      dispatchBoardAction({
        type: 'DECLARE_SHOWDOWN', playerId: botPlayerId, battlefieldId: action.battlefieldId,
      });
      break;
    }
    case 'PASS_TURN': {
      dispatchBoardAction({ type: 'PASS_TURN', playerId: botPlayerId });
      break;
    }
    case 'PASS_PRIORITY': {
      // Handled by chain priority system
      break;
    }
  }
}
