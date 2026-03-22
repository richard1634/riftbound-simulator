import { useGameStore } from './state/gameStore.js';
import { LobbyScreen } from './components/lobby/LobbyScreen.js';
import { GameBoard } from './components/game/GameBoard.js';

export function App() {
  const screen = useGameStore(s => s.screen);

  return screen === 'lobby' ? <LobbyScreen /> : <GameBoard />;
}
