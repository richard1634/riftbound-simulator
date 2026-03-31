import { create } from 'zustand';
import type { BoardState, BoardAction, EphemeralAction, FreePlayServerMessage } from '@riftbound/shared';
import { boardReducer, registerTokenDefinitions } from '@riftbound/shared';
import type { CardDefinition } from '@riftbound/engine';
import { io, Socket } from 'socket.io-client';
import cardsData from '../../../../packages/cards/src/data/cards.json';

// Load card definitions into a map
const cardDefsMap = new Map<string, CardDefinition>();
for (const card of cardsData as unknown as CardDefinition[]) {
  cardDefsMap.set(card.id, card);
}
// Register token definitions so CREATE_TOKEN actions can resolve
registerTokenDefinitions(cardDefsMap);

export interface GameStore {
  // Navigation
  screen: 'lobby' | 'game';

  // Connection
  socket: Socket | null;
  connected: boolean;
  roomCode: string | null;
  sessionId: string | null;
  playerIndex: number;
  opponentConnected: boolean;

  // Board state
  boardState: BoardState | null;

  // Card definitions
  cardDefs: Map<string, CardDefinition>;

  // UI state
  activeDragId: string | null;
  previewCardId: string | null;
  previewPosition: { x: number; y: number } | null;
  contextMenuCardId: string | null;
  onTargetSelect: ((cardId: string) => void) | null;
  chainPriorityPlayerId: string | null;
  chainTargetedCards: string[]; // card IDs targeted by spells on the chain (for UI highlight)
  botChainPassCounter: number;
  botSpellPlayed: { cardId: string; targets: string[]; ownerId: string } | null;
  cardsPlayedThisTurn: Record<string, number>; // playerId -> count of cards played from hand this turn
  holdingScoreThisTurn: Record<string, number>; // playerId -> points scored from holding this turn
  enemyDiedThisTurn: boolean; // whether any enemy unit died this turn (for Spoils of War cost reduction)
  sealPower: Record<string, number>; // domain -> available power from tapped seals
  pendingGraveyardPick: { playerId: string; selectMode: string; selectCount: number; sourceName: string; filter?: string } | null;
  pendingRevealETB: { cardId: string; ownerId: string } | null;
  soloMode: 'bot' | 'manual';
  gameMode: 'enforced' | 'free';
  devMode: boolean;
  toggleDevMode: () => void;
  contextMenuPosition: { x: number; y: number } | null;
  chatMessages: { from: string; message: string; timestamp: number }[];

  // Actions
  connect: () => void;
  createRoom: (playerName: string) => void;
  joinRoom: (roomCode: string, playerName: string) => void;
  reconnect: (roomCode: string, sessionId: string) => void;
  dispatchBoardAction: (action: BoardAction) => void;
  dispatchEphemeral: (action: EphemeralAction) => void;
  sendChat: (message: string) => void;
  undo: () => void;
  setPreviewCard: (cardId: string | null, x?: number, y?: number) => void;
  openContextMenu: (cardId: string, x: number, y: number) => void;
  closeContextMenu: () => void;
  getCardDef: (definitionId: string) => CardDefinition | undefined;
}

// Build a simple test deck from available cards
function buildTestDeck() {
  const allCards = cardsData as unknown as CardDefinition[];
  const units = allCards.filter((c: CardDefinition) => c.cardType === 'UNIT' && c.set === 'OGN');
  const spells = allCards.filter((c: CardDefinition) => c.cardType === 'SPELL' && c.set === 'OGN');
  const legends = allCards.filter((c: CardDefinition) => c.cardType === 'LEGEND' && c.set === 'OGN');
  const runes = allCards.filter((c: CardDefinition) => c.cardType === 'RUNE');
  const battlefields = allCards.filter((c: CardDefinition) => c.cardType === 'BATTLEFIELD');

  const legend = legends[0]!;
  const champion = units.find((u: CardDefinition) => u.championName) ?? units[0]!;

  // Pick domains from the legend or default
  const domains = (legend.domains?.length >= 2
    ? [legend.domains[0]!, legend.domains[1]!]
    : ['FURY', 'MIND']) as [string, string];

  // Build 40-card main deck
  const mainDeck: string[] = [champion.id];
  let idx = 0;
  while (mainDeck.length < 40) {
    const pool = idx % 3 === 0 ? spells : units;
    const card = pool[idx % pool.length];
    if (card) mainDeck.push(card.id);
    idx++;
  }

  // Build 12-card rune deck
  const rune = runes[0] ?? { id: 'rune-placeholder' };
  const runeDeck = Array.from({ length: 12 }, () => rune.id);

  // Pick 3 battlefields
  const bfs = battlefields.slice(0, 3).map((b: CardDefinition) => b.id);
  while (bfs.length < 3) bfs.push(bfs[0] ?? 'bf-placeholder');

  return {
    legendDefinitionId: legend.id,
    championDefinitionId: champion.id,
    domains: domains as ['FURY' | 'CALM' | 'MIND' | 'BODY' | 'CHAOS' | 'ORDER', 'FURY' | 'CALM' | 'MIND' | 'BODY' | 'CHAOS' | 'ORDER'],
    mainDeck,
    runeDeck,
    battlefields: bfs,
  };
}

export const useGameStore = create<GameStore>((set, get) => ({
  screen: 'lobby',
  socket: null,
  connected: false,
  roomCode: null,
  sessionId: null,
  playerIndex: 0,
  opponentConnected: false,
  boardState: null,
  cardDefs: cardDefsMap,
  activeDragId: null,
  previewCardId: null,
  previewPosition: null,
  contextMenuCardId: null,
  onTargetSelect: null,
  chainPriorityPlayerId: null,
  chainTargetedCards: [],
  botChainPassCounter: 0,
  botSpellPlayed: null,
  cardsPlayedThisTurn: {},
  holdingScoreThisTurn: {},
  enemyDiedThisTurn: false,
  sealPower: {},
  pendingGraveyardPick: null,
  pendingRevealETB: null,
  soloMode: 'bot',
  gameMode: 'enforced',
  devMode: false,
  toggleDevMode() { set({ devMode: !get().devMode }); },
  contextMenuPosition: null,
  chatMessages: [],

  connect() {
    if (get().socket) return;

    const socket = io('http://localhost:3001', {
      transports: ['websocket'],
    });

    socket.on('connect', () => set({ connected: true }));
    socket.on('disconnect', () => set({ connected: false }));

    socket.on('message', (msg: FreePlayServerMessage) => {
      const state = get();
      switch (msg.type) {
        case 'ROOM_CREATED':
          set({ roomCode: msg.roomCode, sessionId: msg.sessionId });
          break;
        case 'ROOM_JOINED':
          set({
            sessionId: msg.sessionId,
            boardState: msg.boardState,
            playerIndex: msg.yourPlayerIndex,
            screen: 'game',
            opponentConnected: true,
          });
          break;
        case 'BOARD_UPDATE':
          if (state.boardState) {
            set({ boardState: boardReducer(state.boardState, msg.action) });
          }
          break;
        case 'FULL_STATE':
          set({ boardState: msg.boardState });
          break;
        case 'PLAYER_JOINED':
          set({ opponentConnected: true });
          break;
        case 'PLAYER_DISCONNECTED':
          set({ opponentConnected: false });
          break;
        case 'PLAYER_RECONNECTED':
          set({ opponentConnected: true });
          break;
        case 'CHAT':
          set({
            chatMessages: [...state.chatMessages, {
              from: msg.from,
              message: msg.message,
              timestamp: msg.timestamp,
            }],
          });
          break;
        case 'ERROR':
          console.error('Server error:', msg.message);
          alert(msg.message);
          break;
      }
    });

    set({ socket });
  },

  createRoom(playerName: string) {
    const { socket } = get();
    if (!socket) return;
    socket.emit('message', {
      type: 'CREATE_ROOM',
      playerName,
      deck: buildTestDeck(),
    });
  },

  joinRoom(roomCode: string, playerName: string) {
    const { socket } = get();
    if (!socket) return;
    socket.emit('message', {
      type: 'JOIN_ROOM',
      roomCode: roomCode.toUpperCase(),
      playerName,
      deck: buildTestDeck(),
    });
  },

  reconnect(roomCode: string, sessionId: string) {
    const { socket } = get();
    if (!socket) return;
    socket.emit('message', { type: 'RECONNECT', roomCode, sessionId });
  },

  dispatchBoardAction(action: BoardAction) {
    const { socket, boardState, roomCode } = get();
    if (!boardState) return;

    // Apply locally immediately
    set({ boardState: boardReducer(boardState, action) });

    // Send to server (skip in solo mode)
    if (socket && roomCode !== 'SOLO') {
      socket.emit('message', { type: 'BOARD_ACTION', action });
    }
  },

  dispatchEphemeral(action: EphemeralAction) {
    const { socket } = get();
    if (socket) {
      socket.emit('message', { type: 'EPHEMERAL', action });
    }
  },

  sendChat(message: string) {
    const { socket } = get();
    if (socket) {
      socket.emit('message', { type: 'CHAT', message });
    }
  },

  undo() {
    const { socket } = get();
    if (socket) {
      socket.emit('message', { type: 'UNDO' });
    }
  },

  setPreviewCard(cardId: string | null, x?: number, y?: number) {
    set({
      previewCardId: cardId,
      previewPosition: cardId && x !== undefined && y !== undefined ? { x, y } : null,
    });
  },

  openContextMenu(cardId: string, x: number, y: number) {
    set({ contextMenuCardId: cardId, contextMenuPosition: { x, y } });
  },

  closeContextMenu() {
    set({ contextMenuCardId: null, contextMenuPosition: null });
  },

  getCardDef(definitionId: string) {
    return get().cardDefs.get(definitionId);
  },
}));
