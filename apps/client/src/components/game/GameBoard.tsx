import React, { useCallback } from 'react';
import { DndContext, DragOverlay, type DragEndEvent, type DragStartEvent, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { Zone } from '@riftbound/engine';
import { useGameStore } from '../../state/gameStore.js';
import { PlayerArea } from './zones/PlayerArea.js';
import { DropZone } from './zones/DropZone.js';
import { DraggableCard } from './zones/DraggableCard.js';
import { Card } from './cards/Card.js';
import { CardPreview } from './cards/CardPreview.js';
import { CardContextMenu } from './cards/CardContextMenu.js';
import { useSoloTestMode } from './SoloTestMode.js';

function parseDropZoneId(id: string): { playerId: string; zone: Zone; battlefieldId?: string } | null {
  if (id.startsWith('bf-')) {
    const parts = id.split('-');
    return { playerId: parts[2]!, zone: Zone.FIELD, battlefieldId: `bf_${parts[1]}` };
  }
  const dash = id.indexOf('-');
  if (dash === -1) return null;
  const playerId = id.slice(0, dash);
  const zoneName = id.slice(dash + 1);
  const zoneMap: Record<string, Zone> = {
    hand: Zone.HAND, field: Zone.FIELD, base: Zone.BASE,
    graveyard: Zone.GRAVEYARD, deck: Zone.DECK,
    runePool: Zone.RUNE_POOL, runeDeck: Zone.RUNE_DECK,
  };
  const zone = zoneMap[zoneName];
  if (!zone) return null;
  return { playerId, zone };
}

export function GameBoard() {
  const { boardState, dispatchBoardAction, playerIndex, undo, getCardDef } = useGameStore();
  const [activeDragId, setActiveDragId] = React.useState<string | null>(null);
  const [mulliganSelection, setMulliganSelection] = React.useState<Set<string>>(new Set());

  useSoloTestMode();

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const { setPreviewCard } = useGameStore();
  const handleDragStart = useCallback((e: DragStartEvent) => {
    setActiveDragId(e.active.id as string);
    setPreviewCard(null); // dismiss preview during drag
  }, [setPreviewCard]);
  const handleDragEnd = useCallback((event: DragEndEvent) => {
    setActiveDragId(null);
    if (!boardState || !event.over) return;
    const isMyTurn = boardState.activePlayerIndex === playerIndex;
    if (!isMyTurn) return;
    const cardId = event.active.id as string;
    const target = parseDropZoneId(event.over.id as string);
    if (!target) return;
    // Dragging to rune deck puts card on top (index 0)
    const toIndex = target.zone === Zone.RUNE_DECK ? 0 : undefined;
    dispatchBoardAction({
      type: 'MOVE_CARD', playerId: boardState.players[playerIndex]!.id, cardInstanceId: cardId,
      toZone: { playerId: target.playerId, zone: target.zone, battlefieldId: target.battlefieldId },
      toIndex,
    });
  }, [boardState, playerIndex, dispatchBoardAction]);

  if (!boardState) return <div style={s.loading}>Loading...</div>;

  const myPlayer = boardState.players[playerIndex]!;
  const oppIndex = playerIndex === 0 ? 1 : 0;
  const oppPlayer = boardState.players[oppIndex]!;
  const isMyTurn = boardState.activePlayerIndex === playerIndex;
  const activeDragCard = activeDragId ? boardState.cards[activeDragId] : null;

  // ── Battlefield Selection Phase ──
  if (boardState.phase === 'BATTLEFIELD_SELECT' && !boardState.battlefieldsChosen[playerIndex]) {
    // Get this player's 3 battlefield options from their deck
    const myDeckBattlefields = getDeckBattlefields();

    return (
      <div style={s.setupScreen}>
        <h2 style={s.setupTitle}>Choose Your Battlefield</h2>
        <p style={s.setupSub}>Pick one battlefield from your deck to place on the board.</p>
        <div style={s.bfChoices}>
          {myDeckBattlefields.map(bf => (
            <div key={bf.id} style={s.bfChoice} onClick={() => dispatchBoardAction({
              type: 'CHOOSE_BATTLEFIELD', playerId: myPlayer.id, battlefieldDefinitionId: bf.id,
            })}>
              {bf.imageUrl && <img src={bf.imageUrl + '?w=300'} alt={bf.name} style={s.bfChoiceImg} />}
              <div style={s.bfChoiceName}>{bf.name}</div>
              {bf.text && <div style={s.bfChoiceText}>{bf.text}</div>}
            </div>
          ))}
        </div>
      </div>
    );
  }
  if (boardState.phase === 'BATTLEFIELD_SELECT') {
    return <div style={s.setupScreen}><h2 style={s.setupTitle}>Waiting for opponent to choose battlefield...</h2></div>;
  }

  // ── Mulligan Phase ──
  if (boardState.phase === 'MULLIGAN' && !boardState.mulligansComplete[playerIndex]) {
    const handCards = myPlayer.hand.map(id => boardState.cards[id]).filter(Boolean);
    const toggleMulligan = (id: string) => {
      const next = new Set(mulliganSelection);
      if (next.has(id)) next.delete(id); else if (next.size < 2) next.add(id);
      setMulliganSelection(next);
    };
    const confirmMulligan = () => {
      dispatchBoardAction({ type: 'MULLIGAN', playerId: myPlayer.id, cardInstanceIds: [...mulliganSelection] });
      setMulliganSelection(new Set());
    };
    return (
      <div style={s.setupScreen}>
        <h2 style={s.setupTitle}>Opening Hand</h2>
        <p style={s.setupSub}>Select up to 2 cards to put back, then draw replacements.</p>
        <div style={s.mulliganCards}>
          {handCards.map(c => c && (
            <div key={c.instanceId} onClick={() => toggleMulligan(c.instanceId)}
              style={{ ...s.mulliganCard, ...(mulliganSelection.has(c.instanceId) ? s.mulliganSelected : {}) }}>
              <Card card={c} />
              {mulliganSelection.has(c.instanceId) && <div style={s.mulliganX}>PUT BACK</div>}
            </div>
          ))}
        </div>
        <button style={s.setupBtn} onClick={confirmMulligan}>
          {mulliganSelection.size === 0 ? 'Keep Hand' : `Mulligan ${mulliganSelection.size}`}
        </button>
      </div>
    );
  }
  if (boardState.phase === 'MULLIGAN') {
    return <div style={s.setupScreen}><h2 style={s.setupTitle}>Waiting for opponent to mulligan...</h2></div>;
  }

  // ── Main Game Board ──
  return (
    <DndContext sensors={sensors} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
      <div style={s.board}>
        {/* Turn bar */}
        <div style={s.turnBar}>
          <span style={s.turnLabel}>Turn {boardState.turnNumber}</span>
          <span style={{ ...s.turnTag, background: isMyTurn ? '#27ae60' : '#c0392b' }}>
            {isMyTurn ? 'YOUR TURN' : `${oppPlayer.name}'s Turn`}
          </span>
          {boardState.showdown && (
            <span style={{ ...s.turnTag, background: '#8e44ad' }}>SHOWDOWN — {boardState.showdown.phase}</span>
          )}
          <div style={{ flex: 1 }} />
          {isMyTurn && <button style={s.endTurnBtn} onClick={() => dispatchBoardAction({ type: 'PASS_TURN', playerId: myPlayer.id })}>End Turn</button>}
          {!isMyTurn && <span style={s.waitLabel}>Waiting...</span>}
          <button style={s.undoBtn} onClick={undo}>Undo</button>
        </div>

        {/* Showdown bar */}
        {boardState.showdown && (
          <div style={s.showdownBar}>
            SHOWDOWN!
            {boardState.showdown.defendingPlayerId === myPlayer.id && boardState.showdown.phase === 'DECLARED' && (
              <>
                <button style={s.reactBtn} onClick={() => dispatchBoardAction({ type: 'RESPOND_SHOWDOWN', playerId: myPlayer.id, pass: false })}>React</button>
                <button style={s.passBtn} onClick={() => dispatchBoardAction({ type: 'RESPOND_SHOWDOWN', playerId: myPlayer.id, pass: true })}>Pass</button>
              </>
            )}
            {boardState.showdown.phase === 'RESOLVING' && isMyTurn && (
              <button style={s.reactBtn} onClick={() => dispatchBoardAction({ type: 'RESOLVE_SHOWDOWN', playerId: myPlayer.id })}>Resolve</button>
            )}
          </div>
        )}

        {/* Board content */}
        <div style={s.mainContent}>
          {/* Top section: log + score on left, opponent area on right */}
          <div style={s.topSection}>
            <div style={s.logScoreColumn}>
              <div style={s.logPanel}>
                <div style={s.logTitle}>Game Log</div>
                {boardState.log.slice(-8).map((entry, i) => (
                  <div key={i} style={s.logEntry}>{entry.message}</div>
                ))}
              </div>
            </div>

            <div style={s.oppColumn}>
              <PlayerArea player={oppPlayer} boardState={boardState} />
              <div style={s.oppHand}>
                {Array.from({ length: oppPlayer.hand.length }, (_, i) => <div key={i} style={s.oppCardBack} />)}
                <span style={s.handCount}>{oppPlayer.hand.length}</span>
              </div>
            </div>
          </div>

          {/* Battlefields — full width below */}
          <div style={s.battlefields}>
              {boardState.battlefields.map((bf, bfIdx) => {
                const bfDef = getCardDef(bf.definitionId);
                const myUnits = bf.units.filter(id => boardState.cards[id]?.ownerId === myPlayer.id);
                const oppUnits = bf.units.filter(id => boardState.cards[id]?.ownerId === oppPlayer.id);
                const controllerName = bf.controlledBy ? boardState.players.find(p => p.id === bf.controlledBy)?.name ?? '?' : 'Neutral';

                return (
                  <div key={bf.id} style={s.battlefield}>
                    {/* Cropped background image — clip top 15% and bottom 25% to hide card title/text */}
                    {bfDef?.imageUrl && (
                      <div style={{
                        position: 'absolute', inset: 0, overflow: 'hidden', zIndex: 0,
                      }}>
                        <img
                          src={bfDef.imageUrl + (bfDef.imageUrl.includes('?') ? '&w=600' : '?w=600')}
                          alt=""
                          draggable={false}
                          style={{
                            position: 'absolute',
                            width: '100%',
                            top: '-15%',
                            height: '140%',
                            objectFit: 'cover',
                            objectPosition: 'center 40%',
                          }}
                        />
                      </div>
                    )}
                    <div style={s.bfOverlay}>
                      {/* Top bar: name + controls */}
                      <div style={s.bfHeader}>
                        <span style={s.bfName}>{bfDef?.name ?? `BF ${bfIdx + 1}`}</span>
                        <span style={s.bfControl}>{controllerName}</span>
                        <button style={s.bfBtn} onClick={() => dispatchBoardAction({
                          type: 'SET_BATTLEFIELD_CONTROL', playerId: myPlayer.id, battlefieldId: bf.id,
                          controlledBy: bf.controlledBy === myPlayer.id ? null : myPlayer.id,
                        })}>{bf.controlledBy === myPlayer.id ? 'Release' : 'Claim'}</button>
                        {isMyTurn && !boardState.showdown && myUnits.length > 0 && oppUnits.length > 0 && (
                          <button style={s.showdownBtn} onClick={() => dispatchBoardAction({
                            type: 'DECLARE_SHOWDOWN', playerId: myPlayer.id, battlefieldId: bf.id,
                          })}>Showdown!</button>
                        )}
                      </div>

                      {/* Card areas */}
                      <DropZone id={`bf-${bfIdx}-${oppPlayer.id}`} style={s.bfHalf}>
                        <BattlefieldCards cardIds={oppUnits} boardState={boardState} />
                      </DropZone>
                      <div style={s.bfDivider}>VS</div>
                      <DropZone id={`bf-${bfIdx}-${myPlayer.id}`} style={s.bfHalf}>
                        <BattlefieldCards cardIds={myUnits} boardState={boardState} />
                      </DropZone>

                      {/* Bottom bar: full description, never cut off */}
                      {bfDef?.text && (
                        <div style={s.bfFooter}>{bfDef.text}</div>
                      )}
                    </div>
                  </div>
                );
              })}
              {boardState.battlefields.length === 0 && <div style={s.noBattlefields}>No battlefields yet</div>}
          </div>

          {/* My area — offset to align with opponent (log column is 220px + 1px border) */}
          <div style={{ marginLeft: 221 }}>
            <PlayerArea player={myPlayer} boardState={boardState} />
          </div>
        </div>
      </div>

      {/* Score — fixed bottom left */}
      <div style={s.scorePanelFixed}>
        <div style={s.scoreSide}>
          <div style={s.scorePlayerName}>{myPlayer.name}</div>
          <div style={s.scoreRow}>
            <button style={s.scoreBtn} onClick={() => dispatchBoardAction({ type: 'SET_SCORE', playerId: myPlayer.id, targetPlayerId: myPlayer.id, score: myPlayer.score - 1 })}>-</button>
            <div style={s.scoreNum}>{myPlayer.score}</div>
            <button style={s.scoreBtn} onClick={() => dispatchBoardAction({ type: 'SET_SCORE', playerId: myPlayer.id, targetPlayerId: myPlayer.id, score: myPlayer.score + 1 })}>+</button>
          </div>
        </div>
        <div style={s.scoreVs}>vs</div>
        <div style={s.scoreSide}>
          <div style={s.scorePlayerName}>{oppPlayer.name}</div>
          <div style={s.scoreRow}>
            <button style={s.scoreBtn} onClick={() => dispatchBoardAction({ type: 'SET_SCORE', playerId: myPlayer.id, targetPlayerId: oppPlayer.id, score: oppPlayer.score - 1 })}>-</button>
            <div style={s.scoreNum}>{oppPlayer.score}</div>
            <button style={s.scoreBtn} onClick={() => dispatchBoardAction({ type: 'SET_SCORE', playerId: myPlayer.id, targetPlayerId: oppPlayer.id, score: oppPlayer.score + 1 })}>+</button>
          </div>
        </div>
      </div>

      {/* Hand + deck/graveyard — fixed to bottom of viewport */}
      <div style={{ ...s.handWrapper, ...(isMyTurn ? {} : s.handDisabled) }}>
        <DropZone id={`${myPlayer.id}-hand`} style={s.handZone}>
          <HandFan cards={myPlayer.hand.map(id => boardState.cards[id]).filter(Boolean)} />
        </DropZone>

        {/* Deck + Graveyard to the right of the hand fan */}
        <div style={s.handSidePiles}>
          <div style={s.handPile} onClick={() => dispatchBoardAction({ type: 'DRAW_CARD', playerId: myPlayer.id, count: 1 })} title="Draw">
            <span style={s.handPileCount}>{myPlayer.deck.length}</span>
            <span style={s.handPileLabel}>DECK</span>
          </div>
          <DropZone id={`${myPlayer.id}-graveyard`} style={s.handGraveyardPile}>
            <span style={s.handPileCount}>{myPlayer.graveyard.length}</span>
            <span style={s.handPileLabel}>GY</span>
          </DropZone>
        </div>
      </div>

      <DragOverlay>{activeDragCard ? <Card card={activeDragCard} /> : null}</DragOverlay>
      <CardPreview />
      <CardContextMenu />
    </DndContext>
  );
}

/** Single card in the hand fan — pops up and straightens on hover */
function HandCard({ card, angle, rise, overlap, zIndex }: {
  card: any; angle: number; rise: number; overlap: number; zIndex: number;
}) {
  const [hovered, setHovered] = React.useState(false);

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        transform: hovered
          ? `translateY(${-rise - 80}px) rotate(0deg) scale(1.08)`
          : `translateY(${-rise}px) rotate(${angle}deg)`,
        transformOrigin: 'bottom center',
        transition: 'transform 0.25s cubic-bezier(0.34, 1.56, 0.64, 1), margin 0.2s ease, z-index 0s',
        marginLeft: overlap,
        zIndex: hovered ? 100 : zIndex,
        position: 'relative',
        filter: hovered ? 'drop-shadow(0 8px 20px rgba(233,69,96,0.4))' : 'none',
      }}
    >
      <DraggableCard card={card} />
    </div>
  );
}

/** Hand fan — cards arranged in a loose arc, bottom portion hidden off screen */
function HandFan({ cards }: { cards: any[] }) {
  const count = cards.length;
  if (count === 0) return null;

  // Tighter arc as more cards are added
  const MAX_SPREAD = 35;
  const anglePerCard = Math.max(1, 5 - count * 0.35);
  const totalAngle = Math.min(MAX_SPREAD, count * anglePerCard);
  const startAngle = -totalAngle / 2;
  const angleStep = count > 1 ? totalAngle / (count - 1) : 0;

  // More overlap as hand grows
  const overlap = Math.min(110, Math.max(30, 15 + count * 7));

  // Subtle arc rise
  const ARC_RISE = Math.max(5, 18 - count);

  // Only show the top portion of cards — bottom is clipped
  const VISIBLE_HEIGHT = 130;

  return (
    <div style={{
      display: 'flex', justifyContent: 'center', alignItems: 'flex-end',
      height: VISIBLE_HEIGHT, position: 'relative', width: '100%',
      overflow: 'visible',
    }}>
      {cards.map((c, i) => {
        if (!c) return null;
        const angle = count > 1 ? startAngle + i * angleStep : 0;
        const normalized = count > 1 ? (i - (count - 1) / 2) / ((count - 1) / 2 || 1) : 0;
        const rise = ARC_RISE * (1 - normalized * normalized);

        return (
          <HandCard
            key={c.instanceId}
            card={c}
            angle={angle}
            rise={rise}
            overlap={i === 0 ? 0 : -overlap}
            zIndex={i}
          />
        );
      })}
    </div>
  );
}

/** Renders cards on a battlefield half — uses regular size cards, overlaps when crowded */
function BattlefieldCards({ cardIds, boardState }: { cardIds: string[]; boardState: any }) {
  const count = cardIds.length;
  if (count === 0) return null;

  const CARD_W = 130;
  const CARD_H = 182;
  const MAX_WIDTH = 550;
  const gap = 6;
  const totalNatural = count * (CARD_W + gap);
  const offset = totalNatural > MAX_WIDTH
    ? Math.max(30, (MAX_WIDTH - CARD_W) / Math.max(count - 1, 1))
    : CARD_W + gap;
  const containerWidth = Math.min(totalNatural, MAX_WIDTH);

  return (
    <div style={{ position: 'relative', height: CARD_H, width: '100%', display: 'flex', justifyContent: 'center' }}>
      <div style={{ position: 'relative', width: containerWidth, height: CARD_H }}>
        {cardIds.map((id, i) => {
          const c = boardState.cards[id];
          if (!c) return null;
          return (
            <div key={id} style={{
              position: 'absolute',
              left: i * offset,
              top: 0,
              zIndex: i,
            }}>
              <DraggableCard card={c} medium />
            </div>
          );
        })}
      </div>
    </div>
  );
}

function getDeckBattlefields() {
  const cardDefs = useGameStore.getState().cardDefs;
  const allBattlefields = [...cardDefs.values()].filter((c: any) => c.cardType === 'BATTLEFIELD');
  return allBattlefields.slice(0, 12);
}

const s: Record<string, React.CSSProperties> = {
  board: { height: '100vh', display: 'flex', flexDirection: 'column', background: '#0a0a1a' },
  loading: { height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#888' },

  turnBar: {
    display: 'flex', alignItems: 'center', padding: '6px 16px', gap: 10,
    background: '#16213e', borderBottom: '2px solid #0f3460', flexShrink: 0,
  },
  turnLabel: { fontSize: 15, fontWeight: 700, color: '#e0e0e0' },
  turnTag: { padding: '3px 12px', borderRadius: 12, fontSize: 12, fontWeight: 700, color: 'white' },
  waitLabel: { fontSize: 12, color: '#888', fontStyle: 'italic' },
  endTurnBtn: { padding: '6px 18px', borderRadius: 6, border: 'none', cursor: 'pointer', background: '#e94560', color: 'white', fontWeight: 700, fontSize: 13 },
  undoBtn: { padding: '5px 10px', borderRadius: 6, border: '1px solid #333', cursor: 'pointer', background: '#0f3460', color: '#aaa', fontSize: 11 },

  showdownBar: { padding: '8px 16px', background: '#8e44ad', color: 'white', fontSize: 14, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 12, justifyContent: 'center', flexShrink: 0 },
  reactBtn: { padding: '5px 14px', borderRadius: 6, border: 'none', cursor: 'pointer', background: '#e94560', color: 'white', fontWeight: 700, fontSize: 13 },
  passBtn: { padding: '5px 14px', borderRadius: 6, border: '1px solid rgba(255,255,255,0.3)', cursor: 'pointer', background: 'transparent', color: 'white', fontSize: 12 },
  showdownBtn: { padding: '3px 10px', borderRadius: 4, border: 'none', cursor: 'pointer', background: '#e94560', color: 'white', fontWeight: 700, fontSize: 11 },

  mainContent: { display: 'flex', flexDirection: 'column' as const, flex: 1, overflow: 'auto', paddingBottom: 150 },

  // Top section: log+score on left, opponent area on right
  topSection: { display: 'flex', flexShrink: 0 },
  logScoreColumn: {
    width: 220, flexShrink: 0, display: 'flex', flexDirection: 'column' as const,
    background: '#111', borderRight: '1px solid #1a1a2e', borderBottom: '1px solid #1a1a2e',
  },
  oppColumn: { flex: 1, minWidth: 0 },
  logPanel: {
    flex: 1, overflowY: 'auto' as const, padding: 8, fontSize: 11, color: '#ccc',
  },
  logTitle: { fontSize: 11, fontWeight: 700, color: 'rgba(255,255,255,0.7)', textTransform: 'uppercase' as const, letterSpacing: 1, marginBottom: 6 },
  logEntry: { padding: '3px 0', borderBottom: '1px solid #1a1a1a' },
  scorePanelFixed: {
    position: 'fixed' as const, bottom: 8, left: 8, zIndex: 25,
    display: 'flex', alignItems: 'center', gap: 8,
    padding: '8px 12px', background: 'rgba(17,17,17,0.95)',
    border: '1px solid rgba(255,255,255,0.2)', borderRadius: 10,
    boxShadow: '0 4px 16px rgba(0,0,0,0.5)',
    pointerEvents: 'auto' as const,
  },
  scoreSide: { display: 'flex', flexDirection: 'column' as const, alignItems: 'center' },
  scorePlayerName: { fontSize: 9, color: 'rgba(255,255,255,0.7)', marginBottom: 2 },
  scoreRow: { display: 'flex', alignItems: 'center', gap: 4 },
  scoreBtn: {
    width: 22, height: 22, borderRadius: '50%', border: '1px solid #333',
    background: '#0f3460', color: '#e0e0e0', fontSize: 13, cursor: 'pointer',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
  },
  scoreNum: { fontSize: 28, fontWeight: 800, color: '#e94560', lineHeight: 1, minWidth: 30, textAlign: 'center' as const },
  scoreVs: { fontSize: 10, color: '#888' },

  oppHand: { display: 'flex', gap: 2, justifyContent: 'center', padding: '1px', alignItems: 'center', flexShrink: 0 },
  oppCardBack: { width: 30, height: 42, borderRadius: 3, background: 'linear-gradient(135deg, #1a1a3e, #0f3460)', border: '1px solid #333' },
  handCount: { fontSize: 11, color: '#666', marginLeft: 6 },

  battlefields: { display: 'flex', gap: 16, justifyContent: 'center', alignItems: 'stretch', padding: '4px 16px', flex: 1 },
  noBattlefields: { display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#444', fontSize: 14, flex: 1 },
  battlefield: { flex: 1, borderRadius: 12, overflow: 'hidden', border: '2px solid rgba(255,255,255,0.2)', position: 'relative' as const, background: '#111' },
  bfOverlay: { display: 'flex', flexDirection: 'column' as const, height: '100%', background: 'rgba(0,0,0,0.35)', position: 'relative' as const, zIndex: 1 },
  bfHeader: { padding: '3px 10px', fontSize: 12, fontWeight: 700, color: 'white', display: 'flex', alignItems: 'center', gap: 8, background: 'rgba(0,0,0,0.7)', flexShrink: 0 },
  bfName: { fontSize: 13, fontWeight: 700, flexShrink: 0 },
  bfFooter: { padding: '4px 10px', fontSize: 10, lineHeight: 1.4, color: '#ddd', background: 'rgba(0,0,0,0.8)', flexShrink: 0 },
  bfControl: { fontSize: 11, color: '#f39c12', flexShrink: 0, marginLeft: 'auto' },
  bfBtn: { padding: '2px 8px', fontSize: 10, border: '1px solid rgba(255,255,255,0.3)', borderRadius: 4, background: 'rgba(0,0,0,0.4)', color: 'white', cursor: 'pointer' },
  bfHalf: { flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '2px 8px', overflow: 'hidden', minHeight: 0 },
  bfDivider: { textAlign: 'center' as const, color: 'rgba(255,255,255,0.5)', fontSize: 10, fontWeight: 700, padding: '1px 0', background: 'rgba(0,0,0,0.4)', flexShrink: 0 },

  handWrapper: {
    position: 'fixed' as const, bottom: -110, left: 0, right: 0,
    display: 'flex', justifyContent: 'center',
    zIndex: 20, pointerEvents: 'none' as const,
  },
  handZone: {
    display: 'flex', justifyContent: 'center',
    border: 'none', background: 'transparent', padding: 0, minHeight: 0,
    overflow: 'visible', pointerEvents: 'auto' as const,
  },
  handSidePiles: {
    display: 'flex', flexDirection: 'row' as const, gap: 6,
    position: 'absolute' as const, right: 20, bottom: 110,
    pointerEvents: 'auto' as const,
  },
  handPile: {
    width: 60, height: 80, borderRadius: 8, cursor: 'pointer',
    background: 'linear-gradient(135deg, #1a1a3e, #0f3460)',
    border: '2px solid rgba(255,255,255,0.2)',
    display: 'flex', flexDirection: 'column' as const, alignItems: 'center', justifyContent: 'center',
    boxShadow: '0 4px 12px rgba(0,0,0,0.5)',
  },
  handGraveyardPile: {
    width: 60, height: 80, borderRadius: 8,
    background: 'rgba(20,10,10,0.9)',
    border: '2px solid rgba(255,255,255,0.15)',
    display: 'flex', flexDirection: 'column' as const, alignItems: 'center', justifyContent: 'center',
    boxShadow: '0 4px 12px rgba(0,0,0,0.5)',
  },
  handPileCount: { fontSize: 20, fontWeight: 800, color: '#e0e0e0' },
  handPileLabel: { fontSize: 8, color: 'rgba(255,255,255,0.5)', textTransform: 'uppercase' as const, letterSpacing: 1 },
  handDisabled: { opacity: 0.5 },

  // Setup screens (battlefield select, mulligan)
  setupScreen: { height: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: '#0a0a1a', gap: 20, padding: 20, overflowY: 'auto' },
  setupTitle: { color: '#e94560', fontSize: 24 },
  setupSub: { color: '#888', fontSize: 14 },
  setupBtn: { padding: '12px 36px', borderRadius: 8, border: 'none', cursor: 'pointer', background: '#e94560', color: 'white', fontWeight: 700, fontSize: 16 },

  // Battlefield selection cards
  bfChoices: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 16, maxWidth: 900, width: '100%', maxHeight: '60vh', overflowY: 'auto', padding: 8 },
  bfChoice: { background: '#16213e', borderRadius: 10, overflow: 'hidden', cursor: 'pointer', border: '2px solid #333', transition: 'border-color 0.15s' },
  bfChoiceImg: { width: '100%', height: 120, objectFit: 'cover' },
  bfChoiceName: { padding: '6px 10px', fontSize: 13, fontWeight: 700, color: '#e0e0e0' },
  bfChoiceText: { padding: '0 10px 8px', fontSize: 10, color: '#888', lineHeight: 1.3 },

  // Mulligan
  mulliganCards: { display: 'flex', gap: 16, flexWrap: 'wrap', justifyContent: 'center' },
  mulliganCard: { position: 'relative', cursor: 'pointer', borderRadius: 10, padding: 4, border: '3px solid transparent', transition: 'border-color 0.15s' },
  mulliganSelected: { borderColor: '#e74c3c' },
  mulliganX: { position: 'absolute', inset: 0, background: 'rgba(231,76,60,0.5)', borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white', fontWeight: 800, fontSize: 14 },
};
