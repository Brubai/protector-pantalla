const DAY = 86400000;
const byId = id => document.getElementById(id);
const billingDateFormat = new Intl.DateTimeFormat('es-AR', {dateStyle: 'short'});

function monthlyCycle(today, day) {
  if (!Number.isInteger(day) || day < 1 || day > 31) return null;
  const year = today.getFullYear();
  const month = today.getMonth();
  function renewal(offset) {
    const last = new Date(year, month + offset + 1, 0).getDate();
    return new Date(year, month + offset, Math.min(day, last));
  }
  const offset = today >= renewal(0) ? 1 : 0;
  const end = renewal(offset);
  // Count calendar dates, including in months with a daylight-saving change.
  const ordinal = date => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY;
  return {end, days: ordinal(end) - ordinal(today), length: ordinal(end) - ordinal(renewal(offset - 1))};
}

function parseLocalServer(value) {
  try {
    const url = new URL(value.trim());
    const [first, second] = url.hostname.split('.').map(Number);
    const ipv4 = /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname);
    const loopback = url.hostname === 'localhost' || (ipv4 && first === 127);
    const lan = url.hostname.endsWith('.local') || (ipv4 &&
      (first === 10 || (first === 172 && second >= 16 && second <= 31) ||
        (first === 192 && second === 168)));
    if ((!loopback && !lan) || !['http:', 'https:'].includes(url.protocol) ||
        url.username || url.password || url.search || url.hash) return null;
    if (!url.pathname.endsWith('/usage.json')) {
      url.pathname = url.pathname.replace(/\/$/, '') + '/usage.json';
    }
    return { url, addressSpace: loopback ? 'loopback' : 'local' };
  } catch {
    return null;
  }
}

export function setupUsage(state, save, getDisplayDate = () => new Date()) {
  const buttons = [...byId('providers').querySelectorAll('button')];
  const labels = new Map(buttons.map(button => [button.dataset.provider, button.textContent]));
  const names = [...labels.keys()];
  const migrateProvider = name => name === 'Claude' ? 'AntigravityShared' : name;
  let migrated = false;
  if (state.provider === 'Claude') {
    state.provider = migrateProvider(state.provider);
    migrated = true;
  }
  if (Array.isArray(state.widgetProviders) && state.widgetProviders.includes('Claude')) {
    state.widgetProviders = [...new Set(state.widgetProviders.map(migrateProvider))];
    migrated = true;
  }
  const toggle = byId('usage-toggle');
  const showDays = byId('show-reset-days');
  showDays.checked = !!state.showResetDays;
  showDays.onchange = () => {
    state.showResetDays = showDays.checked;
    render();
    save();
  };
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
  const billing = byId('billing-day');
  for (let day = 1; day <= 31; day++) billing.add(new Option(`Día ${day}`, day));
  const billingDays = state.billingDays ??= {};
  for (const [name, day] of Object.entries({Antigravity: 13, AntigravityShared: 13, Codex: 17})) {
    if (!(name in billingDays)) {
      billingDays[name] = day;
      migrated = true;
    }
  }
  billing.onchange = () => {
    billingDays[state.provider] = billing.value ? Number(billing.value) : null;
    render();
    save();
  };
  const manual = state.manualUsage ??= {};
  if (manual.Claude) {
    manual.AntigravityShared ??= { ...manual.Claude, provider: 'AntigravityShared' };
    delete manual.Claude;
    migrated = true;
  }
  if (migrated) save();
  if (!names.includes(state.provider)) state.provider = names[0];
  toggle.checked = state.showUsage ?? true;
  const selected = Array.isArray(state.widgetProviders) ? state.widgetProviders : [state.provider];
  const rows = names.map(name => {
    const icon = `<svg aria-hidden="true"><use href="#logo-${name}"></use></svg>`;
    const option = document.createElement('label');
    option.innerHTML = `<input type="checkbox">${icon}${labels.get(name)}`;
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
    const meter = document.createElement('span');
    meter.className = 'reset-meter';
    meter.replaceChildren(...Array.from({length: 4}, () => document.createElement('i')));
    dots.append(meter);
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
    return {name, check, row, dots, meter, group};
  });
  let readings = {};
  let connected = false;
  const serverInput = byId('usage-server-url');
  const connectionStatus = byId('usage-link-status');
  const disconnect = byId('usage-disconnect');
  let server = parseLocalServer(state.usageServer ?? '');
  let activeRequest = null;
  serverInput.value = state.usageServer ?? '';
  disconnect.disabled = !server;
  connectionStatus.textContent = 'Ingresá la dirección que muestra el servidor de cuotas de tu PC.';
  let pendingServerPrompt = false;
  const suggestedServer = new URLSearchParams(location.hash.slice(1)).get('server');
  if (suggestedServer) {
    const trimmed = suggestedServer.trim();
    if (parseLocalServer(trimmed)) {
      history.replaceState(null, '', location.pathname + location.search);
      if (trimmed !== (state.usageServer ?? '').trim()) {
        serverInput.value = trimmed;
        byId('usage-connection').open = true;
        connectionStatus.textContent = 'Dirección lista. Tocá CONECTAR para vincular tu PC.';
        pendingServerPrompt = true;
      }
    }
  }
  // Keep live readings out of the settings persisted in localStorage.
  Object.defineProperty(state, 'usage', {value: null, writable: true, enumerable: false});

  function render() {
    const provider = state.provider;
    state.usage = manual[provider] || readings[provider] || null;
    options.hidden = !toggle.checked;
    widget.hidden = !toggle.checked || !rows.some(item => item.check.checked);
    const now = getDisplayDate();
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
    for (const {name, check, row, dots, meter, group} of rows) {
      const parent = split ? group : row;
      if (dots.parentElement !== parent) parent.append(dots);
      group.hidden = !check.checked;
      row.hidden = !check.checked;
      const record = manual[name] || readings[name];
      const end = Date.parse(record?.resetAt);
      const expired = end <= now;
      const cycle = monthlyCycle(now, billingDays[name]);
      const days = cycle?.days ?? Math.max(0, Math.ceil((end - now) / DAY));
      const valid = record && !expired;
      const percent = valid ? Math.round(record.percent) + '%' : '—';
      const offline = record && !manual[name] && !connected;
      row.querySelector('.usage-percent').textContent = offline ? percent + '\u00a0*' : percent;
      row.querySelector('.agent-bar-fill').style.width = valid ? record.percent + '%' : '0%';
      dots.classList.toggle('unknown', !Number.isFinite(days));
      // The final three segments are seven days each. The first absorbs the
      // extra days in Copilot's calendar month.
      let firstSpan = cycle ? cycle.length - 21 : 7;
      if (!cycle && name === 'Copilot' && Number.isFinite(end)) {
        const lastCycleDay = new Date(end - 1);
        const monthEnd = new Date(Date.UTC(lastCycleDay.getUTCFullYear(), lastCycleDay.getUTCMonth() + 1, 0));
        firstSpan = monthEnd.getUTCDate() - 21;
      }
      [...meter.children].forEach((segment, i) => {
        const span = i === 0 ? firstSpan : 7;
        const remaining = Number.isFinite(days) ? days - (3 - i) * 7 : 0;
        const fraction = Math.max(0, Math.min(1, remaining / span));
        segment.style.setProperty('--remaining', `${fraction * 100}%`);
      });
      if (showDays.checked) dots.dataset.label = Number.isFinite(days) ? `${days} d` : '—';
      else delete dots.dataset.label;
      const time = cycle ? `Renovación mensual el ${billingDateFormat.format(cycle.end)} · ${days === 1 ? 'falta 1 día' : `faltan ${days} días`}`
        : expired ? 'Ciclo vencido' : Number.isFinite(days)
        ? days === 1 ? 'Falta 1 día o menos' : 'Faltan ' + days + ' días'
        : 'Sin fecha de reinicio';
      let detail = record
        ? record.source + ' · ' + percent + ' · ' + time + (offline ? ' · última lectura sin conexión' : '')
        : name === 'ClaudeAccount'
          ? 'Ingresá el porcentaje usado y el reinicio semanal de tu cuenta de Claude.'
          : 'Sin datos. Usá el servidor local o ingresá la cuota.';
      if (cycle && !record) detail += ' ' + time;
      if (cycle && expired) detail += ' · Lectura de cuota vencida';
      row.title = labels.get(name) + ' · ' + detail;
      row.setAttribute('aria-label', row.title);
      group.setAttribute('aria-label', row.title);
      if (name === provider) status.textContent = detail;
    }
    buttons.forEach(button => {
      const active = button.dataset.provider === provider;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }

  function select(name) {
    state.provider = name;
    billing.value = billingDays[name] ?? '';
    byId('claude-usage-source').hidden = name !== 'ClaudeAccount';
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
  buttons.forEach(button => button.onclick = () => { select(button.dataset.provider); save(); });
  toggle.onchange = () => { state.showUsage = toggle.checked; render(); save(); };
  reset.oninput = () => reset.setCustomValidity('');
  byId('usage-form').onsubmit = event => {
    event.preventDefault();
    const end = new Date(reset.value);
    const cycleDays = state.provider === 'Copilot' ? 31 : 7;
    const now = Date.now();
    if (!Number.isFinite(+end) || +end <= now || +end > now + cycleDays * DAY) {
      reset.setCustomValidity(`Elegí un reinicio dentro de los próximos ${cycleDays} días.`);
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

  function setServer(value, destination) {
    activeRequest?.abort();
    activeRequest = null;
    readings = {};
    connected = false;
    server = destination;
    state.usageServer = value;
    disconnect.disabled = !server;
    connectionStatus.textContent = server ? 'Conectando con la PC…' : 'Servidor de cuotas desconectado.';
    save();
    render();
    refresh();
  }

  serverInput.oninput = () => serverInput.setCustomValidity('');
  byId('usage-connection-form').onsubmit = event => {
    event.preventDefault();
    const value = serverInput.value.trim();
    const destination = parseLocalServer(value);
    if (!destination) {
      serverInput.setCustomValidity('Usá una dirección HTTP o HTTPS de tu red local.');
      serverInput.reportValidity();
      return;
    }
    setServer(value, destination);
  };
  disconnect.onclick = () => {
    serverInput.value = '';
    serverInput.setCustomValidity('');
    setServer('', null);
  };

  async function refresh() {
    if (document.hidden || activeRequest || (!server && location.hostname.endsWith('.github.io'))) return;
    const request = new AbortController();
    activeRequest = request;
    const timeout = setTimeout(() => request.abort(), 10000);
    try {
      const options = {cache: 'no-store', credentials: 'omit', redirect: 'error', signal: request.signal};
      if (server && server.url.origin !== location.origin && location.protocol === 'https:') {
        options.targetAddressSpace = server.addressSpace;
      }
      if (server && !connected) connectionStatus.textContent = 'Conectando con la PC…';
      const response = await fetch(server?.url ?? './usage.json', options);
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (activeRequest !== request) return;
      const next = {};
      for (const provider of names) {
        const r = data[provider] ?? (provider === 'AntigravityShared' ? data.Claude : null);
        if (!Number.isFinite(r?.percent) || r.percent < 0 || r.percent > 100 ||
          !Number.isFinite(Date.parse(r.updatedAt)) ||
          (r.resetAt != null && !Number.isFinite(Date.parse(r.resetAt)))) continue;
        next[provider] = { ...r, provider };
      }
      readings = next;
      connected = true;
      connectionStatus.textContent = Object.keys(next).length
        ? 'Cuotas conectadas'
        : 'Servidor conectado. Todavía no hay cuotas disponibles.';
    } catch {
      if (activeRequest !== request) return;
      connected = false;
      connectionStatus.textContent = server
        ? 'Sin conexión. Revisá el Wi-Fi, el servidor de la PC y el permiso de red local en Chrome.'
        : 'Servidor de cuotas local sin conexión.';
    } finally {
      clearTimeout(timeout);
      if (activeRequest === request) activeRequest = null;
    }
    render();
  }
  select(state.provider);
  refresh();
  setInterval(refresh, 60000);
  setInterval(render, 15000);
  document.addEventListener('visibilitychange', refresh);
  render.pendingServerPrompt = pendingServerPrompt;
  return render;
}
