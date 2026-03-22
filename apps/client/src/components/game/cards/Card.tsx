import React from 'react';
import type { FreePlayCardInstance, CardStats } from '@riftbound/shared';
import { getEffectiveStats } from '@riftbound/shared';
import { CardStatus } from '@riftbound/engine';
import { useGameStore } from '../../../state/gameStore.js';

interface CardProps {
  card: FreePlayCardInstance;
  small?: boolean;
  medium?: boolean;
  hideImage?: boolean; // for opponent's hand (show card back)
  onClick?: (e: React.MouseEvent) => void;
  onDoubleClick?: (e: React.MouseEvent) => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  style?: React.CSSProperties;
}

export function Card({ card, small, medium, hideImage, onClick, onDoubleClick, onContextMenu, style }: CardProps) {
  const { getCardDef, setPreviewCard } = useGameStore();
  const def = getCardDef(card.definitionId);

  if (!def || card.faceDown || hideImage) {
    return (
      <div
        style={{ ...cardStyles.base, ...(small ? cardStyles.small : medium ? cardStyles.medium : {}), ...cardStyles.back, ...style }}
        onClick={onClick}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
      >
        <div style={cardStyles.backLabel}>Riftbound</div>
      </div>
    );
  }

  const baseStats: CardStats = {
    might: def.might ?? null,
    energyCost: def.energyCost,
    keywords: def.keywords,
  };
  const stats = getEffectiveStats(card, baseStats);
  const isExhausted = card.status === CardStatus.EXHAUSTED;

  return (
    <div
      style={{
        ...cardStyles.base,
        ...(small ? cardStyles.small : medium ? cardStyles.medium : {}),
        ...(isExhausted ? cardStyles.exhausted : {}),
        ...style,
      }}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      onMouseEnter={(e) => {
        if (def.cardType === 'RUNE') return; // no preview for runes
        const rect = e.currentTarget.getBoundingClientRect();
        setPreviewCard(card.instanceId, rect.left + rect.width / 2, rect.top + rect.height / 2);
      }}
      onMouseLeave={() => setPreviewCard(null)}
    >
      <img
        src={def.imageUrl + '?w=200'}
        alt={def.name}
        style={cardStyles.image}
        loading="lazy"
        draggable={false}
      />

      {/* Stat overlays */}
      {stats.effectiveMight !== null && (
        <div style={{
          ...cardStyles.mightBadge,
          background: stats.gearMightBonus > 0 || stats.mightModifier > 0 ? '#27ae60'
            : stats.mightModifier < 0 ? '#e74c3c' : '#3498db',
        }}>
          {stats.effectiveMight}
        </div>
      )}

      {stats.damage > 0 && (
        <div style={cardStyles.damageBadge}>-{stats.damage}</div>
      )}

      {card.attachments.length > 0 && (
        <div style={cardStyles.gearBadge}>{card.attachments.length} gear</div>
      )}

      {stats.allKeywords.length > 0 && !small && (
        <div style={cardStyles.keywordBar}>
          {stats.allKeywords.slice(0, 3).map((k, i) => (
            <span key={i} style={cardStyles.keywordTag}>{k}</span>
          ))}
        </div>
      )}

      {card.statusMarkers.length > 0 && (
        <div style={cardStyles.statusBar}>
          {card.statusMarkers.map((m, i) => (
            <span key={i} style={cardStyles.statusTag}>{m}</span>
          ))}
        </div>
      )}

      {Object.keys(card.counters).length > 0 && (
        <div style={cardStyles.counterBar}>
          {Object.entries(card.counters).map(([name, val]) => (
            <span key={name} style={cardStyles.counterTag}>{name}: {val}</span>
          ))}
        </div>
      )}

      {stats.isLethal && <div style={cardStyles.lethalOverlay}>DEAD</div>}
    </div>
  );
}

const cardStyles: Record<string, React.CSSProperties> = {
  base: {
    width: 180, height: 252, borderRadius: 10, overflow: 'hidden', position: 'relative',
    border: '2px solid #333', cursor: 'pointer', flexShrink: 0,
    transition: 'transform 0.15s',
    userSelect: 'none',
  },
  small: { width: 70, height: 98 },
  medium: { width: 170, height: 238 },
  exhausted: { transform: 'rotate(90deg)', margin: '16px 8px' },
  back: {
    background: 'linear-gradient(135deg, #1a1a3e, #0f3460)', display: 'flex',
    alignItems: 'center', justifyContent: 'center',
  },
  backLabel: { color: '#e94560', fontWeight: 700, fontSize: 10, letterSpacing: 1 },
  image: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' },
  mightBadge: {
    position: 'absolute', top: 2, right: 2, borderRadius: 10, minWidth: 22, height: 22,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    fontSize: 12, fontWeight: 800, color: 'white', padding: '0 4px',
  },
  damageBadge: {
    position: 'absolute', top: 2, left: 2, borderRadius: 10, minWidth: 22, height: 22,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    fontSize: 11, fontWeight: 700, color: 'white', background: '#e74c3c', padding: '0 4px',
  },
  gearBadge: {
    position: 'absolute', bottom: 24, right: 2, background: '#f39c12', borderRadius: 4,
    padding: '1px 4px', fontSize: 9, fontWeight: 600, color: '#000',
  },
  keywordBar: {
    position: 'absolute', bottom: 0, left: 0, right: 0, display: 'flex',
    gap: 2, padding: 2, flexWrap: 'wrap', background: 'rgba(0,0,0,0.7)',
  },
  keywordTag: {
    background: '#0f3460', borderRadius: 3, padding: '0 3px', fontSize: 8, color: '#8af',
  },
  statusBar: {
    position: 'absolute', top: 26, left: 0, right: 0, display: 'flex',
    gap: 2, padding: 2, flexWrap: 'wrap',
  },
  statusTag: {
    background: '#e74c3c', borderRadius: 3, padding: '0 3px', fontSize: 8, color: 'white', fontWeight: 600,
  },
  counterBar: {
    position: 'absolute', bottom: 16, left: 0, right: 0, display: 'flex',
    gap: 2, padding: 2, flexWrap: 'wrap', background: 'rgba(0,0,0,0.6)',
  },
  counterTag: {
    background: '#8e44ad', borderRadius: 3, padding: '0 3px', fontSize: 8, color: 'white',
  },
  lethalOverlay: {
    position: 'absolute', inset: 0, background: 'rgba(231,76,60,0.6)', display: 'flex',
    alignItems: 'center', justifyContent: 'center', fontSize: 16, fontWeight: 900, color: 'white',
  },
};
