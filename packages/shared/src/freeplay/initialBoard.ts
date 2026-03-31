import { Zone, CardStatus } from '@riftbound/engine';
import { SeededRNG } from '@riftbound/engine';
import type { BoardState, FreePlayPlayerState, FreePlayCardInstance, FreePlayBattlefieldState } from './boardState.js';
import type { DeckList } from './deckList.js';

/**
 * Create the initial board state from two deck lists.
 * Shuffles decks, places legends, and sets up battlefields.
 */
export function createInitialBoard(
  roomCode: string,
  player1: { id: string; name: string; deck: DeckList },
  player2: { id: string; name: string; deck: DeckList },
  seed: number,
): BoardState {
  const rng = new SeededRNG(seed);
  const cards: Record<string, FreePlayCardInstance> = {};
  let instanceCounter = 0;

  function createCard(
    definitionId: string,
    ownerId: string,
    zone: Zone,
    faceDown = false,
  ): FreePlayCardInstance {
    const id = `c${instanceCounter++}`;
    const card: FreePlayCardInstance = {
      instanceId: id,
      definitionId,
      ownerId,
      zone,
      status: CardStatus.READY,
      battlefieldId: null,
      faceDown,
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
    cards[id] = card;
    return card;
  }

  function buildPlayer(
    p: { id: string; name: string; deck: DeckList },
  ): FreePlayPlayerState {
    // Create legend card (dedicated slot, always visible)
    const legendCard = createCard(p.deck.legendDefinitionId, p.id, Zone.LEGEND_ZONE);

    // Create champion card — goes into starting hand
    const championCard = createCard(p.deck.championDefinitionId, p.id, Zone.HAND);

    // Create main deck — exclude the champion definition since it's in hand
    const mainDeckDefs = [...p.deck.mainDeck];
    const champDefIdx = mainDeckDefs.indexOf(p.deck.championDefinitionId);
    if (champDefIdx !== -1) {
      mainDeckDefs.splice(champDefIdx, 1);
    }

    const mainCards = mainDeckDefs.map(defId =>
      createCard(defId, p.id, Zone.DECK, true),
    );
    const shuffledDeck = rng.shuffle(mainCards.map(c => c.instanceId));

    // Create and shuffle rune deck
    const runeCards = p.deck.runeDeck.map(defId =>
      createCard(defId, p.id, Zone.RUNE_DECK, true),
    );
    const shuffledRuneDeck = rng.shuffle(runeCards.map(c => c.instanceId));

    // Deal 4 cards as starting hand (champion is the 5th card in hand)
    const deckArr = [...shuffledDeck];
    const handArr: string[] = [championCard.instanceId]; // champion starts in hand
    for (let i = 0; i < 4 && deckArr.length > 0; i++) {
      const cardId = deckArr.shift()!;
      handArr.push(cardId);
      const existing = cards[cardId]!;
      cards[cardId] = { ...existing, zone: Zone.HAND, faceDown: false };
    }

    return {
      id: p.id,
      name: p.name,
      score: 0,
      legendDefinitionId: p.deck.legendDefinitionId,
      championDefinitionId: p.deck.championDefinitionId,
      domains: p.deck.domains,
      legendInstanceId: legendCard.instanceId,
      championInstanceId: championCard.instanceId,
      deck: deckArr,
      hand: handArr,
      runeDeck: shuffledRuneDeck,
      runePool: [],
      field: [],
      base: [],
      graveyard: [],
      battlefieldOptions: p.deck.battlefields,
    };
  }

  const playerState1 = buildPlayer(player1);
  const playerState2 = buildPlayer(player2);

  // Battlefields start empty — players choose them in-game
  const battlefields: FreePlayBattlefieldState[] = [];

  return {
    id: `game_${Date.now()}`,
    roomCode,
    players: [playerState1, playerState2],
    cards,
    battlefields,
    chain: [],
    log: [{
      timestamp: Date.now(),
      playerIndex: -1,
      message: 'Game started.',
      type: 'system',
    }],
    actionHistory: [],
    nextInstanceId: instanceCounter,
    activePlayerIndex: 0,
    priorityPlayerIndex: 0,
    turnNumber: 1,
    phase: 'BATTLEFIELD_SELECT' as const,
    showdown: null,
    retreat: null,
    gameStarted: false,
    mulligansComplete: [false, false],
    battlefieldsChosen: [false, false],
  };
}
