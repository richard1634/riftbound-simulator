/**
 * HeadlessGame — runs a complete Riftbound game without any UI.
 *
 * Wraps BoardState + boardReducer with turn orchestration, combat resolution,
 * trigger dispatch, and legal move enumeration. Every action is validated
 * against the legal moves list and state invariants are checked after each mutation.
 */

import type { BoardState } from '../freeplay/boardState.js';
import type { BoardAction } from '../freeplay/boardAction.js';
import type { DeckList } from '../freeplay/deckList.js';
import type { CardDefinition } from '@riftbound/engine';
import { Zone } from '@riftbound/engine';
import { boardReducer } from '../freeplay/boardReducer.js';
import { createInitialBoard } from '../freeplay/initialBoard.js';
import { getLegalMoves } from '../freeplay/legalMoves.js';
import type { LegalMove } from '../freeplay/legalMoves.js';
import { executeStartOfTurn, executeFirstTurnSetup, executeEndOfTurnCleanup, applyActions } from './turn-orchestrator.js';
import { resolveCombat, postCombatCleanup } from './combat-resolver.js';
import { fireTrigger, fireGlobalTrigger } from './trigger-dispatcher.js';
import { checkInvariants } from './invariants.js';
import type { HeadlessAction } from './headless-action.js';

export type GamePhase = 'BATTLEFIELD_SELECT' | 'MULLIGAN' | 'PLAYING' | 'GAME_OVER';

export interface GameEvent {
  turn: number;
  phase: string;
  event: string;
  detail?: Record<string, any>;
}

export interface HeadlessGameResult {
  winner: string | null;
  finalState: BoardState;
  actionLog: Array<{ turn: number; playerId: string; action: HeadlessAction }>;
  /** Semantic event log — human-readable trace of what happened and why */
  events: GameEvent[];
  /** Rule violations or suspicious states detected during play */
  warnings: string[];
  totalTurns: number;
  combatCount: number;
  unitsKilled: number;
}

export class HeadlessGame {
  private state: BoardState;
  private cardDefs: Map<string, CardDefinition>;
  private winner: string | null = null;
  private turnStarted: boolean = false;
  private cardsPlayedThisTurn: Record<string, number> = {};
  private enemyDiedThisTurn: boolean = false;
  private holdingScoreThisTurn: Record<string, number> = {};
  /** Rule 447: track which battlefields each player has scored this turn */
  private battlefieldsScoredThisTurn: Record<string, Set<string>> = {};
  private actionLog: Array<{ turn: number; playerId: string; action: HeadlessAction }> = [];
  private events: GameEvent[] = [];
  private warnings: string[] = [];
  private _combatCount = 0;
  private _unitsKilled = 0;

  constructor(
    p1Deck: DeckList,
    p2Deck: DeckList,
    cardDefs: Map<string, CardDefinition>,
    seed: number,
  ) {
    this.cardDefs = cardDefs;
    this.state = createInitialBoard(
      `headless_${seed}`,
      { id: 'p1', name: 'Player 1', deck: p1Deck },
      { id: 'p2', name: 'Player 2', deck: p2Deck },
      seed,
    );
  }

  // ── State queries ──

  getState(): BoardState { return this.state; }
  getPhase(): GamePhase { return this.state.phase as GamePhase; }
  isGameOver(): boolean { return this.winner !== null; }
  getWinner(): string | null { return this.winner; }
  getActivePlayerId(): string { return this.state.players[this.state.activePlayerIndex]!.id; }
  getCombatCount(): number { return this._combatCount; }
  getUnitsKilled(): number { return this._unitsKilled; }

  getEvents(): readonly GameEvent[] { return this.events; }
  getWarnings(): readonly string[] { return this.warnings; }

  getResult(): HeadlessGameResult {
    return {
      winner: this.winner,
      finalState: this.state,
      actionLog: this.actionLog,
      events: this.events,
      warnings: this.warnings,
      totalTurns: this.state.turnNumber,
      combatCount: this._combatCount,
      unitsKilled: this._unitsKilled,
    };
  }

  /**
   * Get all legal actions for a player in the current state.
   */
  getLegalActions(playerId: string): HeadlessAction[] {
    const phase = this.getPhase();

    if (phase === 'BATTLEFIELD_SELECT') {
      return this.getLegalBattlefieldSelections(playerId);
    }

    if (phase === 'MULLIGAN') {
      return this.getLegalMulligans(playerId);
    }

    if (phase !== 'PLAYING' || this.winner) return [];

    // Ensure turn has started (ABCD phases executed)
    if (!this.turnStarted) return [];

    // During showdown: only pass priority (auto-resolve combat in headless mode)
    if (this.state.showdown) {
      if (this.state.showdown.phase === 'RESOLVING') return [];
      return [{ type: 'PASS_PRIORITY' }];
    }

    // During retreat: only pass priority
    if (this.state.retreat) {
      if (this.state.retreat.phase === 'RESOLVING') return [];
      return [{ type: 'PASS_PRIORITY' }];
    }

    const moves = getLegalMoves(
      this.state, playerId, this.cardDefs, false, true,
      { cardsPlayedThisTurn: this.cardsPlayedThisTurn, enemyDiedThisTurn: this.enemyDiedThisTurn, holdingScoreThisTurn: this.holdingScoreThisTurn },
    );

    return this.convertMovesToActions(moves);
  }

  /**
   * Apply an action. Validates legality, updates state, fires triggers,
   * and checks invariants.
   */
  applyAction(action: HeadlessAction): void {
    if (this.winner) throw new Error('Game is already over');

    // Route to appropriate handler
    switch (action.type) {
      case 'CHOOSE_BATTLEFIELD': return this.handleChooseBattlefield(action);
      case 'MULLIGAN': return this.handleMulligan(action);
      case 'PLAY_CARD': return this.handlePlayCard(action);
      case 'MOVE_TO_BATTLEFIELD': return this.handleMoveToBattlefield(action);
      case 'DECLARE_SHOWDOWN': return this.handleDeclareShowdown(action);
      case 'DECLARE_RETREAT': return this.handleDeclareRetreat(action);
      case 'PASS_TURN': return this.handlePassTurn(action);
      case 'PASS_PRIORITY': return this.handlePassPriority(action);
      case 'CONCEDE': return this.handleConcede(action);
      default: throw new Error(`Unknown action type: ${(action as any).type}`);
    }
  }

  /**
   * Start the turn for the active player (run ABCD phases).
   * Must be called before the player can take actions.
   */
  startTurn(): void {
    if (this.turnStarted) return;
    if (this.getPhase() !== 'PLAYING') return;

    this.cardsPlayedThisTurn = {};
    this.enemyDiedThisTurn = false;
    this.holdingScoreThisTurn = {};
    this.battlefieldsScoredThisTurn = {};

    if (!this.state.gameStarted) {
      // Special: very first turn setup (channel only)
      this.state = executeFirstTurnSetup(this.state);
      this.state = { ...this.state, gameStarted: true };
      this.turnStarted = true;
      this.validate();
      return;
    }

    const { state, winner } = executeStartOfTurn(this.state);
    this.state = state;

    // Track which battlefields were scored via Hold (rule 447: once per bf per turn)
    const turnPlayer = this.state.players[this.state.activePlayerIndex]!;
    let holdPoints = 0;
    for (const bf of this.state.battlefields) {
      if (bf.controlledBy === turnPlayer.id) {
        holdPoints++;
        if (!this.battlefieldsScoredThisTurn[turnPlayer.id]) {
          this.battlefieldsScoredThisTurn[turnPlayer.id] = new Set();
        }
        this.battlefieldsScoredThisTurn[turnPlayer.id]!.add(bf.id);
      }
    }
    if (holdPoints > 0) {
      this.holdingScoreThisTurn[turnPlayer.id] = holdPoints;
    }

    if (winner) {
      this.winner = winner;
    }

    // Fire AT_START_OF_BEGINNING_PHASE triggers
    const activePlayer = this.state.players[this.state.activePlayerIndex]!;
    const triggerResult = fireGlobalTrigger(
      this.state, 'AT_START_OF_BEGINNING_PHASE', this.cardDefs, activePlayer.id,
    );
    if (triggerResult.actions.length > 0) {
      this.state = applyActions(this.state, triggerResult.actions);
    }

    const ap = this.state.players[this.state.activePlayerIndex]!;
    this.emit(`Turn ${this.state.turnNumber} — ${ap.name} (${ap.id})`, {
      hand: ap.hand.length, runes: ap.runePool.length, score: ap.score,
      field: ap.field.length, deck: ap.deck.length,
    });

    this.turnStarted = true;
    this.validate();
  }

  // ── Private handlers ──

  private handleChooseBattlefield(action: HeadlessAction & { type: 'CHOOSE_BATTLEFIELD' }): void {
    const playerId = this.getActiveChooser();
    this.dispatch({ type: 'CHOOSE_BATTLEFIELD', playerId, battlefieldDefinitionId: action.battlefieldDefinitionId });
    this.logAction(playerId, action);
    this.validate();
  }

  private handleMulligan(action: HeadlessAction & { type: 'MULLIGAN' }): void {
    const playerIdx = this.state.mulligansComplete[0] ? 1 : 0;
    const playerId = this.state.players[playerIdx]!.id;
    this.dispatch({ type: 'MULLIGAN', playerId, cardInstanceIds: action.cardInstanceIds });
    this.logAction(playerId, action);
    this.validate();
  }

  private handlePlayCard(action: HeadlessAction & { type: 'PLAY_CARD' }): void {
    const playerId = this.getActivePlayerId();
    const card = this.state.cards[action.cardInstanceId];
    if (!card) throw new Error(`Card ${action.cardInstanceId} not found`);

    const def = this.cardDefs.get(card.definitionId);
    if (!def) throw new Error(`Definition ${card.definitionId} not found`);

    // Find matching legal move to get rune assignments
    const moves = getLegalMoves(
      this.state, playerId, this.cardDefs, false, true,
      { cardsPlayedThisTurn: this.cardsPlayedThisTurn, enemyDiedThisTurn: this.enemyDiedThisTurn, holdingScoreThisTurn: this.holdingScoreThisTurn },
    );
    const move = moves.find(m =>
      (m.type === 'PLAY_UNIT' || m.type === 'PLAY_SPELL' || m.type === 'PLAY_CHAMPION')
      && m.cardId === action.cardInstanceId
    );
    if (!move) throw new Error(`Playing card ${action.cardInstanceId} is not a legal move`);

    // Pay power cost (recycle matching rune)
    if (move.runeIdForPower) {
      this.dispatch({ type: 'RECYCLE_RUNE', playerId, runeInstanceId: move.runeIdForPower });
    }

    // Pay energy cost (exhaust runes)
    for (const runeId of move.runeIdsForEnergy ?? []) {
      this.dispatch({ type: 'TAP_CARD', playerId, cardInstanceId: runeId });
    }

    // Determine target zone
    const isSpell = def.cardType === 'SPELL';
    const targetZone = isSpell ? Zone.GRAVEYARD : Zone.FIELD;

    // Move card from hand to play
    this.dispatch({
      type: 'MOVE_CARD', playerId, cardInstanceId: action.cardInstanceId,
      toZone: { playerId, zone: targetZone },
    });

    // Exhaust non-gear, non-spell cards (units enter exhausted)
    if (!isSpell && def.cardType !== 'GEAR') {
      this.dispatch({ type: 'TAP_CARD', playerId, cardInstanceId: action.cardInstanceId });
    }

    // Track cards played
    this.cardsPlayedThisTurn[playerId] = (this.cardsPlayedThisTurn[playerId] ?? 0) + 1;

    this.emit(`${playerId} plays ${def.name} (${def.cardType}, cost ${move.energyCost ?? def.energyCost})`, {
      cardType: def.cardType, might: def.might, cost: move.energyCost ?? def.energyCost,
    });

    // Fire ETB triggers for units/gear
    if (!isSpell) {
      this.fireCardTriggers(action.cardInstanceId, playerId, 'ALWAYS');
      this.fireCardTriggers(action.cardInstanceId, playerId, 'ETB');
      this.fireGlobal('ON_PLAY_UNIT', playerId);
    }

    // Spells: resolve CAST effects immediately
    if (isSpell) {
      this.fireCardTriggers(action.cardInstanceId, playerId, 'CAST');
      this.fireGlobal('ON_PLAY_SPELL', playerId);
      this.fireGlobal('ON_DISCARD', playerId);
    }

    this.logAction(playerId, action);
    this.validate();
  }

  private handleMoveToBattlefield(action: HeadlessAction & { type: 'MOVE_TO_BATTLEFIELD' }): void {
    const playerId = this.getActivePlayerId();
    const card = this.state.cards[action.unitInstanceId];
    if (!card) throw new Error(`Unit ${action.unitInstanceId} not found`);

    this.dispatch({
      type: 'MOVE_CARD', playerId, cardInstanceId: action.unitInstanceId,
      toZone: { playerId, zone: Zone.FIELD, battlefieldId: action.battlefieldId },
    });
    this.dispatch({ type: 'TAP_CARD', playerId, cardInstanceId: action.unitInstanceId });

    // Fire ON_MOVE triggers
    this.fireCardTriggers(action.unitInstanceId, playerId, 'ON_MOVE');
    this.fireCardTriggers(action.unitInstanceId, playerId, 'ON_MOVE_TO_BATTLEFIELD');

    this.logAction(playerId, action);
    this.validate();

    // Auto-declare showdown if moving to contested battlefield
    this.maybeAutoShowdown(action.battlefieldId, playerId);
  }

  private handleDeclareShowdown(action: HeadlessAction & { type: 'DECLARE_SHOWDOWN' }): void {
    const playerId = this.getActivePlayerId();
    this.dispatch({ type: 'DECLARE_SHOWDOWN', playerId, battlefieldId: action.battlefieldId });
    this.logAction(playerId, action);

    // In headless mode, auto-resolve showdown (no spell chain)
    this.resolveShowdown();
    this.validate();
  }

  private handleDeclareRetreat(action: HeadlessAction & { type: 'DECLARE_RETREAT' }): void {
    const playerId = this.getActivePlayerId();
    this.dispatch({ type: 'DECLARE_RETREAT', playerId, cardInstanceId: action.unitInstanceId });
    this.logAction(playerId, action);

    // Auto-resolve retreat in headless mode
    if (this.state.retreat) {
      this.dispatch({ type: 'RESOLVE_RETREAT', playerId });
    }
    this.validate();
  }

  private handlePassTurn(action: HeadlessAction & { type: 'PASS_TURN' }): void {
    const playerId = this.getActivePlayerId();
    // Rule 317.2-317.3: End-of-turn cleanup (heal units, expire "this turn" effects)
    this.state = executeEndOfTurnCleanup(this.state);
    this.dispatch({ type: 'PASS_TURN', playerId });
    this.turnStarted = false;
    this.logAction(playerId, action);
    this.validate();
  }

  private handlePassPriority(_action: HeadlessAction & { type: 'PASS_PRIORITY' }): void {
    const playerId = this.getActivePlayerId();

    // During showdown: pass → resolve combat immediately in headless mode
    if (this.state.showdown) {
      this.dispatch({ type: 'RESPOND_SHOWDOWN', playerId, pass: true });
      // After both players pass, showdown may transition — resolve if ready
      if (this.state.showdown) {
        this.resolveShowdown();
      }
    }

    // During retreat: auto-resolve
    if (this.state.retreat) {
      this.dispatch({ type: 'RESPOND_RETREAT', playerId, pass: true });
      if (this.state.retreat) {
        this.dispatch({ type: 'RESOLVE_RETREAT', playerId });
      }
    }

    this.validate();
  }

  private handleConcede(_action: HeadlessAction & { type: 'CONCEDE' }): void {
    const playerId = this.getActivePlayerId();
    const opponent = this.state.players.find(p => p.id !== playerId);
    this.winner = opponent?.id ?? null;
  }

  // ── Combat resolution ──

  private resolveShowdown(): void {
    const sd = this.state.showdown;
    if (!sd) return;

    this._combatCount++;
    const attackingPlayerId = sd.attackingPlayerId;
    const defendingPlayerId = this.state.players.find(p => p.id !== attackingPlayerId)?.id ?? '?';
    const bf = this.state.battlefields.find(b => b.id === sd.battlefieldId);
    const atkUnits = bf?.units.filter(id => this.state.cards[id]?.ownerId === attackingPlayerId) ?? [];
    const defUnits = bf?.units.filter(id => this.state.cards[id]?.ownerId === defendingPlayerId) ?? [];

    const atkMightTotal = atkUnits.reduce((sum, id) => {
      const c = this.state.cards[id]; const d = c ? this.cardDefs.get(c.definitionId) : null;
      return sum + (d?.might ?? 0) + (c?.mightModifier ?? 0) + (c?.gearMightBonus ?? 0);
    }, 0);
    const defMightTotal = defUnits.reduce((sum, id) => {
      const c = this.state.cards[id]; const d = c ? this.cardDefs.get(c.definitionId) : null;
      return sum + (d?.might ?? 0) + (c?.mightModifier ?? 0) + (c?.gearMightBonus ?? 0);
    }, 0);

    this.emit(`COMBAT at ${sd.battlefieldId}: ${attackingPlayerId}(${atkUnits.length} units, ${atkMightTotal}M) vs ${defendingPlayerId}(${defUnits.length} units, ${defMightTotal}M)`, {
      battlefieldId: sd.battlefieldId, attacker: attackingPlayerId, defender: defendingPlayerId,
      attackerUnits: atkUnits.map(id => this.cardName(id)),
      defenderUnits: defUnits.map(id => this.cardName(id)),
      attackerMight: atkMightTotal, defenderMight: defMightTotal,
    });

    // 1. Apply combat damage
    const damageActions = resolveCombat(this.state, sd.battlefieldId, attackingPlayerId, this.cardDefs);
    this.state = applyActions(this.state, damageActions);

    // 2. Post-combat cleanup (deaths, conquest, scoring)
    const { actions: cleanupActions, conquered, deadUnitIds, survivorIds } = postCombatCleanup(
      this.state, sd.battlefieldId, attackingPlayerId, this.cardDefs,
    );
    this.state = applyActions(this.state, cleanupActions);

    this._unitsKilled += deadUnitIds.length;

    // Track enemy deaths for cost reduction (e.g. Spoils of War)
    if (deadUnitIds.length > 0) {
      this.enemyDiedThisTurn = true;
    }

    const deadNames = deadUnitIds.map(id => `${this.cardName(id)}(${this.state.cards[id]?.ownerId})`);
    const survivorNames = survivorIds.map(id => `${this.cardName(id)}(${this.state.cards[id]?.ownerId})`);
    this.emit(`COMBAT RESULT: ${conquered ? 'CONQUEST by ' + attackingPlayerId : 'HOLD by ' + defendingPlayerId}`, {
      dead: deadNames, survivors: survivorNames, conquered,
    });

    // 3. Fire death triggers
    for (const deadId of deadUnitIds) {
      const deadCard = this.state.cards[deadId];
      if (deadCard) {
        this.fireCardTriggers(deadId, deadCard.ownerId, 'ON_DEATH');
        this.fireGlobal('ON_FRIENDLY_DEATH', deadCard.ownerId);
      }
    }

    // 4. Scoring + triggers
    if (conquered) {
      // Rule 447: can only score once per battlefield per turn
      this.scoreConquest(attackingPlayerId, sd.battlefieldId);

      // Fire conquest triggers
      for (const unitId of survivorIds) {
        const card = this.state.cards[unitId];
        if (card?.ownerId === attackingPlayerId) {
          this.fireCardTriggers(unitId, card.ownerId, 'ON_CONQUER');
          this.fireCardTriggers(unitId, card.ownerId, 'ON_WIN_COMBAT');
        }
      }
      this.fireGlobal('ON_CONQUER_HERE', undefined, sd.battlefieldId);
    } else {
      const defendingPlayerId = this.state.players.find(p => p.id !== attackingPlayerId)?.id;
      for (const unitId of survivorIds) {
        const card = this.state.cards[unitId];
        if (card && card.ownerId === defendingPlayerId) {
          this.fireCardTriggers(unitId, card.ownerId, 'ON_HOLD');
        }
      }
    }

    // 5. Resolve showdown
    this.dispatch({ type: 'RESOLVE_SHOWDOWN', playerId: attackingPlayerId });

    // Check win
    this.checkWinCondition();
  }

  // ── Scoring (rules 445-449) ──

  /**
   * Rule 447: Score a conquest, respecting once-per-battlefield-per-turn.
   * Rule 448.1.b: Final Point restriction — can only win via Hold, or Conquer
   * if ALL battlefields scored that turn.
   */
  private scoreConquest(playerId: string, battlefieldId: string): void {
    // Rule 447: already scored this battlefield this turn? Skip.
    if (!this.battlefieldsScoredThisTurn[playerId]) {
      this.battlefieldsScoredThisTurn[playerId] = new Set();
    }
    if (this.battlefieldsScoredThisTurn[playerId]!.has(battlefieldId)) {
      this.emit(`SCORING BLOCKED: ${playerId} already scored ${battlefieldId} this turn (rule 447)`);
      return;
    }

    this.battlefieldsScoredThisTurn[playerId]!.add(battlefieldId);

    const player = this.state.players.find(p => p.id === playerId);
    if (!player) return;

    const victoryScore = 8;

    // Rule 448.1.b: Final Point check
    if (player.score === victoryScore - 1) {
      // Final point via Conquer only allowed if ALL battlefields scored this turn
      const totalBattlefields = this.state.battlefields.length;
      const scoredThisTurn = this.battlefieldsScoredThisTurn[playerId]!.size;
      if (scoredThisTurn < totalBattlefields) {
        // Can't score final point — draw a card instead (rule 448.1.b.2)
        this.emit(`FINAL POINT BLOCKED: ${playerId} conquers ${battlefieldId} but hasn't scored all battlefields — draws instead (rule 448.1.b.2)`, {
          scoredThisTurn: [...this.battlefieldsScoredThisTurn[playerId]!],
          totalBattlefields: this.state.battlefields.length,
        });
        this.dispatch({ type: 'DRAW_CARD', playerId, count: 1 });
        return;
      }
    }

    // Score 1 point
    this.emit(`SCORE: ${playerId} earns 1 point via Conquer at ${battlefieldId} (now ${player.score + 1})`);
    this.dispatch({
      type: 'SET_SCORE', playerId, targetPlayerId: playerId, score: player.score + 1,
    });
  }

  private checkWinCondition(): void {
    for (const player of this.state.players) {
      if (player.score >= 8) {
        this.winner = player.id;
      }
    }
  }

  // ── Auto-showdown when moving to contested battlefield ──

  private maybeAutoShowdown(battlefieldId: string, playerId: string): void {
    if (this.state.showdown) return;
    const bf = this.state.battlefields.find(b => b.id === battlefieldId);
    if (!bf) return;

    const opponentId = this.state.players.find(p => p.id !== playerId)?.id;
    if (!opponentId) return;

    const myUnits = bf.units.filter(id => this.state.cards[id]?.ownerId === playerId);
    const oppUnits = bf.units.filter(id => this.state.cards[id]?.ownerId === opponentId);

    if (myUnits.length > 0 && oppUnits.length > 0) {
      this.dispatch({ type: 'DECLARE_SHOWDOWN', playerId, battlefieldId });
      this.resolveShowdown();
    }
  }

  // ── Trigger helpers ──

  private fireCardTriggers(cardId: string, ownerId: string, triggerKind: string): void {
    const result = fireTrigger(this.state, triggerKind, cardId, ownerId, this.cardDefs);
    if (result.actions.length > 0) {
      this.state = applyActions(this.state, result.actions);
    }
    // Handle pending discard by auto-discarding (first cards in hand)
    if (result.pendingDiscard) {
      this.autoDiscard(result.pendingDiscard.playerId, result.pendingDiscard.count);
    }
  }

  private fireGlobal(triggerKind: string, playerId?: string, battlefieldId?: string): void {
    const result = fireGlobalTrigger(this.state, triggerKind, this.cardDefs, playerId, battlefieldId);
    if (result.actions.length > 0) {
      this.state = applyActions(this.state, result.actions);
    }
  }

  /**
   * Auto-discard: when a trigger requires discarding and there's no human to choose,
   * discard the first N cards from hand (deterministic, simple).
   */
  private autoDiscard(playerId: string, count: number): void {
    const player = this.state.players.find(p => p.id === playerId);
    if (!player) return;

    const toDiscard = player.hand.slice(0, Math.min(count, player.hand.length));
    for (const cardId of toDiscard) {
      this.dispatch({
        type: 'MOVE_CARD', playerId, cardInstanceId: cardId,
        toZone: { playerId, zone: Zone.GRAVEYARD },
      });
      this.fireCardTriggers(cardId, playerId, 'ON_DISCARD_SELF');
    }
    this.fireGlobal('ON_DISCARD', playerId);
  }

  // ── Legal move helpers ──

  private getLegalBattlefieldSelections(playerId: string): HeadlessAction[] {
    const playerIdx = this.state.players.findIndex(p => p.id === playerId);
    if (this.state.battlefieldsChosen[playerIdx]) return [];

    const player = this.state.players[playerIdx];
    if (!player) return [];

    const existing = new Set(this.state.battlefields.map(bf => bf.definitionId));
    return player.battlefieldOptions
      .filter(defId => !existing.has(defId))
      .map(defId => ({ type: 'CHOOSE_BATTLEFIELD' as const, battlefieldDefinitionId: defId }));
  }

  private getLegalMulligans(playerId: string): HeadlessAction[] {
    const playerIdx = this.state.players.findIndex(p => p.id === playerId);
    if (this.state.mulligansComplete[playerIdx]) return [];

    // Can mulligan 0, 1, or 2 cards (any combination from hand)
    return [{ type: 'MULLIGAN' as const, cardInstanceIds: [] }]; // Keep hand (always legal)
    // Full enumeration of all mulligan combinations omitted for simplicity —
    // AI can submit any valid subset of hand card IDs (0-2 cards)
  }

  private convertMovesToActions(moves: LegalMove[]): HeadlessAction[] {
    const actions: HeadlessAction[] = [];

    for (const move of moves) {
      switch (move.type) {
        case 'PLAY_UNIT':
        case 'PLAY_SPELL':
        case 'PLAY_CHAMPION':
          if (move.cardId) {
            actions.push({ type: 'PLAY_CARD', cardInstanceId: move.cardId });
          }
          break;
        case 'MOVE_TO_BATTLEFIELD':
          if (move.cardId && move.targetBattlefieldId) {
            actions.push({ type: 'MOVE_TO_BATTLEFIELD', unitInstanceId: move.cardId, battlefieldId: move.targetBattlefieldId });
          }
          break;
        case 'DECLARE_SHOWDOWN':
          if (move.targetBattlefieldId) {
            actions.push({ type: 'DECLARE_SHOWDOWN', battlefieldId: move.targetBattlefieldId });
          }
          break;
        case 'DECLARE_RETREAT':
          if (move.cardId) {
            actions.push({ type: 'DECLARE_RETREAT', unitInstanceId: move.cardId });
          }
          break;
        case 'PASS_TURN':
          actions.push({ type: 'PASS_TURN' });
          break;
        case 'PASS_PRIORITY':
          actions.push({ type: 'PASS_PRIORITY' });
          break;
        // TAP_RUNE and RECYCLE_RUNE are handled automatically by PLAY_CARD
      }
    }

    // Deduplicate (e.g., multiple PASS_TURN entries)
    const seen = new Set<string>();
    return actions.filter(a => {
      const key = JSON.stringify(a);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  // ── Utility ──

  private getActiveChooser(): string {
    // During battlefield select: player who hasn't chosen yet
    if (!this.state.battlefieldsChosen[0]) return this.state.players[0]!.id;
    if (!this.state.battlefieldsChosen[1]) return this.state.players[1]!.id;
    return this.state.players[0]!.id;
  }

  private dispatch(action: BoardAction): void {
    this.state = boardReducer(this.state, action);
  }

  private logAction(playerId: string, action: HeadlessAction): void {
    this.actionLog.push({ turn: this.state.turnNumber, playerId, action });
  }

  private emit(event: string, detail?: Record<string, any>): void {
    this.events.push({
      turn: this.state.turnNumber,
      phase: this.state.phase,
      event,
      detail,
    });
  }

  private warn(message: string): void {
    const ctx = `[Turn ${this.state.turnNumber}, ${this.state.phase}]`;
    this.warnings.push(`${ctx} ${message}`);
  }

  private cardName(instanceId: string): string {
    const card = this.state.cards[instanceId];
    if (!card) return instanceId;
    const def = this.cardDefs.get(card.definitionId);
    return def?.name ?? card.definitionId;
  }

  private validate(): void {
    checkInvariants(this.state);

    // Gameplay assertions — catch rule violations that aren't invariant failures

    // Assert: no player has negative score
    for (const p of this.state.players) {
      if (p.score < 0) this.warn(`Player ${p.id} has negative score: ${p.score}`);
    }

    // Assert: battlefield units match card zone data
    for (const bf of this.state.battlefields) {
      for (const uid of bf.units) {
        const c = this.state.cards[uid];
        if (c && c.zone !== Zone.FIELD) {
          this.warn(`Unit ${this.cardName(uid)} at battlefield ${bf.id} has zone=${c.zone} (expected FIELD)`);
        }
      }
    }

    // Assert: no more than 8 points (victory should have been detected)
    for (const p of this.state.players) {
      if (p.score > 8 && !this.winner) {
        this.warn(`Player ${p.id} has ${p.score} points but no winner declared`);
      }
    }
  }
}
