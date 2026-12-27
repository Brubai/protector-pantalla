const DAY = 86400000;
const byId = id => document.getElementById(id);

export function setupUsage(state, save) {
  const buttons = [...byId('providers').querySelectorAll('button')];
  const names = buttons.map(button => button.textContent);
  const toggle = byId('usage-toggle');
  const widget = byId('usage-widget');
  const clockDays = byId('clock-days');
  const panel = widget.parentElement;
  const positions = document.querySelectorAll('#usage-location button');
  state.usageLocation ??= state.daysInClock ? 'days' : 'panel';
  positions.forEach(button => button.onclick = () => {
    state.usageLocation = button.dataset.place;
    render();
    save();
  });
  const options = byId('usage-options');
  const status = byId('usage-status');
  const input = byId('usage-input');
  const reset = byId('usage-reset');
  const manual = state.manualUsage ??= {};
  if (!names.includes(state.provider)) state.provider = names[0];
  toggle.checked = state.showUsage ?? true;
  const selected = Array.isArray(state.widgetProviders) ? state.widgetProviders : [state.provider];
  const rows = names.map(name => {
    const icon = `<svg aria-hidden="true"><use href="#logo-${name}"></use></svg>`;
    const option = document.createElement('label');
    option.innerHTML = `<input type="checkbox">${icon}${name}`;
    const check = option.querySelector('input');
    check.checked = selected.includes(name);
    options.append(option);
    const row = document.createElement('div');
    row.className = 'usage-row';
    row.setAttribute('role', 'img');
    row.innerHTML = `${icon}
      <div class="agent-bar"><div class="agent-bar-fill"></div></div>
      <span class="usage-percent"></span><span class="usage-days"></span>`;
    const dots = row.querySelector('.usage-days');
    dots.replaceChildren(...Array.from({length: 7}, () => document.createElement('i')));
    widget.append(row);
    check.onchange = () => {
      state.widgetProviders = rows.filter(item => item.check.checked).map(item => item.name);
      render();
      save();
    };
    const group = document.createElement('div');
    group.innerHTML = icon;
    group.setAttribute('role', 'img');
    clockDays.append(group);
    return {name, check, row, dots, group};
  });
  let readings = {};
  let connected = false;
  // Keep live readings out of the settings persisted in localStorage.
  Object.defineProperty(state, 'usage', {value: null, writable: true, enumerable: false});

  function render() {
    const provider = state.provider;
    state.usage = manual[provider] || readings[provider] || null;
    options.hidden = !toggle.checked;
    widget.hidden = !toggle.checked || !rows.some(item => item.check.checked);
    const now = Date.now();
    const split = state.usageLocation === 'days';
    const full = state.usageLocation === 'clock';
    const host = full ? byId('clock-stage') : panel;
    if (widget.parentElement !== host) host.append(widget);
    positions.forEach(button => {
      const active = button.dataset.place === state.usageLocation;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    clockDays.hidden = widget.hidden || !split;
    widget.classList.toggle('bars-only', split);
    for (const {name, check, row, dots, group} of rows) {
      const parent = split ? group : row;
      if (dots.parentElement !== parent) parent.append(dots);
      group.hidden = !check.checked;
      row.hidden = !check.checked;
      const record = manual[name] || readings[name];
      const end = Date.parse(record?.resetAt);
      const expired = end <= now;
      const days = Math.min(7, Math.max(0, Math.ceil((end - now) / DAY)));
      const valid = record && !expired;
      const percent = valid ? Math.round(record.percent) + '%' : '—';
      const offline = record && !manual[name] && !connected;
      row.querySelector('.usage-percent').textContent = offline ? percent + '\u00a0*' : percent;
      row.querySelector('.agent-bar-fill').style.width = valid ? record.percent + '%' : '0%';
      dots.classList.toggle('unknown', !Number.isFinite(days));
      [...dots.children].forEach((dot, i) => dot.classList.toggle('lit', i >= 7 - days));
      const time = expired ? 'Ciclo vencido' : Number.isFinite(days)
        ? days === 1 ? 'Falta 1 día o menos' : 'Faltan ' + days + ' días'
        : 'Sin fecha de reinicio';
      const detail = record
        ? record.source + ' · ' + percent + ' · ' + time + (offline ? ' · última lectura sin conexión' : '')
        : 'Sin datos. Usá el servidor local o ingresá la cuota.';
      row.title = name + ' · ' + detail;
      row.setAttribute('aria-label', row.title);
      group.setAttribute('aria-label', row.title);
      if (name === provider) status.textContent = detail;
    }
    buttons.forEach(button => {
      const active = button.textContent === provider;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }

  function select(name) {
    state.provider = name;
    const entry = manual[name];
    input.value = entry?.percent ?? '';
    reset.value = '';
    reset.setCustomValidity('');
    if (entry?.resetAt) {
      const date = new Date(entry.resetAt);
      reset.value = new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0,16);
    }
    render();
  }
  buttons.forEach(button => button.onclick = () => { select(button.textContent); save(); });
  toggle.onchange = () => { state.showUsage = toggle.checked; render(); save(); };
  reset.oninput = () => reset.setCustomValidity('');
  byId('usage-form').onsubmit = event => {
    event.preventDefault();
    const end = new Date(reset.value);
    if (+end <= Date.now() || +end > Date.now() + 7 * DAY) {
      reset.setCustomValidity('Elegí un reinicio dentro de los próximos siete días.');
      reset.reportValidity();
      return;
    }
    manual[state.provider] = { provider: state.provider, percent: input.valueAsNumber,
      resetAt: end.toISOString(), updatedAt: new Date().toISOString(), source: 'Manual' };
    render();
    save();
    byId('usage-config').open = false;
  };
  byId('usage-auto').onclick = () => {
    delete manual[state.provider];
    select(state.provider);
    save();
    byId('usage-config').open = false;
  };

  async function refresh() {
    if (document.hidden || location.hostname.endsWith('.github.io')) return;
    try {
      const response = await fetch('./usage.json', {cache:'no-store'});
      if (!response.ok) throw new Error();
      const data = await response.json();
      const next = {};
      for (const provider of names) {
        const r = data[provider];
        if (!Number.isFinite(r?.percent) || r.percent < 0 || r.percent > 100 ||
          !Number.isFinite(Date.parse(r.updatedAt)) ||
          (r.resetAt != null && !Number.isFinite(Date.parse(r.resetAt)))) continue;
        next[provider] = { ...r, provider };
      }
      readings = next;
      connected = true;
    } catch {
      connected = false;
    }
    render();
  }
  select(state.provider);
  refresh();
  setInterval(refresh, 60000);
  setInterval(render, 15000);
  document.addEventListener('visibilitychange', refresh);
}
