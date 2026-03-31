import React from 'react';
import type { FreePlayPlayerState, BoardState } from '@riftbound/shared';
import { Zone } from '@riftbound/engine';
import { DropZone } from './DropZone.js';
import { DraggableCard } from './DraggableCard.js';
import { useGameStore } from '../../../state/gameStore.js';
import { parseSpellEffects, structuredToSpellEffects } from '../../../data/spellParser.js';

interface PlayerAreaProps {
  player: FreePlayPlayerState;
  isOpponent?: boolean;
  boardState: BoardState;
}

/** Shows accumulated seal/gold power as colored badges */
function SealPowerIndicator({ playerId }: { playerId: string }) {
  const sealPower = useGameStore(s => s.sealPower);
  // Only show for the local player
  const localIdx = useGameStore(s => s.playerIndex);
  const isLocal = useGameStore(s => s.boardState?.players[localIdx]?.id === playerId);
  if (!isLocal) return null;

  const entries = Object.entries(sealPower).filter(([, v]) => v > 0);
  if (entries.length === 0) return null;

  const domainColors: Record<string, string> = {
    FURY: '#e74c3c', MIND: '#3498db', CHAOS: '#9b59b6',
    NATURE: '#27ae60', ORDER: '#f1c40f', SHADOW: '#7f8c8d',
    GENERIC: '#f39c12',
  };

  return (
    <div style={{
      display: 'flex', gap: 4, padding: '2px 4px',
      background: 'rgba(0,0,0,0.5)', borderRadius: 4,
      marginBottom: 2, alignItems: 'center',
    }}>
      <span style={{ fontSize: 10, color: '#aaa', marginRight: 2 }}>Power:</span>
      {entries.map(([domain, count]) => (
        <span key={domain} style={{
          display: 'inline-flex', alignItems: 'center', gap: 2,
          background: domainColors[domain] ?? '#666',
          color: '#fff', fontSize: 10, fontWeight: 'bold',
          padding: '1px 5px', borderRadius: 8, minWidth: 18,
          textAlign: 'center', justifyContent: 'center',
        }}>
          {count} {domain === 'GENERIC' ? '(any)' : domain.charAt(0) + domain.slice(1).toLowerCase()}
        </span>
      ))}
    </div>
  );
}

function OverlappingCards({ cards, size }: {
  cards: any[]; cardWidth?: number; cardHeight?: number;
  size?: 'small' | 'medium' | 'full';
}) {
  const s = size ?? 'full';

  return (
    <div style={{ display: 'flex', gap: 6, overflow: 'visible', alignItems: 'flex-start', padding: '20px 0' }}>
      {cards.map((c) => c && (
        <div key={c.instanceId} style={{ flexShrink: 1, minWidth: 30 }}>
          <DraggableCard card={c} small={s === 'small'} medium={s === 'medium'} />
        </div>
      ))}
    </div>
  );
}

/** Rune pool — tiny cards, exhausted runes overlap to save space */
function RunePoolCards({ cards, onRecycle }: { cards: any[]; onRecycle: (id: string) => void }) {
  if (cards.length === 0) return null;

  const COLS = 6;
  const row1 = cards.slice(0, COLS);
  const row2 = cards.slice(COLS);

  const renderCard = (c: any) => c && (
    <div key={c.instanceId} style={{
      position: 'relative', flexShrink: 1, minWidth: 20,
      // Exhausted runes overlap by using negative margin
      marginRight: c.status === 'EXHAUSTED' ? -15 : 0,
    }}>
      <DraggableCard card={c} tiny />
      <button
        onClick={(e) => { e.stopPropagation(); onRecycle(c.instanceId); }}
        title="Recycle to rune deck"
        style={{
          position: 'absolute', bottom: 2, left: '50%', transform: 'translateX(-50%)',
          padding: '1px 5px', fontSize: 7, fontWeight: 700,
          background: 'rgba(142,68,173,0.85)', color: 'white',
          border: '1px solid rgba(255,255,255,0.5)', borderRadius: 3,
          cursor: 'pointer', zIndex: 10,
        }}
      >Recycle</button>
    </div>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, overflow: 'visible' }}>
      <div style={{ display: 'flex', gap: 2, alignItems: 'center' }}>{row1.map(renderCard)}</div>
      {row2.length > 0 && <div style={{ display: 'flex', gap: 2, alignItems: 'center' }}>{row2.map(renderCard)}</div>}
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
  const legendCard = boardState.cards[player.legendInstanceId];
  const legendExhausted = legendCard?.status === 'EXHAUSTED';
  const championCard = boardState.cards[player.championInstanceId];
  const championOnField = championCard && (championCard.zone === Zone.FIELD || championCard.zone === Zone.BASE);
  const championInHand = championCard && championCard.zone === Zone.HAND;
  const championDead = championCard && championCard.zone === Zone.GRAVEYARD;

  const handleLegendTap = () => {
    dispatchBoardAction({
      type: legendExhausted ? 'UNTAP_CARD' : 'TAP_CARD',
      playerId: myId,
      cardInstanceId: player.legendInstanceId,
    });
  };

  // Parse legend activated ability from structured data
  const legendAbility = React.useMemo(() => {
    if (!legendDef) return null;

    // Try structured abilities first (ACTIVATED trigger)
    const activatedAbilities = legendDef.structuredAbilities?.filter(
      (a: any) => a.trigger.kind === 'ACTIVATED'
    ) ?? [];
    if (activatedAbilities.length > 0) {
      const effects = structuredToSpellEffects(activatedAbilities);
      const isManual = effects.length === 1 && effects[0]!.type === 'OTHER';
      const abilityText = activatedAbilities[0]!.text ?? '';
      const label = abilityText.length > 40 ? abilityText.slice(0, 37) + '...' : abilityText;
      return { label, fullText: abilityText, effects, isManual };
    }

    // Fallback: parse from text if no structured abilities
    if (!legendDef.text) return null;
    const colonMatch = legendDef.text.match(/(?:,\s*)?:\s*(.+?)(?:\.|$)/is);
    if (!colonMatch) return null;
    const effectText = colonMatch[1]!.trim();
    const effects = parseSpellEffects(effectText);
    const isManual = effects.length === 1 && effects[0]!.type === 'OTHER';
    return {
      label: effectText.length > 40 ? effectText.slice(0, 37) + '...' : effectText,
      fullText: effectText,
      effects,
      isManual,
    };
  }, [legendDef]);

  const handleLegendAbility = () => {
    if (!legendAbility || legendExhausted) return;
    // Exhaust the legend
    dispatchBoardAction({ type: 'TAP_CARD', playerId: player.id, cardInstanceId: player.legendInstanceId });

    // Apply effects that don't need targeting
    for (const effect of legendAbility.effects) {
      if (effect.type === 'DRAW') {
        dispatchBoardAction({ type: 'DRAW_CARD', playerId: player.id, count: effect.amount });
      }
    }

    // For targeted effects, enter targeting mode
    const targetedEffects = legendAbility.effects.filter(e => e.targets > 0 && e.type !== 'OTHER');
    if (targetedEffects.length > 0) {
      let effectIdx = 0;
      let remaining = targetedEffects.reduce((sum, e) => sum + e.targets, 0);

      useGameStore.setState({
        onTargetSelect: (targetCardId: string) => {
          const store = useGameStore.getState();
          const currentState = store.boardState;
          const tgt = currentState?.cards[targetCardId];
          if (!tgt || !targetedEffects[effectIdx]) return;

          const effect = targetedEffects[effectIdx]!;
          const tgtDef = store.getCardDef(tgt.definitionId);

          // Apply effect
          switch (effect.type) {
            case 'BUFF_MIGHT': {
              const actionType = effect.temporary ? 'SET_MIGHT_MODIFIER' as const : 'SET_PERMANENT_MIGHT_MODIFIER' as const;
              const currentMod = effect.temporary ? tgt.mightModifier : (tgt.permanentMightModifier ?? 0);
              dispatchBoardAction({ type: actionType, playerId: player.id, cardInstanceId: targetCardId, modifier: currentMod + effect.amount });
              break;
            }
            case 'DEBUFF_MIGHT': {
              const dActionType = effect.temporary ? 'SET_MIGHT_MODIFIER' as const : 'SET_PERMANENT_MIGHT_MODIFIER' as const;
              const dCurrentMod = effect.temporary ? tgt.mightModifier : (tgt.permanentMightModifier ?? 0);
              let newMod = dCurrentMod - effect.amount;
              if (effect.minimumMight != null && tgtDef) {
                const baseMight = tgtDef.might ?? 0;
                const totalOtherMod = (effect.temporary ? (tgt.permanentMightModifier ?? 0) : tgt.mightModifier) + tgt.gearMightBonus;
                const effectiveAfter = baseMight + newMod + totalOtherMod;
                if (effectiveAfter < effect.minimumMight) {
                  newMod = effect.minimumMight - baseMight - totalOtherMod;
                }
              }
              dispatchBoardAction({ type: dActionType, playerId: player.id, cardInstanceId: targetCardId, modifier: newMod });
              break;
            }
            case 'DAMAGE':
              dispatchBoardAction({ type: 'SET_DAMAGE', playerId: player.id, cardInstanceId: targetCardId, damage: tgt.damage + effect.amount });
              break;
            case 'STUN':
              dispatchBoardAction({ type: 'ADD_STATUS_MARKER', playerId: player.id, cardInstanceId: targetCardId, marker: 'STUNNED' });
              dispatchBoardAction({ type: 'TAP_CARD', playerId: player.id, cardInstanceId: targetCardId });
              break;
            case 'ASSAULT':
              dispatchBoardAction({ type: 'ADD_KEYWORD', playerId: player.id, cardInstanceId: targetCardId, keyword: `ASSAULT ${effect.amount}` });
              break;
            case 'SHIELD':
              dispatchBoardAction({ type: 'ADD_KEYWORD', playerId: player.id, cardInstanceId: targetCardId, keyword: `SHIELD ${effect.amount}` });
              break;
            case 'TANK':
              dispatchBoardAction({ type: 'ADD_KEYWORD', playerId: player.id, cardInstanceId: targetCardId, keyword: 'TANK' });
              break;
            case 'GANKING':
              dispatchBoardAction({ type: 'ADD_KEYWORD', playerId: player.id, cardInstanceId: targetCardId, keyword: 'GANKING' });
              break;
            case 'KILL':
              dispatchBoardAction({ type: 'MOVE_CARD', playerId: player.id, cardInstanceId: targetCardId, toZone: { playerId: tgt.ownerId, zone: Zone.GRAVEYARD } });
              break;
            case 'BOUNCE_HAND':
              dispatchBoardAction({ type: 'MOVE_CARD', playerId: player.id, cardInstanceId: targetCardId, toZone: { playerId: tgt.ownerId, zone: Zone.HAND } });
              break;
          }

          remaining--;
          if (remaining <= 0) {
            useGameStore.setState({ onTargetSelect: null });
          } else {
            // Check if this effect's targets are filled
            const filled = targetedEffects[effectIdx]!.targets;
            if (filled <= 1) effectIdx++;
          }
        },
      });
    }

    if (legendAbility.isManual) {
      console.log(`Legend ability activated: ${legendAbility.fullText}`);
    }
  };

  const handleDrawRune = () => dispatchBoardAction({ type: 'DRAW_RUNE', playerId: player.id, count: 1 });

  const baseCards = [...player.field, ...player.base]
    .filter(id => { const c = boardState.cards[id]; return c && !c.battlefieldId && !c.attachedTo; })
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
            style={{
              ...st.slotCard, borderColor: '#e94560', cursor: 'pointer',
              ...(legendExhausted ? { transform: 'rotate(90deg)', transformOrigin: 'center center' } : {}),
            }}
            onClick={handleLegendTap}
            onMouseEnter={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              setPreviewCard(player.legendInstanceId, rect.left + rect.width / 2, rect.top + rect.height / 2);
            }}
            onMouseLeave={() => setPreviewCard(null)}
          >
            {legendDef?.imageUrl
              ? <img src={imgUrl(legendDef)} alt={legendDef.name} style={{ ...st.slotImg, ...(legendExhausted ? { opacity: 0.6 } : {}) }} draggable={false} />
              : <div style={st.slotPlaceholder}>Legend</div>}
            {legendExhausted && <div style={st.exhaustedBadge}>EXHAUSTED</div>}
            {legendAbility && !legendExhausted && player.id === myId && (
              <button
                style={st.legendAbilityBtn}
                onClick={(e) => {
                  e.stopPropagation();
                  handleLegendAbility();
                }}
                title={legendAbility.fullText}
              >
                {legendAbility.isManual ? 'Activate' : 'Use Ability'}
              </button>
            )}
          </div>
        </div>

        {/* Champion */}
        <div style={st.slot}>
          <div style={st.slotLabel}>CHAMPION</div>
          <div
            style={{
              ...st.slotCard,
              borderColor: championDead ? '#e74c3c' : championOnField ? '#27ae60' : championInHand ? '#f39c12' : '#444',
              cursor: 'pointer',
              ...(championDead ? { filter: 'grayscale(100%) brightness(0.3)' } : {}),
            }}
            onMouseEnter={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              setPreviewCard(player.championInstanceId, rect.left + rect.width / 2, rect.top + rect.height / 2);
            }}
            onMouseLeave={() => setPreviewCard(null)}
          >
            {championDef?.imageUrl
              ? <img src={imgUrl(championDef)} alt={championDef.name}
                  style={{ ...st.slotImg, ...(championOnField || championDead ? { opacity: championDead ? 0.4 : 0.25 } : {}) }} draggable={false} />
              : <div style={st.slotPlaceholder}>Champ</div>}
            {championDead && <div style={st.deadBadge}>DEAD</div>}
            {championOnField && !championDead && <div style={st.inPlayBadge}>ON FIELD</div>}
            {championInHand && <div style={{ ...st.inPlayBadge, background: 'rgba(243,156,18,0.8)' }}>IN HAND</div>}
          </div>
        </div>

        <div style={st.baseSep} />

        {/* Base zone */}
        <DropZone id={`${player.id}-field`} style={st.baseZone}>
          <div style={st.zonePinnedLabel}>BASE</div>
          <DropZone id={`${player.id}-base`} style={{ display: 'contents' }}>
            {baseCards.length > 0
              ? <OverlappingCards cards={baseCards} cardWidth={170} cardHeight={238} size="medium" />
              : null}
          </DropZone>
        </DropZone>

        <div style={st.baseSep} />

        {/* Rune Pool */}
        <DropZone id={`${player.id}-runePool`} style={st.runePoolInRow}>
          <div style={st.zonePinnedLabel}>RUNE POOL ({player.runePool.length})</div>
          <SealPowerIndicator playerId={player.id} />
          <RunePoolCards
            cards={player.runePool.map(id => boardState.cards[id]).filter(Boolean)}
            onRecycle={(id) => dispatchBoardAction({ type: 'RECYCLE_RUNE', playerId: player.id, runeInstanceId: id })}
          />
        </DropZone>

        {/* Rune Deck — droppable: dragging a rune here puts it on top */}
        <DropZone id={`${player.id}-runeDeck`} style={st.deckSlot}>
          <div style={st.slotLabel}>RUNES</div>
          <div style={st.deckPile} onClick={handleDrawRune} title="Channel a rune">
            <img src="/back_of_rune.png" alt="Rune Deck" style={st.deckPileImg} draggable={false} />
            <div style={st.deckPileOverlay}>
              <span style={st.deckCount}>{player.runeDeck.length}</span>
            </div>
          </div>
        </DropZone>
      </div>
    </div>
  );
}

const st: Record<string, React.CSSProperties> = {
  container: { padding: '2px 12px', flexShrink: 0, overflow: 'visible' },
  row: { display: 'flex', gap: 6, alignItems: 'center', overflow: 'visible' },

  slot: { display: 'flex', flexDirection: 'column', alignItems: 'center', flexShrink: 1, minWidth: 0 },
  slotLabel: { fontSize: 8, color: 'rgba(255,255,255,0.9)', textTransform: 'uppercase' as const, letterSpacing: 1, marginBottom: 2 },
  slotCard: {
    width: SLOT_W, maxWidth: SLOT_W, height: SLOT_H, borderRadius: 6, overflow: 'hidden',
    border: '2px solid rgba(255,255,255,0.7)', background: '#111', position: 'relative' as const,
    flexShrink: 1,
  },
  slotImg: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' },
  slotPlaceholder: { width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#444', fontSize: 11 },
  inPlayBadge: { position: 'absolute' as const, bottom: 0, left: 0, right: 0, background: 'rgba(0,0,0,0.75)', padding: '2px 0', textAlign: 'center' as const, fontSize: 8, color: '#888', fontWeight: 700 },
  playBtnInside: {
    position: 'absolute' as const, bottom: 8, left: '50%', transform: 'translateX(-50%)',
    padding: '4px 12px', fontSize: 10, fontWeight: 700, borderRadius: 4,
    border: 'none', background: '#f39c12', color: '#000', cursor: 'pointer',
    zIndex: 10, boxShadow: '0 2px 8px rgba(0,0,0,0.5)',
  },


  baseZone: {
    flex: 2, display: 'flex', padding: 4, height: 254, overflow: 'visible',
    minWidth: 200, alignItems: 'center', justifyContent: 'center',
    border: '1px dashed rgba(255,255,255,0.7)', borderRadius: 8,
    position: 'relative' as const,
  },
  baseSep: { width: 1, height: 200, background: 'rgba(255,255,255,0.5)', flexShrink: 0 },
  runePoolInRow: {
    display: 'flex', flexDirection: 'column' as const, gap: 2,
    flex: 1, minWidth: 150, overflow: 'hidden',
    height: 254, justifyContent: 'center', position: 'relative' as const,
    border: '1px dashed rgba(255,255,255,0.7)', borderRadius: 8, padding: 4,
  },
  deckSlot: { display: 'flex', flexDirection: 'column' as const, alignItems: 'center', gap: 2, flexShrink: 0 },
  deckPile: {
    width: 118, height: 165, borderRadius: 6, cursor: 'pointer',
    border: '1px solid #333', overflow: 'hidden', position: 'relative' as const,
  },
  deckPileImg: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' },
  deckPileOverlay: {
    position: 'absolute' as const, inset: 0,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    background: 'rgba(0,0,0,0.4)',
  },
  deckCount: { fontSize: 22, fontWeight: 800, color: '#fff', textShadow: '0 2px 8px rgba(0,0,0,0.8)' },
  zonePinnedLabel: {
    position: 'absolute' as const, top: 4, left: 8,
    fontSize: 10, fontWeight: 700, color: 'rgba(255,255,255,0.9)',
    textTransform: 'uppercase' as const, letterSpacing: 1,
    zIndex: 5, pointerEvents: 'none' as const,
  },
  legendAbilityBtn: {
    position: 'absolute' as const, bottom: 4, left: '50%', transform: 'translateX(-50%)',
    padding: '3px 8px', fontSize: 9, fontWeight: 700, borderRadius: 4,
    border: 'none', background: 'rgba(46,204,113,0.9)', color: '#fff', cursor: 'pointer',
    zIndex: 10, boxShadow: '0 2px 8px rgba(0,0,0,0.5)', whiteSpace: 'nowrap' as const,
  },
  exhaustedBadge: {
    position: 'absolute' as const, top: '50%', left: '50%', transform: 'translate(-50%, -50%) rotate(-90deg)',
    background: 'rgba(0,0,0,0.7)', color: '#e94560', padding: '3px 10px',
    borderRadius: 4, fontSize: 10, fontWeight: 700, letterSpacing: 1,
  },
  deadBadge: {
    position: 'absolute' as const, top: '50%', left: '50%', transform: 'translate(-50%, -50%)',
    background: 'rgba(231,76,60,0.9)', color: 'white', padding: '6px 14px',
    borderRadius: 6, fontSize: 14, fontWeight: 900, letterSpacing: 2,
    border: '2px solid rgba(255,255,255,0.4)',
  },
  emptyLabel: { fontSize: 9, color: 'rgba(255,255,255,0.8)', fontStyle: 'italic' },
};
