import { Game, CardRegistry, Domain, CardType, Rarity, SpellSpeed } from '../src/index.js';
import type { CreateGameOptions, PlayerSetup, CardDefinition } from '../src/index.js';

/**
 * Create a minimal card definition for testing.
 */
export function makeCardDef(overrides: Partial<CardDefinition> & { id: string; name: string }): CardDefinition {
  return {
    cardType: CardType.UNIT,
    set: 'TEST',
    collectorNumber: '001',
    domains: [Domain.FURY],
    rarity: Rarity.COMMON,
    energyCost: 0,
    powerCost: 0,
    might: 1,
    keywords: [],
    abilities: [],
    text: '',
    flavorText: '',
    spellSpeed: null,
    imageUrl: '',
    thumbnailUrl: '',
    artist: 'Test',
    championName: null,
    isSignature: false,
    ...overrides,
  };
}

/**
 * Create a test game with two players, each having basic decks.
 */
export function createTestGame(seed = 42): { game: Game; registry: CardRegistry } {
  const registry = new CardRegistry();

  // Register test cards
  const legend1 = makeCardDef({ id: 'legend-1', name: 'Test Legend 1', cardType: CardType.LEGEND, might: null });
  const legend2 = makeCardDef({ id: 'legend-2', name: 'Test Legend 2', cardType: CardType.LEGEND, might: null });
  const champion1 = makeCardDef({ id: 'champion-1', name: 'Test Champion 1', might: 5, championName: 'TestChamp1' });
  const champion2 = makeCardDef({ id: 'champion-2', name: 'Test Champion 2', might: 5, championName: 'TestChamp2' });
  const unit1 = makeCardDef({ id: 'unit-1', name: 'Test Unit 1', energyCost: 2, might: 3 });
  const unit2 = makeCardDef({ id: 'unit-2', name: 'Test Unit 2', energyCost: 3, might: 4 });
  const spell1 = makeCardDef({ id: 'spell-1', name: 'Test Spell', cardType: CardType.SPELL, energyCost: 1, might: null, spellSpeed: SpellSpeed.ACTION });
  const rune = makeCardDef({ id: 'rune-1', name: 'Test Rune', cardType: CardType.RUNE, might: null });
  const bf1 = makeCardDef({ id: 'bf-1', name: 'Test Battlefield 1', cardType: CardType.BATTLEFIELD, might: null });
  const bf2 = makeCardDef({ id: 'bf-2', name: 'Test Battlefield 2', cardType: CardType.BATTLEFIELD, might: null });

  registry.registerAll([legend1, legend2, champion1, champion2, unit1, unit2, spell1, rune, bf1, bf2]);

  // Build decks (40 cards each: mix of units and spells)
  const mainDeck1: string[] = [];
  const mainDeck2: string[] = [];
  for (let i = 0; i < 37; i++) {
    mainDeck1.push(i % 3 === 0 ? 'spell-1' : i % 2 === 0 ? 'unit-1' : 'unit-2');
    mainDeck2.push(i % 3 === 0 ? 'spell-1' : i % 2 === 0 ? 'unit-1' : 'unit-2');
  }
  mainDeck1.unshift('champion-1');
  mainDeck1.push('unit-1', 'unit-1');
  mainDeck2.unshift('champion-2');
  mainDeck2.push('unit-2', 'unit-2');

  // Rune decks (12 each)
  const runeDeck = Array.from({ length: 12 }, () => 'rune-1');

  const player1: PlayerSetup = {
    id: 'player-1',
    name: 'Alice',
    legendDefinitionId: 'legend-1',
    chosenChampionDefinitionId: 'champion-1',
    domains: [Domain.FURY, Domain.MIND],
    mainDeckDefinitionIds: mainDeck1,
    runeDeckDefinitionIds: runeDeck,
    battlefieldDefinitionIds: ['bf-1', 'bf-2'],
  };

  const player2: PlayerSetup = {
    id: 'player-2',
    name: 'Bob',
    legendDefinitionId: 'legend-2',
    chosenChampionDefinitionId: 'champion-2',
    domains: [Domain.CALM, Domain.BODY],
    mainDeckDefinitionIds: mainDeck2,
    runeDeckDefinitionIds: runeDeck,
    battlefieldDefinitionIds: ['bf-1', 'bf-2'],
  };

  const options: CreateGameOptions = {
    id: 'test-game',
    seed,
    players: [player1, player2],
  };

  const game = new Game(options, registry.getMap());
  return { game, registry };
}
