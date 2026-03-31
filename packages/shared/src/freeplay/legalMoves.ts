import type { BoardState, FreePlayCardInstance } from './boardState.js';
import { Zone, CardStatus } from '@riftbound/engine';
import type { CardDefinition } from '@riftbound/engine';

/**
 * A legal move the player can make right now.
 */
export interface LegalMove {
  type: 'PLAY_UNIT' | 'PLAY_SPELL' | 'PLAY_CHAMPION' | 'MOVE_TO_BATTLEFIELD' |
        'DECLARE_RETREAT' | 'DECLARE_SHOWDOWN' | 'TAP_RUNE' | 'RECYCLE_RUNE' |
        'PASS_TURN' | 'PASS_PRIORITY';
  cardId?: string;
  targetBattlefieldId?: string;
  description: string;
  energyCost?: number;
  powerCost?: number;
  // Which runes to exhaust for energy
  runeIdsForEnergy?: string[];
  // Which rune to recycle for power (matched domain)
  runeIdForPower?: string;
}

/**
 * Extra context needed for cost reduction calculations that isn't in BoardState.
 */
export interface LegalMoveContext {
  /** Cards played this turn per player (playerId → count). */
  cardsPlayedThisTurn?: Record<string, number>;
  /** Points scored from holding battlefields this turn per player (playerId → count). */
  holdingScoreThisTurn?: Record<string, number>;
  /** Whether an enemy unit has died this turn. */
  enemyDiedThisTurn?: boolean;
}

/**
 * Get all legal moves for a player given the current board state.
 */
export function getLegalMoves(
  boardState: BoardState,
  playerId: string,
  cardDefs: Map<string, CardDefinition>,
  inChain: boolean = false,
  hasPriority: boolean = true,
  ctx: LegalMoveContext = {},
): LegalMove[] {
  const moves: LegalMove[] = [];
  const player = boardState.players.find(p => p.id === playerId);
  if (!player) return moves;

  const isActivePlayer = boardState.players[boardState.activePlayerIndex]?.id === playerId;

  // If in chain and don't have priority, no moves
  if (inChain && !hasPriority) return moves;

  // Always can pass
  if (inChain) {
    moves.push({ type: 'PASS_PRIORITY', description: 'Pass priority' });
  } else if (isActivePlayer) {
    moves.push({ type: 'PASS_TURN', description: 'End turn' });
  }

  // During active retreat: only reaction spells and pass priority (same as chain)
  if (boardState.retreat && boardState.retreat.phase !== 'RESOLVING') {
    inChain = true;
  }

  // If not active player and not in chain, no other moves
  if (!isActivePlayer && !inChain) return moves;

  // Count available runes
  const readyRunes = player.runePool.filter(id => {
    const r = boardState.cards[id];
    return r && r.status === CardStatus.READY;
  });
  const readyRuneCount = readyRunes.length;

  // Get rune domains for power matching
  const getRuneDomain = (runeId: string): string | null => {
    const r = boardState.cards[runeId];
    if (!r) return null;
    const def = cardDefs.get(r.definitionId);
    return def?.domains?.[0] ?? null;
  };

  // Check if a card is affordable (with cost reduction applied)
  const canAfford = (def: CardDefinition, _cardId?: string): { affordable: boolean; energyRunes: string[]; powerRune: string | null; reducedEnergyCost: number } => {
    const reduction = getCostReduction(def, boardState, playerId, cardDefs, ctx);
    const totalNeeded = Math.max(0, (def.energyCost ?? 0) - reduction);
    const powerNeeded = def.powerCost ?? 0;
    const energyOnly = Math.max(0, totalNeeded - powerNeeded);

    if (readyRuneCount < totalNeeded) return { affordable: false, energyRunes: [], powerRune: null, reducedEnergyCost: totalNeeded };

    // Find matching rune for power
    let powerRune: string | null = null;
    const cardDomains = def.domains ?? [];
    if (powerNeeded > 0) {
      const matchingRunes = readyRunes.filter(id => {
        const domain = getRuneDomain(id);
        return domain && cardDomains.includes(domain as any);
      });
      if (matchingRunes.length < powerNeeded) return { affordable: false, energyRunes: [], powerRune: null, reducedEnergyCost: totalNeeded };
      powerRune = matchingRunes[0] ?? null;
    }

    // Remaining runes for energy (exhausted, not recycled)
    const availableForEnergy = readyRunes.filter(id => id !== powerRune);
    if (availableForEnergy.length < energyOnly) return { affordable: false, energyRunes: [], powerRune: null, reducedEnergyCost: totalNeeded };

    return {
      affordable: true,
      energyRunes: availableForEnergy.slice(0, energyOnly),
      powerRune,
      reducedEnergyCost: totalNeeded,
    };
  };

  const canPlayUnitToBattlefield = (battlefieldId: string): boolean => {
    const bf = boardState.battlefields.find(b => b.id === battlefieldId);
    if (!bf) return true;
    const bfDef = cardDefs.get(bf.definitionId);
    if (!bfDef) return true;
    const bfText = bfDef.text ?? '';
    if (/Units can.t be played here/i.test(bfText)) return false;
    return true;
  };

  const canMoveToBase = (_cardId: string, battlefieldId: string): boolean => {
    for (const bf of boardState.battlefields) {
      for (const unitId of bf.units) {
        const unitCard = boardState.cards[unitId];
        if (!unitCard) continue;
        const unitDef = cardDefs.get(unitCard.definitionId);
        if (!unitDef) continue;
        if (/Units can.t move to base/i.test(unitDef.text ?? '')) return false;
      }
    }
    const bf = boardState.battlefields.find(b => b.id === battlefieldId);
    if (bf) {
      const bfDef = cardDefs.get(bf.definitionId);
      if (bfDef && /Units can.t move from here to base/i.test(bfDef.text ?? '')) return false;
    }
    return true;
  };

  // ── During chain: only reaction spells ──
  if (inChain) {
    for (const cardId of player.hand) {
      const card = boardState.cards[cardId];
      if (!card) continue;
      const def = cardDefs.get(card.definitionId);
      if (!def || def.cardType !== 'SPELL') continue;
      if (!/\[Reaction\]/i.test(def.text ?? '')) continue;

      const { affordable, energyRunes, powerRune, reducedEnergyCost } = canAfford(def, cardId);
      if (!affordable) continue;

      moves.push({
        type: 'PLAY_SPELL', cardId, description: `Play ${def.name} (Reaction)`,
        energyCost: reducedEnergyCost, powerCost: def.powerCost,
        runeIdsForEnergy: energyRunes, runeIdForPower: powerRune ?? undefined,
      });
    }
    return moves;
  }

  // ── Normal turn moves ──

  // Play units from hand
  for (const cardId of player.hand) {
    const card = boardState.cards[cardId];
    if (!card) continue;
    const def = cardDefs.get(card.definitionId);
    if (!def || def.cardType !== 'UNIT') continue;

    const { affordable, energyRunes, powerRune, reducedEnergyCost } = canAfford(def, cardId);
    if (!affordable) continue;

    const costLabel = reducedEnergyCost !== def.energyCost
      ? `${reducedEnergyCost} (was ${def.energyCost})`
      : `${def.energyCost}`;
    moves.push({
      type: 'PLAY_UNIT', cardId, description: `Play ${def.name} (${costLabel}${def.powerCost ? ' [' + def.powerCost + 'P]' : ''})`,
      energyCost: reducedEnergyCost, powerCost: def.powerCost,
      runeIdsForEnergy: energyRunes, runeIdForPower: powerRune ?? undefined,
    });

    // Check for play location overrides (play directly to battlefield)
    const playOverrides = getPlayLocationOverrides(def, boardState, playerId, cardDefs);
    for (const bf of playOverrides) {
      moves.push({
        type: 'PLAY_UNIT', cardId, targetBattlefieldId: bf.id,
        description: `Play ${def.name} to ${bf.id} (${costLabel})`,
        energyCost: reducedEnergyCost, powerCost: def.powerCost,
        runeIdsForEnergy: energyRunes, runeIdForPower: powerRune ?? undefined,
      });
    }
  }

  // Play spells from hand (Action spells only during your turn)
  for (const cardId of player.hand) {
    const card = boardState.cards[cardId];
    if (!card) continue;
    const def = cardDefs.get(card.definitionId);
    if (!def || def.cardType !== 'SPELL') continue;

    const { affordable, energyRunes, powerRune, reducedEnergyCost } = canAfford(def, cardId);
    if (!affordable) continue;

    moves.push({
      type: 'PLAY_SPELL', cardId, description: `Play ${def.name}`,
      energyCost: reducedEnergyCost, powerCost: def.powerCost,
      runeIdsForEnergy: energyRunes, runeIdForPower: powerRune ?? undefined,
    });
  }

  // Play champion from legend zone
  const champCard = boardState.cards[player.championInstanceId];
  if (champCard && champCard.zone === Zone.LEGEND_ZONE) {
    const def = cardDefs.get(champCard.definitionId);
    if (def) {
      const { affordable, energyRunes, powerRune, reducedEnergyCost } = canAfford(def, player.championInstanceId);
      if (affordable) {
        moves.push({
          type: 'PLAY_CHAMPION', cardId: player.championInstanceId,
          description: `Play champion ${def.name}`,
          energyCost: reducedEnergyCost, powerCost: def.powerCost,
          runeIdsForEnergy: energyRunes, runeIdForPower: powerRune ?? undefined,
        });
      }
    }
  }

  // Move units to battlefields
  for (const cardId of player.field) {
    const card = boardState.cards[cardId];
    if (!card || card.status !== CardStatus.READY) continue;
    if (card.battlefieldId) continue;
    const def = cardDefs.get(card.definitionId);
    if (!def || def.cardType !== 'UNIT') continue;

    for (const bf of boardState.battlefields) {
      if (!canPlayUnitToBattlefield(bf.id)) continue;
      moves.push({
        type: 'MOVE_TO_BATTLEFIELD', cardId, targetBattlefieldId: bf.id,
        description: `Move ${def.name} to ${bf.id}`,
      });
    }
  }

  // Move units between battlefields (Ganking)
  for (const cardId of player.field) {
    const card = boardState.cards[cardId];
    if (!card || card.status !== CardStatus.READY) continue;
    if (!card.battlefieldId) continue;
    const hasGanking = card.keywords.includes('GANKING') || card.gearKeywords.includes('GANKING');
    if (!hasGanking) continue;
    const def = cardDefs.get(card.definitionId);
    if (!def) continue;

    for (const bf of boardState.battlefields) {
      if (bf.id === card.battlefieldId) continue;
      if (!canPlayUnitToBattlefield(bf.id)) continue;
      moves.push({
        type: 'MOVE_TO_BATTLEFIELD', cardId, targetBattlefieldId: bf.id,
        description: `Gank: Move ${def.name} to ${bf.id}`,
      });
    }
  }

  // Retreat (move unit from battlefield to base)
  for (const cardId of player.field) {
    const card = boardState.cards[cardId];
    if (!card || card.status !== CardStatus.READY) continue;
    if (!card.battlefieldId) continue;
    const def = cardDefs.get(card.definitionId);
    if (!def) continue;
    if (!canMoveToBase(cardId, card.battlefieldId)) continue;

    moves.push({
      type: 'DECLARE_RETREAT', cardId,
      description: `Retreat ${def.name} from ${card.battlefieldId}`,
    });
  }

  // Declare showdown
  const opponentId = boardState.players.find(p => p.id !== playerId)?.id;
  if (opponentId && !boardState.showdown && !boardState.retreat) {
    for (const bf of boardState.battlefields) {
      const myUnits = bf.units.filter(id => boardState.cards[id]?.ownerId === playerId);
      const oppUnits = bf.units.filter(id => boardState.cards[id]?.ownerId === opponentId);
      if (myUnits.length > 0 && oppUnits.length > 0) {
        moves.push({
          type: 'DECLARE_SHOWDOWN', targetBattlefieldId: bf.id,
          description: `Declare showdown at ${bf.id}`,
        });
      }
    }
  }

  // Tap rune for energy
  for (const runeId of readyRunes) {
    moves.push({ type: 'TAP_RUNE', cardId: runeId, description: 'Tap rune for energy' });
  }

  // Recycle rune for power
  for (const runeId of player.runePool) {
    const card = boardState.cards[runeId];
    if (!card) continue;
    moves.push({ type: 'RECYCLE_RUNE', cardId: runeId, description: 'Recycle rune for power' });
  }

  return moves;
}

/**
 * Calculate total energy cost reduction for a card based on structured ability data.
 * Reads COST_REDUCTION effects from def.structuredAbilities instead of parsing card text.
 */
export function getCostReduction(
  def: CardDefinition,
  boardState: BoardState,
  playerId: string,
  cardDefs: Map<string, CardDefinition>,
  ctx: LegalMoveContext = {},
): number {
  let reduction = 0;
  const player = boardState.players.find(p => p.id === playerId);
  if (!player) return 0;

  const cardsPlayedThisTurn = ctx.cardsPlayedThisTurn ?? {};
  let minimumCost: number | undefined;

  // Self cost reductions from structuredAbilities
  for (const ability of (def as any).structuredAbilities ?? []) {
    // Check conditions (e.g., LEGION requires cards played > 0)
    if (ability.condition?.kind === 'LEGION' || ability.condition?.kind === 'PLAYED_CARD_THIS_TURN') {
      const cardsPlayed = cardsPlayedThisTurn[playerId] ?? 0;
      if (cardsPlayed === 0) continue;
    }

    for (const effect of ability.effects ?? []) {
      // Accept COST_REDUCTION directly, or COST_MODIFIER with negative amount as fallback
      if (effect.type === 'COST_REDUCTION') {
        // handled below
      } else if (effect.type === 'COST_MODIFIER' && typeof effect.amount === 'number' && effect.amount < 0) {
        // Treat negative COST_MODIFIER as cost reduction (LLM compatibility)
        reduction += Math.abs(effect.amount);
        continue;
      } else {
        continue;
      }
      const amount = effect.amount ?? 1;

      switch (effect.reductionSource?.kind) {
        case 'CARDS_PLAYED_THIS_TURN':
          reduction += amount * (cardsPlayedThisTurn[playerId] ?? 0);
          break;
        case 'CARDS_IN_TRASH':
          reduction += amount * player.graveyard.length;
          break;
        case 'LEGION':
          reduction += amount;
          break;
        case 'MIGHTY_UNIT_COUNT':
        case 'MIGHTY_UNITS': {
          let mightyCount = 0;
          for (const cardId of [...player.field, ...player.base]) {
            const card = boardState.cards[cardId];
            if (!card) continue;
            const unitDef = cardDefs.get(card.definitionId);
            if (!unitDef || unitDef.cardType !== 'UNIT') continue;
            const effectiveMight = (unitDef.might ?? 0) + card.mightModifier
              + (card.permanentMightModifier ?? 0) + card.gearMightBonus;
            if (effectiveMight >= 5) mightyCount++;
          }
          reduction += amount * mightyCount;
          break;
        }
        case 'HOLDING_SCORE_THIS_TURN':
        case 'SCORE_FROM_HOLDING':
          reduction += amount * (ctx.holdingScoreThisTurn?.[playerId] ?? 0);
          break;
        case 'OPPONENT_SCORE_WITHIN': {
          const opponent = boardState.players.find(p => p.id !== playerId);
          const threshold = effect.reductionSource.points ?? 3;
          const victoryScore = 8;
          if (opponent && opponent.score >= victoryScore - threshold) {
            reduction += amount;
          }
          break;
        }
        case 'CONTROLS_UNIT_TYPE': {
          const unitType = (effect.reductionSource.unitType ?? '').toLowerCase();
          const controlsType = [...player.field, ...player.base].some(cardId => {
            const card = boardState.cards[cardId];
            if (!card) return false;
            const unitDef = cardDefs.get(card.definitionId);
            return unitDef?.text?.toLowerCase().includes(unitType) || unitDef?.name?.toLowerCase().includes(unitType);
          });
          if (controlsType) reduction += amount;
          break;
        }
        case 'ENEMY_DIED_THIS_TURN':
          if (ctx.enemyDiedThisTurn) reduction += amount;
          break;
        case 'CONDITIONAL':
          // Generic conditional — apply the reduction (condition is descriptive only)
          reduction += amount;
          break;
      }

      // Track the tightest minimum across all effects
      if (effect.minimumCost != null) {
        minimumCost = minimumCost != null ? Math.max(minimumCost, effect.minimumCost) : effect.minimumCost;
      }
    }
  }

  // Aura cost reductions: COST_MODIFIER_AURA from friendly units on battlefields
  if (def.cardType === 'SPELL') {
    for (const bf of boardState.battlefields) {
      for (const unitId of bf.units) {
        const unitCard = boardState.cards[unitId];
        if (!unitCard) continue;
        const unitDef = cardDefs.get(unitCard.definitionId);
        if (!unitDef) continue;
        for (const ability of (unitDef as any).structuredAbilities ?? []) {
          const atBattlefield = ability.condition?.kind === 'SELF_AT_BATTLEFIELD' && unitCard.battlefieldId;
          const inCombat = ability.condition?.kind === 'IN_COMBAT';
          if (!atBattlefield && !inCombat) continue;

          for (const eff of ability.effects ?? []) {
            if (eff.type !== 'COST_MODIFIER_AURA') continue;
            // Friendly spell cost reduction
            if (eff.friendlySpellReduction && unitCard.ownerId === playerId) {
              reduction += eff.amount ?? 1;
            }
            // Enemy spell cost increase (Vex: opponent's spells cost more)
            if (eff.enemySpellIncrease && unitCard.ownerId !== playerId) {
              reduction -= eff.amount ?? 1;
            }
          }
        }
      }
    }
  }

  // Apply minimum cost cap
  if (minimumCost != null) {
    const baseCost = def.energyCost ?? 0;
    const maxReduction = baseCost - minimumCost;
    reduction = Math.min(reduction, Math.max(0, maxReduction));
  }

  return reduction;
}

/**
 * Get effective might of a unit (base + modifiers + gear + dynamic might).
 * Reads DYNAMIC_MIGHT effects from structuredAbilities instead of parsing card text.
 */
export function getEffectiveMight(
  card: FreePlayCardInstance,
  def: CardDefinition,
  boardState?: BoardState,
  cardDefs?: Map<string, CardDefinition>,
): number {
  const baseMight = def.might ?? 0;
  let dynamicBonus = 0;
  let auraBonus = 0;

  if (boardState) {
    const player = boardState.players.find(p => p.id === card.ownerId);
    if (player) {
      for (const ability of (def as any).structuredAbilities ?? []) {
        for (const effect of ability.effects ?? []) {
          if (effect.type !== 'DYNAMIC_MIGHT') continue;
          switch (effect.source?.kind) {
            case 'PLAYER_SCORE':
            case 'SCORE':
            case 'YOUR_SCORE':
              dynamicBonus += player.score;
              break;
            case 'CARDS_IN_TRASH':
            case 'TRASH_COUNT':
              dynamicBonus += player.graveyard.length;
              break;
          }
        }
      }
    }

    // Compute aura might bonuses from friendly units on the board
    if (cardDefs) {
      auraBonus = getAuraMightBonus(card, boardState, cardDefs);
    }
  }

  return baseMight + card.mightModifier + (card.permanentMightModifier ?? 0) + card.gearMightBonus + dynamicBonus + auraBonus;
}

/**
 * Calculate total might on a battlefield for a player.
 */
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
      // Rule 733.2: Multiple Assault sources sum their values
      for (const kw of [...card.keywords, ...card.gearKeywords]) {
        if (kw === 'ASSAULT') { might += 1; }
        else if (kw.startsWith('ASSAULT ')) { might += parseInt(kw.split(' ')[1] ?? '1', 10); }
      }
    }

    total += Math.max(0, might);
  }

  return total;
}

/**
 * Get the victory score threshold, accounting for VICTORY_SCORE_MODIFIER effects on battlefields.
 * Default is 8. Aspirant's Climb adds +1.
 */
export function getVictoryScore(
  boardState: BoardState,
  cardDefs: Map<string, CardDefinition>,
): number {
  let modifier = 0;
  for (const bf of boardState.battlefields) {
    const bfDef = cardDefs.get(bf.definitionId);
    if (!bfDef) continue;
    for (const ability of (bfDef as any).structuredAbilities ?? []) {
      for (const effect of ability.effects ?? []) {
        if (effect.type === 'VICTORY_SCORE_MODIFIER') {
          modifier += effect.amount ?? 1;
        }
      }
    }
  }
  return 8 + modifier;
}

/**
 * Get battlefields a unit can be played directly to via PLAY_LOCATION_OVERRIDE effects.
 * Returns matching battlefields (excludes normal base play which is always available).
 */
function getPlayLocationOverrides(
  def: CardDefinition,
  boardState: BoardState,
  playerId: string,
  cardDefs: Map<string, CardDefinition>,
): { id: string }[] {
  const results: { id: string }[] = [];

  // Check self overrides
  let canPlayToOpen = false;
  let canPlayToOccupiedEnemy = false;
  for (const ability of (def as any).structuredAbilities ?? []) {
    for (const effect of ability.effects ?? []) {
      if (effect.type === 'PLAY_LOCATION_OVERRIDE') {
        if (effect.locationType === 'OPEN_BATTLEFIELD') canPlayToOpen = true;
        if (effect.locationType === 'OCCUPIED_ENEMY_BATTLEFIELD') canPlayToOccupiedEnemy = true;
      }
    }
  }

  // Check aura overrides from friendly units on the field
  const player = boardState.players.find(p => p.id === playerId);
  if (player) {
    for (const unitId of [...player.field, ...player.base]) {
      const unitCard = boardState.cards[unitId];
      if (!unitCard) continue;
      const unitDef = cardDefs.get(unitCard.definitionId);
      if (!unitDef) continue;
      for (const ability of (unitDef as any).structuredAbilities ?? []) {
        for (const effect of ability.effects ?? []) {
          if (effect.type === 'AURA' && effect.grantedEffects) {
            for (const granted of effect.grantedEffects) {
              if (granted.type === 'PLAY_LOCATION_OVERRIDE' && granted.locationType === 'OPEN_BATTLEFIELD') {
                canPlayToOpen = true;
              }
            }
          }
        }
      }
    }
  }

  for (const bf of boardState.battlefields) {
    const hasUnits = bf.units.length > 0;
    const isEnemyControlled = bf.controlledBy !== null && bf.controlledBy !== playerId;

    if (canPlayToOpen && !hasUnits) {
      results.push({ id: bf.id });
    }
    if (canPlayToOccupiedEnemy && hasUnits && isEnemyControlled) {
      results.push({ id: bf.id });
    }
  }

  return results;
}

/**
 * Calculate might bonus from AURA effects of nearby friendly units.
 * Scans all friendly units on the board for AURA effects that grant BUFF_MIGHT or DEBUFF_MIGHT.
 */
function getAuraMightBonus(
  card: FreePlayCardInstance,
  boardState: BoardState,
  cardDefs: Map<string, CardDefinition>,
): number {
  let bonus = 0;

  for (const player of boardState.players) {
    for (const unitId of [...player.field, ...player.base]) {
      if (unitId === card.instanceId) continue; // Don't apply own aura to self
      const auraCard = boardState.cards[unitId];
      if (!auraCard) continue;
      const auraDef = cardDefs.get(auraCard.definitionId);
      if (!auraDef) continue;

      for (const ability of (auraDef as any).structuredAbilities ?? []) {
        for (const effect of ability.effects ?? []) {
          if (effect.type !== 'AURA' || !effect.grantedEffects) continue;

          for (const granted of effect.grantedEffects) {
            if (granted.type !== 'BUFF_MIGHT' && granted.type !== 'DEBUFF_MIGHT') continue;
            const amount = granted.amount ?? 1;

            const scope = effect.target?.scope;
            const isFriendly = auraCard.ownerId === card.ownerId;
            const isEnemy = auraCard.ownerId !== card.ownerId;
            const sameLocation = auraCard.battlefieldId && auraCard.battlefieldId === card.battlefieldId;

            let applies = false;
            if (scope === 'ALL_FRIENDLY' && isFriendly) applies = true;
            if (scope === 'ALL_ENEMY' && isEnemy) applies = true;
            if (scope === 'ALL_FRIENDLY_AT_BF' && isFriendly && sameLocation) applies = true;
            if (scope === 'ALL_ENEMY_HERE' && isEnemy && sameLocation) applies = true;
            if (scope === 'ALL_UNITS_AT_BF' && sameLocation) applies = true;

            if (applies) {
              bonus += granted.type === 'DEBUFF_MIGHT' ? -amount : amount;
            }
          }
        }
      }
    }
  }

  return bonus;
}
