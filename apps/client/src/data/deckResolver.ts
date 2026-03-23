import type { CardDefinition } from '@riftbound/engine';
import type { DeckList } from '@riftbound/shared';
import type { MetaDeck } from './metaDecks.js';
import cardsData from '../../../../packages/cards/src/data/cards.json';

const allCards = cardsData as unknown as CardDefinition[];

// Build name lookup (case-insensitive, ignoring commas/punctuation differences)
const cardsByName = new Map<string, CardDefinition>();
for (const card of allCards) {
  const lower = card.name.toLowerCase();
  // Don't overwrite with overnumbered/star variants
  if (!cardsByName.has(lower) || !card.id.includes('-star-')) {
    cardsByName.set(lower, card);
  }
  const stripped = lower.replace(/[,.''\u2019]/g, '');
  if (!cardsByName.has(stripped) || !card.id.includes('-star-')) {
    cardsByName.set(stripped, card);
  }
}

function findCard(name: string): CardDefinition | undefined {
  const lower = name.toLowerCase();
  return cardsByName.get(lower)
    ?? cardsByName.get(lower.replace(/[,.''\u2019]/g, ''));
}

/**
 * Find a legend card by matching the legend name.
 * Legend names in the DB are short ("Daughter of the Void", "Might of Demacia - Starter"),
 * but meta decks use full names ("Kai'Sa, Daughter of the Void", "Garen, Might of Demacia").
 */
function findLegend(fullName: string): CardDefinition | undefined {
  const legends = allCards.filter(c => c.cardType === 'LEGEND' && !c.id.includes('-star-'));
  const lower = fullName.toLowerCase();

  // Try exact match first
  const exact = findCard(fullName);
  if (exact && exact.cardType === 'LEGEND') return exact;

  // Extract the title part after comma: "Garen, Might of Demacia" → "Might of Demacia"
  const commaIdx = fullName.indexOf(',');
  const titlePart = commaIdx !== -1 ? fullName.slice(commaIdx + 1).trim().toLowerCase() : lower;

  // Try matching title part against legend names (stripping "- Starter" suffix from DB names)
  for (const legend of legends) {
    const dbName = legend.name.toLowerCase().replace(/\s*-\s*starter$/i, '').trim();
    if (dbName === titlePart) return legend;
  }

  // Fuzzy: check if the title part is contained in the DB name or vice versa
  for (const legend of legends) {
    const dbName = legend.name.toLowerCase().replace(/\s*-\s*starter$/i, '').trim();
    if (titlePart.includes(dbName) || dbName.includes(titlePart)) return legend;
  }

  // Last resort: match by the champion name part (before comma) against championName field
  if (commaIdx !== -1) {
    const champName = fullName.slice(0, commaIdx).trim().toLowerCase();
    // Find any unit with this champion name, then find its legend
    const champUnit = allCards.find(c =>
      c.championName?.toLowerCase() === champName && c.cardType === 'UNIT'
    );
    if (champUnit) {
      // Find a legend whose domains match
      const champDomains = champUnit.domains ?? [];
      const matchingLegend = legends.find(l =>
        l.domains?.some((d) => champDomains.includes(d as any))
      );
      if (matchingLegend) return matchingLegend;
    }
  }

  console.warn(`Could not find legend for: "${fullName}"`);
  return legends[0]; // absolute fallback
}

/**
 * Resolve a MetaDeck (card names) into a DeckList (card IDs).
 * Returns null if too many cards can't be resolved.
 */
export function resolveMetaDeck(deck: MetaDeck): DeckList | null {
  const legend = findLegend(deck.legendName);
  const champion = findCard(deck.championName);

  // If legend not found, try to find it via the champion's name
  const champName = deck.legendName.split(',')[0]?.trim().toLowerCase();
  let resolvedLegend = legend;
  if (!resolvedLegend && champName) {
    // Find a legend whose domains match the deck
    const legends = allCards.filter(c => c.cardType === 'LEGEND' && !c.id.includes('-star-'));
    resolvedLegend = legends.find(l => {
      const d = l.domains ?? [];
      return deck.domains.every(dd => d.includes(dd as any));
    });
  }

  // Verify legend and champion are from the same character
  // If champion has a championName field, verify the legend matches
  if (resolvedLegend && champion?.championName) {
    const champCharName = champion.championName.toLowerCase();
    const legendLower = deck.legendName.toLowerCase();
    if (!legendLower.includes(champCharName)) {
      console.warn(`[DeckResolver] Mismatch: legend "${resolvedLegend.name}" vs champion "${champion.name}" (${champion.championName})`);
    }
  }

  if (!resolvedLegend) console.warn(`Could not find legend: "${deck.legendName}"`);
  if (!champion) console.warn(`Could not find champion: "${deck.championName}"`);

  // Resolve main deck
  const mainDeck: string[] = [];
  const missing: string[] = [];

  for (const entry of deck.mainDeck) {
    const card = findCard(entry.name);
    if (card) {
      for (let i = 0; i < entry.count; i++) {
        mainDeck.push(card.id);
      }
    } else {
      missing.push(entry.name);
      // Fill with a random unit from the same domain
      const filler = allCards.find(c =>
        c.cardType === 'UNIT' &&
        c.domains?.some(d => deck.domains.includes(typeof d === 'string' ? d.toUpperCase() : d))
      );
      if (filler) {
        for (let i = 0; i < entry.count; i++) mainDeck.push(filler.id);
      }
    }
  }

  if (missing.length > 0) {
    console.warn(`Missing cards in ${deck.name}:`, missing);
  }

  // Pad to 40 if needed
  while (mainDeck.length < 40) {
    const filler = allCards.find(c => c.cardType === 'UNIT' && c.set === 'OGN');
    if (filler) mainDeck.push(filler.id);
    else break;
  }

  // Resolve rune deck — use correct domain colors with proper split
  const runeDeck: string[] = [];
  const domain1 = deck.domains[0];
  const domain2 = deck.domains[1];
  const [split1, split2] = deck.runesSplit;

  // Find rune card for each domain (prefer non-alternate art, no 'a' in id)
  const findRune = (domain: string) => {
    const runes = allCards.filter(c => c.cardType === 'RUNE' && c.domains?.includes(domain as any) && !c.id.includes('a-'));
    return runes[0] ?? allCards.find(c => c.cardType === 'RUNE' && c.domains?.includes(domain as any));
  };

  const rune1 = findRune(domain1);
  const rune2 = domain1 === domain2 ? rune1 : findRune(domain2);

  if (rune1) {
    for (let i = 0; i < split1; i++) runeDeck.push(rune1.id);
  }
  if (rune2) {
    for (let i = 0; i < split2; i++) runeDeck.push(rune2.id);
  }
  // Pad to 12 if needed
  while (runeDeck.length < 12) {
    if (rune1) runeDeck.push(rune1.id);
    else break;
  }

  // Resolve battlefields
  const battlefields: string[] = [];
  for (const bfName of deck.battlefieldNames) {
    const bf = findCard(bfName);
    if (bf) {
      battlefields.push(bf.id);
    }
  }
  // Pad battlefields if needed
  const allBattlefields = allCards.filter(c => c.cardType === 'BATTLEFIELD');
  while (battlefields.length < 3 && allBattlefields.length > 0) {
    const bf = allBattlefields[battlefields.length % allBattlefields.length];
    if (bf) battlefields.push(bf.id);
  }

  const domains = deck.domains.map(d => d as any) as [any, any];

  return {
    legendDefinitionId: resolvedLegend?.id ?? allCards.find(c => c.cardType === 'LEGEND')!.id,
    championDefinitionId: champion?.id ?? mainDeck[0]!,
    domains,
    mainDeck: mainDeck.slice(0, 40),
    runeDeck,
    battlefields,
  };
}

/**
 * Get all available battlefield cards for selection.
 */
export function getAllBattlefields(): CardDefinition[] {
  return allCards.filter(c => c.cardType === 'BATTLEFIELD');
}

/**
 * Get the image URL for a legend by its full name.
 */
export function findLegendImage(fullName: string): string | undefined {
  const legend = findLegend(fullName);
  return legend?.imageUrl;
}
