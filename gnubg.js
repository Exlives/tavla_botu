import { initGnubgCore } from './gnubg-core.js';

const gnu = await initGnubgCore();

window.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'gnubg-hint') return;
  const { id, xgid, depth } = data;
  try {
    const result = gnu.hint(xgid, depth ?? 2);
    window.parent.postMessage({ type: 'gnubg-hint-result', id, ok: true, result }, '*');
  } catch (err) {
    window.parent.postMessage(
      { type: 'gnubg-hint-result', id, ok: false, error: String((err && err.message) || err) },
      '*'
    );
  }
});

window.parent.postMessage({ type: 'gnubg-ready' }, '*');
