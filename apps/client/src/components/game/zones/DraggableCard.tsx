import React from 'react';
import { useDraggable } from '@dnd-kit/core';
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
  const devMode = useGameStore(s => s.devMode);
  const onTargetSelect = useGameStore(s => s.onTargetSelect);
  const chainPriorityPlayerId = useGameStore(s => s.chainPriorityPlayerId);
  const myId = boardState?.players[playerIndex]?.id;

  // Determine who can interact right now
  let canInteract = card.ownerId === myId;
  if (devMode && boardState) {
    if (chainPriorityPlayerId) {
      // During chain, only priority player's cards are interactive
      canInteract = card.ownerId === chainPriorityPlayerId;
    } else {
      // Normal turn, only active player's cards
      const activeId = boardState.players[boardState.activePlayerIndex]?.id;
      canInteract = card.ownerId === activeId;
    }
  }
  // During targeting, allow clicking any card (to select target)
  if (onTargetSelect) canInteract = true;
  const isMyCard = canInteract;

  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: card.instanceId,
    data: { card },
    disabled: !isMyCard,
  });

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
