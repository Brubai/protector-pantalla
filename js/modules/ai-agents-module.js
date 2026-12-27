/**
 * Simulated AI Agents Consumption Monitor Module (Prototype Demo).
 * Validates how future live telemetry modules fit into the right-hand modular slot.
 */
export function createAiAgentsModule() {
  let rootEl = null;
  let canvas = null;
  let ctx = null;
  let resizeObserver = null;
  let tokEl = null;
  let costEl = null;
  let agentBars = [];

  let width = 0;
  let height = 0;
  let dpr = 1;
  let lastTick = 0;

  const history = Array.from({ length: 36 }, (_, i) => 42 + Math.sin(i * 0.45) * 18 + Math.random() * 14);
  const agents = [
    { name: 'ORCA-CODER', state: 'RUN', pct: 68 },
    { name: 'GEMINI-NEON', state: 'IDLE', pct: 34 },
    { name: 'CLAUDE-REV', state: 'SYNC', pct: 81 }
  ];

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
    id: 'ai-agents',
    title: 'MONITOR AGENTES IA',
    shortLabel: 'IA',
    tag: 'DEMO SIMULADO',

    mount(container) {
      rootEl = document.createElement('div');
      rootEl.className = 'agents-wrap';
      rootEl.innerHTML = `
        <div class="agents-kpi-row">
          <div class="kpi-box">
            <div class="kpi-k">TASA TOKENS</div>
            <div class="kpi-v" data-kpi-tok>64.2 t/s</div>
          </div>
          <div class="kpi-box">
            <div class="kpi-k">CUOTA DIARIA</div>
            <div class="kpi-v" data-kpi-quota>41%</div>
          </div>
        </div>
        <div class="agents-list">
          ${agents
            .map(
              (a, i) => `
            <div class="agent-row">
              <div class="agent-row-top">
                <span>${a.name}</span>
                <span class="agent-state" data-agent-pct="${i}">${a.state} · ${a.pct}%</span>
              </div>
              <div class="agent-bar">
                <div class="agent-bar-fill" data-agent-bar="${i}" style="width:${a.pct}%"></div>
              </div>
            </div>`
            )
            .join('')}
        </div>
        <div class="agents-spark-wrap">
          <canvas aria-label="Gráfica simulada de consumo de tokens"></canvas>
        </div>
      `;
      container.appendChild(rootEl);

      tokEl = rootEl.querySelector('[data-kpi-tok]');
      costEl = rootEl.querySelector('[data-kpi-quota]');
      agentBars = agents.map((_, i) => ({
        pctEl: rootEl.querySelector(`[data-agent-pct="${i}"]`),
        barEl: rootEl.querySelector(`[data-agent-bar="${i}"]`)
      }));

      canvas = rootEl.querySelector('canvas');
      ctx = canvas.getContext('2d');
      resize();
      resizeObserver = new ResizeObserver(resize);
      resizeObserver.observe(canvas.parentElement);
    },

    update(_state, _displayDate, perfNow) {
      if (!ctx || width < 10) return;

      // Update simulated telemetry every 900ms
      if (perfNow - lastTick > 900) {
        lastTick = perfNow;
        const nextVal = Math.max(12, Math.min(96, history[history.length - 1] + (Math.random() - 0.48) * 18));
        history.push(nextVal);
        if (history.length > 36) history.shift();

        tokEl.textContent = `${(nextVal * 1.15).toFixed(1)} t/s`;
        const quota = Math.min(99, Math.round(38 + (nextVal / 96) * 9));
        costEl.textContent = `${quota}%`;

        agents.forEach((a, i) => {
          a.pct = Math.max(10, Math.min(96, Math.round(a.pct + (Math.random() - 0.5) * 8)));
          agentBars[i].pctEl.textContent = `${a.state} · ${a.pct}%`;
          agentBars[i].barEl.style.width = `${a.pct}%`;
        });
      }

      const cs = getComputedStyle(document.body);
      const rgb = cs.getPropertyValue('--accent-rgb').trim() || '255, 176, 0';
      const isNight = document.body.dataset.mode === 'night';

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      // Subtle horizontal guide lines
      ctx.strokeStyle = `rgba(${rgb}, ${isNight ? 0.08 : 0.12})`;
      ctx.lineWidth = 1;
      for (const f of [0.25, 0.5, 0.75]) {
        const y = Math.round(height * f) + 0.5;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
      }

      // Sparkline path
      const pad = 6;
      const stepX = (width - pad * 2) / (history.length - 1);
      ctx.beginPath();
      history.forEach((val, idx) => {
        const x = pad + idx * stepX;
        const y = height - pad - (val / 100) * (height - pad * 2);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = `rgba(${rgb}, ${isNight ? 0.65 : 0.9})`;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Subtle area fill
      ctx.lineTo(pad + (history.length - 1) * stepX, height - pad);
      ctx.lineTo(pad, height - pad);
      ctx.closePath();
      ctx.fillStyle = `rgba(${rgb}, ${isNight ? 0.06 : 0.12})`;
      ctx.fill();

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
