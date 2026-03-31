import type { RawGistCard } from './types.js';
import type { RiotGalleryCard } from './riot-scraper.js';

// We define the output type locally to avoid build-order dependency issues.
// This matches the CardDefinition interface in @riftbound/engine.

export interface NormalizedCard {
  id: string;
  name: string;
  set: string;
  collectorNumber: string;
  cardType: string;
  domains: string[];
  rarity: string;
  energyCost: number;
  powerCost: number;
  might: number | null;
  keywords: { keyword: string; value: number | null }[];
  abilities: never[];
  text: string;
  flavorText: string;
  spellSpeed: string | null;
  imageUrl: string;
  thumbnailUrl: string;
  artist: string;
  championName: string | null;
  isSignature: boolean;
}

const DOMAIN_MAP: Record<string, string> = {
  fury: 'FURY',
  calm: 'CALM',
  mind: 'MIND',
  body: 'BODY',
  chaos: 'CHAOS',
  order: 'ORDER',
};

const CARD_TYPE_MAP: Record<string, string> = {
  unit: 'UNIT',
  spell: 'SPELL',
  gear: 'GEAR',
  legend: 'LEGEND',
  battlefield: 'BATTLEFIELD',
  rune: 'RUNE',
};

const RARITY_MAP: Record<string, string> = {
  common: 'COMMON',
  uncommon: 'UNCOMMON',
  rare: 'RARE',
  epic: 'EPIC',
  showcase: 'SHOWCASE',
};

// Known keywords to extract from card text
const KEYWORD_PATTERNS: { keyword: string; pattern: RegExp }[] = [
  { keyword: 'SHIELD', pattern: /Shield\s*(\d+)?/i },
  { keyword: 'ASSAULT', pattern: /Assault\s*(\d+)?/i },
  { keyword: 'TANK', pattern: /\bTank\b/i },
  { keyword: 'ACCELERATE', pattern: /\bAccelerate\b/i },
  { keyword: 'GANKING', pattern: /\bGanking\b/i },
  { keyword: 'REACTION', pattern: /\bReaction\b/i },
  { keyword: 'QUICK_DRAW', pattern: /Quick[\s-]?Draw/i },
  { keyword: 'DEATHKNELL', pattern: /\bDeathknell\b/i },
  { keyword: 'DEFLECT', pattern: /\bDeflect\b/i },
  { keyword: 'LEGION', pattern: /\bLegion\b/i },
];

/**
 * Extract Might value from card text.
 * In Riftbound, Might is typically shown as a stat on unit cards.
 * The gist may include it in the text or as a separate field.
 */
function extractMight(card: RawGistCard): number | null {
  const primaryType = card.cardType[0]?.id;
  if (primaryType !== 'unit') return null;

  // Look for Might pattern in accessibility text or card text
  const mightMatch = card.cardImage.accessibilityText?.match(/Might[:\s]*(\d+)/i)
    ?? card.text?.match(/Might[:\s]*(\d+)/i);

  if (mightMatch?.[1]) return parseInt(mightMatch[1], 10);

  // Default might for units without explicit value
  return 1;
}

/**
 * Extract keywords from card text.
 */
function extractKeywords(text: string): { keyword: string; value: number | null }[] {
  const keywords: { keyword: string; value: number | null }[] = [];

  for (const { keyword, pattern } of KEYWORD_PATTERNS) {
    const match = text.match(pattern);
    if (match) {
      const value = match[1] ? parseInt(match[1], 10) : null;
      keywords.push({ keyword, value });
    }
  }

  return keywords;
}

/**
 * Extract raw text from a field that might be a string or a richText object.
 * Riot gallery uses: { label: "Ability", richText: { type: "html", body: "<p>...</p>" } }
 */
function extractRawText(text: unknown): string {
  if (typeof text === 'string') return text;
  if (text && typeof text === 'object') {
    const obj = text as Record<string, unknown>;
    // { richText: { body: "..." } }
    if (obj['richText'] && typeof obj['richText'] === 'object') {
      const rt = obj['richText'] as Record<string, unknown>;
      if (typeof rt['body'] === 'string') return rt['body'];
    }
    // { body: "..." }
    if (typeof obj['body'] === 'string') return obj['body'];
    // { value: "..." }
    if (typeof obj['value'] === 'string') return obj['value'];
  }
  return '';
}

/**
 * Strip HTML tags from text.
 */
function stripHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    // Extract numbers from :rb_energy_N: / :rb_power_N: tokens (gist format)
    .replace(/:rb_energy_(\d+):/g, '$1')
    .replace(/:rb_power_(\d+):/g, '$1')
    .replace(/:rb_rune_rainbow:/g, '1')  // rainbow rune = 1 power of any domain
    .replace(/:rb_rune_\w+:/g, '')       // domain-specific rune icons (cosmetic)
    .replace(/:rb_exhaust:/g, '')         // exhaust icon
    .replace(/:rb_might:/g, 'Might')
    .replace(/:rb_energy:/g, 'Energy')
    .replace(/:rb_power:/g, 'Power')
    .replace(/:rb_\w+:/g, '')  // strip any remaining :rb_xxx: tokens
    .trim();
}

/**
 * Determine if a card is a champion-related card.
 */
function extractChampionName(card: RawGistCard): string | null {
  // Champion cards often have a comma in the name: "Annie, Fiery"
  const primaryType = card.cardType[0]?.id;
  if (primaryType === 'legend' || primaryType === 'unit') {
    const parts = card.name.split(',');
    if (parts.length > 1) return parts[0]!.trim();
  }
  return null;
}

/**
 * Normalize a raw gist card to our canonical format.
 */
export function normalizeCard(raw: RawGistCard): NormalizedCard {
  const cleanText = stripHtml(raw.text || '');
  const primaryType = raw.cardType[0]?.id ?? 'unit';

  return {
    id: raw.id,
    name: raw.name,
    set: raw.set,
    collectorNumber: String(raw.collectorNumber),
    cardType: CARD_TYPE_MAP[primaryType] ?? 'UNIT',
    domains: raw.domains.map(d => DOMAIN_MAP[d.id] ?? d.id.toUpperCase()),
    rarity: RARITY_MAP[raw.rarity.id] ?? 'COMMON',
    energyCost: raw.energy ?? 0,
    powerCost: raw.power ?? 0,
    might: extractMight(raw),
    keywords: extractKeywords(cleanText),
    abilities: [],
    text: cleanText,
    flavorText: '',
    spellSpeed: primaryType === 'spell' ? 'ACTION' : null,
    imageUrl: raw.cardImage?.url ?? '',
    thumbnailUrl: raw.cardImage?.url ?? '',
    artist: raw.illustrator?.join(', ') ?? 'Unknown',
    championName: extractChampionName(raw),
    isSignature: false,
  };
}

/**
 * Normalize an array of raw gist cards.
 */
export function normalizeCards(rawCards: RawGistCard[]): NormalizedCard[] {
  return rawCards.map(normalizeCard);
}

// ── Riot Gallery Card Normalization ──

/**
 * Normalize a card from the official Riot card gallery.
 * The gallery uses a nested structure:
 *   set.value.id, domain.values[].id, cardType.type[].id, rarity.value.id
 */
export function normalizeRiotCard(raw: RiotGalleryCard): NormalizedCard {
  const rawText = extractRawText(raw.text);
  const cleanText = stripHtml(rawText);

  // Extract card type from nested structure
  const rawCardType = raw.cardType?.type?.[0]?.id ?? 'unit';
  const cardType = CARD_TYPE_MAP[rawCardType] ?? rawCardType.toUpperCase();

  // Extract domains from nested structure (can have multiple)
  const domains: string[] = [];
  if (raw.domain?.values) {
    for (const d of raw.domain.values) {
      const mapped = DOMAIN_MAP[d.id] ?? d.id.toUpperCase();
      domains.push(mapped);
    }
  }

  // Extract set ID from nested structure
  const setId = raw.set?.value?.id ?? 'UNKNOWN';

  // Extract rarity from nested structure
  const rarityId = raw.rarity?.value?.id ?? 'common';

  // Determine champion name
  let championName: string | null = null;
  if (cardType === 'LEGEND' || cardType === 'UNIT') {
    const parts = raw.name.split(',');
    if (parts.length > 1) championName = parts[0]!.trim();
  }

  // Determine spell speed from text
  let spellSpeed: string | null = null;
  if (cardType === 'SPELL') {
    if (/\[Reaction\]/i.test(cleanText)) {
      spellSpeed = 'REACTION';
    } else {
      spellSpeed = 'ACTION';
    }
  }

  // Extract numeric values - might be plain numbers or {label, value} objects
  const energyCost = unwrapNumber(raw.energy);
  const might = unwrapNumber(raw.might);
  const powerCost = unwrapNumber((raw as any).power) ?? 0;

  return {
    id: raw.id,
    name: raw.name,
    set: setId,
    collectorNumber: String(raw.collectorNumber),
    cardType,
    domains,
    rarity: RARITY_MAP[rarityId] ?? 'COMMON',
    energyCost: energyCost ?? 0,
    powerCost,
    might,
    keywords: extractKeywords(cleanText),
    abilities: [],
    text: cleanText,
    flavorText: '',
    spellSpeed,
    imageUrl: raw.cardImage?.url ?? '',
    thumbnailUrl: raw.cardImage?.url ?? '',
    artist: extractArtist(raw.illustrator),
    championName,
    isSignature: false,
  };
}

/**
 * Unwrap a value that might be a plain number or a {label, value} object.
 */
function unwrapNumber(val: unknown): number | null {
  if (typeof val === 'number') return val;
  if (val === null || val === undefined) return null;
  if (typeof val === 'object' && val !== null) {
    const obj = val as Record<string, unknown>;
    // Direct number value: { value: 5 }
    if ('value' in obj && typeof obj['value'] === 'number') return obj['value'];
    if ('value' in obj && obj['value'] === null) return null;
    // Nested object value: { value: { id: 3, label: "3" } }
    if ('value' in obj && typeof obj['value'] === 'object' && obj['value'] !== null) {
      const inner = obj['value'] as Record<string, unknown>;
      if ('id' in inner && typeof inner['id'] === 'number') return inner['id'];
    }
    // Direct id: { id: 3 }
    if ('id' in obj && typeof obj['id'] === 'number') return obj['id'];
  }
  return null;
}

function extractArtist(illustrator: unknown): string {
  if (Array.isArray(illustrator)) {
    // Could be array of strings or array of objects
    return illustrator
      .map(i => (typeof i === 'string' ? i : (i as { name?: string })?.name ?? ''))
      .filter(Boolean)
      .join(', ') || 'Unknown';
  }
  if (typeof illustrator === 'string') return illustrator;
  return 'Unknown';
}

/**
 * Normalize an array of Riot gallery cards.
 */
export function normalizeRiotCards(rawCards: RiotGalleryCard[]): NormalizedCard[] {
  return rawCards.map(normalizeRiotCard);
}
