import React from 'react';
import { useDraggable } from '@dnd-kit/core';
import type { FreePlayCardInstance } from '@riftbound/shared';
import { Card } from '../cards/Card.js';
import { useGameStore } from '../../../state/gameStore.js';

interface DraggableCardProps {
  card: FreePlayCardInstance;
  small?: boolean;
  medium?: boolean;
  hideImage?: boolean;
}

export function DraggableCard({ card, small, medium, hideImage }: DraggableCardProps) {
  const { openContextMenu, dispatchBoardAction, boardState, playerIndex } = useGameStore();
  const devMode = useGameStore(s => s.devMode);
  const myId = boardState?.players[playerIndex]?.id;
  const isMyCard = card.ownerId === myId || devMode;

  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: card.instanceId,
    data: { card },
    disabled: !isMyCard,
  });

  const handleClick = () => {
    if (!myId || !isMyCard) return;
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
        hideImage={hideImage}
        onClick={handleClick}
        onContextMenu={handleContextMenu}
      />
    </div>
  );
}
