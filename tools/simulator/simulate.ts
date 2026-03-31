/**
 * Riftbound Headless Game Simulator
 *
 * Replicates GameBoard.tsx's game logic using pure functions.
 * All game state mutations go through boardReducer.
 */

import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

import { Zone, CardStatus } from '@riftbound/engine';
import type { CardDefinition, StructuredAbility, ResolverBoardState, ResolverAction } from '@riftbound/engine';
import { resolveAbility, findAbilitiesForTrigger, createEffectContext } from '@riftbound/engine';
import type { Domain } from '@riftbound/engine';

import type {
  BoardState,
  FreePlayCardInstance,
  BoardAction,
  DeckList,
} from '@riftbound/shared';
import { boardReducer, createInitialBoard, registerTokenDefinitions } from '@riftbound/shared';

// ════════════════════════════════════════════════════════════════════
// Card loading
// ════════════════════════════════════════════════════════════════════

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const cardsPath = resolve(__dirname, '../../packages/cards/src/data/cards.json');
const cardsData: CardDefinition[] = JSON.parse(readFileSync(cardsPath, 'utf-8'));

/** Build the master card definitions map from cards.json + token definitions. */
export function loadCardDefs(): Map<string, CardDefinition> {
  const defs = new Map<string, CardDefinition>();
  for (const card of cardsData) {
    defs.set(card.id, card);
  }
  registerTokenDefinitions(defs);
  return defs;
}

// ════════════════════════════════════════════════════════════════════
// GameState
// ════════════════════════════════════════════════════════════════════

export interface GameState {
  board: BoardState;
  cardDefs: Map<string, CardDefinition>;
  log: string[];
}

// ════════════════════════════════════════════════════════════════════
// Effect Bridge (inlined from apps/client/src/data/effectBridge.ts)
// ════════════════════════════════════════════════════════════════════

function toResolverState(boardState: BoardState): ResolverBoardState {
  return {
    players: boardState.players.map(p => ({
      id: p.id,
      name: p.name,
      score: p.score,
      hand: [...p.hand],
      deck: [...p.deck],
      field: [...p.field],
      base: [...p.base],
      graveyard: [...p.graveyard],
      runePool: [...p.runePool],
      runeDeck: [...p.runeDeck],
    })) as [any, any],
    cards: boardState.cards as any,
    battlefields: boardState.battlefields as any,
    showdown: boardState.showdown ? { battlefieldId: boardState.showdown.battlefieldId } : null,
  };
}

function toBoardAction(action: ResolverAction): BoardAction {
  return action as unknown as BoardAction;
}

export interface ResolveEffectResult {
  actions: BoardAction[];
  log: string[];
  needsTargets: boolean;
  validTargetIds: string[];
  remainingTargets: number;
  resolvedAbilities: StructuredAbility[];
  pendingDiscard: { playerId: string; count: number } | null;
  pendingPredict: { playerId: string; peekCount: number } | null;
  pendingVision: { playerId: string; peekCount: number } | null;
  pendingCostModifier: { playerId: string; amount: number; appliesTo: string; temporary: boolean } | null;
}

function emptyResolveResult(): ResolveEffectResult {
  return {
    actions: [],
    log: [],
    needsTargets: false,
    validTargetIds: [],
    remainingTargets: 0,
    resolvedAbilities: [],
    pendingDiscard: null,
    pendingPredict: null,
    pendingVision: null,
    pendingCostModifier: null,
  };
}

export function resolveCardEffects(opts: {
  boardState: BoardState;
  cardDefs: Map<string, CardDefinition>;
  sourceCardId: string;
  sourceOwnerId: string;
  battlefieldId?: string | null;
  selectedTargets?: string[];
  triggerKind: string;
}): ResolveEffectResult {
  const { boardState, cardDefs, sourceCardId, sourceOwnerId, triggerKind } = opts;

  const card = boardState.cards[sourceCardId];
  if (!card) return emptyResolveResult();

  const def = cardDefs.get(card.definitionId);
  if (!def?.structuredAbilities?.length) return emptyResolveResult();

  const abilities = findAbilitiesForTrigger(def.structuredAbilities, triggerKind);
  if (abilities.length === 0) return emptyResolveResult();

  const resolverState = toResolverState(boardState);
  const allActions: BoardAction[] = [];
  const allLog: string[] = [];
  let needsTargets = false;
  let validTargetIds: string[] = [];
  let remainingTargets = 0;
  let pendingDiscard: ResolveEffectResult['pendingDiscard'] = null;
  let pendingPredict: ResolveEffectResult['pendingPredict'] = null;
  let pendingVision: ResolveEffectResult['pendingVision'] = null;
  let pendingCostModifier: ResolveEffectResult['pendingCostModifier'] = null;

  for (const ability of abilities) {
    const ctx = createEffectContext(
      resolverState,
      cardDefs,
      sourceCardId,
      sourceOwnerId,
      {
        battlefieldId: opts.battlefieldId ?? card.battlefieldId ?? null,
        selectedTargets: opts.selectedTargets ?? [],
      },
    );

    const result = resolveAbility(ability, ctx);

    for (const action of result.actions) {
      allActions.push(toBoardAction(action));
    }

    for (const entry of result.log) {
      if (entry.startsWith('DISCARD:')) {
        const parts = entry.split(':');
        pendingDiscard = { playerId: parts[1]!, count: parseInt(parts[2]!, 10) };
        allLog.push(`Discard ${parts[2]} card(s)`);
      } else if (entry.startsWith('PREDICT:')) {
        const parts = entry.split(':');
        pendingPredict = { playerId: parts[1]!, peekCount: parseInt(parts[2]!, 10) };
        allLog.push('Predict -- pick 1 from top 3');
      } else if (entry.startsWith('LOOK_TOP:')) {
        const parts = entry.split(':');
        pendingPredict = { playerId: parts[1]!, peekCount: parseInt(parts[2]!, 10) };
        allLog.push(`Look at top ${parts[2]} -- pick 1, recycle rest`);
      } else if (entry.startsWith('VISION:')) {
        const parts = entry.split(':');
        pendingVision = { playerId: parts[1]!, peekCount: parseInt(parts[2]!, 10) };
        allLog.push('Vision -- peek at top card');
      } else if (entry.startsWith('COST_MODIFIER:')) {
        const parts = entry.split(':');
        pendingCostModifier = {
          playerId: parts[1]!,
          amount: parseInt(parts[2]!, 10),
          appliesTo: parts[3]!,
          temporary: parts[4] === 'temp',
        };
        const dir = parseInt(parts[2]!, 10) < 0 ? 'less' : 'more';
        allLog.push(`Cost modifier: ${Math.abs(parseInt(parts[2]!, 10))} ${dir} for ${parts[3]!.replace(/_/g, ' ').toLowerCase()}`);
      } else {
        allLog.push(entry);
      }
    }

    if (result.pendingTargets) {
      needsTargets = true;
      validTargetIds = [...result.pendingTargets.validTargetIds];
      remainingTargets = result.pendingTargets.remainingCount;
    }
  }

  return {
    actions: allActions,
    log: allLog,
    needsTargets,
    validTargetIds,
    remainingTargets,
    resolvedAbilities: [...abilities],
    pendingDiscard,
    pendingPredict,
    pendingVision,
    pendingCostModifier,
  };
}

export function hasStructuredAbilities(
  cardDefs: Map<string, CardDefinition>,
  definitionId: string,
  triggerKind: string,
): boolean {
  const def = cardDefs.get(definitionId);
  if (!def?.structuredAbilities?.length) return false;
  return findAbilitiesForTrigger(def.structuredAbilities, triggerKind).length > 0;
}

// ════════════════════════════════════════════════════════════════════
// Combat helpers (inlined from apps/client/src/data/legalMoves.ts
// and apps/client/src/data/combat.ts — pure functions, no React)
// ════════════════════════════════════════════════════════════════════

/** Get effective might of a unit (base + modifiers + gear + dynamic bonuses). */
export function getEffectiveMight(
  card: FreePlayCardInstance,
  def: CardDefinition,
  boardState?: BoardState,
): number {
  const baseMight = def.might ?? 0;
  let dynamicBonus = 0;

  if (boardState) {
    const player = boardState.players.find(p => p.id === card.ownerId);
    if (player) {
      for (const ability of (def as any).structuredAbilities ?? []) {
        for (const effect of ability.effects ?? []) {
          if (effect.type !== 'DYNAMIC_MIGHT') continue;
          switch (effect.source?.kind) {
            case 'PLAYER_SCORE':
              dynamicBonus += player.score;
              break;
            case 'CARDS_IN_TRASH':
              dynamicBonus += player.graveyard.length;
              break;
          }
        }
      }
    }
  }

  return baseMight + card.mightModifier + card.gearMightBonus + dynamicBonus;
}

/** Calculate total might on a battlefield for a player. */
export function getBattlefieldMight(
  boardState: BoardState,
  battlefieldId: string,
  playerId: string,
  cardDefs: Map<string, CardDefinition>,
  attacking: boolean = false,
): number {
  const bf = boardState.battlefields.find(b => b.id === battlefieldId);
  if (!bf) return 0;

  let total = 0;
  for (const unitId of bf.units) {
    const card = boardState.cards[unitId];
    if (!card || card.ownerId !== playerId) continue;
    const def = cardDefs.get(card.definitionId);
    if (!def) continue;

    if (card.statusMarkers.includes('STUNNED')) continue;

    let might = getEffectiveMight(card, def, boardState);

    if (attacking) {
      const assaultMatch = [...card.keywords, ...card.gearKeywords]
        .find(k => k.startsWith('ASSAULT'));
      if (assaultMatch) {
        const val = parseInt(assaultMatch.split(' ')[1] ?? '1', 10);
        might += val;
      }
    }

    total += Math.max(0, might);
  }

  return total;
}

/** Resolve combat at a battlefield. Returns BoardActions to apply. */
export function resolveCombat(
  boardState: BoardState,
  battlefieldId: string,
  attackingPlayerId: string,
  cardDefs: Map<string, CardDefinition>,
): BoardAction[] {
  const actions: BoardAction[] = [];
  const bf = boardState.battlefields.find(b => b.id === battlefieldId);
  if (!bf) return actions;

  const defendingPlayerId = boardState.players.find(p => p.id !== attackingPlayerId)?.id;
  if (!defendingPlayerId) return actions;

  const attackerUnits = bf.units.filter(id => boardState.cards[id]?.ownerId === attackingPlayerId);
  const defenderUnits = bf.units.filter(id => boardState.cards[id]?.ownerId === defendingPlayerId);

  if (attackerUnits.length === 0 || defenderUnits.length === 0) return actions;

  const attackerDamage = getBattlefieldMight(boardState, battlefieldId, attackingPlayerId, cardDefs, true);
  const defenderDamage = getBattlefieldMight(boardState, battlefieldId, defendingPlayerId, cardDefs, false);

  const sortByTank = (a: string, b: string) => {
    const cardA = boardState.cards[a];
    const cardB = boardState.cards[b];
    const kw = (c: typeof cardA) => c ? [...c.keywords, ...c.gearKeywords] : [];
    const aIsTank = kw(cardA).some(k => k === 'TANK');
    const bIsTank = kw(cardB).some(k => k === 'TANK');
    const aIsBackline = kw(cardA).some(k => k === 'BACKLINE');
    const bIsBackline = kw(cardB).some(k => k === 'BACKLINE');
    const priorityA = aIsTank ? -1 : aIsBackline ? 1 : 0;
    const priorityB = bIsTank ? -1 : bIsBackline ? 1 : 0;
    return priorityA - priorityB;
  };

  const getUnitHP = (unitId: string, isDefending: boolean): number => {
    const card = boardState.cards[unitId];
    if (!card) return 0;
    const def = cardDefs.get(card.definitionId);
    if (!def) return 0;
    let hp = getEffectiveMight(card, def, boardState);
    if (isDefending) {
      const shieldMatch = [...card.keywords, ...card.gearKeywords].find(k => k.startsWith('SHIELD'));
      if (shieldMatch) hp += parseInt(shieldMatch.split(' ')[1] ?? '1', 10);
    }
    return hp;
  };

  // Distribute attacker's damage across defenders (Tank first)
  const sortedDefenders = [...defenderUnits].sort(sortByTank);
  let remainingAttackDamage = attackerDamage;
  for (const defId of sortedDefenders) {
    if (remainingAttackDamage <= 0) break;
    const card = boardState.cards[defId];
    if (!card) continue;
    const hp = getUnitHP(defId, true);
    const remainingHealth = Math.max(0, hp - card.damage);
    const damageToApply = Math.min(remainingAttackDamage, remainingHealth);
    if (damageToApply > 0) {
      actions.push({
        type: 'SET_DAMAGE', playerId: attackingPlayerId,
        cardInstanceId: defId, damage: card.damage + damageToApply,
      });
    }
    remainingAttackDamage -= damageToApply;
  }

  // Distribute defender's damage across attackers (Tank first)
  const sortedAttackers = [...attackerUnits].sort(sortByTank);
  let remainingDefendDamage = defenderDamage;
  for (const atkId of sortedAttackers) {
    if (remainingDefendDamage <= 0) break;
    const card = boardState.cards[atkId];
    if (!card) continue;
    const hp = getUnitHP(atkId, false);
    const remainingHealth = Math.max(0, hp - card.damage);
    const damageToApply = Math.min(remainingDefendDamage, remainingHealth);
    if (damageToApply > 0) {
      actions.push({
        type: 'SET_DAMAGE', playerId: defendingPlayerId,
        cardInstanceId: atkId, damage: card.damage + damageToApply,
      });
    }
    remainingDefendDamage -= damageToApply;
  }

  return actions;
}

/** Check for dead units, clean up after combat. Returns actions. */
export function postCombatCleanup(
  boardState: BoardState,
  battlefieldId: string,
  attackingPlayerId: string,
  cardDefs: Map<string, CardDefinition>,
): BoardAction[] {
  const actions: BoardAction[] = [];
  const bf = boardState.battlefields.find(b => b.id === battlefieldId);
  if (!bf) return actions;

  const defendingPlayerId = boardState.players.find(p => p.id !== attackingPlayerId)?.id;
  if (!defendingPlayerId) return actions;

  let attackersDead = 0;
  let defendersDead = 0;
  let attackersAlive = 0;
  let defendersAlive = 0;

  for (const unitId of bf.units) {
    const card = boardState.cards[unitId];
    if (!card) continue;
    const def = cardDefs.get(card.definitionId);
    if (!def || def.might === null) continue;

    let effectiveMight = getEffectiveMight(card, def, boardState);
    if (card.ownerId === defendingPlayerId) {
      const shieldMatch = [...card.keywords, ...card.gearKeywords].find(k => k.startsWith('SHIELD'));
      if (shieldMatch) effectiveMight += parseInt(shieldMatch.split(' ')[1] ?? '1', 10);
    }

    if (effectiveMight <= 0 || card.damage >= effectiveMight) {
      // Dead
      actions.push({
        type: 'MOVE_CARD', playerId: card.ownerId, cardInstanceId: unitId,
        toZone: { playerId: card.ownerId, zone: Zone.GRAVEYARD },
      });

      const hasDeathknell = def.keywords?.some((k: any) =>
        (typeof k === 'string' ? k : k.keyword) === 'DEATHKNELL');
      if (hasDeathknell && def.text) {
        const drawMatch = def.text.match(/\[Deathknell\].*?[Dd]raw (\d+)/);
        if (drawMatch) {
          const count = parseInt(drawMatch[1]!, 10);
          actions.push({ type: 'DRAW_CARD', playerId: card.ownerId, count });
        }
      }

      if (card.ownerId === attackingPlayerId) attackersDead++;
      else defendersDead++;
    } else {
      // Alive -- heal damage, clear temp effects
      actions.push({ type: 'SET_DAMAGE', playerId: card.ownerId, cardInstanceId: unitId, damage: 0 });
      if (card.mightModifier !== 0) {
        actions.push({ type: 'SET_MIGHT_MODIFIER', playerId: card.ownerId, cardInstanceId: unitId, modifier: 0 });
      }
      for (const kw of card.keywords) {
        actions.push({ type: 'REMOVE_KEYWORD', playerId: card.ownerId, cardInstanceId: unitId, keyword: kw });
      }
      if (card.statusMarkers.includes('STUNNED')) {
        actions.push({ type: 'REMOVE_STATUS_MARKER', playerId: card.ownerId, cardInstanceId: unitId, marker: 'STUNNED' });
      }
      if (card.ownerId === attackingPlayerId) attackersAlive++;
      else defendersAlive++;
    }
  }

  // Conquest: if all defenders dead and attackers alive, attacker conquers
  if (defendersAlive === 0 && attackersAlive > 0) {
    actions.push({
      type: 'SET_BATTLEFIELD_CONTROL', playerId: attackingPlayerId,
      battlefieldId, controlledBy: attackingPlayerId,
    });
    const attacker = boardState.players.find(p => p.id === attackingPlayerId);
    if (attacker) {
      actions.push({
        type: 'SET_SCORE', playerId: attackingPlayerId,
        targetPlayerId: attackingPlayerId, score: attacker.score + 1,
      });
    }
  }

  return actions;
}

// ════════════════════════════════════════════════════════════════════
// Test Game Configuration
// ════════════════════════════════════════════════════════════════════

export interface TestGameConfig {
  player1: PlayerConfig;
  player2: PlayerConfig;
  seed?: number;
}

export interface PlayerConfig {
  /** Cards to place in hand (by definitionId). */
  hand?: string[];
  /** Cards to place on a battlefield (by definitionId). Each entry: [defId, battlefieldId]. */
  battlefield?: Array<{ defId: string; battlefieldId: string }>;
  /** Cards to place in field zone, off-battlefield (by definitionId). */
  field?: string[];
  /** Cards to place in base zone (by definitionId). */
  base?: string[];
  /** Cards to place in graveyard (by definitionId). */
  graveyard?: string[];
  /** Cards to place in rune pool (by definitionId). Drawn from the rune deck. */
  runePool?: string[];
}

/**
 * Create a test game with specified cards in specific zones.
 *
 * Builds a DeckList from all referenced cards, runs through
 * battlefield select + mulligan, then manipulates state.
 */
export function createTestGame(
  config: TestGameConfig,
  cardDefs: Map<string, CardDefinition>,
): GameState {
  // Gather all card definition IDs referenced in the config
  const allP1Cards = gatherConfigCards(config.player1);
  const allP2Cards = gatherConfigCards(config.player2);

  // Find valid legend, champion, runes, and battlefield definitions
  const allDefs = Array.from(cardDefs.values());
  const legends = allDefs.filter(d => d.cardType === ('LEGEND' as any));
  const champions = allDefs.filter(d => d.championName !== null && d.cardType === 'UNIT');
  const runes = allDefs.filter(d => d.cardType === ('RUNE' as any));
  const battlefieldDefs = allDefs.filter(d => d.cardType === ('BATTLEFIELD' as any));

  // Use first available legend/champion/runes as defaults
  const defaultLegend = legends[0]?.id ?? allDefs[0]!.id;
  const defaultChampion = champions[0]?.id ?? allDefs[0]!.id;
  const defaultRuneDeck = runes.slice(0, 12).map(r => r.id);
  // Pad rune deck if not enough runes available
  while (defaultRuneDeck.length < 12) {
    defaultRuneDeck.push(runes[0]?.id ?? allDefs[0]!.id);
  }
  const defaultBattlefields = battlefieldDefs.slice(0, 3).map(b => b.id);
  while (defaultBattlefields.length < 3) {
    defaultBattlefields.push(battlefieldDefs[0]?.id ?? allDefs[0]!.id);
  }

  // Build a main deck with at least 40 cards (fill with first available unit)
  const defaultFiller = allDefs.find(d => d.cardType === 'UNIT' && !d.championName)?.id ?? allDefs[0]!.id;

  function buildDeck(requestedCards: string[]): DeckList {
    const mainDeck = [...requestedCards];
    // Include champion in main deck (createInitialBoard extracts it)
    if (!mainDeck.includes(defaultChampion)) {
      mainDeck.push(defaultChampion);
    }
    while (mainDeck.length < 40) {
      mainDeck.push(defaultFiller);
    }
    return {
      legendDefinitionId: defaultLegend,
      championDefinitionId: defaultChampion,
      domains: (['CHAOS', 'ORDER'] as [Domain, Domain]),
      mainDeck,
      runeDeck: [...defaultRuneDeck],
      battlefields: [...defaultBattlefields],
    };
  }

  const deck1 = buildDeck(allP1Cards);
  const deck2 = buildDeck(allP2Cards);

  const seed = config.seed ?? 42;

  // Create the initial board
  let board = createInitialBoard(
    'sim_test',
    { id: 'p1', name: 'Player 1', deck: deck1 },
    { id: 'p2', name: 'Player 2', deck: deck2 },
    seed,
  );

  // Auto-choose battlefields
  if (defaultBattlefields.length >= 2) {
    board = boardReducer(board, {
      type: 'CHOOSE_BATTLEFIELD',
      playerId: 'p1',
      battlefieldDefinitionId: defaultBattlefields[0]!,
    });
    // Pick a different battlefield for p2 if possible
    const p2BfId = defaultBattlefields[1] !== defaultBattlefields[0]
      ? defaultBattlefields[1]!
      : defaultBattlefields[2] ?? defaultBattlefields[0]!;
    board = boardReducer(board, {
      type: 'CHOOSE_BATTLEFIELD',
      playerId: 'p2',
      battlefieldDefinitionId: p2BfId,
    });
  }

  // Auto-mulligan (keep hands)
  board = boardReducer(board, { type: 'MULLIGAN', playerId: 'p1', cardInstanceIds: [] });
  board = boardReducer(board, { type: 'MULLIGAN', playerId: 'p2', cardInstanceIds: [] });

  // Now manipulate state to place cards where the config specifies
  board = placeConfigCards(board, 'p1', config.player1, cardDefs);
  board = placeConfigCards(board, 'p2', config.player2, cardDefs);

  return {
    board,
    cardDefs,
    log: [],
  };
}

function gatherConfigCards(config: PlayerConfig): string[] {
  const cards: string[] = [];
  if (config.hand) cards.push(...config.hand);
  if (config.battlefield) cards.push(...config.battlefield.map(b => b.defId));
  if (config.field) cards.push(...config.field);
  if (config.base) cards.push(...config.base);
  if (config.graveyard) cards.push(...config.graveyard);
  return cards;
}

/**
 * Find or create a card instance with the given definitionId owned by playerId.
 * Searches deck first, then hand, then creates a new one if not found.
 */
function findOrCreateCard(
  board: BoardState,
  playerId: string,
  definitionId: string,
): { board: BoardState; instanceId: string } {
  const playerIdx = board.players.findIndex(p => p.id === playerId);
  if (playerIdx === -1) return { board, instanceId: '' };
  const player = board.players[playerIdx]!;

  // Search all zones for a matching card
  const allZones = [...player.deck, ...player.hand, ...player.field, ...player.base, ...player.graveyard];
  for (const id of allZones) {
    const card = board.cards[id];
    if (card && card.definitionId === definitionId) {
      return { board, instanceId: id };
    }
  }

  // Create a new card instance via CREATE_TOKEN (works for any card type)
  const instanceId = `c${board.nextInstanceId}`;
  const newCard: FreePlayCardInstance = {
    instanceId,
    definitionId,
    ownerId: playerId,
    zone: Zone.DECK,
    status: CardStatus.READY,
    battlefieldId: null,
    faceDown: false,
    revealedTo: [],
    attachedTo: null,
    attachments: [],
    mightModifier: 0,
    permanentMightModifier: 0,
    gearMightBonus: 0,
    damage: 0,
    keywords: [],
    gearKeywords: [],
    statusMarkers: [],
    counters: {},
  };

  const players = board.players.map((p, i) =>
    i === playerIdx ? { ...p, deck: [...p.deck, instanceId] } : p,
  ) as [typeof board.players[0], typeof board.players[1]];

  board = {
    ...board,
    cards: { ...board.cards, [instanceId]: newCard },
    players,
    nextInstanceId: board.nextInstanceId + 1,
  };

  return { board, instanceId };
}

/**
 * Move a card from wherever it is to a target zone using boardReducer.
 */
function moveCardToZone(
  board: BoardState,
  playerId: string,
  instanceId: string,
  zone: Zone,
  battlefieldId?: string,
): BoardState {
  return boardReducer(board, {
    type: 'MOVE_CARD',
    playerId,
    cardInstanceId: instanceId,
    toZone: {
      playerId,
      zone,
      battlefieldId,
    },
  });
}

function placeConfigCards(
  board: BoardState,
  playerId: string,
  config: PlayerConfig,
  cardDefs: Map<string, CardDefinition>,
): BoardState {
  // Place hand cards
  if (config.hand) {
    for (const defId of config.hand) {
      const result = findOrCreateCard(board, playerId, defId);
      board = result.board;
      if (result.instanceId) {
        board = moveCardToZone(board, playerId, result.instanceId, Zone.HAND);
      }
    }
  }

  // Place battlefield cards
  if (config.battlefield) {
    for (const { defId, battlefieldId } of config.battlefield) {
      const result = findOrCreateCard(board, playerId, defId);
      board = result.board;
      if (result.instanceId) {
        // Move to field first (FIELD zone is where units in play live)
        board = moveCardToZone(board, playerId, result.instanceId, Zone.FIELD, battlefieldId);
      }
    }
  }

  // Place field cards (off-battlefield)
  if (config.field) {
    for (const defId of config.field) {
      const result = findOrCreateCard(board, playerId, defId);
      board = result.board;
      if (result.instanceId) {
        board = moveCardToZone(board, playerId, result.instanceId, Zone.FIELD);
      }
    }
  }

  // Place base cards
  if (config.base) {
    for (const defId of config.base) {
      const result = findOrCreateCard(board, playerId, defId);
      board = result.board;
      if (result.instanceId) {
        board = moveCardToZone(board, playerId, result.instanceId, Zone.BASE);
      }
    }
  }

  // Place graveyard cards
  if (config.graveyard) {
    for (const defId of config.graveyard) {
      const result = findOrCreateCard(board, playerId, defId);
      board = result.board;
      if (result.instanceId) {
        board = moveCardToZone(board, playerId, result.instanceId, Zone.GRAVEYARD);
      }
    }
  }

  // Draw runes into rune pool
  if (config.runePool) {
    const playerIdx = board.players.findIndex(p => p.id === playerId);
    if (playerIdx !== -1) {
      const count = config.runePool.length;
      board = boardReducer(board, { type: 'DRAW_RUNE', playerId, count });
    }
  }

  return board;
}

// ════════════════════════════════════════════════════════════════════
// Trigger Firing
// ════════════════════════════════════════════════════════════════════

/**
 * Fire a trigger on a card, resolve effects, apply resulting actions.
 * Handles pendingDiscard by auto-discarding first N cards from hand.
 */
export function fireTrigger(
  game: GameState,
  triggerKind: string,
  sourceCardId: string,
  sourceOwnerId: string,
): GameState {
  if (!hasStructuredAbilities(game.cardDefs, game.board.cards[sourceCardId]?.definitionId ?? '', triggerKind)) {
    return game;
  }

  const result = resolveCardEffects({
    boardState: game.board,
    cardDefs: game.cardDefs,
    sourceCardId,
    sourceOwnerId,
    triggerKind,
  });

  let board = game.board;

  // If pendingDiscard, auto-discard first N cards from hand, then fire ON_DISCARD globally
  if (result.pendingDiscard) {
    const pd = result.pendingDiscard;
    const player = board.players.find(p => p.id === pd.playerId);
    if (player) {
      for (let i = 0; i < pd.count && i < player.hand.length; i++) {
        board = boardReducer(board, {
          type: 'MOVE_CARD',
          playerId: pd.playerId,
          cardInstanceId: player.hand[i]!,
          toZone: { playerId: pd.playerId, zone: Zone.GRAVEYARD },
        });
      }
      // Fire ON_DISCARD globally (for cards like Jinx that react to discards)
      for (const [cid, cc] of Object.entries(board.cards)) {
        if (cc.zone !== Zone.FIELD && cc.zone !== Zone.BASE) continue;
        if (cc.ownerId !== pd.playerId) continue;
        const cDef = cardDefs.get(cc.definitionId);
        if (!cDef) continue;
        if (!hasStructuredAbilities(cardDefs, cDef.id, 'ON_DISCARD')) continue;
        const discardGame: GameState = { board, cardDefs, log };
        const afterTrigger = fireTrigger(discardGame, 'ON_DISCARD', cid, cc.ownerId);
        board = afterTrigger.board;
        log = afterTrigger.log;
      }
    }
  }

  // Dispatch resulting actions
  for (const action of result.actions) {
    board = boardReducer(board, action);
  }

  return { ...game, board, log: [...game.log, ...result.log] };
}

/**
 * Fire a trigger on all cards on a battlefield owned by a specific player.
 */
export function fireTriggerOnBattlefield(
  game: GameState,
  triggerKind: string,
  battlefieldId: string,
  playerId: string,
): GameState {
  const bf = game.board.battlefields.find(b => b.id === battlefieldId);
  if (!bf) return game;

  for (const unitId of bf.units) {
    const card = game.board.cards[unitId];
    if (!card || card.ownerId !== playerId) continue;
    game = fireTrigger(game, triggerKind, unitId, playerId);
  }

  return game;
}

// ════════════════════════════════════════════════════════════════════
// Action Helpers
// ════════════════════════════════════════════════════════════════════

/** Draw N cards for a player. */
export function drawCards(game: GameState, playerId: string, count: number): GameState {
  const board = boardReducer(game.board, { type: 'DRAW_CARD', playerId, count });
  return { ...game, board, log: [...game.log, `${playerId} draws ${count}`] };
}

/** Draw N runes for a player. */
export function drawRunes(game: GameState, playerId: string, count: number): GameState {
  const board = boardReducer(game.board, { type: 'DRAW_RUNE', playerId, count });
  return { ...game, board, log: [...game.log, `${playerId} draws ${count} rune(s)`] };
}

/** Tap (exhaust) a card. */
export function tapCard(game: GameState, playerId: string, cardInstanceId: string): GameState {
  const board = boardReducer(game.board, { type: 'TAP_CARD', playerId, cardInstanceId });
  return { ...game, board };
}

/** Untap (ready) a card. */
export function untapCard(game: GameState, playerId: string, cardInstanceId: string): GameState {
  const board = boardReducer(game.board, { type: 'UNTAP_CARD', playerId, cardInstanceId });
  return { ...game, board };
}

/** Untap all cards for a player. */
export function untapAll(game: GameState, playerId: string): GameState {
  const board = boardReducer(game.board, { type: 'UNTAP_ALL', playerId });
  return { ...game, board };
}

/** Play a unit from hand to field zone, firing ETB triggers. */
export function playUnit(
  game: GameState,
  playerId: string,
  cardInstanceId: string,
  battlefieldId?: string,
): GameState {
  // Move from hand to field
  let board = boardReducer(game.board, {
    type: 'MOVE_CARD',
    playerId,
    cardInstanceId,
    toZone: { playerId, zone: Zone.FIELD, battlefieldId },
  });
  game = { ...game, board, log: [...game.log, `${playerId} plays unit ${cardInstanceId}`] };

  // Fire ETB trigger
  game = fireTrigger(game, 'ETB', cardInstanceId, playerId);

  return game;
}

/** Play a spell from hand, fire CAST trigger, then move to graveyard. */
export function playSpell(
  game: GameState,
  playerId: string,
  cardInstanceId: string,
): GameState {
  game = { ...game, log: [...game.log, `${playerId} casts spell ${cardInstanceId}`] };

  // Fire CAST trigger (while still in hand / chain)
  game = fireTrigger(game, 'CAST', cardInstanceId, playerId);

  // Move to graveyard
  const board = boardReducer(game.board, {
    type: 'MOVE_CARD',
    playerId,
    cardInstanceId,
    toZone: { playerId, zone: Zone.GRAVEYARD },
  });

  return { ...game, board };
}

/** Move a unit to a battlefield. */
export function moveUnitToBattlefield(
  game: GameState,
  playerId: string,
  cardInstanceId: string,
  battlefieldId: string,
): GameState {
  let board = boardReducer(game.board, {
    type: 'MOVE_CARD',
    playerId,
    cardInstanceId,
    toZone: { playerId, zone: Zone.FIELD, battlefieldId },
  });
  game = { ...game, board, log: [...game.log, `${playerId} moves unit to ${battlefieldId}`] };

  // Fire ON_MOVE_TO_BATTLEFIELD trigger
  game = fireTrigger(game, 'ON_MOVE_TO_BATTLEFIELD', cardInstanceId, playerId);

  return game;
}

/** Pass the turn. */
export function passTurn(game: GameState, playerId: string): GameState {
  const board = boardReducer(game.board, { type: 'PASS_TURN', playerId });
  return { ...game, board, log: [...game.log, `${playerId} passes turn`] };
}

/** Set damage on a card. */
export function setDamage(game: GameState, playerId: string, cardInstanceId: string, damage: number): GameState {
  const board = boardReducer(game.board, { type: 'SET_DAMAGE', playerId, cardInstanceId, damage });
  return { ...game, board };
}

// ════════════════════════════════════════════════════════════════════
// Showdown (declare + resolve combat)
// ════════════════════════════════════════════════════════════════════

/**
 * Declare and fully resolve a showdown at a battlefield.
 *
 * 1. DECLARE_SHOWDOWN
 * 2. Fire ON_ATTACK / ON_DEFEND triggers
 * 3. RESPOND_SHOWDOWN (both pass)
 * 4. resolveCombat -> apply damage actions
 * 5. postCombatCleanup -> identify dead, fire ON_DEATH, apply cleanup
 * 6. Fire ON_CONQUER / ON_HOLD / ON_WIN_COMBAT as appropriate
 * 7. RESOLVE_SHOWDOWN
 */
export function declareAndResolveShowdown(
  game: GameState,
  attackingPlayerId: string,
  battlefieldId: string,
): GameState {
  const defendingPlayerId = game.board.players.find(p => p.id !== attackingPlayerId)?.id;
  if (!defendingPlayerId) return game;

  // 1. Declare showdown
  let board = boardReducer(game.board, {
    type: 'DECLARE_SHOWDOWN',
    playerId: attackingPlayerId,
    battlefieldId,
  });
  game = { ...game, board, log: [...game.log, `Showdown declared at ${battlefieldId}`] };

  // 2. Fire ON_ATTACK triggers for attacker's units
  game = fireTriggerOnBattlefield(game, 'ON_ATTACK', battlefieldId, attackingPlayerId);
  game = fireTriggerOnBattlefield(game, 'ON_ATTACK_OR_DEFEND', battlefieldId, attackingPlayerId);

  // Fire ON_DEFEND triggers for defender's units
  game = fireTriggerOnBattlefield(game, 'ON_DEFEND', battlefieldId, defendingPlayerId);
  game = fireTriggerOnBattlefield(game, 'ON_ATTACK_OR_DEFEND', battlefieldId, defendingPlayerId);

  // Fire ON_SHOWDOWN_BEGIN for all units at this battlefield
  game = fireTriggerOnBattlefield(game, 'ON_SHOWDOWN_BEGIN', battlefieldId, attackingPlayerId);
  game = fireTriggerOnBattlefield(game, 'ON_SHOWDOWN_BEGIN', battlefieldId, defendingPlayerId);
  game = fireTriggerOnBattlefield(game, 'ON_SHOWDOWN_BEGIN_HERE', battlefieldId, attackingPlayerId);
  game = fireTriggerOnBattlefield(game, 'ON_SHOWDOWN_BEGIN_HERE', battlefieldId, defendingPlayerId);

  // 3. Both players pass (no reactions in auto-resolve)
  board = boardReducer(game.board, { type: 'RESPOND_SHOWDOWN', playerId: attackingPlayerId, pass: true });
  board = boardReducer(board, { type: 'RESPOND_SHOWDOWN', playerId: defendingPlayerId, pass: true });
  game = { ...game, board };

  // 4. Resolve combat -> damage actions
  const combatActions = resolveCombat(game.board, battlefieldId, attackingPlayerId, game.cardDefs);
  board = game.board;
  for (const action of combatActions) {
    board = boardReducer(board, action);
  }
  game = { ...game, board, log: [...game.log, `Combat resolved: ${combatActions.length} damage actions`] };

  // 5. Post-combat cleanup
  const cleanupActions = postCombatCleanup(game.board, battlefieldId, attackingPlayerId, game.cardDefs);

  // Identify dead units before cleanup for ON_DEATH triggers
  const deadUnitIds: Array<{ instanceId: string; ownerId: string }> = [];
  for (const action of cleanupActions) {
    if (action.type === 'MOVE_CARD') {
      const card = game.board.cards[action.cardInstanceId];
      if (card) {
        deadUnitIds.push({ instanceId: action.cardInstanceId, ownerId: card.ownerId });
      }
    }
  }

  // Apply cleanup actions
  board = game.board;
  for (const action of cleanupActions) {
    board = boardReducer(board, action);
  }
  game = { ...game, board };

  // Fire ON_DEATH triggers for dead units
  for (const dead of deadUnitIds) {
    game = fireTrigger(game, 'ON_DEATH', dead.instanceId, dead.ownerId);
  }

  // 6. Fire ON_CONQUER / ON_HOLD / ON_WIN_COMBAT
  const bf = game.board.battlefields.find(b => b.id === battlefieldId);
  if (bf) {
    if (bf.controlledBy === attackingPlayerId) {
      // Attacker conquered
      game = fireTriggerOnBattlefield(game, 'ON_CONQUER', battlefieldId, attackingPlayerId);
      game = fireTriggerOnBattlefield(game, 'ON_CONQUER_HERE', battlefieldId, attackingPlayerId);
      game = fireTriggerOnBattlefield(game, 'ON_CONQUER_OR_HOLD', battlefieldId, attackingPlayerId);
      game = fireTriggerOnBattlefield(game, 'ON_WIN_COMBAT', battlefieldId, attackingPlayerId);
    } else if (bf.controlledBy === defendingPlayerId) {
      // Defender held
      game = fireTriggerOnBattlefield(game, 'ON_HOLD', battlefieldId, defendingPlayerId);
      game = fireTriggerOnBattlefield(game, 'ON_HOLD_HERE', battlefieldId, defendingPlayerId);
      game = fireTriggerOnBattlefield(game, 'ON_CONQUER_OR_HOLD', battlefieldId, defendingPlayerId);
      game = fireTriggerOnBattlefield(game, 'ON_WIN_COMBAT', battlefieldId, defendingPlayerId);
    }
  }

  // 7. Resolve showdown
  board = boardReducer(game.board, { type: 'RESOLVE_SHOWDOWN', playerId: attackingPlayerId });
  game = { ...game, board, log: [...game.log, 'Showdown resolved'] };

  return game;
}

// ════════════════════════════════════════════════════════════════════
// Test Result Types
// ════════════════════════════════════════════════════════════════════

export interface TestResult {
  total: number;
  passed: number;
  failed: number;
  failures: Array<{ name: string; reason: string }>;
}

export function emptyTestResult(): TestResult {
  return { total: 0, passed: 0, failed: 0, failures: [] };
}

/** Run a single test assertion. Returns true on pass. */
export function assert(
  results: TestResult,
  name: string,
  condition: boolean,
  reason?: string,
): boolean {
  results.total++;
  if (condition) {
    results.passed++;
    console.log(`  + PASS: ${name}`);
    return true;
  } else {
    results.failed++;
    const failReason = reason ?? 'Assertion failed';
    results.failures.push({ name, reason: failReason });
    console.log(`  x FAIL: ${name} -- ${failReason}`);
    return false;
  }
}

// ════════════════════════════════════════════════════════════════════
// Utility: find card instance by definitionId
// ════════════════════════════════════════════════════════════════════

/** Find the first card instance matching a definitionId in a given zone for a player. */
export function findCard(
  board: BoardState,
  playerId: string,
  definitionId: string,
  zone?: Zone,
): FreePlayCardInstance | undefined {
  for (const card of Object.values(board.cards)) {
    if (card.definitionId === definitionId && card.ownerId === playerId) {
      if (zone === undefined || card.zone === zone) {
        return card;
      }
    }
  }
  return undefined;
}

/** Find all card instances matching a definitionId for a player. */
export function findAllCards(
  board: BoardState,
  playerId: string,
  definitionId: string,
): FreePlayCardInstance[] {
  return Object.values(board.cards).filter(
    card => card.definitionId === definitionId && card.ownerId === playerId,
  );
}

/** Get a player's state by ID. */
export function getPlayer(board: BoardState, playerId: string) {
  return board.players.find(p => p.id === playerId);
}
