import React from 'react';
import { useDraggable, useDroppable } from '@dnd-kit/core';
import type { FreePlayCardInstance } from '@riftbound/shared';
import { Card } from '../cards/Card.js';
import { useGameStore } from '../../../state/gameStore.js';

interface DraggableCardProps {
  card: FreePlayCardInstance;
  small?: boolean;
  medium?: boolean;
  tiny?: boolean;
  hideImage?: boolean;
}

export function DraggableCard({ card, small, medium, tiny, hideImage }: DraggableCardProps) {
  const { openContextMenu, dispatchBoardAction, boardState, playerIndex } = useGameStore();
  const onTargetSelect = useGameStore(s => s.onTargetSelect);
  const myId = boardState?.players[playerIndex]?.id;

  // Your own cards are ALWAYS draggable. Drag validation in handleDragEnd handles legality.
  // During targeting, all cards are clickable (to select target).
  const isMyCard = card.ownerId === myId || !!onTargetSelect;

  const { attributes, listeners, setNodeRef: setDragRef, transform, isDragging } = useDraggable({
    id: card.instanceId,
    data: { card },
    disabled: !isMyCard,
  });

  // Also make this card a drop target (for gear-on-unit equip)
  const { setNodeRef: setDropRef } = useDroppable({
    id: `card-drop-${card.instanceId}`,
    data: { card },
  });

  const setNodeRef = (node: HTMLElement | null) => {
    setDragRef(node);
    setDropRef(node);
  };

  const gameMode = useGameStore(s => s.gameMode);
  const handleClick = () => {
    if (!myId || !isMyCard) return;
    // In enforced mode, no free tap/untap — only game mechanics change card state
    if (gameMode === 'enforced') return;
    dispatchBoardAction({
      type: card.status === 'READY' ? 'TAP_CARD' : 'UNTAP_CARD',
      playerId: myId,
      cardInstanceId: card.instanceId,
    });
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    if (!isMyCard) return;
    openContextMenu(card.instanceId, e.clientX, e.clientY);
  };

  const style: React.CSSProperties = {
    transform: transform ? `translate(${transform.x}px, ${transform.y}px)` : undefined,
    opacity: isDragging ? 0.4 : 1,
    zIndex: isDragging ? 100 : undefined,
  };

  return (
    <div ref={setNodeRef} {...listeners} {...attributes} style={style}>
      <Card
        card={card}
        small={small}
        medium={medium}
        tiny={tiny}
        hideImage={hideImage}
        onClick={handleClick}
        onContextMenu={handleContextMenu}
      />
    </div>
  );
}
