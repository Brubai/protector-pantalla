const HOUR = 3600000;
const DAY = 86400000;
const byId = id => document.getElementById(id);
const billingDateFormat = new Intl.DateTimeFormat('es-AR', {dateStyle: 'short'});

function parseDurationDdHh(value) {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const match = /^(?:(\d+)\s*d)?\s*(?:(\d+)\s*h)?$/i.exec(trimmed);
  if (!match || (match[1] == null && match[2] == null)) return null;
  const days = match[1] != null ? Number(match[1]) : 0;
  const hours = match[2] != null ? Number(match[2]) : 0;
  if (match[1] != null && hours >= 24) return null;
  const ms = (days * 24 + hours) * HOUR;
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

function formatDdHh(ms) {
  const totalHours = Math.max(0, Math.round(ms / HOUR));
  const d = Math.floor(totalHours / 24);
  const h = totalHours % 24;
  return d ? `${d}d${h}h` : `${h}h`;
}

function formatFloorRemaining(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  // Allow a 60s margin so exact entries like "2d0h" or "8h" do not flicker down immediately.
  const adjusted = ms + 60000;
  const d = Math.floor(adjusted / DAY);
  if (d >= 1) return { val: String(d), unit: 'd' };
  const h = Math.floor(adjusted / HOUR);
  return { val: h >= 1 ? `${h}h` : '<1h', unit: '' };
}

function toLocalDatetimeInput(ms) {
  const date = new Date(ms);
  return new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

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
  const showWeekly = byId('show-weekly-days');
  const showSub = byId('show-sub-days');
  if (state.showWeeklyDays === undefined && state.showSubDays === undefined) {
    state.showSubDays = !!state.showResetDays;
    state.showWeeklyDays = false;
    migrated = true;
  }
  showWeekly.checked = !!state.showWeeklyDays;
  showSub.checked = !!state.showSubDays;
  showWeekly.onchange = () => {
    state.showWeeklyDays = showWeekly.checked;
    render();
    save();
  };
  showSub.onchange = () => {
    state.showSubDays = showSub.checked;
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
  const remainingInput = byId('usage-remaining');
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
  const manualReset = state.manualReset ??= {};
  if (manualReset.Claude) {
    manualReset.AntigravityShared ??= { ...manualReset.Claude };
    delete manualReset.Claude;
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

  function effectiveRecord(name, nowMs) {
    if (manual[name]) return manual[name];
    const override = manualReset[name];
    const overrideTs = Date.parse(override?.resetAt);
    const reading = readings[name];
    const readingTs = Date.parse(reading?.resetAt);
    const validOverride = Number.isFinite(overrideTs) &&
      !(overrideTs <= nowMs && Number.isFinite(readingTs) && readingTs > nowMs);
    if (reading) {
      return validOverride ? { ...reading, resetAt: override.resetAt, manualReset: true } : reading;
    }
    if (validOverride) {
      return {
        provider: name,
        percent: NaN,
        resetAt: override.resetAt,
        updatedAt: override.updatedAt,
        source: 'Reinicio manual',
        manualReset: true
      };
    }
    return null;
  }

  function render() {
    const provider = state.provider;
    const now = getDisplayDate();
    const nowMs = +now;
    state.usage = effectiveRecord(provider, nowMs);
    options.hidden = !toggle.checked;
    widget.hidden = !toggle.checked || !rows.some(item => item.check.checked);
    const split = state.usageLocation === 'days';
    const full = state.usageLocation === 'clock';
    const dualDays = showWeekly.checked && showSub.checked;
    widget.classList.toggle('dual-days', dualDays);
    clockDays.classList.toggle('dual-days', dualDays);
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
      const record = effectiveRecord(name, nowMs);
      const end = Date.parse(record?.resetAt);
      const hasReset = Number.isFinite(end);
      const expired = hasReset && end <= nowMs;
      const weeklyMs = hasReset && !expired ? end - nowMs : NaN;
      const weeklyDays = Number.isFinite(weeklyMs) ? weeklyMs / DAY : NaN;
      const cycle = monthlyCycle(now, billingDays[name]);
      const hasPercent = record && Number.isFinite(record.percent);
      const valid = hasPercent && !expired;
      const percent = valid ? Math.round(record.percent) + '%' : '—';
      const offline = hasPercent && !manual[name] && !connected;
      row.querySelector('.usage-percent').textContent = offline ? percent + '\u00a0*' : percent;
      row.querySelector('.agent-bar-fill').style.width = valid ? record.percent + '%' : '0%';
      const segs = [...meter.children];
      const setSeg = (i, fraction, fromLeft = false) => {
        segs[i].style.setProperty('--remaining', `${Math.max(0, Math.min(1, fraction)) * 100}%`);
        segs[i].classList.toggle('from-left', fromLeft);
      };
      if (cycle && name !== 'Copilot' && Number.isFinite(weeklyDays)) {
        const cap = Math.min(weeklyDays, cycle.days);
        const after = Math.max(0, cycle.days - cap);
        const tailSpan = Math.max(7, cycle.length - 21);
        if (after <= 0) {
          setSeg(0, 0);
          setSeg(1, 0);
          setSeg(2, 0);
          setSeg(3, cap / 7);
        } else if (after <= 7) {
          setSeg(0, 0);
          setSeg(1, 0);
          setSeg(2, cap / 7);
          setSeg(3, after / 7, true);
        } else if (after <= 14) {
          setSeg(0, 0);
          setSeg(1, cap / 7);
          setSeg(2, 1);
          setSeg(3, (after - 7) / 7, true);
        } else {
          setSeg(0, cap / 7);
          setSeg(1, 1);
          setSeg(2, 1);
          setSeg(3, Math.min(1, (after - 14) / tailSpan), true);
        }
        dots.classList.remove('unknown');
      } else if (cycle) {
        const firstSpan = cycle.length - 21;
        for (let i = 0; i < 4; i++) {
          setSeg(i, (cycle.days - (3 - i) * 7) / (i === 0 ? firstSpan : 7));
        }
        dots.classList.remove('unknown');
      } else if (Number.isFinite(weeklyDays)) {
        if (name === 'Copilot') {
          const lastCycleDay = new Date(end - 1);
          const monthEnd = new Date(Date.UTC(lastCycleDay.getUTCFullYear(), lastCycleDay.getUTCMonth() + 1, 0));
          const firstSpan = monthEnd.getUTCDate() - 21;
          for (let i = 0; i < 4; i++) {
            setSeg(i, (weeklyDays - (3 - i) * 7) / (i === 0 ? firstSpan : 7));
          }
        } else {
          setSeg(0, 0);
          setSeg(1, 0);
          setSeg(2, 0);
          setSeg(3, weeklyDays / 7);
        }
        dots.classList.remove('unknown');
      } else {
        for (let i = 0; i < 4; i++) setSeg(i, 0);
        dots.classList.add('unknown');
      }
      const weeklyPart = name !== 'Copilot' ? formatFloorRemaining(weeklyMs) : null;
      const subPart = cycle ? { val: String(cycle.days), unit: 'd' }
        : (name === 'Copilot' ? formatFloorRemaining(weeklyMs) : null);
      const fmtPart = part => part.unit ? `${part.val} ${part.unit}` : part.val;
      if (showWeekly.checked && showSub.checked) {
        if (weeklyPart && subPart) dots.dataset.label = `${weeklyPart.val}-${subPart.val} d`;
        else if (weeklyPart) dots.dataset.label = fmtPart(weeklyPart);
        else if (subPart) dots.dataset.label = fmtPart(subPart);
        else dots.dataset.label = '—';
      } else if (showWeekly.checked) {
        dots.dataset.label = weeklyPart ? fmtPart(weeklyPart) : '—';
      } else if (showSub.checked) {
        dots.dataset.label = subPart ? fmtPart(subPart) : '—';
      } else {
        delete dots.dataset.label;
      }
      const subText = cycle
        ? `Renovación mensual el ${billingDateFormat.format(cycle.end)} · ${cycle.days === 1 ? 'falta 1 día' : `faltan ${cycle.days} días`}`
        : null;
      const weeklyText = expired
        ? 'Ciclo vencido'
        : Number.isFinite(weeklyMs)
          ? (name === 'Copilot'
            ? `Reinicio mensual en ${formatDdHh(weeklyMs)}`
            : `Reinicio semanal en ${formatDdHh(weeklyMs)}`)
          : null;
      const timeParts = [weeklyText, subText].filter(Boolean);
      const time = timeParts.length ? timeParts.join(' · ') : 'Sin fecha de reinicio';
      let detail = record
        ? record.source + (record.manualReset && hasPercent ? ' (reinicio manual)' : '') +
          ' · ' + percent + ' · ' + time + (offline ? ' · última lectura sin conexión' : '')
        : name === 'ClaudeAccount'
          ? 'Ingresá el porcentaje usado y el reinicio semanal de tu cuenta de Claude.'
          : 'Sin datos. Usá el servidor local o ingresá la cuota.';
      if (cycle && !record) detail += ' ' + subText;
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
    const resetEntry = manualReset[name];
    const liveReading = readings[name];
    input.value = entry?.percent ?? '';
    input.placeholder = Number.isFinite(liveReading?.percent)
      ? `Automático (${Math.round(liveReading.percent)}%)`
      : 'Ej: 35';
    remainingInput.value = '';
    remainingInput.setCustomValidity('');
    reset.value = '';
    reset.setCustomValidity('');
    const presetReset = entry?.resetAt ?? resetEntry?.resetAt;
    if (presetReset) {
      const ms = Date.parse(presetReset);
      if (Number.isFinite(ms)) {
        reset.value = toLocalDatetimeInput(ms);
        const rem = ms - +getDisplayDate();
        if (rem > 0) remainingInput.value = formatDdHh(rem);
      }
    }
    render();
  }
  buttons.forEach(button => button.onclick = () => { select(button.dataset.provider); save(); });
  toggle.onchange = () => { state.showUsage = toggle.checked; render(); save(); };
  remainingInput.oninput = () => {
    remainingInput.setCustomValidity('');
    reset.setCustomValidity('');
    const ms = parseDurationDdHh(remainingInput.value);
    if (ms !== null) reset.value = toLocalDatetimeInput(+getDisplayDate() + ms);
  };
  reset.oninput = () => {
    reset.setCustomValidity('');
    remainingInput.setCustomValidity('');
    if (!reset.value) return;
    const ms = +new Date(reset.value) - +getDisplayDate();
    if (Number.isFinite(ms) && ms > 0) remainingInput.value = formatDdHh(ms);
  };
  byId('usage-form').onsubmit = event => {
    event.preventDefault();
    const nowMs = +getDisplayDate();
    const cycleDays = state.provider === 'Copilot' ? 31 : 7;
    let endMs = NaN;
    const rawRem = remainingInput.value.trim();
    if (rawRem) {
      const durMs = parseDurationDdHh(rawRem);
      if (durMs === null) {
        remainingInput.setCustomValidity('Usá el formato DdHh (ej: 6d8h, 2d o 8h), con horas < 24 si indicás días.');
        remainingInput.reportValidity();
        return;
      }
      endMs = nowMs + durMs;
      if (durMs > cycleDays * DAY) {
        remainingInput.setCustomValidity(`Elegí un reinicio dentro de los próximos ${cycleDays} días.`);
        remainingInput.reportValidity();
        return;
      }
    } else if (reset.value) {
      endMs = +new Date(reset.value);
      if (!Number.isFinite(endMs) || endMs <= nowMs || endMs > nowMs + cycleDays * DAY) {
        reset.setCustomValidity(`Elegí un reinicio dentro de los próximos ${cycleDays} días.`);
        reset.reportValidity();
        return;
      }
    } else if (!Number.isFinite(input.valueAsNumber)) {
      remainingInput.setCustomValidity('Ingresá el tiempo restante (ej: 6d8h) o una fecha de reinicio.');
      remainingInput.reportValidity();
      return;
    }
    const hasPercentInput = input.value.trim() !== '' && Number.isFinite(input.valueAsNumber);
    const nowIso = new Date(nowMs).toISOString();
    if (hasPercentInput && Number.isFinite(endMs)) {
      manual[state.provider] = {
        provider: state.provider,
        percent: input.valueAsNumber,
        resetAt: new Date(endMs).toISOString(),
        updatedAt: nowIso,
        source: 'Manual'
      };
      delete manualReset[state.provider];
    } else if (Number.isFinite(endMs)) {
      manualReset[state.provider] = {
        resetAt: new Date(endMs).toISOString(),
        updatedAt: nowIso
      };
      delete manual[state.provider];
    } else if (hasPercentInput) {
      const prevReset = manual[state.provider]?.resetAt ?? manualReset[state.provider]?.resetAt ?? readings[state.provider]?.resetAt;
      if (!prevReset || Date.parse(prevReset) <= nowMs) {
        remainingInput.setCustomValidity('Indicá también cuánto falta para el reinicio (ej: 6d8h).');
        remainingInput.reportValidity();
        return;
      }
      manual[state.provider] = {
        provider: state.provider,
        percent: input.valueAsNumber,
        resetAt: prevReset,
        updatedAt: nowIso,
        source: 'Manual'
      };
      delete manualReset[state.provider];
    }
    select(state.provider);
    save();
    byId('usage-config').open = false;
  };
  byId('usage-auto').onclick = () => {
    delete manual[state.provider];
    delete manualReset[state.provider];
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
