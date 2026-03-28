import { useGameStore } from '../../../state/gameStore.js';

const PREVIEW_W = 320;
const PREVIEW_H = 448; // 320 * 1.4 aspect ratio

export function CardPreview() {
  const { previewCardId, previewPosition, boardState, getCardDef } = useGameStore();
  const activeDragId = useGameStore(s => s.activeDragId);

  // Suppress preview while dragging a card
  if (activeDragId) return null;
  if (!previewCardId || !previewPosition || !boardState) return null;
  const card = boardState.cards[previewCardId];
  if (!card) return null;
  const def = getCardDef(card.definitionId);
  if (!def) return null;

  const imgSrc = def.imageUrl + (def.imageUrl.includes('?') ? '&w=500' : '?w=500');

  // Position above the card center so the cursor and original card stay visible
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  let left = previewPosition.x - PREVIEW_W / 2;
  let top = previewPosition.y - PREVIEW_H - 30; // 30px gap above the card

  // If it would go off the top, put it below instead
  if (top < 8) {
    top = previewPosition.y + 30;
  }
  // Clamp horizontal
  if (left < 8) left = 8;
  if (left + PREVIEW_W > vw - 8) left = vw - PREVIEW_W - 8;
  // Clamp bottom
  if (top + PREVIEW_H > vh - 8) top = vh - PREVIEW_H - 8;

  return (
    <>
      <style>{`
        @keyframes cardPreviewIn {
          from { transform: scale(0.5); opacity: 0; }
          to { transform: scale(1); opacity: 1; }
        }
      `}</style>
      <div style={{
        position: 'fixed',
        left,
        top,
        width: PREVIEW_W,
        height: PREVIEW_H,
        zIndex: 200,
        borderRadius: 14,
        border: '2px solid rgba(233,69,96,0.6)',
        overflow: 'hidden',
        boxShadow: '0 12px 48px rgba(0,0,0,0.8), 0 0 20px rgba(233,69,96,0.2)',
        pointerEvents: 'none',
        animation: 'cardPreviewIn 0.15s ease-out',
        transformOrigin: 'center bottom',
      }}>
        <img src={imgSrc} alt={def.name} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
      </div>
    </>
  );
}
