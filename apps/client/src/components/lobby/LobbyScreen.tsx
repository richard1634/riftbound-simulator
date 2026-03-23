import React, { useState } from 'react';
import { useGameStore } from '../../state/gameStore.js';
import { META_DECKS, type MetaDeck } from '../../data/metaDecks.js';
import { resolveMetaDeck, findLegendImage } from '../../data/deckResolver.js';
import { createInitialBoard } from '@riftbound/shared';

export function LobbyScreen() {
  const { connect, createRoom, joinRoom, roomCode } = useGameStore();
  const [playerName, setPlayerName] = useState('Richard');
  const [joinCode, setJoinCode] = useState('');
  const [waiting, setWaiting] = useState(false);
  const [step, setStep] = useState<'name' | 'deck'>('name');
  const [soloMode, setSoloMode] = useState<'bot' | 'manual'>('bot');
  const [gameMode, setGameMode] = useState<'enforced' | 'free'>('enforced');

  const startSoloGame = (deck: MetaDeck) => {
    const myDeckList = resolveMetaDeck(deck);
    if (!myDeckList) return;

    // Verify legend and champion are for the same character
    const cardDefs = useGameStore.getState().cardDefs;
    const myLegend = cardDefs.get(myDeckList.legendDefinitionId);
    const myChamp = cardDefs.get(myDeckList.championDefinitionId);
    console.log(`[Game] You: legend="${myLegend?.name}" [${myDeckList.legendDefinitionId}], champion="${myChamp?.name}" [${myDeckList.championDefinitionId}]`);

    // Bot picks a random different deck
    const botDecks = META_DECKS.filter(d => d.id !== deck.id);
    const botDeck = botDecks[Math.floor(Math.random() * botDecks.length)] ?? META_DECKS[0]!;
    const botDeckList = resolveMetaDeck(botDeck);
    if (!botDeckList) return;

    const botLegend = cardDefs.get(botDeckList.legendDefinitionId);
    const botChamp = cardDefs.get(botDeckList.championDefinitionId);
    console.log(`[Game] Bot: legend="${botLegend?.name}" [${botDeckList.legendDefinitionId}], champion="${botChamp?.name}" [${botDeckList.championDefinitionId}]`);

    // Battlefields start empty — players pick them in-game
    const board = createInitialBoard(
      'SOLO',
      { id: 'human', name: playerName || 'You', deck: myDeckList },
      { id: 'bot', name: `Bot (${botDeck.name})`, deck: botDeckList },
      Date.now(),
    );

    useGameStore.setState({
      boardState: board,
      playerIndex: 0,
      screen: 'game',
      opponentConnected: true,
      roomCode: 'SOLO',
      soloMode,
      gameMode,
      devMode: soloMode === 'manual',
    });
  };

  const handleCreate = () => {
    if (!playerName.trim()) return;
    connect();
    setTimeout(() => createRoom(playerName.trim()), 500);
    setWaiting(true);
  };

  const handleJoin = () => {
    if (!playerName.trim() || !joinCode.trim()) return;
    connect();
    setTimeout(() => joinRoom(joinCode.trim(), playerName.trim()), 500);
  };

  // ── Name entry ──
  if (step === 'name') {
    return (
      <div style={st.container}>
        <div style={st.card}>
          <h1 style={st.title}>Riftbound Simulator</h1>
          <p style={st.subtitle}>Free-Play Mode</p>

          <input
            style={st.input} placeholder="Your name" value={playerName}
            onChange={e => setPlayerName(e.target.value)} autoFocus
          />

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
            <button
              style={{ ...st.button, background: '#8e44ad' }}
              onClick={() => { if (playerName.trim()) { setSoloMode('bot'); setGameMode('enforced'); setStep('deck'); } }}
              disabled={!playerName.trim()}
            >
              Play vs Bot
            </button>
            <div style={st.row}>
              <button
                style={{ ...st.button, background: '#27ae60' }}
                onClick={() => { if (playerName.trim()) { setSoloMode('manual'); setGameMode('free'); setStep('deck'); } }}
                disabled={!playerName.trim()}
              >
                Free Play
              </button>
              <button
                style={{ ...st.button, background: '#2c3e50' }}
                onClick={() => { if (playerName.trim()) { setSoloMode('manual'); setGameMode('enforced'); setStep('deck'); } }}
                disabled={!playerName.trim()}
              >
                Solo (Rules)
              </button>
            </div>
          </div>

          <div style={st.divider}>or play online</div>
          <div style={st.row}>
            <button style={st.button} onClick={handleCreate} disabled={!playerName.trim()}>Create Room</button>
          </div>
          <div style={st.row}>
            <input style={{ ...st.input, flex: 1, marginBottom: 0 }} placeholder="Room code"
              value={joinCode} onChange={e => setJoinCode(e.target.value.toUpperCase())} maxLength={4} />
            <button style={st.button} onClick={handleJoin} disabled={!joinCode.trim() || !playerName.trim()}>Join</button>
          </div>

          {waiting && roomCode && (
            <div style={st.waitingBox}>
              <div style={st.roomCode}>{roomCode}</div>
              <p style={st.waitingText}>Waiting for opponent...</p>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ── Deck selection → starts game immediately ──
  return (
    <div style={st.container}>
      <div style={{ ...st.card, maxWidth: 800 }}>
        <h2 style={st.title}>Choose Your Deck</h2>
        <p style={st.subtitle}>Top meta decks — pick one to start playing</p>

        <div style={st.deckGrid}>
          {META_DECKS.map(deck => {
            const imgUrl = findLegendImage(deck.legendName);
            return (
              <div key={deck.id} style={st.deckCard} onClick={() => startSoloGame(deck)}>
                {imgUrl && <img src={imgUrl + '?w=200'} alt={deck.legendName} style={st.deckImage} />}
                <div style={st.deckInfo}>
                  <div style={st.deckName}>{deck.name}</div>
                  <div style={st.deckLegend}>{deck.legendName}</div>
                  <div style={st.deckDomains}>
                    {deck.domains[0]}{deck.domains[1] !== deck.domains[0] ? ` / ${deck.domains[1]}` : ''}
                  </div>
                  <span style={{ ...st.tierBadge, background: deck.tier === 'S' ? '#e94560' : '#f39c12' }}>
                    {deck.tier}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        <button style={{ ...st.button, background: '#555', marginTop: 16 }} onClick={() => setStep('name')}>Back</button>
      </div>
    </div>
  );
}

const st: Record<string, React.CSSProperties> = {
  container: {
    minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
    background: 'linear-gradient(135deg, #0a0a1a 0%, #1a1a2e 100%)', padding: 20, overflowY: 'auto',
  },
  card: {
    background: '#16213e', borderRadius: 16, padding: 32, width: '100%', maxWidth: 420,
    border: '1px solid #0f3460', boxShadow: '0 8px 32px rgba(0,0,0,0.5)',
  },
  title: { fontSize: 24, fontWeight: 700, color: '#e94560', marginBottom: 4, textAlign: 'center' as const },
  subtitle: { fontSize: 13, color: '#888', marginBottom: 20, textAlign: 'center' as const },
  input: {
    width: '100%', padding: '10px 14px', borderRadius: 8, border: '1px solid #0f3460',
    background: '#0a0a1a', color: '#e0e0e0', fontSize: 15, marginBottom: 12, outline: 'none',
  },
  button: {
    padding: '10px 20px', borderRadius: 8, border: 'none', cursor: 'pointer',
    background: '#e94560', color: 'white', fontWeight: 600, fontSize: 14, flex: 1,
  },
  row: { display: 'flex', gap: 8, marginBottom: 10 },
  divider: {
    textAlign: 'center' as const, color: '#555', margin: '12px 0', fontSize: 12,
    borderTop: '1px solid #0f3460', paddingTop: 12,
  },
  waitingBox: { textAlign: 'center' as const, marginTop: 16 },
  roomCode: { fontSize: 48, fontWeight: 800, letterSpacing: 8, color: '#e94560', fontFamily: 'monospace' },
  waitingText: { color: '#888', fontSize: 14 },
  deckGrid: {
    display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
    gap: 12, marginBottom: 12, maxHeight: '60vh', overflowY: 'auto', padding: 4,
  },
  deckCard: {
    background: '#0a0a1a', borderRadius: 10, overflow: 'hidden', cursor: 'pointer',
    border: '2px solid #222', transition: 'border-color 0.15s, transform 0.15s',
  },
  deckImage: { width: '100%', height: 100, objectFit: 'cover', objectPosition: 'top' },
  deckInfo: { padding: 8, position: 'relative' as const },
  deckName: { fontSize: 13, fontWeight: 700, color: '#e0e0e0' },
  deckLegend: { fontSize: 10, color: '#888', marginTop: 2 },
  deckDomains: { fontSize: 10, color: '#3498db', marginTop: 2 },
  tierBadge: {
    position: 'absolute' as const, top: -14, right: 6, borderRadius: 4,
    padding: '1px 6px', fontSize: 10, fontWeight: 800, color: 'white',
  },
};
