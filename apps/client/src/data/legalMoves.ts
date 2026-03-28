import type { BoardState, FreePlayCardInstance } from '@riftbound/shared';
import { Zone, CardStatus } from '@riftbound/engine';
import type { CardDefinition } from '@riftbound/engine';
import { useGameStore } from '../state/gameStore';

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
 * Get all legal moves for a player given the current board state.
 */
export function getLegalMoves(
  boardState: BoardState,
  playerId: string,
  cardDefs: Map<string, CardDefinition>,
  inChain: boolean = false,
  hasPriority: boolean = true,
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
  // In Riftbound, energyCost is the TOTAL rune cost. powerCost is how many of those
  // must match the card's domain (recycled instead of exhausted).
  const canAfford = (def: CardDefinition, _cardId?: string): { affordable: boolean; energyRunes: string[]; powerRune: string | null; reducedEnergyCost: number } => {
    const reduction = getCostReduction(def, boardState, playerId, cardDefs);
    const totalNeeded = Math.max(0, (def.energyCost ?? 0) - reduction);
    const powerNeeded = def.powerCost ?? 0;
    const energyOnly = Math.max(0, totalNeeded - powerNeeded); // runes that just get exhausted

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

  /**
   * Check if a battlefield has a restriction preventing unit play.
   */
  const canPlayUnitToBattlefield = (battlefieldId: string): boolean => {
    const bf = boardState.battlefields.find(b => b.id === battlefieldId);
    if (!bf) return true;
    const bfDef = cardDefs.get(bf.definitionId);
    if (!bfDef) return true;
    const bfText = bfDef.text ?? '';
    // "Units can't be played here"
    if (/Units can.t be played here/i.test(bfText)) return false;
    return true;
  };

  /**
   * Check if a unit can retreat (move from battlefield to base).
   * Blocked by "Units can't move to base" auras and "Units can't move from here to base" battlefield text.
   */
  const canMoveToBase = (_cardId: string, battlefieldId: string): boolean => {
    // Check all units on all battlefields for "can't move to base" aura
    for (const bf of boardState.battlefields) {
      for (const unitId of bf.units) {
        const unitCard = boardState.cards[unitId];
        if (!unitCard) continue;
        const unitDef = cardDefs.get(unitCard.definitionId);
        if (!unitDef) continue;
        if (/Units can.t move to base/i.test(unitDef.text ?? '')) return false;
      }
    }
    // Check the specific battlefield for "can't move from here to base"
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
      if (!/\[Reaction\]/i.test(def.text ?? '')) continue; // Only reactions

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

  // Move units to battlefields (from field, not on a battlefield yet)
  for (const cardId of player.field) {
    const card = boardState.cards[cardId];
    if (!card || card.status !== CardStatus.READY) continue;
    if (card.battlefieldId) continue; // Already on a battlefield
    const def = cardDefs.get(card.definitionId);
    if (!def || def.cardType !== 'UNIT') continue;

    for (const bf of boardState.battlefields) {
      // Check battlefield restriction: "Units can't be played here"
      if (!canPlayUnitToBattlefield(bf.id)) continue;
      moves.push({
        type: 'MOVE_TO_BATTLEFIELD', cardId, targetBattlefieldId: bf.id,
        description: `Move ${def.name} to ${bf.id}`,
      });
    }
  }

  // Move units between battlefields (only with Ganking keyword)
  for (const cardId of player.field) {
    const card = boardState.cards[cardId];
    if (!card || card.status !== CardStatus.READY) continue;
    if (!card.battlefieldId) continue; // Must be on a battlefield
    const hasGanking = card.keywords.includes('GANKING') || card.gearKeywords.includes('GANKING');
    if (!hasGanking) continue;
    const def = cardDefs.get(card.definitionId);
    if (!def) continue;

    for (const bf of boardState.battlefields) {
      if (bf.id === card.battlefieldId) continue; // Already there
      if (!canPlayUnitToBattlefield(bf.id)) continue;
      moves.push({
        type: 'MOVE_TO_BATTLEFIELD', cardId, targetBattlefieldId: bf.id,
        description: `Gank: Move ${def.name} to ${bf.id}`,
      });
    }
  }

  // Move units from battlefield back to field (retreat)
  for (const cardId of player.field) {
    const card = boardState.cards[cardId];
    if (!card || card.status !== CardStatus.READY) continue;
    if (!card.battlefieldId) continue;
    const def = cardDefs.get(card.definitionId);
    if (!def) continue;

    // Check "can't move to base" restrictions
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
 * Calculate total energy cost reduction for a card based on board state.
 * Checks card text patterns:
 * - "cost {N} less for each card in your trash" → graveyard count * N
 * - "cost {N} less for each card you've played this turn" → cardsPlayedThisTurn * N
 * - "[Legion] — I cost {N} less" → N if played a card this turn
 * - Aura from friendly units: "Energy costs for spells you play is reduced by {N}"
 */
export function getCostReduction(
  def: CardDefinition,
  boardState: BoardState,
  playerId: string,
  cardDefs: Map<string, CardDefinition>,
): number {
  let reduction = 0;
  const text = def.text ?? '';
  const player = boardState.players.find(p => p.id === playerId);
  if (!player) return 0;

  // "I cost {N} less for each card in your trash" — symbol count = spaces between cost/less
  const trashMatch = text.match(/I cost(\s+)less for each card in your trash/i);
  if (trashMatch) {
    const perCard = Math.max(1, trashMatch[1]?.length ?? 1);
    const graveyardSize = player.graveyard.length;
    reduction += perCard * graveyardSize;
  }

  // "I cost {N} less for each card you've played this turn"
  const playedMatch = text.match(/I cost(\s+)less for each card you.ve played this turn/i);
  if (playedMatch) {
    const perCard = Math.max(1, playedMatch[1]?.length ?? 1);
    const cardsPlayed = useGameStore.getState().cardsPlayedThisTurn[playerId] ?? 0;
    reduction += perCard * cardsPlayed;
  }

  // "[Legion] — I cost {N} less" — applies if you've played a card this turn
  const legionMatch = text.match(/\[Legion\].*I cost(\s+)less/i);
  if (legionMatch) {
    const cardsPlayed = useGameStore.getState().cardsPlayedThisTurn[playerId] ?? 0;
    if (cardsPlayed > 0) {
      reduction += Math.max(1, legionMatch[1]?.length ?? 1);
    }
  }

  // Aura: "Energy costs for spells you play is reduced by {N}" from friendly units at battlefields
  if (def.cardType === 'SPELL') {
    for (const bf of boardState.battlefields) {
      for (const unitId of bf.units) {
        const unitCard = boardState.cards[unitId];
        if (!unitCard || unitCard.ownerId !== playerId) continue;
        const unitDef = cardDefs.get(unitCard.definitionId);
        if (!unitDef) continue;
        const unitText = unitDef.text ?? '';
        const auraMatch = unitText.match(/Energy costs? for spells you play is reduced by(\s+)/i);
        if (auraMatch) {
          reduction += Math.max(1, auraMatch[1]?.length ?? 1);
        }
      }
    }
  }

  // Apply minimum: "to a minimum of {N}" — symbols appear as spaces, default minimum to 0
  const minMatch = text.match(/to a minimum of\s+(\S*)/i);
  if (minMatch) {
    const minParsed = parseInt(minMatch[1] ?? '', 10);
    const minimumCost = isNaN(minParsed) ? 0 : minParsed;
    const baseCost = def.energyCost ?? 0;
    const maxReduction = baseCost - minimumCost;
    reduction = Math.min(reduction, Math.max(0, maxReduction));
  }

  return reduction;
}

/**
 * Get effective might of a unit (base + modifiers + gear + dynamic might).
 */
export function getEffectiveMight(
  card: FreePlayCardInstance,
  def: CardDefinition,
  boardState?: BoardState,
): number {
  const baseMight = def.might ?? 0;
  let dynamicBonus = 0;

  // Dynamic might: "My Might is increased by your points"
  if (boardState && /My Might is increased by your points/i.test(def.text ?? '')) {
    const player = boardState.players.find(p => p.id === card.ownerId);
    if (player) dynamicBonus += player.score;
  }

  // Dynamic might: "My Might is increased by the number of cards in your trash"
  if (boardState && /My Might is increased by the number of cards in your trash/i.test(def.text ?? '')) {
    const player = boardState.players.find(p => p.id === card.ownerId);
    if (player) dynamicBonus += player.graveyard.length;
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

    // Stunned units deal 0 combat damage
    if (card.statusMarkers.includes('STUNNED')) continue;

    let might = getEffectiveMight(card, def, boardState);

    // Assault bonus when attacking (adds to damage dealt)
    if (attacking) {
      const assaultMatch = [...card.keywords, ...card.gearKeywords]
        .find(k => k.startsWith('ASSAULT'));
      if (assaultMatch) {
        const val = parseInt(assaultMatch.split(' ')[1] ?? '1', 10);
        might += val;
      }
    }

    // Note: Shield is NOT included here — it's a defensive HP bonus, not damage dealt.
    // Shield is applied in combat.ts when calculating unit HP for damage distribution.

    total += Math.max(0, might);
  }

  return total;
}
