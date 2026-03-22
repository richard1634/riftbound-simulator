// ── Domains (colors/factions) ──

export enum Domain {
  FURY = 'FURY',       // Red — aggression, damage
  CALM = 'CALM',       // Green — defense, control
  MIND = 'MIND',       // Blue — planning, combos
  BODY = 'BODY',       // Orange — big units, ramp
  CHAOS = 'CHAOS',     // Purple — unpredictability
  ORDER = 'ORDER',     // Yellow — tokens, sacrifice
}

// ── Card Types ──

export enum CardType {
  LEGEND = 'LEGEND',
  UNIT = 'UNIT',
  SPELL = 'SPELL',
  GEAR = 'GEAR',
  BATTLEFIELD = 'BATTLEFIELD',
  RUNE = 'RUNE',
}

// ── Rarity ──

export enum Rarity {
  COMMON = 'COMMON',
  UNCOMMON = 'UNCOMMON',
  RARE = 'RARE',
  EPIC = 'EPIC',
  SHOWCASE = 'SHOWCASE',
}

// ── Turn Phases ──

export enum Phase {
  SETUP = 'SETUP',
  AWAKEN = 'AWAKEN',
  BEGINNING = 'BEGINNING',
  CHANNEL = 'CHANNEL',
  DRAW = 'DRAW',
  ACTION = 'ACTION',
  END = 'END',
  GAME_OVER = 'GAME_OVER',
}

// ── Timing States (within Action Phase) ──

export enum TimingState {
  NEUTRAL_OPEN = 'NEUTRAL_OPEN',
  NEUTRAL_CLOSED = 'NEUTRAL_CLOSED',
  SHOWDOWN_OPEN = 'SHOWDOWN_OPEN',
  SHOWDOWN_CLOSED = 'SHOWDOWN_CLOSED',
  COMBAT_RESOLUTION = 'COMBAT_RESOLUTION',
}

// ── Card Instance Status ──

export enum CardStatus {
  READY = 'READY',
  EXHAUSTED = 'EXHAUSTED',
}

// ── Zones ──

export enum Zone {
  DECK = 'DECK',
  HAND = 'HAND',
  FIELD = 'FIELD',
  BASE = 'BASE',
  RUNE_DECK = 'RUNE_DECK',
  RUNE_POOL = 'RUNE_POOL',
  GRAVEYARD = 'GRAVEYARD',
  LEGEND_ZONE = 'LEGEND_ZONE',
  BATTLEFIELD_ZONE = 'BATTLEFIELD_ZONE',
}

// ── Keywords ──

export enum Keyword {
  SHIELD = 'SHIELD',
  ASSAULT = 'ASSAULT',
  TANK = 'TANK',
  ACCELERATE = 'ACCELERATE',
  GANKING = 'GANKING',
  REACTION = 'REACTION',
  QUICK_DRAW = 'QUICK_DRAW',
  DEATHKNELL = 'DEATHKNELL',
  DEFLECT = 'DEFLECT',
  LEGION = 'LEGION',
}

// ── Spell Speed ──

export enum SpellSpeed {
  ACTION = 'ACTION',
  REACTION = 'REACTION',
}
