import type { BoardState, FreePlayBattlefieldState } from '@riftbound/shared';
import { Zone } from '@riftbound/engine';
import type { CardDefinition } from '@riftbound/engine';
import { getLegalMoves, getBattlefieldMight, getEffectiveMight, type LegalMove } from '../../data/legalMoves.js';
import { parseSpellEffects, isCounterSpell, isCounterSpellDef, parseInnateKeywords, parseUnitETBEffects, type SpellEffect } from '../../data/spellParser.js';
import { useGameStore } from '../../state/gameStore.js';

// ══════════════════════════════════════════════════════════════
// Types
// ══════════════════════════════════════════════════════════════

interface BattlefieldAssessment {
  bfId: string;
  controlledBy: string | null;
  myMight: number;
  oppMight: number;
  myUnitCount: number;
  oppUnitCount: number;
  mightAdvantage: number;
  winnable: boolean;        // bot might > opp might
  contested: boolean;       // both sides have units
  empty: boolean;           // no units at all
  scoringForBot: boolean;
  scoringForOpp: boolean;
}

interface BoardEvaluation {
  battlefields: BattlefieldAssessment[];
  myScore: number;
  oppScore: number;
  victoryScore: number;
  myHandSize: number;
  oppHandSize: number;
  myReadyRunes: number;
  myBaseUnits: number;      // units on field not at a battlefield
  myBfUnits: number;        // units committed to battlefields
  oppBfUnits: number;
  bfsIControl: number;
  bfsOppControls: number;
  urgency: 'RELAXED' | 'NORMAL' | 'URGENT' | 'CRITICAL';
  reservedRunes: number;    // runes to hold for reaction spells
}

type SpellCategory = 'DAMAGE' | 'BUFF' | 'DEBUFF' | 'KILL' | 'COUNTER' | 'DRAW' | 'MOVEMENT' | 'STUN' | 'UTILITY';

/**
 * Action the bot wants to perform.
 */
export type BotAction =
  | { type: 'PLAY_UNIT'; cardId: string; energyRunes: string[]; powerRune?: string | null; targetBattlefieldId?: string }
  | { type: 'PLAY_SPELL'; cardId: string; targetCardId?: string; energyRunes: string[]; powerRune?: string | null }
  | { type: 'MOVE_TO_BATTLEFIELD'; cardId: string; battlefieldId: string }
  | { type: 'DECLARE_SHOWDOWN'; battlefieldId: string }
  | { type: 'DECLARE_RETREAT'; cardId: string }
  | { type: 'PASS_TURN' }
  | { type: 'PASS_PRIORITY' };

// ══════════════════════════════════════════════════════════════
// SmartBot
// ══════════════════════════════════════════════════════════════

/**
 * Smart bot that evaluates board state holistically and scores candidate actions.
 */
export class SmartBot {
  private botPlayerId: string;
  private cardDefs: Map<string, CardDefinition>;
  private actionsTaken = 0;
  private maxActionsPerTurn = 20;

  constructor(botPlayerId: string, cardDefs: Map<string, CardDefinition>) {
    this.botPlayerId = botPlayerId;
    this.cardDefs = cardDefs;
  }

  // ── Public API ──

  chooseAction(boardState: BoardState, chainCards: any[]): BotAction | null {
    const inChain = chainCards.length > 0;
    const hasPriority = true;

    const moves = getLegalMoves(boardState, this.botPlayerId, this.cardDefs, inChain, hasPriority);
    if (moves.length === 0) return null;

    if (inChain) {
      return this.respondToChain(boardState, moves, chainCards);
    }

    if (this.actionsTaken >= this.maxActionsPerTurn) {
      this.actionsTaken = 0;
      return { type: 'PASS_TURN' };
    }

    const action = this.chooseTurnAction(boardState, moves);
    if (action) this.actionsTaken++;
    return action;
  }

  resetTurn() {
    this.actionsTaken = 0;
  }

  /**
   * Choose reaction during a showdown priority window.
   */
  chooseShowdownReaction(boardState: BoardState): BotAction {
    const moves = getLegalMoves(boardState, this.botPlayerId, this.cardDefs, true, true);
    const showdown = boardState.showdown;
    if (!showdown) return { type: 'PASS_PRIORITY' };

    const eval_ = this.evaluateBoard(boardState);
    const bfAssess = eval_.battlefields.find(b => b.bfId === showdown.battlefieldId);
    if (!bfAssess) return { type: 'PASS_PRIORITY' };

    // If winning comfortably, save resources
    if (bfAssess.mightAdvantage >= 3) return { type: 'PASS_PRIORITY' };

    // If losing or close, try to play reaction spells
    if (bfAssess.mightAdvantage < 2) {
      const reactionSpells = moves.filter(m => m.type === 'PLAY_SPELL' && m.cardId);

      for (const spell of reactionSpells) {
        const card = boardState.cards[spell.cardId!];
        if (!card) continue;
        const def = this.cardDefs.get(card.definitionId);
        if (!def) continue;
        const effects = this.getSpellEffects(def);
        const category = this.categorizeSpell(effects);

        // Play damage/kill spells on enemy units at this battlefield
        if (category === 'DAMAGE' || category === 'KILL' || category === 'STUN') {
          const target = this.selectBestTarget(boardState, effects, showdown.battlefieldId);
          if (target) {
            return {
              type: 'PLAY_SPELL', cardId: spell.cardId!,
              targetCardId: target,
              energyRunes: spell.runeIdsForEnergy ?? [],
              powerRune: spell.runeIdForPower,
            };
          }
        }

        // Play buff spells on own units at this battlefield
        if (category === 'BUFF') {
          const target = this.selectBestFriendlyTarget(boardState, showdown.battlefieldId);
          if (target) {
            return {
              type: 'PLAY_SPELL', cardId: spell.cardId!,
              targetCardId: target,
              energyRunes: spell.runeIdsForEnergy ?? [],
              powerRune: spell.runeIdForPower,
            };
          }
        }

        // Play debuff spells on enemy units at this battlefield
        if (category === 'DEBUFF') {
          const target = this.selectBestTarget(boardState, effects, showdown.battlefieldId);
          if (target) {
            return {
              type: 'PLAY_SPELL', cardId: spell.cardId!,
              targetCardId: target,
              energyRunes: spell.runeIdsForEnergy ?? [],
              powerRune: spell.runeIdForPower,
            };
          }
        }
      }
    }

    return { type: 'PASS_PRIORITY' };
  }

  /**
   * Choose reaction during a retreat priority window.
   */
  chooseRetreatReaction(boardState: BoardState): BotAction {
    const moves = getLegalMoves(boardState, this.botPlayerId, this.cardDefs, true, true);
    const retreat = boardState.retreat;
    if (!retreat) return { type: 'PASS_PRIORITY' };

    // Only react to opponent's retreat
    if (retreat.playerId === this.botPlayerId) return { type: 'PASS_PRIORITY' };

    const reactionSpells = moves.filter(m => m.type === 'PLAY_SPELL' && m.cardId);

    for (const spell of reactionSpells) {
      const card = boardState.cards[spell.cardId!];
      if (!card) continue;
      const def = this.cardDefs.get(card.definitionId);
      if (!def) continue;
      const effects = this.getSpellEffects(def);
      const category = this.categorizeSpell(effects);

      // Play damage spells on the retreating unit
      if (category === 'DAMAGE' || category === 'KILL') {
        return {
          type: 'PLAY_SPELL', cardId: spell.cardId!,
          targetCardId: retreat.unitInstanceId,
          energyRunes: spell.runeIdsForEnergy ?? [],
          powerRune: spell.runeIdForPower,
        };
      }
    }

    return { type: 'PASS_PRIORITY' };
  }

  /**
   * Choose which cards to mulligan (return up to 2 card IDs to put back).
   */
  chooseMulliganCards(boardState: BoardState): string[] {
    const player = boardState.players.find(p => p.id === this.botPlayerId);
    if (!player) return [];

    const scored: { id: string; score: number }[] = [];
    for (const cardId of player.hand) {
      const card = boardState.cards[cardId];
      if (!card) continue;
      const def = this.cardDefs.get(card.definitionId);
      if (!def) continue;

      let score = 50; // baseline

      // Cheap units are great openers
      if (def.cardType === 'UNIT') {
        score += 20;
        if ((def.energyCost ?? 0) <= 2) score += 30;
        else if ((def.energyCost ?? 0) <= 3) score += 15;
        else if ((def.energyCost ?? 0) >= 5) score -= 30;
        else if ((def.energyCost ?? 0) >= 4) score -= 10;
      }

      // Spells are less useful in opening
      if (def.cardType === 'SPELL') {
        score -= 10;
        if ((def.energyCost ?? 0) >= 4) score -= 25;
        if ((def.energyCost ?? 0) <= 1) score += 10; // cheap spells are ok
      }

      // Domain match bonus (can actually pay power cost)
      if (def.domains && player.domains) {
        const hasMatch = def.domains.some(d => (player.domains as readonly string[]).includes(d));
        if (hasMatch) score += 10;
      }

      scored.push({ id: cardId, score });
    }

    // Mulligan the worst cards (up to 2), but only if they score below threshold
    scored.sort((a, b) => a.score - b.score);
    const toMulligan: string[] = [];
    for (const card of scored) {
      if (toMulligan.length >= 2) break;
      if (card.score < 40) toMulligan.push(card.id);
    }

    return toMulligan;
  }

  /**
   * Choose which battlefield to select from options.
   */
  chooseBattlefield(boardState: BoardState, options: string[]): string | null {
    if (options.length === 0) return null;

    // Filter out already-chosen battlefields
    const available = options.filter(id => {
      const def = this.cardDefs.get(id);
      return def && !boardState.battlefields.some(b => b.definitionId === id);
    });

    if (available.length === 0) return options[0] ?? null;

    let bestId = available[0]!;
    let bestScore = -Infinity;

    for (const id of available) {
      const def = this.cardDefs.get(id);
      if (!def) continue;

      let score = 0;

      // Score based on structured abilities
      for (const ability of (def as any).structuredAbilities ?? []) {
        for (const effect of ability.effects ?? []) {
          // Battlefields that buff friendly units are great
          if (effect.type === 'AURA' && effect.grantedEffects) {
            for (const granted of effect.grantedEffects) {
              if (granted.type === 'BUFF_MIGHT') score += 15;
              if (granted.type === 'GRANT_KEYWORD') score += 10;
            }
          }
          // Victory score modifiers are interesting but make game longer
          if (effect.type === 'VICTORY_SCORE_MODIFIER') score -= 5;
          // Cost reduction auras help
          if (effect.type === 'COST_MODIFIER_AURA' && effect.friendlySpellReduction) score += 10;
        }
      }

      // Check text for useful effects
      const text = (def.text ?? '').toLowerCase();
      if (text.includes('units can\'t be played here')) score -= 10;
      if (text.includes('+') && text.includes('might')) score += 10;
      if (text.includes('shield')) score += 5;
      if (text.includes('assault')) score += 5;

      // Domain synergy
      const player = boardState.players.find(p => p.id === this.botPlayerId);
      if (player && def.domains) {
        const hasMatch = def.domains.some(d => (player.domains as readonly string[]).includes(d));
        if (hasMatch) score += 8;
      }

      if (score > bestScore) {
        bestScore = score;
        bestId = id;
      }
    }

    return bestId;
  }

  // ══════════════════════════════════════════════════════════════
  // Board Evaluation
  // ══════════════════════════════════════════════════════════════

  private evaluateBoard(boardState: BoardState): BoardEvaluation {
    const player = boardState.players.find(p => p.id === this.botPlayerId)!;
    const opp = boardState.players.find(p => p.id !== this.botPlayerId)!;

    const battlefields = boardState.battlefields.map(bf =>
      this.assessBattlefield(boardState, bf)
    );

    const myReadyRunes = player.runePool.filter(id => {
      const r = boardState.cards[id];
      return r && r.status === 'READY';
    }).length;

    const myBaseUnits = player.field.filter(id => {
      const c = boardState.cards[id];
      return c && !c.battlefieldId;
    }).length;

    const myBfUnits = player.field.filter(id => {
      const c = boardState.cards[id];
      return c && c.battlefieldId;
    }).length;

    const oppBfUnits = opp.field.filter(id => {
      const c = boardState.cards[id];
      return c && c.battlefieldId;
    }).length;

    const bfsIControl = battlefields.filter(b => b.scoringForBot).length;
    const bfsOppControls = battlefields.filter(b => b.scoringForOpp).length;

    const victoryScore = 8; // simplified — could call getVictoryScore
    const myScore = player.score;
    const oppScore = opp.score;

    // Urgency based on score differential
    let urgency: BoardEvaluation['urgency'] = 'NORMAL';
    if (oppScore >= victoryScore - 2) urgency = 'CRITICAL';
    else if (oppScore >= victoryScore - 4) urgency = 'URGENT';
    else if (myScore >= oppScore + 3) urgency = 'RELAXED';

    const reservedRunes = this.calculateReservedRunes(boardState);

    return {
      battlefields, myScore, oppScore, victoryScore,
      myHandSize: player.hand.length,
      oppHandSize: opp.hand.length,
      myReadyRunes, myBaseUnits, myBfUnits, oppBfUnits,
      bfsIControl, bfsOppControls, urgency, reservedRunes,
    };
  }

  private assessBattlefield(boardState: BoardState, bf: FreePlayBattlefieldState): BattlefieldAssessment {
    const oppId = boardState.players.find(p => p.id !== this.botPlayerId)?.id ?? '';
    const myMight = getBattlefieldMight(boardState, bf.id, this.botPlayerId, this.cardDefs, true);
    const oppMight = getBattlefieldMight(boardState, bf.id, oppId, this.cardDefs, false);
    const myUnitCount = bf.units.filter(id => boardState.cards[id]?.ownerId === this.botPlayerId).length;
    const oppUnitCount = bf.units.filter(id => boardState.cards[id]?.ownerId === oppId).length;

    return {
      bfId: bf.id,
      controlledBy: bf.controlledBy,
      myMight, oppMight,
      myUnitCount, oppUnitCount,
      mightAdvantage: myMight - oppMight,
      winnable: myMight > oppMight,
      contested: myUnitCount > 0 && oppUnitCount > 0,
      empty: bf.units.length === 0,
      scoringForBot: bf.controlledBy === this.botPlayerId,
      scoringForOpp: bf.controlledBy !== null && bf.controlledBy !== this.botPlayerId,
    };
  }

  private calculateReservedRunes(boardState: BoardState): number {
    const player = boardState.players.find(p => p.id === this.botPlayerId);
    if (!player) return 0;
    let cheapest = Infinity;
    for (const cardId of player.hand) {
      const card = boardState.cards[cardId];
      if (!card) continue;
      const def = this.cardDefs.get(card.definitionId);
      if (!def || def.cardType !== 'SPELL') continue;
      if (!/\[Reaction\]/i.test(def.text ?? '')) continue;
      const cost = def.energyCost ?? 0;
      if (cost < cheapest) cheapest = cost;
    }
    return cheapest === Infinity ? 0 : cheapest;
  }

  // ══════════════════════════════════════════════════════════════
  // Turn Action Selection (Score-based)
  // ══════════════════════════════════════════════════════════════

  private chooseTurnAction(boardState: BoardState, moves: LegalMove[]): BotAction | null {
    const eval_ = this.evaluateBoard(boardState);

    // Score all candidate actions
    const candidates: { action: BotAction; score: number }[] = [];

    for (const move of moves) {
      if (move.type === 'PASS_TURN' || move.type === 'TAP_RUNE' || move.type === 'RECYCLE_RUNE') continue;

      const scored = this.scoreMove(move, eval_, boardState);
      if (scored) candidates.push(scored);
    }

    // Sort by score descending
    candidates.sort((a, b) => b.score - a.score);

    // If best action score is too low, pass
    if (candidates.length === 0 || candidates[0]!.score <= 0) {
      return { type: 'PASS_TURN' };
    }

    return candidates[0]!.action;
  }

  private scoreMove(move: LegalMove, eval_: BoardEvaluation, boardState: BoardState): { action: BotAction; score: number } | null {
    switch (move.type) {
      case 'PLAY_CHAMPION': return this.scorePlayUnit(move, eval_, boardState, true);
      case 'PLAY_UNIT': return this.scorePlayUnit(move, eval_, boardState, false);
      case 'MOVE_TO_BATTLEFIELD': return this.scoreMoveToBattlefield(move, eval_, boardState);
      case 'DECLARE_SHOWDOWN': return this.scoreShowdown(move, eval_, boardState);
      case 'DECLARE_RETREAT': return this.scoreRetreat(move, eval_, boardState);
      case 'PLAY_SPELL': return this.scoreSpell(move, eval_, boardState);
      default: return null;
    }
  }

  // ── Play Unit Scoring ──

  private scorePlayUnit(move: LegalMove, eval_: BoardEvaluation, boardState: BoardState, isChampion: boolean): { action: BotAction; score: number } | null {
    const card = boardState.cards[move.cardId!];
    if (!card) return null;
    const def = this.cardDefs.get(card.definitionId);
    if (!def) return null;

    let score = 40; // baseline: playing units is generally good

    // Champion bonus — champions are high-value
    if (isChampion) score += 30;

    // Might contributes to score
    const might = def.might ?? 0;
    score += might * 4;

    // Cost efficiency: cheap units score higher early
    const cost = move.energyCost ?? 0;
    score -= cost * 3;

    // Resource penalty: don't spend below reaction reserve
    if (cost > 0 && eval_.myReadyRunes - cost < eval_.reservedRunes) {
      score -= 15;
    }

    // Urgency bonus: play more aggressively when behind
    if (eval_.urgency === 'CRITICAL') score += 15;
    else if (eval_.urgency === 'URGENT') score += 8;

    // Don't flood the base with too many units — prefer to deploy first
    if (eval_.myBaseUnits >= 3 && !move.targetBattlefieldId) score -= 10;

    // Bonus for playing directly to battlefield
    if (move.targetBattlefieldId) score += 12;

    // Keywords bonus
    const keywords = parseInnateKeywords(def);
    if (keywords.some(k => k.startsWith('ASSAULT'))) score += 6;
    if (keywords.includes('TANK')) score += 5;
    if (keywords.some(k => k.startsWith('SHIELD'))) score += 4;
    if (keywords.includes('GANKING')) score += 4;

    return {
      action: {
        type: 'PLAY_UNIT', cardId: move.cardId!,
        energyRunes: move.runeIdsForEnergy ?? [],
        powerRune: move.runeIdForPower,
        targetBattlefieldId: move.targetBattlefieldId,
      },
      score,
    };
  }

  // ── Move to Battlefield Scoring ──

  private scoreMoveToBattlefield(move: LegalMove, eval_: BoardEvaluation, boardState: BoardState): { action: BotAction; score: number } | null {
    const card = boardState.cards[move.cardId!];
    if (!card) return null;
    const def = this.cardDefs.get(card.definitionId);
    if (!def) return null;
    const bfId = move.targetBattlefieldId!;
    const bfAssess = eval_.battlefields.find(b => b.bfId === bfId);
    if (!bfAssess) return null;

    let score = 30; // baseline for moving

    const unitMight = getEffectiveMight(card, def, boardState, this.cardDefs);

    // CONCENTRATION STRATEGY: prefer the battlefield where adding this unit has the most impact

    // Best case: adding this unit flips a losing/tied battlefield to winning
    const newAdvantage = bfAssess.mightAdvantage + unitMight;
    const oldAdvantage = bfAssess.mightAdvantage;

    if (oldAdvantage <= 0 && newAdvantage > 0) {
      // This unit flips the battlefield!
      score += 35;
    } else if (newAdvantage > 0 && bfAssess.contested) {
      // Reinforcing a winning contested battlefield
      score += 15;
    } else if (bfAssess.oppUnitCount > 0 && bfAssess.myUnitCount === 0) {
      // Moving to a battlefield where only the opponent has units — enables a showdown
      score += 25;
    } else if (bfAssess.oppUnitCount === 0 && bfAssess.myUnitCount === 0) {
      // Moving to empty battlefield — low priority, no showdown possible
      score += 3;
    }

    // Prefer battlefields we already control (defend score)
    if (bfAssess.scoringForBot) score += 10;

    // Avoid hopelessly lost battlefields (enemy has 2x+ our might even after joining)
    if (bfAssess.oppMight > 0 && (bfAssess.myMight + unitMight) * 2 < bfAssess.oppMight * 3) {
      if (eval_.urgency !== 'CRITICAL') score -= 20;
    }

    // Concentrate: penalize spreading to a second battlefield if we haven't won the first
    const contestedBfs = eval_.battlefields.filter(b => b.contested && !b.winnable);
    if (contestedBfs.length > 0 && !contestedBfs.some(b => b.bfId === bfId)) {
      // We're losing somewhere — don't open a new front unless we're desperate
      if (eval_.urgency !== 'CRITICAL') score -= 12;
    }

    // Urgency: be more aggressive about committing units
    if (eval_.urgency === 'CRITICAL') score += 10;

    return {
      action: { type: 'MOVE_TO_BATTLEFIELD', cardId: move.cardId!, battlefieldId: bfId },
      score,
    };
  }

  // ── Showdown Scoring ──

  private scoreShowdown(move: LegalMove, eval_: BoardEvaluation, boardState: BoardState): { action: BotAction; score: number } | null {
    const bfId = move.targetBattlefieldId!;
    const bfAssess = eval_.battlefields.find(b => b.bfId === bfId);
    if (!bfAssess) return null;

    // Uncontested battlefield — free conquer, always take it
    if (!bfAssess.contested) {
      return {
        action: { type: 'DECLARE_SHOWDOWN', battlefieldId: bfId },
        score: 60, // high priority — free conquer
      };
    }

    // Don't declare when significantly outmatched (unless critical)
    if (bfAssess.mightAdvantage < 0 && eval_.urgency !== 'CRITICAL') return null;
    // Even in critical urgency, don't fight at massive disadvantage
    if (bfAssess.mightAdvantage < -3) return null;

    let score = 20; // baseline — showdowns are how you win the game

    // Check if there are still ready units in base that could be moved to this battlefield
    const player = boardState.players.find(p => p.id === this.botPlayerId);
    const canStillDeploy = player ? player.field.some(id => {
      const c = boardState.cards[id];
      return c && !c.battlefieldId && c.status === 'READY';
    }) : false;

    // Check if there are playable units in hand
    const hasPlayableUnits = eval_.myHandSize > 0 && player?.hand.some(id => {
      const c = boardState.cards[id];
      if (!c) return false;
      const d = this.cardDefs.get(c.definitionId);
      return d && d.cardType === 'UNIT';
    });

    // If we still have units to deploy, prefer deploying first (but don't block forever)
    if (canStillDeploy && this.actionsTaken < 3) {
      score -= 10;
    }

    // Might advantage bonus
    if (bfAssess.mightAdvantage > 0) {
      score += 15;
      // Comfortable advantage (30%+ over opponent)
      if (bfAssess.oppMight > 0 && bfAssess.myMight > bfAssess.oppMight * 1.3) {
        score += 10;
      }
    } else {
      // Equal might — risky but sometimes necessary
      score -= 5;
    }

    // Score context: winning this showdown + conquering could be game-winning
    if (bfAssess.scoringForOpp) {
      score += 20; // Taking enemy's battlefield — high value
    }
    if (!bfAssess.scoringForBot && !bfAssess.scoringForOpp) {
      score += 12; // Uncontrolled — conquering it
    }

    // Urgency: must fight when behind on score
    if (eval_.urgency === 'CRITICAL') score += 25;
    else if (eval_.urgency === 'URGENT') score += 15;

    // When no more units to deploy, strongly prefer declaring showdown
    if (!canStillDeploy && !hasPlayableUnits) {
      score += 20;
    }

    // After several actions, we've had our chance to build up — time to fight
    if (this.actionsTaken >= 3) {
      score += 10;
    }

    return {
      action: { type: 'DECLARE_SHOWDOWN', battlefieldId: bfId },
      score,
    };
  }

  // ── Retreat Scoring ──

  private scoreRetreat(move: LegalMove, eval_: BoardEvaluation, boardState: BoardState): { action: BotAction; score: number } | null {
    const card = boardState.cards[move.cardId!];
    if (!card || !card.battlefieldId) return null;
    const def = this.cardDefs.get(card.definitionId);
    if (!def) return null;

    const bfAssess = eval_.battlefields.find(b => b.bfId === card.battlefieldId);
    if (!bfAssess) return null;

    let score = -10; // baseline: retreating is usually bad (costs tempo)

    const unitMight = getEffectiveMight(card, def, boardState, this.cardDefs);

    // Retreat valuable units from hopelessly lost battlefields
    if (bfAssess.contested && bfAssess.oppMight >= bfAssess.myMight * 2) {
      // We're being crushed — retreat to save the unit
      score += 25 + unitMight * 2;
    } else if (bfAssess.contested && bfAssess.mightAdvantage < -3) {
      // Significantly losing
      score += 15 + unitMight;
    }

    // Don't retreat if in critical urgency (need every unit fighting)
    if (eval_.urgency === 'CRITICAL') score -= 20;

    // Retreat is better for high-might units (saving more value)
    score += unitMight;

    // If this is our only unit at the battlefield, retreating means losing control
    if (bfAssess.myUnitCount <= 1 && bfAssess.scoringForBot) {
      score -= 15;
    }

    return {
      action: { type: 'DECLARE_RETREAT', cardId: move.cardId! },
      score,
    };
  }

  // ── Spell Scoring ──

  private scoreSpell(move: LegalMove, eval_: BoardEvaluation, boardState: BoardState): { action: BotAction; score: number } | null {
    const card = boardState.cards[move.cardId!];
    if (!card) return null;
    const def = this.cardDefs.get(card.definitionId);
    if (!def) return null;

    const effects = this.getSpellEffects(def);
    const category = this.categorizeSpell(effects);
    const cost = move.energyCost ?? 0;

    // Counter spells: never play proactively — save for reactions
    if (category === 'COUNTER') return null;

    // Resource penalty
    let resourcePenalty = 0;
    if (cost > 0 && eval_.myReadyRunes - cost < eval_.reservedRunes) {
      resourcePenalty = 10;
    }

    switch (category) {
      case 'DAMAGE':
      case 'KILL':
      case 'STUN':
        return this.scoreDamageSpell(move, effects, eval_, boardState, category, resourcePenalty);
      case 'BUFF':
        return this.scoreBuffSpell(move, effects, eval_, boardState, resourcePenalty);
      case 'DEBUFF':
        return this.scoreDebuffSpell(move, effects, eval_, boardState, resourcePenalty);
      case 'DRAW':
        return this.scoreDrawSpell(move, eval_, resourcePenalty);
      case 'MOVEMENT':
        return this.scoreMovementSpell(move, effects, eval_, boardState, resourcePenalty);
      default:
        return this.scoreUtilitySpell(move, eval_, resourcePenalty);
    }
  }

  private scoreDamageSpell(move: LegalMove, effects: SpellEffect[], eval_: BoardEvaluation, boardState: BoardState, category: SpellCategory, resourcePenalty: number): { action: BotAction; score: number } | null {
    // Find best target — prioritize units at contested battlefields
    const target = this.selectBestTarget(boardState, effects);
    if (!target) return null;

    const targetCard = boardState.cards[target];
    if (!targetCard) return null;
    const targetDef = this.cardDefs.get(targetCard.definitionId);

    let score = 25;

    // Kill spells are higher value
    if (category === 'KILL') score += 15;
    if (category === 'STUN') score += 5;

    // Bonus for removing a unit at a contested battlefield
    if (targetCard.battlefieldId) {
      const bfAssess = eval_.battlefields.find(b => b.bfId === targetCard.battlefieldId);
      if (bfAssess?.contested) {
        score += 15;
        // Extra bonus if this removal would flip the battlefield
        const targetMight = targetDef ? getEffectiveMight(targetCard, targetDef, boardState, this.cardDefs) : 0;
        if (bfAssess.mightAdvantage < 0 && bfAssess.mightAdvantage + targetMight > 0) {
          score += 20; // Flips the bf!
        }
      }
    }

    // Target the highest-might enemy for maximum value
    const targetMight = targetDef ? (targetDef.might ?? 0) : 0;
    score += targetMight * 2;

    score -= resourcePenalty;

    return {
      action: {
        type: 'PLAY_SPELL', cardId: move.cardId!,
        targetCardId: target,
        energyRunes: move.runeIdsForEnergy ?? [],
        powerRune: move.runeIdForPower,
      },
      score,
    };
  }

  private scoreBuffSpell(move: LegalMove, effects: SpellEffect[], eval_: BoardEvaluation, boardState: BoardState, resourcePenalty: number): { action: BotAction; score: number } | null {
    // Find best friendly target — prefer units at contested battlefields
    let bestTarget: string | null = null;
    let bestScore = -Infinity;

    const player = boardState.players.find(p => p.id === this.botPlayerId);
    if (!player) return null;

    for (const cardId of player.field) {
      const c = boardState.cards[cardId];
      if (!c) continue;
      const d = this.cardDefs.get(c.definitionId);
      if (!d || d.cardType !== 'UNIT') continue;

      let targetScore = 0;

      if (c.battlefieldId) {
        const bfAssess = eval_.battlefields.find(b => b.bfId === c.battlefieldId);
        if (bfAssess?.contested) {
          targetScore += 20;
          // Extra value if buff could flip the battlefield
          const buffAmount = effects.reduce((sum, e) => e.type === 'BUFF_MIGHT' ? sum + e.amount : sum, 0);
          if (bfAssess.mightAdvantage < 0 && bfAssess.mightAdvantage + buffAmount > 0) {
            targetScore += 25;
          }
        }
      }

      if (targetScore > bestScore) {
        bestScore = targetScore;
        bestTarget = cardId;
      }
    }

    if (!bestTarget) return null;

    let score = 15 + bestScore - resourcePenalty;

    // Buff spells are less valuable when no contested battlefields
    if (!eval_.battlefields.some(b => b.contested)) score -= 15;

    return {
      action: {
        type: 'PLAY_SPELL', cardId: move.cardId!,
        targetCardId: bestTarget,
        energyRunes: move.runeIdsForEnergy ?? [],
        powerRune: move.runeIdForPower,
      },
      score,
    };
  }

  private scoreDebuffSpell(move: LegalMove, effects: SpellEffect[], eval_: BoardEvaluation, boardState: BoardState, resourcePenalty: number): { action: BotAction; score: number } | null {
    const target = this.selectBestTarget(boardState, effects);
    if (!target) return null;

    const targetCard = boardState.cards[target];
    let score = 20;

    if (targetCard?.battlefieldId) {
      const bfAssess = eval_.battlefields.find(b => b.bfId === targetCard.battlefieldId);
      if (bfAssess?.contested) score += 12;
    }

    score -= resourcePenalty;

    return {
      action: {
        type: 'PLAY_SPELL', cardId: move.cardId!,
        targetCardId: target,
        energyRunes: move.runeIdsForEnergy ?? [],
        powerRune: move.runeIdForPower,
      },
      score,
    };
  }

  private scoreDrawSpell(move: LegalMove, eval_: BoardEvaluation, resourcePenalty: number): { action: BotAction; score: number } | null {
    let score = 10;

    // Drawing is better when hand is low
    if (eval_.myHandSize <= 2) score += 15;
    else if (eval_.myHandSize <= 4) score += 5;

    // Less valuable when in critical urgency (need to act, not draw)
    if (eval_.urgency === 'CRITICAL') score -= 10;

    // Good when we have excess runes
    if (eval_.myReadyRunes > 4) score += 5;

    score -= resourcePenalty;

    return {
      action: {
        type: 'PLAY_SPELL', cardId: move.cardId!,
        energyRunes: move.runeIdsForEnergy ?? [],
        powerRune: move.runeIdForPower,
      },
      score,
    };
  }

  private scoreMovementSpell(move: LegalMove, effects: SpellEffect[], eval_: BoardEvaluation, boardState: BoardState, resourcePenalty: number): { action: BotAction; score: number } | null {
    const oppId = boardState.players.find(p => p.id !== this.botPlayerId)?.id ?? '';
    const oppPlayer = boardState.players.find(p => p.id === oppId);
    if (!oppPlayer) return null;

    // Find an enemy unit at a contested battlefield to bounce
    let bestTarget: string | null = null;
    let bestScore = -Infinity;

    const isBounce = effects.some(e => e.type === 'BOUNCE_HAND' || e.type === 'RECALL_BASE');
    if (!isBounce) return null;

    for (const cardId of [...oppPlayer.field, ...oppPlayer.base]) {
      const c = boardState.cards[cardId];
      if (!c) continue;
      const d = this.cardDefs.get(c.definitionId);
      if (!d) continue;

      let targetScore = 0;

      // Bouncing a unit from a contested battlefield is very high value
      if (c.battlefieldId) {
        const bfAssess = eval_.battlefields.find(b => b.bfId === c.battlefieldId);
        if (bfAssess?.contested) {
          targetScore += 20;
          const might = getEffectiveMight(c, d, boardState, this.cardDefs);
          targetScore += might * 2;
          // Flips battlefield?
          if (bfAssess.mightAdvantage < 0 && bfAssess.mightAdvantage + might > 0) {
            targetScore += 25;
          }
        }
      }

      if (targetScore > bestScore) {
        bestScore = targetScore;
        bestTarget = cardId;
      }
    }

    if (!bestTarget) return null;

    let score = 15 + bestScore - resourcePenalty;

    return {
      action: {
        type: 'PLAY_SPELL', cardId: move.cardId!,
        targetCardId: bestTarget,
        energyRunes: move.runeIdsForEnergy ?? [],
        powerRune: move.runeIdForPower,
      },
      score,
    };
  }

  private scoreUtilitySpell(move: LegalMove, _eval: BoardEvaluation, resourcePenalty: number): { action: BotAction; score: number } | null {
    // Generic utility — low priority, play only if nothing better
    const score = 5 - resourcePenalty;

    return {
      action: {
        type: 'PLAY_SPELL', cardId: move.cardId!,
        energyRunes: move.runeIdsForEnergy ?? [],
        powerRune: move.runeIdForPower,
      },
      score,
    };
  }

  // ══════════════════════════════════════════════════════════════
  // Chain Response
  // ══════════════════════════════════════════════════════════════

  private respondToChain(boardState: BoardState, moves: LegalMove[], chainCards: any[]): BotAction | null {
    const lastChainEntry = chainCards[chainCards.length - 1];
    if (!lastChainEntry) return { type: 'PASS_PRIORITY' };

    const lastSpell = boardState.cards[lastChainEntry.cardId];
    if (!lastSpell || lastSpell.ownerId === this.botPlayerId) {
      return { type: 'PASS_PRIORITY' };
    }

    // Check if we have a counter spell
    const counterMoves = moves.filter(m => {
      if (m.type !== 'PLAY_SPELL' || !m.cardId) return false;
      const card = boardState.cards[m.cardId];
      if (!card) return false;
      const def = this.cardDefs.get(card.definitionId);
      if (!def) return false;
      if (isCounterSpellDef(def)) return true;
      if (!def.text) return false;
      return isCounterSpell(parseSpellEffects(def));
    });

    if (counterMoves.length > 0) {
      const counter = counterMoves[0]!;
      return {
        type: 'PLAY_SPELL',
        cardId: counter.cardId!,
        targetCardId: lastChainEntry.cardId,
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
        if (!def) return false;
        if (def.structuredAbilities?.some(a =>
          a.effects.some(e => e.type === 'BUFF_MIGHT' || e.type === 'GRANT_KEYWORD')
        )) return true;
        if (!def.text) return false;
        const effects = parseSpellEffects(def);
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

  // ══════════════════════════════════════════════════════════════
  // Helpers
  // ══════════════════════════════════════════════════════════════

  private getSpellEffects(def: CardDefinition): SpellEffect[] {
    return parseSpellEffects(def);
  }

  private categorizeSpell(effects: SpellEffect[]): SpellCategory {
    if (effects.some(e => e.type === 'COUNTER')) return 'COUNTER';
    if (effects.some(e => e.type === 'KILL')) return 'KILL';
    if (effects.some(e => e.type === 'STUN')) return 'STUN';
    if (effects.some(e => e.type === 'DAMAGE' && e.amount > 0)) return 'DAMAGE';
    if (effects.some(e => e.type === 'BUFF_MIGHT' || e.type === 'SHIELD' || e.type === 'ASSAULT' ||
                         e.type === 'TANK' || e.type === 'DEFLECT' || e.type === 'DOUBLE_MIGHT')) return 'BUFF';
    if (effects.some(e => e.type === 'DEBUFF_MIGHT')) return 'DEBUFF';
    if (effects.some(e => e.type === 'DRAW')) return 'DRAW';
    if (effects.some(e => e.type === 'BOUNCE_HAND' || e.type === 'RECALL_BASE' || e.type === 'MOVE')) return 'MOVEMENT';
    return 'UTILITY';
  }

  /**
   * Select the best enemy target for a damage/kill/debuff spell.
   * Prioritizes units at contested battlefields whose removal maximizes swing.
   */
  private selectBestTarget(boardState: BoardState, effects: SpellEffect[], restrictBfId?: string): string | null {
    const oppId = boardState.players.find(p => p.id !== this.botPlayerId)?.id ?? '';
    const oppPlayer = boardState.players.find(p => p.id === oppId);
    if (!oppPlayer) return null;

    // Determine target location requirement from effects
    let targetLocation: 'BATTLEFIELD' | 'BASE' | 'ANY' = 'ANY';
    for (const e of effects) {
      if (e.targets > 0 || e.aoeScope) {
        if (e.targetLocation === 'BATTLEFIELD') targetLocation = 'BATTLEFIELD';
        else if (e.targetLocation === 'BASE') targetLocation = 'BASE';
        break;
      }
    }

    const allEnemyUnits = [...oppPlayer.field, ...oppPlayer.base];
    let bestTarget: string | null = null;
    let bestScore = -Infinity;

    for (const cardId of allEnemyUnits) {
      const c = boardState.cards[cardId];
      if (!c) continue;

      // Apply location filter
      if (targetLocation === 'BATTLEFIELD' && !c.battlefieldId) continue;
      if (targetLocation === 'BASE' && (c.battlefieldId || c.zone !== Zone.BASE)) continue;

      // Apply battlefield restriction (for showdown reactions)
      if (restrictBfId && c.battlefieldId !== restrictBfId) continue;

      const d = this.cardDefs.get(c.definitionId);
      if (!d) continue;

      let targetScore = 0;

      const might = getEffectiveMight(c, d, boardState, this.cardDefs);
      targetScore += might * 3; // Higher might = more valuable target

      // Huge bonus for units at contested battlefields
      if (c.battlefieldId) {
        targetScore += 10;
        // Even more if this unit is the reason we're losing that battlefield
        const bf = boardState.battlefields.find(b => b.id === c.battlefieldId);
        if (bf) {
          const myUnits = bf.units.filter(id => boardState.cards[id]?.ownerId === this.botPlayerId);
          const oppUnits = bf.units.filter(id => boardState.cards[id]?.ownerId === oppId);
          if (myUnits.length > 0 && oppUnits.length > 0) targetScore += 15;
        }
      }

      // Dangerous keyword bonus
      const allKeywords = [...c.keywords, ...c.gearKeywords];
      if (allKeywords.some(k => k.startsWith('ASSAULT'))) targetScore += 5;
      if (allKeywords.includes('TANK')) targetScore += 5;

      if (targetScore > bestScore) {
        bestScore = targetScore;
        bestTarget = cardId;
      }
    }

    return bestTarget;
  }

  /**
   * Select the best friendly unit at a battlefield for buffing.
   */
  private selectBestFriendlyTarget(boardState: BoardState, battlefieldId: string): string | null {
    const bf = boardState.battlefields.find(b => b.id === battlefieldId);
    if (!bf) return null;

    let bestTarget: string | null = null;
    let bestMight = -1;

    for (const unitId of bf.units) {
      const c = boardState.cards[unitId];
      if (!c || c.ownerId !== this.botPlayerId) continue;
      const d = this.cardDefs.get(c.definitionId);
      if (!d) continue;
      const might = getEffectiveMight(c, d, boardState, this.cardDefs);
      // Prefer the weakest friendly unit (buff has most relative impact)
      if (bestTarget === null || might < bestMight) {
        bestTarget = unitId;
        bestMight = might;
      }
    }

    return bestTarget;
  }
}

// ══════════════════════════════════════════════════════════════
// Execute Bot Action
// ══════════════════════════════════════════════════════════════

import type { BoardAction } from '@riftbound/shared';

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
      // Play the card to field (or directly to battlefield if specified)
      if (action.targetBattlefieldId) {
        dispatchBoardAction({
          type: 'MOVE_CARD', playerId: botPlayerId, cardInstanceId: action.cardId,
          toZone: { playerId: botPlayerId, zone: Zone.FIELD, battlefieldId: action.targetBattlefieldId },
        });
      } else {
        dispatchBoardAction({
          type: 'MOVE_CARD', playerId: botPlayerId, cardInstanceId: action.cardId,
          toZone: { playerId: botPlayerId, zone: Zone.FIELD },
        });
      }
      // Exhaust the played card
      dispatchBoardAction({ type: 'TAP_CARD', playerId: botPlayerId, cardInstanceId: action.cardId });
      // Apply innate keywords
      const card = boardState.cards[action.cardId];
      const def = card ? cardDefs.get(card.definitionId) : null;
      if (def && def.cardType === 'UNIT') {
        const keywords = parseInnateKeywords(def);
        for (const kw of keywords) {
          dispatchBoardAction({ type: 'ADD_KEYWORD', playerId: botPlayerId, cardInstanceId: action.cardId, keyword: kw });
        }
        // Accelerate: pay 1 energy (exhaust rune) + 1 power (recycle domain-matching rune)
        if (keywords.includes('ACCELERATE')) {
          const latestState = useGameStore.getState().boardState ?? boardState;
          const botPlayer = latestState.players?.find((p: any) => p.id === botPlayerId);
          const cardDomains = def?.domains ?? [];
          if (botPlayer) {
            const readyRunes = botPlayer.runePool.filter((id: string) => {
              const r = latestState.cards[id];
              return r && r.status === 'READY';
            });
            // Find domain-matching rune for power (recycle)
            const domainRune = readyRunes.find((id: string) => {
              const r = latestState.cards[id];
              if (!r) return false;
              const runeDef = cardDefs.get(r.definitionId);
              return runeDef?.domains?.some((d: any) => cardDomains.includes(d));
            });
            // Find another rune for energy (exhaust)
            const energyRune = readyRunes.find((id: string) => id !== domainRune);
            if (domainRune && energyRune) {
              dispatchBoardAction({ type: 'TAP_CARD', playerId: botPlayerId, cardInstanceId: energyRune });
              dispatchBoardAction({ type: 'RECYCLE_RUNE', playerId: botPlayerId, runeInstanceId: domainRune });
              dispatchBoardAction({ type: 'UNTAP_CARD', playerId: botPlayerId, cardInstanceId: action.cardId });
            }
            // If can't pay both, unit stays exhausted
          }
        }

        // ETB triggers — route through chain so human can react
        const etbEffects = parseUnitETBEffects(def);
        const validEtb = etbEffects.filter(e => e.type !== 'OTHER');
        if (validEtb.length > 0) {
          // Pick targets for targeted ETBs
          const targets: string[] = [];
          for (const effect of validEtb) {
            if (effect.targets > 0 && !effect.aoeScope) {
              const latestState2 = useGameStore.getState().boardState ?? boardState;
              const oppId = latestState2.players.find((p: any) => p.id !== botPlayerId)?.id ?? '';
              const oppPlayer = latestState2.players.find((p: any) => p.id === oppId);
              if (oppPlayer && (effect.type === 'DAMAGE' || effect.type === 'DEBUFF_MIGHT' || effect.type === 'KILL' || effect.type === 'STUN')) {
                const enemies = [...oppPlayer.field, ...oppPlayer.base].filter((id: string) => {
                  const c = latestState2.cards[id];
                  if (!c) return false;
                  if (effect.targetLocation === 'BATTLEFIELD') return !!c.battlefieldId;
                  if (effect.targetLocation === 'BASE') return !c.battlefieldId;
                  return true;
                });
                // Smart target selection: pick highest-might enemy at a contested bf
                if (enemies.length > 0) {
                  const sorted = [...enemies].sort((a, b) => {
                    const cardA = latestState2.cards[a];
                    const cardB = latestState2.cards[b];
                    const defA = cardA ? cardDefs.get(cardA.definitionId) : null;
                    const defB = cardB ? cardDefs.get(cardB.definitionId) : null;
                    const mightA = defA ? getEffectiveMight(cardA!, defA, latestState2, cardDefs) : 0;
                    const mightB = defB ? getEffectiveMight(cardB!, defB, latestState2, cardDefs) : 0;
                    // Prioritize battlefield units, then by might
                    const bfBonusA = cardA?.battlefieldId ? 100 : 0;
                    const bfBonusB = cardB?.battlefieldId ? 100 : 0;
                    return (mightB + bfBonusB) - (mightA + bfBonusA);
                  });
                  targets.push(sorted[0]!);
                }
              } else if (effect.type === 'BUFF_MIGHT') {
                const botPlayer2 = latestState2.players.find((p: any) => p.id === botPlayerId);
                if (botPlayer2) {
                  const friendlies = botPlayer2.field.filter((id: string) => latestState2.cards[id] && id !== action.cardId);
                  if (friendlies.length > 0) targets.push(friendlies[0]!);
                }
              }
            }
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
      // Move spell to graveyard (it shows in the chain visually)
      dispatchBoardAction({
        type: 'MOVE_CARD', playerId: botPlayerId, cardInstanceId: action.cardId,
        toZone: { playerId: botPlayerId, zone: Zone.GRAVEYARD },
      });

      // Add spell to chain via store signal — GameBoard picks this up,
      // adds it to chainCards, and gives priority to the human to react.
      const targets = action.targetCardId ? [action.targetCardId] : [];
      useGameStore.setState({
        botSpellPlayed: { cardId: action.cardId, targets, ownerId: botPlayerId },
      });

      // During a showdown, also notify board state (resets consecutive passes)
      const currentState = useGameStore.getState().boardState;
      if (currentState?.showdown && currentState.showdown.phase !== 'RESOLVING') {
        dispatchBoardAction({
          type: 'RESPOND_SHOWDOWN', playerId: botPlayerId, pass: false,
        });
      }
      // During a retreat, also notify board state (resets consecutive passes)
      if (currentState?.retreat && currentState.retreat.phase !== 'RESOLVING') {
        dispatchBoardAction({
          type: 'RESPOND_RETREAT', playerId: botPlayerId, pass: false,
        });
      }
      break;
    }
    case 'MOVE_TO_BATTLEFIELD': {
      dispatchBoardAction({
        type: 'MOVE_CARD', playerId: botPlayerId, cardInstanceId: action.cardId,
        toZone: { playerId: botPlayerId, zone: Zone.FIELD, battlefieldId: action.battlefieldId },
      });
      dispatchBoardAction({ type: 'TAP_CARD', playerId: botPlayerId, cardInstanceId: action.cardId });
      // No auto-showdown — bot now decides when to fight via scored actions
      break;
    }
    case 'DECLARE_SHOWDOWN': {
      dispatchBoardAction({
        type: 'DECLARE_SHOWDOWN', playerId: botPlayerId, battlefieldId: action.battlefieldId,
      });
      break;
    }
    case 'DECLARE_RETREAT': {
      dispatchBoardAction({
        type: 'DECLARE_RETREAT', playerId: botPlayerId, cardInstanceId: action.cardId,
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
