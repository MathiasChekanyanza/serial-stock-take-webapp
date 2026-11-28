// Web Audio scan feedback tones with iOS Safari / Android gesture unlock support.

let actx = null;
let unlockBound = false;

function ensureContext() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!actx) actx = new Ctx();
  if (actx.state === 'suspended') {
    actx.resume().catch(() => {});
  }
  return actx;
}

export function initAudioUnlock() {
  if (unlockBound || typeof window === 'undefined') return;
  unlockBound = true;
  const unlock = () => {
    try {
      const ctx = ensureContext();
      if (ctx && ctx.state === 'running') {
        window.removeEventListener('pointerdown', unlock, true);
        window.removeEventListener('touchend', unlock, true);
        window.removeEventListener('keydown', unlock, true);
      }
    } catch {}
  };
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('touchend', unlock, true);
  window.addEventListener('keydown', unlock, true);
}

export function beep(kind, enabled = true) {
  if (!enabled) return;
  try {
    const ctx = ensureContext();
    if (!ctx) return;
    const tones = kind === 'ok'
      ? [[1320, 0.08]]
      : kind === 'warn'
        ? [[660, 0.1], [660, 0.1]]
        : [[300, 0.25]];
    let t = ctx.currentTime;
    for (const [f, d] of tones) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      o.type = 'square';
      g.gain.value = 0.06;
      o.connect(g);
      g.connect(ctx.destination);
      o.start(t);
      o.stop(t + d);
      t += d + 0.06;
    }
  } catch {}
}
