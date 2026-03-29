import React from 'react';
import type { FreePlayCardInstance, CardStats } from '@riftbound/shared';
import { getEffectiveStats } from '@riftbound/shared';
import { CardStatus, Zone } from '@riftbound/engine';
import type { CardDefinition } from '@riftbound/engine';
import { useGameStore } from '../../../state/gameStore.js';
import { getCostReduction } from '../../../data/legalMoves.js';

interface CardAbility {
  label: string;
  description: string;
  type: 'ACCELERATE' | 'EXHAUST_ABILITY' | 'READY_ABILITY' | 'SEAL_TAP' | 'SPEND_XP' | 'EQUIP';
  /** For SEAL_TAP: which energy type to add */
  sealDomain?: string;
  /** For SPEND_XP: how much XP to spend */
  xpCost?: number;
}

function parseCardAbilities(def: CardDefinition): CardAbility[] {
  const abilities: CardAbility[] = [];
  const hasKw = (kw: string) => def.keywords?.some((k: any) => (typeof k === 'string' ? k === kw : k.keyword === kw));

  // Accelerate — already handled at play time, but show button if exhausted
  if (hasKw('ACCELERATE')) {
    abilities.push({ label: '⚡ Ready', description: 'Accelerate: Pay extra to enter ready', type: 'ACCELERATE' });
  }

  // Seal: gear with [Add] keyword and an activated ability
  let isSeal = false;
  if (hasKw('ADD')) {
    isSeal = true;
    const domain = def.domains?.[0] ?? 'energy';
    abilities.push({
      label: '💎 Tap',
      description: `Tap to add ${domain}`,
      type: 'SEAL_TAP',
      sealDomain: String(domain),
    });
  }

  // Spend XP: look for ACTIVATED ability with SPEND_XP additional cost
  let isXp = false;
  const activatedAbilities = def.structuredAbilities?.filter(a => a.trigger.kind === 'ACTIVATED') ?? [];
  for (const ab of activatedAbilities) {
    const xpCostEntry = ab.cost?.additional?.find((c: any) => c.kind === 'SPEND_XP') as any;
    if (xpCostEntry) {
      isXp = true;
      const xpCost = xpCostEntry.amount ?? 0;
      const desc = ab.text?.slice(0, 60).trim() ?? 'Activate';
      abilities.push({
        label: `✨ ${xpCost}XP`,
        description: `Spend ${xpCost} XP: ${desc}`,
        type: 'SPEND_XP',
        xpCost,
      });
      break;
    }
  }

  // Equip keyword on gear cards
  if (hasKw('EQUIP')) {
    abilities.push({
      label: '🔧 Equip',
      description: 'Attach this gear to a friendly unit',
      type: 'EQUIP',
    });
  }

  // Activated ability with exhaust cost (not seal or XP)
  if (!isSeal && !isXp) {
    for (const ab of activatedAbilities) {
      if (ab.cost?.exhaust) {
        const desc = ab.text?.slice(0, 60).trim() ?? 'Activate ability';
        abilities.push({
          label: '⚡ Ability',
          description: desc,
          type: 'EXHAUST_ABILITY',
        });
        break;
      }
    }
  }

  return abilities;
}

function handleAccelerateClick(card: any, _def: CardDefinition) {
  const store = useGameStore.getState();
  const { dispatchBoardAction, boardState } = store;
  if (!boardState) return;

  const activeId = boardState.players[boardState.activePlayerIndex]?.id;
  if (card.ownerId !== activeId && !store.devMode) return;

  // Accelerate costs 1 energy (exhaust a rune) + 1 power (recycle a domain-matching rune)
  const owner = boardState.players.find((p: any) => p.id === card.ownerId);
  if (!owner) return;

  const cardDef = store.cardDefs.get(card.definitionId);
  const cardDomains = cardDef?.domains ?? [];

  const readyRunes = owner.runePool.filter((id: string) => {
    const r = boardState.cards[id];
    return r && r.status === 'READY';
  });

  // Find a domain-matching rune for power cost (recycle)
  const domainRune = readyRunes.find((id: string) => {
    const r = boardState.cards[id];
    if (!r) return false;
    const runeDef = store.cardDefs.get(r.definitionId);
    return runeDef?.domains?.some((d: any) => cardDomains.includes(d));
  });

  // Find a different rune for energy cost (exhaust) — prefer non-domain rune
  const energyRune = readyRunes.find((id: string) => id !== domainRune);

  if (!domainRune) {
    alert(`Not enough power to Accelerate! Need a ${cardDomains.join('/')} rune to recycle.`);
    return;
  }
  if (!energyRune) {
    alert('Not enough energy to Accelerate! Need 1 additional ready rune to exhaust.');
    return;
  }

  // Pay energy: exhaust a rune
  dispatchBoardAction({ type: 'TAP_CARD', playerId: card.ownerId, cardInstanceId: energyRune });

  // Pay power: recycle a domain-matching rune
  dispatchBoardAction({ type: 'RECYCLE_RUNE', playerId: card.ownerId, runeInstanceId: domainRune });

  // Ready the unit
  dispatchBoardAction({ type: 'UNTAP_CARD', playerId: card.ownerId, cardInstanceId: card.instanceId });
}

function handleAbilityClick(ability: CardAbility, card: any, def: CardDefinition) {
  const store = useGameStore.getState();
  const { dispatchBoardAction, boardState } = store;
  if (!boardState) return;

  const myId = boardState.players[boardState.activePlayerIndex]?.id;
  if (card.ownerId !== myId && !store.devMode) return;

  switch (ability.type) {
    case 'ACCELERATE': {
      // Ready an exhausted unit (Accelerate allows paying to enter ready)
      if (card.status === 'EXHAUSTED') {
        dispatchBoardAction({ type: 'UNTAP_CARD', playerId: card.ownerId, cardInstanceId: card.instanceId });
      }
      break;
    }
    case 'EXHAUST_ABILITY': {
      // Exhaust the card to use its ability
      if (card.status !== 'READY') {
        alert('Card must be ready to use its ability.');
        return;
      }
      dispatchBoardAction({ type: 'TAP_CARD', playerId: card.ownerId, cardInstanceId: card.instanceId });
      // The actual effect needs to be handled manually or through targeting
      // For now, just exhaust and show a message
      console.log(`Activated ability on ${def.name}: ${ability.description}`);
      break;
    }
    case 'SEAL_TAP': {
      // Seal: tap to add energy — untaps an exhausted matching-domain rune
      if (card.status !== 'READY') {
        alert('Seal must be ready to tap.');
        return;
      }
      dispatchBoardAction({ type: 'TAP_CARD', playerId: card.ownerId, cardInstanceId: card.instanceId });

      // Find an exhausted rune matching the seal's domain and untap it
      const sealDomains = def.domains ?? [];
      const owner = boardState.players.find(p => p.id === card.ownerId);
      if (owner) {
        const exhaustedRune = owner.runePool.find(rid => {
          const r = boardState.cards[rid];
          if (!r || r.status === 'READY') return false;
          const rDef = store.getCardDef(r.definitionId);
          return rDef?.domains?.some((d: string) => sealDomains.includes(d as any));
        });
        if (exhaustedRune) {
          dispatchBoardAction({ type: 'UNTAP_CARD', playerId: card.ownerId, cardInstanceId: exhaustedRune });
        } else {
          // No exhausted matching rune — try any exhausted rune as generic energy
          const anyExhausted = owner.runePool.find(rid => {
            const r = boardState.cards[rid];
            return r && r.status !== 'READY';
          });
          if (anyExhausted) {
            dispatchBoardAction({ type: 'UNTAP_CARD', playerId: card.ownerId, cardInstanceId: anyExhausted });
          }
        }
      }
      break;
    }
    case 'SPEND_XP': {
      // Spend XP to activate an ability
      const currentXp = card.counters?.['XP'] ?? 0;
      const cost = ability.xpCost ?? 0;
      if (currentXp < cost) {
        alert(`Not enough XP! Need ${cost} XP but only have ${currentXp}.`);
        return;
      }
      // Deduct XP
      dispatchBoardAction({
        type: 'SET_COUNTER',
        playerId: card.ownerId,
        cardInstanceId: card.instanceId,
        counterName: 'XP',
        value: currentXp - cost,
      });
      // Exhaust the card if it's a tap ability (most spend-XP abilities exhaust)
      if (card.status === 'READY') {
        dispatchBoardAction({ type: 'TAP_CARD', playerId: card.ownerId, cardInstanceId: card.instanceId });
      }
      console.log(`${def.name}: Spent ${cost} XP (${currentXp - cost} remaining) — ${ability.description}`);
      break;
    }
    case 'EQUIP': {
      // Enter targeting mode — player clicks a friendly unit to attach this gear
      if (card.attachedTo) {
        alert('This gear is already attached to a unit.');
        return;
      }
      const gearMight = def.might ?? 0;
      const gearKeywords: string[] = [];
      if (def.keywords) {
        for (const kw of def.keywords as readonly any[]) {
          const keyword = typeof kw === 'string' ? kw : kw.keyword;
          const value = typeof kw === 'string' ? null : kw.value;
          if (['TANK', 'DEFLECT', 'GANKING'].includes(keyword)) {
            gearKeywords.push(keyword);
          } else if (keyword === 'SHIELD') {
            gearKeywords.push(value != null ? `SHIELD ${value}` : 'SHIELD');
          } else if (keyword === 'ASSAULT') {
            gearKeywords.push(value != null ? `ASSAULT ${value}` : 'ASSAULT');
          }
        }
      }
      useGameStore.setState({
        onTargetSelect: (targetCardId: string) => {
          const st = useGameStore.getState();
          const target = st.boardState?.cards[targetCardId];
          if (!target || target.ownerId !== card.ownerId) {
            alert('Must equip to a friendly unit!');
            return;
          }
          const tDef = st.getCardDef(target.definitionId);
          if (!tDef || tDef.cardType !== 'UNIT') {
            alert('Can only equip gear to a unit!');
            return;
          }
          st.dispatchBoardAction({
            type: 'ATTACH_CARD', playerId: card.ownerId,
            gearInstanceId: card.instanceId, targetInstanceId: targetCardId,
            mightBonus: gearMight, keywords: gearKeywords,
          });
          useGameStore.setState({ onTargetSelect: null });
        },
      });
      break;
    }
  }
}

interface CardProps {
  card: FreePlayCardInstance;
  small?: boolean;
  medium?: boolean;
  tiny?: boolean;
  hideImage?: boolean; // for opponent's hand (show card back)
  onClick?: (e: React.MouseEvent) => void;
  onDoubleClick?: (e: React.MouseEvent) => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  style?: React.CSSProperties;
}

export function Card({ card, small, medium, tiny, hideImage, onClick, onDoubleClick, onContextMenu, style }: CardProps) {
  const { getCardDef, setPreviewCard, onTargetSelect } = useGameStore();
  const def = getCardDef(card.definitionId);

  if (!def || card.faceDown || hideImage) {
    // Face-down cards on the field/base show a Reveal button (Hidden units)
    const isOnField = card.faceDown && (card.zone === Zone.FIELD || card.zone === Zone.BASE);
    return (
      <div
        style={{ ...cardStyles.base, ...(tiny ? cardStyles.tiny : small ? cardStyles.small : medium ? cardStyles.medium : {}), ...cardStyles.back, ...style, position: 'relative' as const }}
        onClick={onClick}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
      >
        <img src="https://cardgamer.com/wp-content/uploads/2025/06/riftbound-blue-cards-1024x576.jpg" alt="Card back" style={cardStyles.backImg} draggable={false} />
        {isOnField && (
          <button
            style={{
              position: 'absolute', bottom: 4, left: '50%', transform: 'translateX(-50%)',
              padding: '2px 8px', fontSize: 10, fontWeight: 700,
              background: '#e94560', color: 'white', border: 'none', borderRadius: 4, cursor: 'pointer',
              zIndex: 10,
            }}
            onClick={(e) => {
              e.stopPropagation();
              const store = useGameStore.getState();
              // Flip face-up
              store.dispatchBoardAction({ type: 'FLIP_CARD', playerId: card.ownerId, cardInstanceId: card.instanceId, faceDown: false });
              // Fire ETB on reveal (was skipped when played hidden)
              const revealDef = store.getCardDef(card.definitionId);
              if (revealDef?.text && (revealDef.cardType === 'UNIT' || revealDef.cardType === 'GEAR')) {
                // Dynamic import would be circular — use event-based approach via store
                // Set a flag that GameBoard picks up to fire ETB
                useGameStore.setState({ pendingRevealETB: { cardId: card.instanceId, ownerId: card.ownerId } });
              }
            }}
          >Reveal</button>
        )}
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
      data-card-id={card.instanceId}
      style={{
        ...cardStyles.base,
        ...(tiny ? cardStyles.tiny : small ? cardStyles.small : medium ? cardStyles.medium : {}),
        ...(isExhausted ? cardStyles.exhausted : {}),
        ...style,
      }}
      onClick={(e) => {
        if (onTargetSelect) {
          e.stopPropagation();
          onTargetSelect(card.instanceId);
          return;
        }
        onClick?.(e);
      }}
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

      {/* Energy cost - top left (shows reduced cost when applicable) */}
      {def.energyCost > 0 && (() => {
        const { boardState, cardDefs } = useGameStore.getState();
        let effectiveCost = def.energyCost;
        if (card.zone === Zone.HAND && boardState) {
          const reduction = getCostReduction(def, boardState, card.ownerId, cardDefs);
          effectiveCost = Math.max(0, def.energyCost - reduction);
        }
        const isReduced = effectiveCost < def.energyCost;
        return (
          <div style={{
            ...cardStyles.energyBadge,
            ...(isReduced ? { background: '#27ae60', boxShadow: '0 0 8px rgba(39,174,96,0.6), 0 2px 6px rgba(0,0,0,0.5)' } : {}),
          }}>
            {effectiveCost}
          </div>
        );
      })()}

      {/* Might - top right (includes keyword combat bonuses like Assault/Shield) */}
      {stats.effectiveMight !== null && (
        <div style={{
          ...cardStyles.mightBadge,
          background: stats.keywordMightBonus > 0 ? '#c0392b'
            : stats.gearMightBonus > 0 || stats.mightModifier > 0 ? '#27ae60'
            : stats.mightModifier < 0 ? '#e74c3c' : '#3498db',
        }}>
          {stats.effectiveMight + stats.keywordMightBonus}
        </div>
      )}

      {stats.damage > 0 && (
        <div style={cardStyles.damageBadge}>-{stats.damage}</div>
      )}

      {card.attachments.length > 0 && (
        <div style={cardStyles.gearBadge}>{card.attachments.length} gear</div>
      )}

      {/* Ability buttons — only in free mode */}
      {useGameStore.getState().gameMode === 'free' && def.text && !small && card.zone !== Zone.HAND && card.zone !== Zone.DECK && (() => {
        const abilities = parseCardAbilities(def);
        if (abilities.length === 0) return null;
        return (
          <div style={cardStyles.abilityBar}>
            {abilities.map((ab, i) => (
              <button
                key={i}
                style={cardStyles.abilityBtn}
                onClick={(e) => {
                  e.stopPropagation();
                  handleAbilityClick(ab, card, def);
                }}
                title={ab.description}
              >
                {ab.label}
              </button>
            ))}
          </div>
        );
      })()}

      {/* Keyword tokens — ACCELERATE is clickable when exhausted */}
      {stats.allKeywords.length > 0 && (
        <div style={cardStyles.tokenBar}>
          {stats.allKeywords.map((k, i) => {
            const tokenStyle = getTokenStyle(k);
            const isAccel = k === 'ACCELERATE';
            const canActivateAccel = isAccel && isExhausted && card.zone !== Zone.HAND && card.zone !== Zone.DECK;

            if (canActivateAccel) {
              return (
                <button key={i} style={{ ...cardStyles.token, ...tokenStyle, ...cardStyles.accelClickable, border: 'none' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleAccelerateClick(card, def);
                  }}
                  title="Pay 1 energy + recycle 1 domain rune to ready this unit"
                >⚡ READY (1E+1P)</button>
              );
            }
            return <span key={i} style={{ ...cardStyles.token, ...tokenStyle }}>{getTokenLabel(k)}</span>;
          })}
        </div>
      )}

      {/* Status markers */}
      {card.statusMarkers.length > 0 && (
        <div style={cardStyles.statusBar}>
          {card.statusMarkers.map((m, i) => {
            const markerStyle = getMarkerStyle(m);
            return <span key={i} style={{ ...cardStyles.statusToken, ...markerStyle }}>{m}</span>;
          })}
        </div>
      )}

      {/* Buff indicator */}
      {stats.mightModifier > 0 && (
        <div style={cardStyles.buffBadge}>BUFFED +{stats.mightModifier}</div>
      )}
      {stats.mightModifier < 0 && (
        <div style={cardStyles.debuffBadge}>-{Math.abs(stats.mightModifier)}</div>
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

// Token display helpers
function getTokenLabel(keyword: string): string {
  if (keyword.startsWith('ASSAULT')) return '⚔ ' + keyword.replace('ASSAULT ', '');
  if (keyword.startsWith('SHIELD')) return '🛡 ' + keyword.replace('SHIELD ', '');
  if (keyword === 'TANK') return '🪨 TANK';
  if (keyword === 'DEFLECT') return '↩ DEFLECT';
  if (keyword === 'GANKING') return '🗡 GANK';
  if (keyword === 'ACCELERATE') return '⚡ ACCEL';
  return keyword;
}

function getTokenStyle(keyword: string): React.CSSProperties {
  if (keyword.startsWith('ASSAULT')) return { background: '#c0392b' };
  if (keyword.startsWith('SHIELD')) return { background: '#2980b9' };
  if (keyword === 'TANK') return { background: '#7f8c8d' };
  if (keyword === 'DEFLECT') return { background: '#8e44ad' };
  if (keyword === 'GANKING') return { background: '#d35400' };
  if (keyword === 'ACCELERATE') return { background: '#f39c12' };
  return { background: '#555' };
}

function getMarkerStyle(marker: string): React.CSSProperties {
  if (marker === 'STUNNED') return { background: '#e74c3c', color: 'white' };
  if (marker === 'TEMPORARY') return { background: '#95a5a6', color: 'white' };
  if (marker === 'SHIELDED') return { background: '#3498db', color: 'white' };
  if (marker === 'MARKED') return { background: '#e67e22', color: 'white' };
  if (marker === 'SILENCED') return { background: '#7f8c8d', color: 'white' };
  return { background: '#555', color: 'white' };
}

const cardStyles: Record<string, React.CSSProperties> = {
  base: {
    width: 180, height: 252, borderRadius: 10, overflow: 'hidden', position: 'relative',
    border: '2px solid #333', cursor: 'pointer', flexShrink: 0,
    transition: 'transform 0.15s',
    userSelect: 'none',
  },
  tiny: { width: 55, height: 77 },
  small: { width: 90, height: 126 },
  medium: { width: 170, height: 238 },
  exhausted: {
    transform: 'rotate(90deg)',
    transformOrigin: 'center center',
    marginLeft: 18, marginRight: 18,
    marginTop: -18, marginBottom: -18,
  },
  back: { overflow: 'hidden' },
  backImg: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' },
  image: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' },
  energyBadge: {
    position: 'absolute', top: 4, left: 4, borderRadius: 12, minWidth: 26, height: 26,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    fontSize: 14, fontWeight: 800, color: 'white', background: '#2980b9',
    border: '2px solid rgba(255,255,255,0.5)', boxShadow: '0 2px 6px rgba(0,0,0,0.5)',
  },
  mightBadge: {
    position: 'absolute', top: 4, right: 4, borderRadius: 12, minWidth: 30, height: 30,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    fontSize: 16, fontWeight: 900, color: 'white', padding: '0 4px',
    border: '2px solid rgba(255,255,255,0.5)', boxShadow: '0 2px 6px rgba(0,0,0,0.5)',
  },
  damageBadge: {
    position: 'absolute', top: 36, right: 4, borderRadius: 10, minWidth: 24, height: 24,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    fontSize: 12, fontWeight: 700, color: 'white', background: '#e74c3c',
    border: '2px solid rgba(255,255,255,0.4)',
  },
  abilityBar: {
    position: 'absolute', left: 0, right: 0, top: '50%', transform: 'translateY(-50%)',
    display: 'flex', gap: 3, padding: '2px 4px', justifyContent: 'center',
    pointerEvents: 'auto' as const, zIndex: 15,
  },
  abilityBtn: {
    padding: '3px 8px', fontSize: 9, fontWeight: 700,
    background: 'rgba(52,152,219,0.9)', color: 'white',
    border: '1px solid rgba(255,255,255,0.4)', borderRadius: 4,
    cursor: 'pointer', whiteSpace: 'nowrap' as const,
    boxShadow: '0 2px 6px rgba(0,0,0,0.4)',
  },
  gearBadge: {
    position: 'absolute', bottom: '15%', right: 3, background: '#f39c12', borderRadius: 4,
    padding: '1px 5px', fontSize: 9, fontWeight: 700, color: '#000',
    border: '1px solid rgba(255,255,255,0.3)',
  },
  accelClickable: {
    cursor: 'pointer',
    animation: 'reactGlow 1.5s ease-in-out infinite',
    fontWeight: 800,
    padding: '1px 4px',
    fontSize: 7,
  },
  tokenBar: {
    position: 'absolute', bottom: 0, left: 0, right: 0, display: 'flex',
    gap: 1, padding: '2px 2px', flexWrap: 'wrap', background: 'rgba(0,0,0,0.75)',
    justifyContent: 'center', alignItems: 'center',
  },
  token: {
    borderRadius: 3, padding: '1px 3px', fontSize: 7, fontWeight: 700,
    color: 'white', letterSpacing: 0.3, whiteSpace: 'nowrap' as const,
    border: '1px solid rgba(255,255,255,0.25)', lineHeight: '1.1',
  },
  statusBar: {
    position: 'absolute', top: '35%', left: 0, right: 0, display: 'flex',
    gap: 3, padding: 3, flexWrap: 'wrap', justifyContent: 'center',
  },
  statusToken: {
    borderRadius: 4, padding: '2px 6px', fontSize: 9, fontWeight: 800,
    letterSpacing: 0.5, border: '1px solid rgba(255,255,255,0.3)',
    animation: 'targetPulse 2s ease-in-out infinite',
  },
  buffBadge: {
    position: 'absolute', left: 3, bottom: '15%', background: '#27ae60',
    borderRadius: 4, padding: '1px 5px', fontSize: 8, fontWeight: 700,
    color: 'white', border: '1px solid rgba(255,255,255,0.3)',
  },
  debuffBadge: {
    position: 'absolute', left: 3, bottom: '15%', background: '#e74c3c',
    borderRadius: 4, padding: '1px 5px', fontSize: 8, fontWeight: 700,
    color: 'white', border: '1px solid rgba(255,255,255,0.3)',
  },
  counterBar: {
    position: 'absolute', bottom: '45%', left: 0, right: 0, display: 'flex',
    gap: 2, padding: 2, flexWrap: 'wrap', background: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
  },
  counterTag: {
    background: '#8e44ad', borderRadius: 3, padding: '1px 4px', fontSize: 8, color: 'white',
  },
  lethalOverlay: {
    position: 'absolute', inset: 0, background: 'rgba(231,76,60,0.6)', display: 'flex',
    alignItems: 'center', justifyContent: 'center', fontSize: 16, fontWeight: 900, color: 'white',
  },
};
