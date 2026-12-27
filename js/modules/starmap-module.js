/**
 * Simulated Minimalist Southern-Hemisphere Star Map Module (Prototype Demo).
 * Validates how future astronomical / graphical modules live in the right-hand slot.
 */
export function createStarMapModule() {
  let rootEl = null;
  let canvas = null;
  let ctx = null;
  let resizeObserver = null;
  let lstEl = null;

  let width = 0;
  let height = 0;
  let dpr = 1;

  // Stylized Southern sky asterisms (normalized polar r in [0..0.92], angle in deg)
  const constellations = [
    {
      name: 'CRUX',
      stars: [
        [0.32, 165], [0.46, 172], [0.38, 152], [0.40, 184]
      ],
      links: [[0, 1], [2, 3]]
    },
    {
      name: 'ORION',
      stars: [
        [0.44, 320], [0.48, 336], [0.58, 326], [0.59, 331], [0.60, 336], [0.72, 320], [0.74, 342]
      ],
      links: [[0, 2], [1, 4], [2, 3], [3, 4], [2, 5], [4, 6], [0, 1], [5, 6]]
    },
    {
      name: 'CEN',
      stars: [
        [0.54, 198], [0.46, 212], [0.34, 224], [0.56, 232]
      ],
      links: [[0, 1], [1, 2], [1, 3]]
    },
    {
      name: 'CAR',
      stars: [
        [0.24, 250], [0.38, 268], [0.52, 260], [0.62, 282]
      ],
      links: [[0, 1], [1, 2], [2, 3]]
    }
  ];

  // Deterministic faint background starfield
  const bgStars = Array.from({ length: 54 }, (_, i) => {
    const s1 = Math.sin(i * 12.9898) * 43758.5453;
    const s2 = Math.sin(i * 78.233) * 19341.123;
    const r = Math.sqrt(s1 - Math.floor(s1)) * 0.94;
    const a = (s2 - Math.floor(s2)) * 360;
    const mag = 0.8 + ((i * 7) % 10) * 0.11;
    return { r, a, mag };
  });

  function resize() {
    if (!canvas || !canvas.parentElement) return;
    const rect = canvas.parentElement.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    width = rect.width;
    height = rect.height;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
  }

  return {
    id: 'starmap',
    title: 'MAPA ESTELAR · SUR',
    shortLabel: 'CIELO',
    tag: 'DEMO SIMULADO',

    mount(container) {
      rootEl = document.createElement('div');
      rootEl.className = 'starmap-wrap';
      rootEl.innerHTML = `
        <div class="starmap-canvas-wrap">
          <canvas aria-label="Mapa estelar minimalista simulado"></canvas>
        </div>
        <div class="starmap-footer">
          <span>CENIT · HEM. SUR</span>
          <span data-starmap-lst>LST --:--</span>
        </div>
      `;
      container.appendChild(rootEl);
      canvas = rootEl.querySelector('canvas');
      ctx = canvas.getContext('2d');
      lstEl = rootEl.querySelector('[data-starmap-lst]');

      resize();
      resizeObserver = new ResizeObserver(resize);
      resizeObserver.observe(canvas.parentElement);
    },

    update(state, displayDate) {
      if (!ctx || width < 10) return;

      const cs = getComputedStyle(document.body);
      const rgb = cs.getPropertyValue('--accent-rgb').trim() || '255, 176, 0';
      const textPrimary = cs.getPropertyValue('--text-primary').trim() || '#ffe4a8';
      const fontFamily = cs.getPropertyValue('--font-mono').trim() || 'monospace';
      const isNight = document.body.dataset.mode === 'night';

      // Approximate sidereal rotation angle from time of day
      const hours = displayDate.getHours() + displayDate.getMinutes() / 60 + displayDate.getSeconds() / 3600;
      const rotDeg = (hours * 15 + state.location.lon + 360) % 360;
      const lstH = Math.floor(rotDeg / 15);
      const lstM = Math.floor(((rotDeg / 15) - lstH) * 60);
      lstEl.textContent = `LST ${String(lstH).padStart(2, '0')}:${String(lstM).padStart(2, '0')}`;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      const R = Math.min(width, height) * 0.43;
      const cx = width * 0.5;
      const cy = height * 0.5;

      // Horizon ring + altitude rings (30° and 60°)
      for (const f of [1, 0.66, 0.33]) {
        ctx.beginPath();
        ctx.arc(cx, cy, R * f, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${rgb}, ${f === 1 ? (isNight ? 0.35 : 0.48) : (isNight ? 0.11 : 0.16)})`;
        ctx.lineWidth = f === 1 ? 1.1 : 0.8;
        ctx.stroke();
      }

      // Crosshair axes
      ctx.strokeStyle = `rgba(${rgb}, ${isNight ? 0.12 : 0.18})`;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy);
      ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R);
      ctx.stroke();

      // Cardinals
      ctx.font = `600 ${Math.max(8, Math.round(R * 0.12))}px ${fontFamily}`;
      ctx.fillStyle = `rgba(${rgb}, ${isNight ? 0.5 : 0.68})`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('N', cx, cy - R - 8);
      ctx.fillText('S', cx, cy + R + 9);
      ctx.fillText('O', cx - R - 9, cy);
      ctx.fillText('E', cx + R + 9, cy);

      const toXY = (r, deg) => {
        const rad = ((deg + rotDeg - 90) * Math.PI) / 180;
        return { x: cx + Math.cos(rad) * R * r, y: cy + Math.sin(rad) * R * r };
      };

      // Faint background stars
      for (const st of bgStars) {
        const p = toXY(st.r, st.a);
        ctx.fillStyle = `rgba(${rgb}, ${isNight ? 0.28 : 0.40})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, st.mag, 0, Math.PI * 2);
        ctx.fill();
      }

      // Constellations
      ctx.font = `500 ${Math.max(8, Math.round(R * 0.105))}px ${fontFamily}`;
      for (const c of constellations) {
        const pts = c.stars.map(([r, a]) => toXY(r, a));
        ctx.strokeStyle = `rgba(${rgb}, ${isNight ? 0.34 : 0.48})`;
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        for (const [a, b] of c.links) {
          ctx.moveTo(pts[a].x, pts[a].y);
          ctx.lineTo(pts[b].x, pts[b].y);
        }
        ctx.stroke();

        for (const p of pts) {
          ctx.fillStyle = textPrimary;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 1.9, 0, Math.PI * 2);
          ctx.fill();
        }

        // Label near first star
        ctx.fillStyle = `rgba(${rgb}, ${isNight ? 0.45 : 0.62})`;
        ctx.fillText(c.name, pts[0].x + 12, pts[0].y - 7);
      }

      ctx.restore();
    },

    unmount() {
      if (resizeObserver) resizeObserver.disconnect();
      if (rootEl && rootEl.parentElement) rootEl.parentElement.removeChild(rootEl);
      rootEl = null;
      canvas = null;
      ctx = null;
    }
  };
}
