const dateTime = new Intl.DateTimeFormat('es-AR', {
  day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});

function remainingTime(ms) {
  const minutes = Math.ceil(ms / 60000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor(minutes / 60) % 24;
  return days ? `${days} d ${hours} h` : `${hours} h ${minutes % 60} m`;
}

export function createAiAgentsModule() {
  let root;
  let fields;
  let previous;
  let previousProvider;
  let previousSecond;

  return {
    id: 'ai-agents',
    title: 'CONSUMO IA',
    shortLabel: 'IA',
    tag: 'CUOTA POR CICLO',

    mount(container) {
      root = document.createElement('div');
      root.className = 'agents-wrap';
      root.style.cssText = 'justify-content:center;gap:clamp(8px,4vh,28px);min-width:0';
      root.innerHTML = `
        <div class="agent-row" style="gap:clamp(5px,1.8vh,12px)">
          <div class="agent-row-top" style="align-items:baseline">
            <svg role="img" data-field="provider" class="usage-logo"><use></use></svg>
            <strong data-field="used" style="font-size:clamp(24px,min(6vw,10vh),62px)"></strong>
          </div>
          <div class="agent-bar" style="height:clamp(5px,1.6vh,10px)">
            <div class="agent-bar-fill" data-field="fill"></div>
          </div>
          <div class="agent-row-top">
            <span data-field="label"></span>
            <span class="agent-state" data-field="available"></span>
          </div>
        </div>
        <div class="agents-kpi-row">
          <div class="kpi-box">
            <div class="kpi-k">REINICIO</div>
            <div class="kpi-v" style="font-size:clamp(11px,1.8vw,18px)" data-field="reset"></div>
          </div>
          <div class="kpi-box">
            <div class="kpi-k">FALTAN</div>
            <div class="kpi-v" style="font-size:clamp(11px,1.8vw,18px)" data-field="remaining"></div>
          </div>
        </div>
        <div class="agents-list">
          <div class="agent-row-top">
            <span class="agent-state">FUENTE</span>
            <span data-field="source" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:74%"></span>
          </div>
          <div class="agent-row-top">
            <span class="agent-state">ACTUALIZADO</span>
            <span data-field="updated"></span>
          </div>
        </div>
      `;
      fields = Object.fromEntries([...root.querySelectorAll('[data-field]')].map(el => [el.dataset.field, el]));
      previousSecond = null;
      container.appendChild(root);
    },

    update({ usage, provider }, displayDate = new Date()) {
      const now = +displayDate;
      const second = Math.floor(now / 1000);
      if (usage === previous && provider === previousProvider && second === previousSecond) return;
      previous = usage;
      previousProvider = provider;
      previousSecond = second;

      const reset = Date.parse(usage?.resetAt);
      const updated = Date.parse(usage?.updatedAt);
      const valid = usage?.provider === provider && Number.isFinite(usage?.percent) &&
        usage.percent >= 0 && usage.percent <= 100;
      const hasDate = Number.isFinite(reset);
      const active = valid && (!hasDate || reset > now);
      const used = active ? Math.round(usage.percent) : 0;

      const providerButton = [...document.querySelectorAll('#providers [data-provider]')]
        .find(button => button.dataset.provider === provider);
      fields.provider.setAttribute('aria-label', providerButton?.textContent ?? provider);
      fields.provider.firstElementChild.setAttribute('href', '#logo-' + provider);
      fields.used.textContent = active ? `${used}%` : '—';
      fields.fill.style.width = active ? `${usage.percent}%` : '0%';
      fields.label.textContent = active ? 'CONSUMIDO' : valid ? 'CUOTA VENCIDA · ACTUALIZÁ LOS DATOS' : 'SIN DATOS · CONFIGURÁ EL CONSUMO EN AJUSTES';
      fields.available.textContent = active ? `${100 - used}% DISPONIBLE` : '';
      fields.reset.textContent = !active ? '—' : hasDate ? dateTime.format(reset).toUpperCase() : 'SIN FECHA';
      fields.remaining.textContent = active && hasDate ? remainingTime(reset - now) : '—';
      fields.source.textContent = valid && usage.source ? usage.source : '—';
      fields.updated.textContent = valid && Number.isFinite(updated) ? dateTime.format(updated).toUpperCase() : '—';
    },

    unmount() {
      root?.remove();
      root = fields = previous = null;
    }
  };
}
