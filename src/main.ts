import './style.css';
import { Game } from './game/game';

const uiRoot = document.getElementById('ui-root');
const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
if (!uiRoot || !canvas) throw new Error('Game root missing');

try {
  new Game(canvas);
} catch (err) {
  // Mostly seen when WebGL is disabled or hardware acceleration is off.
  console.error('SURYAPUR failed to start:', err);
  uiRoot.innerHTML = `<div class="fatal-screen"><div class="fatal-panel"><div class="kicker">SURYAPUR</div><h1>This browser could not start the 3D view</h1><p>The game needs WebGL 2 with hardware acceleration. Turn on hardware acceleration in your browser settings or update the browser, then reload this page.</p></div></div>`;
}
