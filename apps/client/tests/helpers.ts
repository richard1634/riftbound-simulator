import { Zone, CardStatus, Domain } from '@riftbound/engine';
import type { CardDefinition } from '@riftbound/engine';
import type { BoardState, FreePlayCardInstance, FreePlayBattlefieldState } from '@riftbound/shared';

let idCounter = 0;

export function makeCard(overrides: Partial<FreePlayCardInstance> & { instanceId: string; definitionId: string; ownerId: string }): FreePlayCardInstance {
  return {
    zone: Zone.FIELD,
    status: CardStatus.READY,
    battlefieldId: null,
    faceDown: false,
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
    ...overrides,
  };
}

export function makeCardDef(overrides: Partial<CardDefinition> & { id: string; might: number | null }): CardDefinition {
  return {
    name: overrides.id,
    set: 'TEST',
    collectorNumber: '001',
    cardType: 'UNIT' as any,
    domains: [Domain.FURY],
    rarity: 'COMMON' as any,
    energyCost: 1,
    powerCost: 0,
    keywords: [],
    abilities: [],
    text: '',
    flavorText: '',
    spellSpeed: null,
    imageUrl: '',
    thumbnailUrl: '',
    artist: '',
    championName: null,
    isSignature: false,
    ...overrides,
  };
}

interface UnitConfig {
  might: number;
  mightModifier?: number;
  gearMightBonus?: number;
  damage?: number;
  keywords?: string[];
  gearKeywords?: string[];
  statusMarkers?: string[];
}

interface CombatStateConfig {
  attackerUnits: UnitConfig[];
  defenderUnits: UnitConfig[];
  attackerScore?: number;
}

export interface CombatSetup {
  state: BoardState;
  battlefieldId: string;
  attackerId: string;
  defenderId: string;
  cardDefs: Map<string, CardDefinition>;
  attackerCardIds: string[];
  defenderCardIds: string[];
}

export function makeCombatState(config: CombatStateConfig): CombatSetup {
  const attackerId = 'attacker';
  const defenderId = 'defender';
  const battlefieldId = 'bf_1';
  const cardDefs = new Map<string, CardDefinition>();
  const cards: Record<string, FreePlayCardInstance> = {};
  const attackerCardIds: string[] = [];
  const defenderCardIds: string[] = [];
  const bfUnits: string[] = [];

  for (let i = 0; i < config.attackerUnits.length; i++) {
    const u = config.attackerUnits[i]!;
    const instanceId = `atk-${idCounter++}`;
    const defId = `atk-def-${instanceId}`;
    attackerCardIds.push(instanceId);
    bfUnits.push(instanceId);

    cardDefs.set(defId, makeCardDef({ id: defId, might: u.might }));
    cards[instanceId] = makeCard({
      instanceId,
      definitionId: defId,
      ownerId: attackerId,
      battlefieldId,
      mightModifier: u.mightModifier ?? 0,
      gearMightBonus: u.gearMightBonus ?? 0,
      damage: u.damage ?? 0,
      keywords: u.keywords ?? [],
      gearKeywords: u.gearKeywords ?? [],
      statusMarkers: u.statusMarkers ?? [],
    });
  }

  for (let i = 0; i < config.defenderUnits.length; i++) {
    const u = config.defenderUnits[i]!;
    const instanceId = `def-${idCounter++}`;
    const defId = `def-def-${instanceId}`;
    defenderCardIds.push(instanceId);
    bfUnits.push(instanceId);

    cardDefs.set(defId, makeCardDef({ id: defId, might: u.might }));
    cards[instanceId] = makeCard({
      instanceId,
      definitionId: defId,
      ownerId: defenderId,
      battlefieldId,
      mightModifier: u.mightModifier ?? 0,
      gearMightBonus: u.gearMightBonus ?? 0,
      damage: u.damage ?? 0,
      keywords: u.keywords ?? [],
      gearKeywords: u.gearKeywords ?? [],
      statusMarkers: u.statusMarkers ?? [],
    });
  }

  // Add legend/champion placeholder cards (required by BoardState player shape)
  const atkLegend = `legend-${idCounter++}`;
  const atkChamp = `champ-${idCounter++}`;
  const defLegend = `legend-${idCounter++}`;
  const defChamp = `champ-${idCounter++}`;
  for (const id of [atkLegend, atkChamp]) {
    cards[id] = makeCard({ instanceId: id, definitionId: 'placeholder', ownerId: attackerId });
  }
  for (const id of [defLegend, defChamp]) {
    cards[id] = makeCard({ instanceId: id, definitionId: 'placeholder', ownerId: defenderId });
  }

  const battlefield: FreePlayBattlefieldState = {
    id: battlefieldId,
    definitionId: 'bf-def-1',
    controlledBy: null,
    units: bfUnits,
  };

  const state: BoardState = {
    id: 'test-game',
    roomCode: 'TEST',
    players: [
      {
        id: attackerId,
        name: 'Attacker',
        score: config.attackerScore ?? 0,
        legendDefinitionId: 'placeholder',
        championDefinitionId: 'placeholder',
        domains: [Domain.FURY, Domain.MIND],
        legendInstanceId: atkLegend,
        championInstanceId: atkChamp,
        deck: [],
        hand: [],
        runeDeck: [],
        runePool: [],
        field: attackerCardIds,
        base: [],
        graveyard: [],
      },
      {
        id: defenderId,
        name: 'Defender',
        score: 0,
        legendDefinitionId: 'placeholder',
        championDefinitionId: 'placeholder',
        domains: [Domain.FURY, Domain.MIND],
        legendInstanceId: defLegend,
        championInstanceId: defChamp,
        deck: [],
        hand: [],
        runeDeck: [],
        runePool: [],
        field: defenderCardIds,
        base: [],
        graveyard: [],
      },
    ],
    cards,
    battlefields: [battlefield],
    chain: [],
    log: [],
    actionHistory: [],
    nextInstanceId: idCounter,
    activePlayerIndex: 0,
    priorityPlayerIndex: 0,
    turnNumber: 1,
    phase: 'PLAYING',
    showdown: null,
    retreat: null,
    gameStarted: true,
    mulligansComplete: [true, true],
    battlefieldsChosen: [true, true],
  };

  return { state, battlefieldId, attackerId, defenderId, cardDefs, attackerCardIds, defenderCardIds };
}
