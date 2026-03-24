import type { BoardState, FreePlayCardInstance } from '@riftbound/shared';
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

  // Check if a card is affordable
  // In Riftbound, energyCost is the TOTAL rune cost. powerCost is how many of those
  // must match the card's domain (recycled instead of exhausted).
  const canAfford = (def: CardDefinition): { affordable: boolean; energyRunes: string[]; powerRune: string | null } => {
    const totalNeeded = def.energyCost ?? 0;
    const powerNeeded = def.powerCost ?? 0;
    const energyOnly = totalNeeded - powerNeeded; // runes that just get exhausted

    if (readyRuneCount < totalNeeded) return { affordable: false, energyRunes: [], powerRune: null };

    // Find matching rune for power
    let powerRune: string | null = null;
    const cardDomains = def.domains ?? [];
    if (powerNeeded > 0) {
      const matchingRunes = readyRunes.filter(id => {
        const domain = getRuneDomain(id);
        return domain && cardDomains.includes(domain as any);
      });
      if (matchingRunes.length < powerNeeded) return { affordable: false, energyRunes: [], powerRune: null };
      powerRune = matchingRunes[0] ?? null;
    }

    // Remaining runes for energy (exhausted, not recycled)
    const availableForEnergy = readyRunes.filter(id => id !== powerRune);
    if (availableForEnergy.length < energyOnly) return { affordable: false, energyRunes: [], powerRune: null };

    return {
      affordable: true,
      energyRunes: availableForEnergy.slice(0, energyOnly),
      powerRune,
    };
  };

  // ── During chain: only reaction spells ──
  if (inChain) {
    for (const cardId of player.hand) {
      const card = boardState.cards[cardId];
      if (!card) continue;
      const def = cardDefs.get(card.definitionId);
      if (!def || def.cardType !== 'SPELL') continue;
      if (!/\[Reaction\]/i.test(def.text ?? '')) continue; // Only reactions

      const { affordable, energyRunes, powerRune } = canAfford(def);
      if (!affordable) continue;

      moves.push({
        type: 'PLAY_SPELL', cardId, description: `Play ${def.name} (Reaction)`,
        energyCost: def.energyCost, powerCost: def.powerCost,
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

    const { affordable, energyRunes, powerRune } = canAfford(def);
    if (!affordable) continue;

    moves.push({
      type: 'PLAY_UNIT', cardId, description: `Play ${def.name} (${def.energyCost}${def.powerCost ? ' [' + def.powerCost + 'P]' : ''})`,
      energyCost: def.energyCost, powerCost: def.powerCost,
      runeIdsForEnergy: energyRunes, runeIdForPower: powerRune ?? undefined,
    });
  }

  // Play spells from hand (Action spells only during your turn)
  for (const cardId of player.hand) {
    const card = boardState.cards[cardId];
    if (!card) continue;
    const def = cardDefs.get(card.definitionId);
    if (!def || def.cardType !== 'SPELL') continue;

    const { affordable, energyRunes, powerRune } = canAfford(def);
    if (!affordable) continue;

    moves.push({
      type: 'PLAY_SPELL', cardId, description: `Play ${def.name}`,
      energyCost: def.energyCost, powerCost: def.powerCost,
      runeIdsForEnergy: energyRunes, runeIdForPower: powerRune ?? undefined,
    });
  }

  // Play champion from legend zone
  const champCard = boardState.cards[player.championInstanceId];
  if (champCard && champCard.zone === Zone.LEGEND_ZONE) {
    const def = cardDefs.get(champCard.definitionId);
    if (def) {
      const { affordable, energyRunes, powerRune } = canAfford(def);
      if (affordable) {
        moves.push({
          type: 'PLAY_CHAMPION', cardId: player.championInstanceId,
          description: `Play champion ${def.name}`,
          energyCost: def.energyCost, powerCost: def.powerCost,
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
      moves.push({
        type: 'MOVE_TO_BATTLEFIELD', cardId, targetBattlefieldId: bf.id,
        description: `Gank: Move ${def.name} to ${bf.id}`,
      });
    }
  }

  // Move units from battlefield back to field
  for (const cardId of player.field) {
    const card = boardState.cards[cardId];
    if (!card || card.status !== CardStatus.READY) continue;
    if (!card.battlefieldId) continue;
    const def = cardDefs.get(card.definitionId);
    if (!def) continue;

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
 * Get effective might of a unit (base + modifiers + gear).
 */
export function getEffectiveMight(card: FreePlayCardInstance, def: CardDefinition): number {
  const baseMight = def.might ?? 0;
  return baseMight + card.mightModifier + card.gearMightBonus;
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

    let might = getEffectiveMight(card, def);

    // Assault bonus when attacking
    if (attacking) {
      const assaultMatch = [...card.keywords, ...card.gearKeywords]
        .find(k => k.startsWith('ASSAULT'));
      if (assaultMatch) {
        const val = parseInt(assaultMatch.split(' ')[1] ?? '1', 10);
        might += val;
      }
    }

    // Shield bonus when defending
    if (!attacking) {
      const shieldMatch = [...card.keywords, ...card.gearKeywords]
        .find(k => k.startsWith('SHIELD'));
      if (shieldMatch) {
        const val = parseInt(shieldMatch.split(' ')[1] ?? '1', 10);
        might += val;
      }
    }

    total += Math.max(0, might);
  }

  return total;
}
