import { describe, it, expect } from 'vitest';
import { HeadlessGame } from '../src/headless/headless-game.js';
import type { DeckList } from '../src/freeplay/deckList.js';
import type { CardDefinition } from '@riftbound/engine';
import { Domain } from '@riftbound/engine';
import type { HeadlessAction } from '../src/headless/headless-action.js';

import cardsDataRaw from '../../cards/src/data/cards.json';
const cardsData = cardsDataRaw as CardDefinition[];
const cardDefs = new Map<string, CardDefinition>();
for (const card of cardsData) cardDefs.set(card.id, card);

function findId(type: string, domain: string) { return cardsData.find(c => c.cardType === type && c.domains?.includes(domain))?.id ?? ''; }

function buildDeck(d: [Domain, Domain]): DeckList {
  const match = (c: CardDefinition) => c.domains?.some(dd => d.includes(dd as Domain));
  const units = cardsData.filter(c => c.cardType === 'UNIT' && match(c) && !c.championName);
  const runes = cardsData.filter(c => c.cardType === 'RUNE' && match(c));
  const bfs = cardsData.filter(c => c.cardType === 'BATTLEFIELD');
  const mainDeck = [findId('UNIT', d[0])];
  const used = new Set<string>();
  for (const u of units) { if (mainDeck.length >= 40) break; if (used.has(u.id)) continue; used.add(u.id); mainDeck.push(u.id); mainDeck.push(u.id); }
  const rd: string[] = [];
  for (const r of runes) while (rd.length < 12) rd.push(r.id);
  return { legendDefinitionId: findId('LEGEND', d[0]), championDefinitionId: findId('UNIT', d[0]), domains: d, mainDeck: mainDeck.slice(0,40), runeDeck: rd.slice(0,12), battlefields: bfs.slice(0,3).map(c=>c.id) };
}

describe('Debug: showdown mechanics', () => {
  it('traces battlefield state and showdown availability', () => {
    const game = new HeadlessGame(
      buildDeck([Domain.FURY, Domain.CHAOS]),
      buildDeck([Domain.CALM, Domain.MIND]),
      cardDefs, 42,
    );

    // Setup
    game.applyAction(game.getLegalActions('p1')[0]!);
    game.applyAction(game.getLegalActions('p2')[0]!);
    game.applyAction({ type: 'MULLIGAN', cardInstanceIds: [] });
    game.applyAction({ type: 'MULLIGAN', cardInstanceIds: [] });

    const log: string[] = [];
    let showdownsSeen = 0;
    let autoShowdowns = 0;

    for (let turn = 0; turn < 10; turn++) {
      game.startTurn();
      const pid = game.getActivePlayerId();
      const state = game.getState();
      log.push(`\n--- Turn ${state.turnNumber} (${pid}) ---`);
      log.push(`  Hand: ${state.players.find(p=>p.id===pid)!.hand.length} cards`);
      log.push(`  Runes: ${state.players.find(p=>p.id===pid)!.runePool.length} ready`);

      let actionsThisTurn = 0;
      while (actionsThisTurn < 12) {
        const actions = game.getLegalActions(pid);
        if (actions.length === 0) break;

        const byType: Record<string, number> = {};
        for (const a of actions) byType[a.type] = (byType[a.type] ?? 0) + 1;
        if (actionsThisTurn === 0) log.push(`  Legal: ${JSON.stringify(byType)}`);

        // Play cards first, then move, then showdown
        let action: HeadlessAction | undefined;
        for (const pType of ['PLAY_CARD', 'MOVE_TO_BATTLEFIELD', 'DECLARE_SHOWDOWN'] as const) {
          const matching = actions.filter(a => a.type === pType);
          if (matching.length > 0) { action = matching[0]; break; }
        }
        if (!action) action = actions.find(a => a.type === 'PASS_TURN') ?? actions[0]!;

        if (action.type === 'PLAY_CARD') {
          const card = state.cards[(action as any).cardInstanceId];
          const def = card ? cardDefs.get(card.definitionId) : null;
          log.push(`  → Play ${def?.name ?? '?'} (${def?.cardType})`);
        }
        if (action.type === 'MOVE_TO_BATTLEFIELD') {
          log.push(`  → Move to ${(action as any).battlefieldId}`);

          // Check: after moving, was an auto-showdown triggered?
          const sdBefore = game.getState().showdown;
          game.applyAction(action);
          const sdAfter = game.getState().showdown;
          if (!sdBefore && sdAfter) {
            autoShowdowns++;
            log.push(`  ⚔️ AUTO-SHOWDOWN triggered!`);
          }
          actionsThisTurn++;
          continue;
        }
        if (action.type === 'DECLARE_SHOWDOWN') {
          showdownsSeen++;
          log.push(`  ⚔️ DECLARE_SHOWDOWN at ${(action as any).battlefieldId}`);
        }
        if (action.type === 'PASS_TURN') {
          // Log battlefield state before passing
          const s = game.getState();
          for (const bf of s.battlefields) {
            const p1u = bf.units.filter(id => s.cards[id]?.ownerId === 'p1').length;
            const p2u = bf.units.filter(id => s.cards[id]?.ownerId === 'p2').length;
            if (p1u > 0 || p2u > 0) {
              log.push(`  BF ${bf.id}: p1=${p1u} p2=${p2u} ctrl=${bf.controlledBy ?? 'none'}`);
            }
          }
        }

        game.applyAction(action);
        actionsThisTurn++;
        if (action.type === 'PASS_TURN') break;
        if (game.isGameOver()) break;
      }

      if (game.isGameOver()) break;
    }

    // Print trace
    console.log(log.join('\n'));
    console.log(`\nShowdowns declared: ${showdownsSeen}, Auto-showdowns: ${autoShowdowns}`);
    console.log(`Score: p1=${game.getState().players[0]!.score} p2=${game.getState().players[1]!.score}`);

    // The test "passes" — it's diagnostic
    expect(true).toBe(true);
  });
});
