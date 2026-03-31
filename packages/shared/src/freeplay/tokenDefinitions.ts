import type { CardDefinition } from '@riftbound/engine';

/**
 * Token definitions for cards created by game effects.
 *
 * The definitionId convention must match what the engine handlers generate:
 *   - Unit tokens:  `token-${name.toLowerCase().replace(/\s+/g, '-')}-${might}`
 *   - Gear tokens:  `token-${name.toLowerCase().replace(/\s+/g, '-')}`
 *
 * See packages/engine/src/effects/handlers.ts — resolveCreateUnitToken / resolveCreateGearToken.
 */
const TOKEN_DEFINITIONS: CardDefinition[] = [
  // ── Unit tokens ──
  {
    id: 'token-recruit-1',
    name: 'Recruit',
    cardType: 'UNIT' as CardDefinition['cardType'],
    domains: [],
    set: 'TOKEN',
    collectorNumber: 'T001',
    rarity: 'COMMON' as CardDefinition['rarity'],
    energyCost: 0,
    powerCost: 0,
    might: 1,
    keywords: [],
    abilities: [],
    text: '',
    flavorText: 'A fresh conscript ready to fight.',
    spellSpeed: null,
    imageUrl: '',
    thumbnailUrl: '',
    artist: '',
    championName: null,
    isSignature: false,
  },
  {
    id: 'token-sand-soldier-2',
    name: 'Sand Soldier',
    cardType: 'UNIT' as CardDefinition['cardType'],
    domains: [],
    set: 'TOKEN',
    collectorNumber: 'T002',
    rarity: 'COMMON' as CardDefinition['rarity'],
    energyCost: 0,
    powerCost: 0,
    might: 2,
    keywords: [],
    abilities: [],
    text: '',
    flavorText: 'Formed from the desert itself.',
    spellSpeed: null,
    imageUrl: '',
    thumbnailUrl: '',
    artist: '',
    championName: null,
    isSignature: false,
  },
  {
    id: 'token-mech-3',
    name: 'Mech',
    cardType: 'UNIT' as CardDefinition['cardType'],
    domains: [],
    set: 'TOKEN',
    collectorNumber: 'T003',
    rarity: 'COMMON' as CardDefinition['rarity'],
    energyCost: 0,
    powerCost: 0,
    might: 3,
    keywords: [],
    abilities: [],
    text: '',
    flavorText: 'Assembled from salvaged parts.',
    spellSpeed: null,
    imageUrl: '',
    thumbnailUrl: '',
    artist: '',
    championName: null,
    isSignature: false,
  },
  {
    id: 'token-bird-1',
    name: 'Bird',
    cardType: 'UNIT' as CardDefinition['cardType'],
    domains: [],
    set: 'TOKEN',
    collectorNumber: 'T004',
    rarity: 'COMMON' as CardDefinition['rarity'],
    energyCost: 0,
    powerCost: 0,
    might: 1,
    keywords: [],
    abilities: [],
    text: '',
    flavorText: 'A loyal messenger of the skies.',
    spellSpeed: null,
    imageUrl: '',
    thumbnailUrl: '',
    artist: '',
    championName: null,
    isSignature: false,
  },
  {
    id: 'token-sprite-3',
    name: 'Sprite',
    cardType: 'UNIT' as CardDefinition['cardType'],
    domains: [],
    set: 'TOKEN',
    collectorNumber: 'T005',
    rarity: 'COMMON' as CardDefinition['rarity'],
    energyCost: 0,
    powerCost: 0,
    might: 3,
    keywords: [],
    abilities: [],
    text: '',
    flavorText: 'A fleeting spirit of the wild.',
    spellSpeed: null,
    imageUrl: '',
    thumbnailUrl: '',
    artist: '',
    championName: null,
    isSignature: false,
  },

  // ── Gear tokens ──
  {
    id: 'token-gold',
    name: 'Gold',
    cardType: 'GEAR' as CardDefinition['cardType'],
    domains: [],
    set: 'TOKEN',
    collectorNumber: 'TG01',
    rarity: 'COMMON' as CardDefinition['rarity'],
    energyCost: 0,
    powerCost: 0,
    might: null,
    keywords: [],
    abilities: [],
    text: '[Reaction] Kill this: Add 1 energy.',
    flavorText: 'Riches from the rift.',
    spellSpeed: null,
    imageUrl: 'https://cmsassets.rgpub.io/sanity/images/dsfx7636/game_data_live/e878c39b562a4e870e93b819c6d85cdf3fdc5238-744x1039.png',
    thumbnailUrl: 'https://cmsassets.rgpub.io/sanity/images/dsfx7636/game_data_live/e878c39b562a4e870e93b819c6d85cdf3fdc5238-744x1039.png',
    artist: '',
    championName: null,
    isSignature: false,
    structuredAbilities: [
      {
        id: 'gold-sacrifice',
        trigger: { kind: 'ACTIVATED' },
        cost: { type: 'SACRIFICE_SELF' },
        condition: null,
        effects: [{ type: 'READY_RUNE' }],
        text: 'Kill this: Add 1 energy (any color).',
      },
    ],
  } as any,
];

/** Returns all token CardDefinitions. */
export function getTokenDefinitions(): CardDefinition[] {
  return TOKEN_DEFINITIONS;
}

/** Registers all token definitions into a CardDefinition map. */
export function registerTokenDefinitions(cardDefs: Map<string, CardDefinition>): void {
  for (const def of TOKEN_DEFINITIONS) {
    cardDefs.set(def.id, def);
  }
}
