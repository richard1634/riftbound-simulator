/**
 * Stress test: run many headless games with random bots.
 * Tracks detailed gameplay statistics to verify correctness.
 * Run with: npx tsx packages/shared/tests/stress-test.ts
 */

import { HeadlessGame } from '../src/headless/headless-game.js';
import { checkInvariants, InvariantViolation } from '../src/headless/invariants.js';
import type { DeckList } from '../src/freeplay/deckList.js';
import type { CardDefinition } from '@riftbound/engine';
import { Domain } from '@riftbound/engine';
import type { HeadlessAction } from '../src/headless/headless-action.js';

import cardsDataRaw from '../../cards/src/data/cards.json';
const cardsData = cardsDataRaw as CardDefinition[];

const cardDefs = new Map<string, CardDefinition>();
for (const card of cardsData) cardDefs.set(card.id, card);

// ── Deck builder ──

function buildDeck(domains: [Domain, Domain], legendId: string, championId: string): DeckList {
  const matchDomain = (c: CardDefinition) => c.domains?.some(d => domains.includes(d as Domain));
  const units = cardsData.filter(c => c.cardType === 'UNIT' && matchDomain(c) && !c.championName);
  const spells = cardsData.filter(c => c.cardType === 'SPELL' && matchDomain(c));
  const gear = cardsData.filter(c => c.cardType === 'GEAR' && matchDomain(c));
  const bfs = cardsData.filter(c => c.cardType === 'BATTLEFIELD');
  const runes = cardsData.filter(c => c.cardType === 'RUNE' && matchDomain(c));

  const mainDeck: string[] = [championId];
  const usedIds = new Set<string>();
  const addCards = (pool: CardDefinition[], max: number) => {
    for (const c of pool) {
      if (mainDeck.length >= 40) break;
      if (usedIds.has(c.id)) continue;
      usedIds.add(c.id);
      for (let i = 0; i < Math.min(max, 40 - mainDeck.length); i++) mainDeck.push(c.id);
    }
  };
  addCards(units, 2);
  addCards(spells, 2);
  addCards(gear, 2);
  addCards(units.slice(units.length / 2 | 0), 3);

  const runeDeck: string[] = [];
  for (const r of runes) while (runeDeck.length < 12) runeDeck.push(r.id);
  while (runeDeck.length < 12 && runes.length > 0) runeDeck.push(runes[0]!.id);

  return {
    legendDefinitionId: legendId,
    championDefinitionId: championId,
    domains,
    mainDeck: mainDeck.slice(0, 40),
    runeDeck: runeDeck.slice(0, 12),
    battlefields: bfs.slice(0, 3).map(c => c.id),
  };
}

// Build decks for different domain pairs
function findLegend(domain: Domain): string {
  return cardsData.find(c => c.cardType === 'LEGEND' && c.domains?.includes(domain))?.id ?? '';
}
function findChampion(domain: Domain): string {
  return cardsData.find(c => c.championName && c.cardType === 'UNIT' && c.domains?.includes(domain))?.id ?? '';
}

const DECKS: Array<{ name: string; deck: DeckList }> = [
  { name: 'FURY+CHAOS', deck: buildDeck([Domain.FURY, Domain.CHAOS], findLegend(Domain.FURY), findChampion(Domain.FURY)) },
  { name: 'CALM+MIND', deck: buildDeck([Domain.CALM, Domain.MIND], findLegend(Domain.CALM), findChampion(Domain.CALM)) },
  { name: 'ORDER+BODY', deck: buildDeck([Domain.ORDER, Domain.BODY], findLegend(Domain.ORDER), findChampion(Domain.ORDER)) },
];

// ── Game stats tracker ──

interface GameStats {
  seed: number;
  ok: boolean;
  error?: string;
  winner: string | null;
  turns: number;
  totalActions: number;
  p1: PlayerStats;
  p2: PlayerStats;
  showdownCount: number;
  autoShowdownCount: number;
  cardLeaks: number;
  lastAction?: HeadlessAction;
}

interface PlayerStats {
  cardsPlayed: number;
  unitsMoved: number;
  showdownsDeclared: number;
}

function pickRandom<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]!;
}

function runOneGame(d1: DeckList, d2: DeckList, seed: number, maxTurns: number): GameStats {
  const game = new HeadlessGame(d1, d2, cardDefs, seed);
  const stats: GameStats = {
    seed, ok: false, winner: null, turns: 0, totalActions: 0,
    p1: { cardsPlayed: 0, unitsMoved: 0, showdownsDeclared: 0 },
    p2: { cardsPlayed: 0, unitsMoved: 0, showdownsDeclared: 0 },
    showdownCount: 0,
    autoShowdownCount: 0,
    cardLeaks: 0,
  };

  const pStats = (id: string) => id === 'p1' ? stats.p1 : stats.p2;

  try {
    // Setup
    game.applyAction(game.getLegalActions('p1')[0]!);
    game.applyAction(game.getLegalActions('p2')[0]!);
    game.applyAction({ type: 'MULLIGAN', cardInstanceIds: [] });
    game.applyAction({ type: 'MULLIGAN', cardInstanceIds: [] });
    stats.totalActions += 4;

    while (!game.isGameOver() && stats.turns < maxTurns) {
      game.startTurn();
      const playerId = game.getActivePlayerId();
      let actionsThisTurn = 0;

      while (actionsThisTurn < 20 && !game.isGameOver()) {
        const actions = game.getLegalActions(playerId);
        if (actions.length === 0) break;

        // Strategy: play cards → move units → declare showdowns → pass
        let action: HeadlessAction | undefined;
        if (actionsThisTurn < 10) {
          for (const pType of ['PLAY_CARD', 'MOVE_TO_BATTLEFIELD', 'DECLARE_SHOWDOWN'] as const) {
            const matching = actions.filter(a => a.type === pType);
            if (matching.length > 0) { action = pickRandom(matching); break; }
          }
        }
        if (!action) {
          action = actions.find(a => a.type === 'PASS_TURN') ?? actions[0]!;
        }

        // Track stats
        stats.lastAction = action;
        if (action.type === 'PLAY_CARD') pStats(playerId).cardsPlayed++;
        if (action.type === 'MOVE_TO_BATTLEFIELD') {
          pStats(playerId).unitsMoved++;
          // Detect auto-showdowns triggered by moving to contested battlefield
          const sdBefore = game.getState().showdown;
          game.applyAction(action);
          const sdAfter = game.getState().showdown;
          if (!sdBefore && sdAfter) stats.autoShowdownCount++;
          // Count all combat (auto-showdowns resolve immediately so sdAfter may be null too)
          stats.totalActions++;
          actionsThisTurn++;
          continue; // skip the dispatch below, already applied
        }
        if (action.type === 'DECLARE_SHOWDOWN') { pStats(playerId).showdownsDeclared++; stats.showdownCount++; }

        game.applyAction(action);
        stats.totalActions++;
        actionsThisTurn++;

        if (action.type === 'PASS_TURN') break;
      }

      // Force pass if still active player's turn
      if (!game.isGameOver() && game.getActivePlayerId() === playerId) {
        const remaining = game.getLegalActions(playerId);
        const pass = remaining.find(a => a.type === 'PASS_TURN');
        if (pass) { game.applyAction(pass); stats.totalActions++; }
      }

      stats.turns++;
    }

    checkInvariants(game.getState());

    // Post-game analysis
    const finalState = game.getState();
    stats.ok = true;
    stats.winner = game.getWinner();
    stats.showdownCount = game.getCombatCount();
    stats.autoShowdownCount = game.getUnitsKilled();

    // Collect warnings from the game
    const gameWarnings = game.getWarnings();
    if (gameWarnings.length > 0) {
      console.log(`  ⚠️ WARNINGS seed=${seed}: ${gameWarnings.length} warnings`);
      for (const w of gameWarnings) console.log(`     ${w}`);
    }

    // Check card count conservation
    const totalCards = Object.keys(finalState.cards).length;
    let zoneCards = 0;
    for (const p of finalState.players) {
      zoneCards += p.hand.length + p.deck.length + p.field.length + p.base.length
        + p.graveyard.length + p.runePool.length + p.runeDeck.length;
    }
    // Legend zone cards
    const legendCards = Object.values(finalState.cards).filter((c: any) => c.zone === 'LEGEND_ZONE').length;
    zoneCards += legendCards;

    if (zoneCards !== totalCards) {
      const orphanedIds = Object.keys(finalState.cards).filter(id => {
        const c = finalState.cards[id] as any;
        const zones = ['HAND', 'DECK', 'FIELD', 'BASE', 'GRAVEYARD', 'RUNE_POOL', 'RUNE_DECK', 'LEGEND_ZONE'];
        // Check if this card's zone is one of the tracked zones
        for (const p of finalState.players) {
          if (p.hand.includes(id) || p.deck.includes(id) || p.field.includes(id) ||
              p.base.includes(id) || p.graveyard.includes(id) || p.runePool.includes(id) ||
              p.runeDeck.includes(id)) return false;
        }
        if (c.zone === 'LEGEND_ZONE') return false;
        return true;
      });
      console.log(`  ⚠️ CARD LEAK seed=${seed}: ${zoneCards} in zones vs ${totalCards} in map (${orphanedIds.length} orphaned)`);
      console.log(`     Orphaned zones: ${orphanedIds.slice(0, 5).map(id => (finalState.cards[id] as any).zone).join(', ')}`);
      stats.cardLeaks = orphanedIds.length;
    }

    // Verify scores make sense
    const p1Score = finalState.players[0]!.score;
    const p2Score = finalState.players[1]!.score;
    if (stats.winner === 'p1' && p1Score < 8 && p2Score < 8) {
      console.log(`  ⚠️ SCORE BUG seed=${seed}: p1 won but scores are p1=${p1Score} p2=${p2Score}`);
    }
    if (stats.winner === 'p2' && p2Score < 8 && p1Score < 8) {
      console.log(`  ⚠️ SCORE BUG seed=${seed}: p2 won but scores are p1=${p1Score} p2=${p2Score}`);
    }

    return stats;
  } catch (err: any) {
    stats.error = err.message ?? String(err);
    return stats;
  }
}

// ── Main ──

const NUM_GAMES = 200;
const MAX_TURNS = 60;

console.log(`Running ${NUM_GAMES} games (max ${MAX_TURNS} turns each)...\n`);

let passed = 0;
let failed = 0;
let totalShowdowns = 0;
let totalTurns = 0;
const p1Wins = { count: 0 };
const p2Wins = { count: 0 };
const draws = { count: 0 };
const errors: Array<{ seed: number; error: string; lastAction?: HeadlessAction }> = [];
let p1CardsTotal = 0, p2CardsTotal = 0;
let p1MovesTotal = 0, p2MovesTotal = 0;
let totalAutoShowdowns = 0;
let totalCardLeaks = 0;

// Rotate through deck pairs
for (let i = 0; i < NUM_GAMES; i++) {
  const seed = i + 1;
  const d1 = DECKS[i % DECKS.length]!;
  const d2 = DECKS[(i + 1) % DECKS.length]!;

  const stats = runOneGame(d1.deck, d2.deck, seed, MAX_TURNS);

  if (stats.ok) {
    passed++;
    totalShowdowns += stats.showdownCount;
    totalTurns += stats.turns;
    p1CardsTotal += stats.p1.cardsPlayed;
    p2CardsTotal += stats.p2.cardsPlayed;
    p1MovesTotal += stats.p1.unitsMoved;
    p2MovesTotal += stats.p2.unitsMoved;
    totalAutoShowdowns += stats.autoShowdownCount;
    totalCardLeaks += stats.cardLeaks;
    if (stats.winner === 'p1') p1Wins.count++;
    else if (stats.winner === 'p2') p2Wins.count++;
    else draws.count++;
  } else {
    failed++;
    errors.push({ seed, error: stats.error!, lastAction: stats.lastAction });
    console.log(`  FAIL seed=${seed}: ${stats.error!.substring(0, 150)}`);
  }
}

console.log(`\n${'='.repeat(60)}`);
console.log(`RESULTS: ${passed} passed, ${failed} failed out of ${NUM_GAMES}\n`);

console.log('GAMEPLAY STATISTICS:');
console.log(`  Win rate:  P1=${p1Wins.count} (${(p1Wins.count/passed*100).toFixed(0)}%)  P2=${p2Wins.count} (${(p2Wins.count/passed*100).toFixed(0)}%)  Draw=${draws.count}`);
console.log(`  Avg turns per game:    ${(totalTurns/passed).toFixed(1)}`);
console.log(`  Avg showdowns/game:    ${(totalShowdowns/passed).toFixed(1)}`);
console.log(`  P1 avg cards played:   ${(p1CardsTotal/passed).toFixed(1)}`);
console.log(`  P2 avg cards played:   ${(p2CardsTotal/passed).toFixed(1)}`);
console.log(`  P1 avg units moved:    ${(p1MovesTotal/passed).toFixed(1)}`);
console.log(`  P2 avg units moved:    ${(p2MovesTotal/passed).toFixed(1)}`);

console.log(`  Total combats:         ${totalShowdowns} (${(totalShowdowns/passed).toFixed(1)}/game)`);
console.log(`  Total units killed:    ${totalAutoShowdowns} (${(totalAutoShowdowns/passed).toFixed(1)}/game)`);
if (totalCardLeaks > 0) {
  console.log(`\n  ⚠️  CARD LEAKS: ${totalCardLeaks} total orphaned cards across all games`);
}
if (totalShowdowns === 0) {
  console.log('\n  ⚠️  WARNING: ZERO combats across all games!');
}

if (errors.length > 0) {
  console.log(`\n${'='.repeat(60)}`);
  console.log('FAILURE DETAILS:\n');
  const grouped = new Map<string, typeof errors>();
  for (const e of errors) {
    const key = e.error.substring(0, 200);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key)!.push(e);
  }
  for (const [msg, instances] of grouped) {
    console.log(`--- Error (${instances.length}x): ${msg}`);
    console.log(`    Seeds: ${instances.map(e => e.seed).join(', ')}`);
    if (instances[0]?.lastAction) {
      console.log(`    Last action: ${JSON.stringify(instances[0].lastAction)}`);
    }
    console.log();
  }
}

// ── Sample game trace: dump event log for one game for manual review ──
console.log(`\n${'='.repeat(60)}`);
console.log('SAMPLE GAME TRACE (seed=1):\n');
const sampleGame = new HeadlessGame(DECKS[0]!.deck, DECKS[1]!.deck, cardDefs, 1);
try {
  sampleGame.applyAction(sampleGame.getLegalActions('p1')[0]!);
  sampleGame.applyAction(sampleGame.getLegalActions('p2')[0]!);
  sampleGame.applyAction({ type: 'MULLIGAN', cardInstanceIds: [] });
  sampleGame.applyAction({ type: 'MULLIGAN', cardInstanceIds: [] });

  let sampleTurns = 0;
  while (!sampleGame.isGameOver() && sampleTurns < 20) {
    sampleGame.startTurn();
    const pid = sampleGame.getActivePlayerId();
    let acts = 0;
    while (acts < 15 && !sampleGame.isGameOver()) {
      const actions = sampleGame.getLegalActions(pid);
      if (actions.length === 0) break;
      let action: HeadlessAction | undefined;
      if (acts < 8) {
        for (const t of ['PLAY_CARD', 'MOVE_TO_BATTLEFIELD', 'DECLARE_SHOWDOWN'] as const) {
          const m = actions.filter(a => a.type === t);
          if (m.length > 0) { action = m[Math.floor(Math.random() * m.length)]; break; }
        }
      }
      if (!action) action = actions.find(a => a.type === 'PASS_TURN') ?? actions[0]!;
      sampleGame.applyAction(action);
      acts++;
      if (action.type === 'PASS_TURN' || sampleGame.isGameOver()) break;
    }
    if (!sampleGame.isGameOver() && sampleGame.getActivePlayerId() === pid) {
      const rem = sampleGame.getLegalActions(pid);
      const pass = rem.find(a => a.type === 'PASS_TURN');
      if (pass) sampleGame.applyAction(pass);
    }
    sampleTurns++;
  }

  const result = sampleGame.getResult();
  for (const ev of result.events) {
    console.log(`  [T${ev.turn}] ${ev.event}`);
  }
  console.log(`\n  Winner: ${result.winner ?? 'none'}, Turns: ${result.totalTurns}, Combats: ${result.combatCount}, Killed: ${result.unitsKilled}`);
  if (result.warnings.length > 0) {
    console.log(`  WARNINGS:`);
    for (const w of result.warnings) console.log(`    ${w}`);
  }
} catch (err: any) {
  console.log(`  Sample game CRASHED: ${err.message}`);
}
