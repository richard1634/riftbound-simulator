import React from 'react';
import { Zone } from '@riftbound/engine';
import { useGameStore } from '../../../state/gameStore.js';

export function CardContextMenu() {
  const { contextMenuCardId, contextMenuPosition, closeContextMenu, boardState, dispatchBoardAction, playerIndex } = useGameStore();

  if (!contextMenuCardId || !contextMenuPosition || !boardState) return null;

  const card = boardState.cards[contextMenuCardId];
  if (!card) return null;

  const myId = boardState.players[playerIndex]!.id;

  const menuItems: { label: string; action: () => void }[] = [];

  // Movement options
  const zones: { label: string; zone: Zone; bf?: string }[] = [
    { label: 'Move to Hand', zone: Zone.HAND },
    { label: 'Move to Field', zone: Zone.FIELD },
    { label: 'Move to Base', zone: Zone.BASE },
    { label: 'Move to Graveyard', zone: Zone.GRAVEYARD },
    { label: 'Move to Deck (top)', zone: Zone.DECK },
    { label: 'Move to Deck (bottom)', zone: Zone.DECK },
  ];

  for (const bf of boardState.battlefields) {
    zones.push({ label: `Move to ${bf.id}`, zone: Zone.FIELD, bf: bf.id });
  }

  for (const z of zones) {
    if (card.zone === z.zone && card.battlefieldId === (z.bf ?? null)) continue;
    menuItems.push({
      label: z.label,
      action: () => dispatchBoardAction({
        type: 'MOVE_CARD', playerId: myId, cardInstanceId: contextMenuCardId,
        toZone: { playerId: card.ownerId, zone: z.zone, battlefieldId: z.bf },
        toIndex: z.label.includes('bottom') ? undefined : 0,
      }),
    });
  }

  // Tap/Untap
  menuItems.push({
    label: card.status === 'READY' ? 'Exhaust (Tap)' : 'Ready (Untap)',
    action: () => dispatchBoardAction({
      type: card.status === 'READY' ? 'TAP_CARD' : 'UNTAP_CARD',
      playerId: myId, cardInstanceId: contextMenuCardId,
    }),
  });

  // Flip
  menuItems.push({
    label: card.faceDown ? 'Flip Face Up' : 'Flip Face Down',
    action: () => dispatchBoardAction({
      type: 'FLIP_CARD', playerId: myId, cardInstanceId: contextMenuCardId, faceDown: !card.faceDown,
    }),
  });

  // Might modifier
  menuItems.push({
    label: 'Buff Might +1',
    action: () => dispatchBoardAction({
      type: 'SET_MIGHT_MODIFIER', playerId: myId, cardInstanceId: contextMenuCardId,
      modifier: card.mightModifier + 1,
    }),
  });
  menuItems.push({
    label: 'Debuff Might -1',
    action: () => dispatchBoardAction({
      type: 'SET_MIGHT_MODIFIER', playerId: myId, cardInstanceId: contextMenuCardId,
      modifier: card.mightModifier - 1,
    }),
  });

  // Damage
  menuItems.push({
    label: 'Add 1 Damage',
    action: () => dispatchBoardAction({
      type: 'SET_DAMAGE', playerId: myId, cardInstanceId: contextMenuCardId,
      damage: card.damage + 1,
    }),
  });
  if (card.damage > 0) {
    menuItems.push({
      label: 'Remove 1 Damage',
      action: () => dispatchBoardAction({
        type: 'SET_DAMAGE', playerId: myId, cardInstanceId: contextMenuCardId,
        damage: card.damage - 1,
      }),
    });
  }

  // Status markers
  for (const marker of ['STUNNED', 'SILENCED', 'MARKED', 'SHIELDED']) {
    if (!card.statusMarkers.includes(marker)) {
      menuItems.push({
        label: `Add: ${marker}`,
        action: () => dispatchBoardAction({
          type: 'ADD_STATUS_MARKER', playerId: myId, cardInstanceId: contextMenuCardId, marker,
        }),
      });
    } else {
      menuItems.push({
        label: `Remove: ${marker}`,
        action: () => dispatchBoardAction({
          type: 'REMOVE_STATUS_MARKER', playerId: myId, cardInstanceId: contextMenuCardId, marker,
        }),
      });
    }
  }

  // Reset
  menuItems.push({
    label: 'Reset Card',
    action: () => dispatchBoardAction({
      type: 'RESET_CARD', playerId: myId, cardInstanceId: contextMenuCardId,
    }),
  });

  return (
    <>
      <div style={styles.overlay} onClick={closeContextMenu} />
      <div style={{ ...styles.menu, left: contextMenuPosition.x, top: contextMenuPosition.y }}>
        {menuItems.map((item, i) => (
          <div key={i} style={styles.item} onClick={() => { item.action(); closeContextMenu(); }}>
            {item.label}
          </div>
        ))}
      </div>
    </>
  );
}

const styles: Record<string, React.CSSProperties> = {
  overlay: { position: 'fixed', inset: 0, zIndex: 98 },
  menu: {
    position: 'fixed', zIndex: 99, background: '#16213e', border: '1px solid #0f3460',
    borderRadius: 8, padding: 4, minWidth: 180, maxHeight: 400, overflowY: 'auto',
    boxShadow: '0 4px 16px rgba(0,0,0,0.6)',
  },
  item: {
    padding: '6px 12px', fontSize: 12, cursor: 'pointer', borderRadius: 4, color: '#e0e0e0',
  },
};
