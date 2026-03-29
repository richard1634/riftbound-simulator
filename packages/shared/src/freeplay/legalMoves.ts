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
    if (ability.condition?.kind === 'LEGION') {
      const cardsPlayed = cardsPlayedThisTurn[playerId] ?? 0;
      if (cardsPlayed === 0) continue;
    }

    for (const effect of ability.effects ?? []) {
      if (effect.type !== 'COST_REDUCTION') continue;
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
        // MIGHTY_UNIT_COUNT, HOLDING_SCORE_THIS_TURN, SACRIFICED_UNIT_COST
        // are CUSTOM kinds that remain unimplemented (rare, complex board state)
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
        if (!unitCard || unitCard.ownerId !== playerId) continue;
        const unitDef = cardDefs.get(unitCard.definitionId);
        if (!unitDef) continue;
        for (const ability of (unitDef as any).structuredAbilities ?? []) {
          if (ability.condition?.kind === 'SELF_AT_BATTLEFIELD' && unitCard.battlefieldId) {
            for (const eff of ability.effects ?? []) {
              if (eff.type === 'COST_MODIFIER_AURA' && eff.friendlySpellReduction) {
                reduction += eff.amount ?? 1;
              }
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
