import React from 'react';
import type { FreePlayPlayerState, BoardState } from '@riftbound/shared';
import { DropZone } from './DropZone.js';
import { DraggableCard } from './DraggableCard.js';
import { useGameStore } from '../../../state/gameStore.js';

interface PlayerAreaProps {
  player: FreePlayPlayerState;
  isOpponent?: boolean;
  boardState: BoardState;
}

function OverlappingCards({ cards, cardWidth, cardHeight, maxWidth, size }: {
  cards: any[]; cardWidth: number; cardHeight: number; maxWidth: number;
  size?: 'small' | 'medium' | 'full';
}) {
  const count = cards.length;
  const gap = 6;
  const totalNatural = count * (cardWidth + gap);
  const offset = totalNatural > maxWidth
    ? Math.max(20, (maxWidth - cardWidth) / Math.max(count - 1, 1))
    : cardWidth + gap;
  const containerWidth = Math.min(totalNatural, maxWidth);
  const s = size ?? 'full';
  return (
    <div style={{ position: 'relative', height: cardHeight, width: containerWidth }}>
      {cards.map((c, i) => c && (
        <div key={c.instanceId} style={{ position: 'absolute', left: i * offset, top: 0, zIndex: i }}>
          <DraggableCard card={c} small={s === 'small'} medium={s === 'medium'} />
        </div>
      ))}
    </div>
  );
}

/** Rune pool with overlapping cards when crowded */
function RunePoolCards({ cards, onRecycle }: { cards: any[]; onRecycle: (id: string) => void }) {
  const count = cards.length;
  if (count === 0) return null;

  const CARD_W = 118;
  const CARD_H = 165;
  const MAX_WIDTH = 500;
  const gap = 4;
  const totalNatural = count * (CARD_W + gap);
  const offset = totalNatural > MAX_WIDTH
    ? Math.max(22, (MAX_WIDTH - CARD_W) / Math.max(count - 1, 1))
    : CARD_W + gap;
  const containerWidth = Math.min(totalNatural, MAX_WIDTH);

  return (
    <div style={{ position: 'relative', height: CARD_H + 16, width: containerWidth }}>
      {cards.map((c, i) => c && (
        <div key={c.instanceId} style={{
          position: 'absolute', left: i * offset, top: 0, zIndex: i,
        }}>
          <DraggableCard card={c} small />
          <button
            style={{
              display: 'block', margin: '2px auto 0', padding: '0 4px',
              fontSize: 7, background: '#8e44ad', color: 'white',
              border: 'none', borderRadius: 2, cursor: 'pointer',
              fontWeight: 600, lineHeight: '12px',
            }}
            onClick={() => onRecycle(c.instanceId)}
            title="Recycle"
          >Recycle</button>
        </div>
      ))}
    </div>
  );
}

const SLOT_H = 234;
const SLOT_W = 166;

export function PlayerArea({ player, boardState }: PlayerAreaProps) {
  const { dispatchBoardAction, playerIndex, getCardDef, setPreviewCard } = useGameStore();
  const myId = boardState.players[playerIndex]!.id;

  const legendDef = getCardDef(player.legendDefinitionId);
  const championDef = getCardDef(player.championDefinitionId);
  const championCard = boardState.cards[player.championInstanceId];
  const championInSlot = championCard && championCard.zone === 'LEGEND_ZONE';

  const handleDrawRune = () => dispatchBoardAction({ type: 'DRAW_RUNE', playerId: player.id, count: 1 });
  const handlePlayChampion = () => {
    dispatchBoardAction({
      type: 'MOVE_CARD', playerId: myId, cardInstanceId: player.championInstanceId,
      toZone: { playerId: player.id, zone: 'FIELD' as any },
    });
  };

  const baseCards = [...player.field, ...player.base]
    .filter(id => { const c = boardState.cards[id]; return c && !c.battlefieldId; })
    .map(id => boardState.cards[id])
    .filter(Boolean);

  const imgUrl = (def: any) => def?.imageUrl ? def.imageUrl + (def.imageUrl.includes('?') ? '&w=200' : '?w=200') : '';

  return (
    <div style={st.container}>
      {/* Single row: Legend | Champion | Base | Rune Pool | Rune Deck */}
      <div style={st.row}>
        {/* Legend */}
        <div style={st.slot}>
          <div style={st.slotLabel}>LEGEND</div>
          <div
            style={{ ...st.slotCard, borderColor: '#e94560', cursor: 'pointer' }}
            onMouseEnter={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              setPreviewCard(player.legendInstanceId, rect.left + rect.width / 2, rect.top + rect.height / 2);
            }}
            onMouseLeave={() => setPreviewCard(null)}
          >
            {legendDef?.imageUrl
              ? <img src={imgUrl(legendDef)} alt={legendDef.name} style={st.slotImg} draggable={false} />
              : <div style={st.slotPlaceholder}>Legend</div>}
          </div>
        </div>

        {/* Champion */}
        <div style={st.slot}>
          <div style={st.slotLabel}>CHAMPION</div>
          <div
            style={{ ...st.slotCard, borderColor: championInSlot ? '#f39c12' : '#444', cursor: 'pointer' }}
            onMouseEnter={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              setPreviewCard(player.championInstanceId, rect.left + rect.width / 2, rect.top + rect.height / 2);
            }}
            onMouseLeave={() => setPreviewCard(null)}
          >
            {championDef?.imageUrl
              ? <img src={imgUrl(championDef)} alt={championDef.name}
                  style={{ ...st.slotImg, ...(championInSlot ? {} : { opacity: 0.25 }) }} draggable={false} />
              : <div style={st.slotPlaceholder}>Champ</div>}
            {!championInSlot && <div style={st.inPlayBadge}>IN PLAY</div>}
          </div>
          {championInSlot && <button style={st.playBtn} onClick={handlePlayChampion}>Play</button>}
        </div>

        <div style={st.baseSep} />

        {/* Base zone */}
        <DropZone id={`${player.id}-field`} style={st.baseZone}>
          <DropZone id={`${player.id}-base`} style={{ display: 'contents' }}>
            {baseCards.length > 0
              ? <OverlappingCards cards={baseCards} cardWidth={170} cardHeight={238} maxWidth={400} size="medium" />
              : <span style={st.emptyLabel}>Base</span>}
          </DropZone>
        </DropZone>

        <div style={st.baseSep} />

        {/* Rune Pool — overlapping when crowded */}
        <DropZone id={`${player.id}-runePool`} style={st.runePoolInRow}>
          <div style={st.slotLabel}>RUNE POOL ({player.runePool.length})</div>
          <RunePoolCards
            cards={player.runePool.map(id => boardState.cards[id]).filter(Boolean)}
            onRecycle={(id) => dispatchBoardAction({ type: 'RECYCLE_RUNE', playerId: player.id, runeInstanceId: id })}
          />
        </DropZone>

        {/* Rune Deck */}
        <div style={st.deckSlot} onClick={handleDrawRune} title="Channel a rune">
          <div style={st.slotLabel}>RUNES</div>
          <div style={st.deckPile}>
            <span style={st.deckCount}>{player.runeDeck.length}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

const st: Record<string, React.CSSProperties> = {
  container: { padding: '2px 12px', flexShrink: 0 },
  row: { display: 'flex', gap: 6, alignItems: 'center' },

  slot: { display: 'flex', flexDirection: 'column', alignItems: 'center', flexShrink: 0 },
  slotLabel: { fontSize: 8, color: 'rgba(255,255,255,0.5)', textTransform: 'uppercase' as const, letterSpacing: 1, marginBottom: 2 },
  slotCard: {
    width: SLOT_W, height: SLOT_H, borderRadius: 6, overflow: 'hidden',
    border: '2px solid rgba(255,255,255,0.3)', background: '#111', position: 'relative' as const,
  },
  slotImg: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' },
  slotPlaceholder: { width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#444', fontSize: 11 },
  inPlayBadge: { position: 'absolute' as const, bottom: 0, left: 0, right: 0, background: 'rgba(0,0,0,0.75)', padding: '2px 0', textAlign: 'center' as const, fontSize: 8, color: '#888', fontWeight: 700 },
  playBtn: { marginTop: 3, padding: '2px 8px', fontSize: 9, borderRadius: 4, border: 'none', background: '#f39c12', color: '#000', fontWeight: 700, cursor: 'pointer' },


  baseZone: {
    flex: 1, display: 'flex', padding: 4, height: 254, overflow: 'hidden',
    alignItems: 'center', justifyContent: 'center',
    border: '1px dashed rgba(255,255,255,0.2)', borderRadius: 8,
  },
  baseSep: { width: 1, height: 200, background: 'rgba(255,255,255,0.15)', flexShrink: 0 },
  runePoolInRow: { display: 'flex', flexDirection: 'column' as const, gap: 2, flex: 0.5 },
  deckSlot: { display: 'flex', flexDirection: 'column' as const, alignItems: 'center', gap: 2, flexShrink: 0 },
  deckPile: {
    width: 118, height: 165, borderRadius: 6, cursor: 'pointer',
    background: 'linear-gradient(135deg, #1a1a3e, #0f3460)', border: '1px solid #333',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
  },
  deckCount: { fontSize: 22, fontWeight: 800, color: '#e0e0e0' },
  emptyLabel: { fontSize: 9, color: 'rgba(255,255,255,0.35)', fontStyle: 'italic' },
};
