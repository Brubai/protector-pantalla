import { ClockRenderer } from './clock-renderer.js';
import { KeepAwakeController } from './wake-lock.js';
import { ModuleRegistry } from './modules/registry.js';
import { createSolarModule } from './modules/solar-module.js';
import { createAiAgentsModule } from './modules/ai-agents-module.js';
import { createStarMapModule } from './modules/starmap-module.js';
import { setupUsage } from './usage.js';
import { setupSky } from './sky.js';

const STORAGE_KEY = 'protector_pantalla_state_v1';

const DEFAULT_LOCATION = {
  city: 'Córdoba, AR',
  lat: -31.4201,
  lon: -64.1888
};

const DAY_NAMES_MON_FIRST = ['LUN', 'MAR', 'MIÉ', 'JUE', 'VIE', 'SÁB', 'DOM'];
const MONTH_NAMES = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];

function isDesktopDefaultFrame() {
  const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  return !coarse && window.innerWidth >= 1024;
}

function loadState() {
  const defaults = {
    modeSetting: 'auto', // 'auto' | 'day' | 'night'
    accent: 'amber',     // 'amber' | 'cyan' | 'green' | 'white'
    brightness: 100,     // 15..100
    nightStart: 22,      // 0..23
    nightEnd: 7,         // 0..23
    activeModule: 'solar',
    location: { ...DEFAULT_LOCATION },
    keepAwake: true,
    burnIn: true,
    phoneFrame: isDesktopDefaultFrame()
  };

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      ...defaults,
      ...parsed,
      location: {
        ...DEFAULT_LOCATION,
        ...(parsed.location || {})
      }
    };
  } catch {
    return defaults;
  }
}

function saveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota / private mode
  }
}

function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function getDayOfYear(date) {
  const start = new Date(date.getFullYear(), 0, 1);
  const current = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diffDays = Math.round((current - start) / 86400000);
  return {
    day: diffDays + 1,
    total: isLeapYear(date.getFullYear()) ? 366 : 365
  };
}

function isWithinNightSchedule(hour, startHour, endHour) {
  if (startHour === endHour) return false;
  if (startHour > endHour) {
    return hour >= startHour || hour < endHour;
  }
  return hour >= startHour && hour < endHour;
}

function format12hWithSeconds(date) {
  const h24 = date.getHours();
  const h12 = h24 % 12 || 12;
  const m = String(date.getMinutes()).padStart(2, '0');
  const s = String(date.getSeconds()).padStart(2, '0');
  return `${String(h12).padStart(2, '0')}:${m}:${s} ${h24 >= 12 ? 'PM' : 'AM'}`;
}

function formatMinutesLabel(totalMins) {
  const h24 = Math.floor(totalMins / 60) % 24;
  const m = totalMins % 60;
  const h12 = h24 % 12 || 12;
  return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${h24 >= 12 ? 'PM' : 'AM'}`;
}

// ---------- Boot Application ----------

const state = loadState();
const updateSystem = setupSky(state, () => saveState(state));
const nextWeek = document.getElementById('next-week');
nextWeek.checked = !!state.nextWeek;
nextWeek.onchange = () => {
  state.nextWeek = nextWeek.checked;
  lastCalendarKey = '';
  saveState(state);
};

// Simulation offset (ms relative to real Date.now())
let simOffsetMs = 0;
let isSimulated = false;

function getDisplayDate() {
  return new Date(Date.now() + simOffsetMs);
}

const renderUsage = setupUsage(state, () => saveState(state), getDisplayDate);

// DOM References
const viewportEl = document.getElementById('viewport');
const burninLayerEl = document.getElementById('burnin-layer');
const dimVeilEl = document.getElementById('dim-veil');
const modeBadgeEl = document.getElementById('mode-badge');
const locationBadgeEl = document.getElementById('location-badge');
const simBadgeEl = document.getElementById('sim-badge');
const dateFullEl = document.getElementById('date-full');
const doyValueEl = document.getElementById('doy-value');
const doyFillEl = document.getElementById('doy-fill');
const weekStripEl = document.getElementById('week-strip');
const modulePillsEl = document.getElementById('module-pills');
const modulePaneEl = document.getElementById('module-pane');
const moduleTitleEl = document.getElementById('module-title');
const moduleTagEl = document.getElementById('module-tag');
const moduleMountEl = document.getElementById('module-mount');

// HUD Controls
const hudBackdropEl = document.getElementById('hud-backdrop');
const hudDrawerEl = document.getElementById('hud-drawer');
const hudClockPreviewEl = document.getElementById('hud-clock-preview');
const btnCloseHud = document.getElementById('btn-close-hud');
const btnInstallPwa = document.getElementById('btn-install-pwa');
const btnFullscreen = document.getElementById('btn-fullscreen');
const btnTopFullscreen = document.getElementById('btn-top-fullscreen');
const timeSlider = document.getElementById('time-slider');
const timeSliderLabel = document.getElementById('time-slider-label');
const simulationDateLabel = document.getElementById('sim-date');
const simulationDateFormat = new Intl.DateTimeFormat('es-AR', { dateStyle: 'medium' });
const btnTestMinute = document.getElementById('btn-test-minute');
const btnResetTime = document.getElementById('btn-reset-time');
const modeSegmented = document.getElementById('mode-segmented');
const brightnessSlider = document.getElementById('brightness-slider');
const brightnessLabel = document.getElementById('brightness-label');
const nightStartInput = document.getElementById('night-start');
const nightEndInput = document.getElementById('night-end');
const accentRow = document.getElementById('accent-row');
const moduleSegmented = document.getElementById('module-segmented');
const inputCity = document.getElementById('input-city');
const inputLat = document.getElementById('input-lat');
const inputLon = document.getElementById('input-lon');
const btnApplyCoords = document.getElementById('btn-apply-coords');
const btnGps = document.getElementById('btn-gps');
const btnCordoba = document.getElementById('btn-cordoba');
const toggleAwake = document.getElementById('toggle-awake');
const awakeStatusEl = document.getElementById('awake-status');
const toggleBurnin = document.getElementById('toggle-burnin');
const toggleFrame = document.getElementById('toggle-frame');

// Register Swappable Side Modules
const registry = new ModuleRegistry();
registry
  .register(createSolarModule())
  .register(createAiAgentsModule())
  .register(createStarMapModule());

let activeModInstance = null;

// Initialize Clock Renderer
const clockCanvas = document.getElementById('clock-canvas');
const clockRenderer = new ClockRenderer(clockCanvas);

// Build Module Switcher UI (top-bar pills + HUD segmented buttons)
function renderModuleControls() {
  modulePillsEl.innerHTML = '';
  moduleSegmented.innerHTML = '';

  for (const mod of registry.all()) {
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = `module-pill${mod.id === state.activeModule ? ' active' : ''}`;
    pill.textContent = mod.shortLabel;
    pill.dataset.modId = mod.id;
    pill.setAttribute('role', 'tab');
    pill.setAttribute('aria-selected', String(mod.id === state.activeModule));
    pill.addEventListener('click', (e) => {
      e.stopPropagation();
      selectModule(mod.id);
    });
    modulePillsEl.appendChild(pill);

    const segBtn = document.createElement('button');
    segBtn.type = 'button';
    segBtn.textContent = mod.shortLabel;
    segBtn.className = mod.id === state.activeModule ? 'active' : '';
    segBtn.addEventListener('click', () => {
      selectModule(mod.id);
      resetHudAutoHide();
    });
    moduleSegmented.appendChild(segBtn);
  }
}

function selectModule(id) {
  const next = registry.get(id);
  if (!next) return;

  if (activeModInstance && activeModInstance.id === next.id) return;

  if (activeModInstance) {
    activeModInstance.unmount();
  }
  moduleMountEl.innerHTML = '';
  state.activeModule = next.id;
  saveState(state);

  moduleTitleEl.textContent = next.title;
  moduleTagEl.textContent = next.tag;
  activeModInstance = next;
  activeModInstance.mount(moduleMountEl, { state });
  renderModuleControls();
}

// Render 7-day Monday-first strip + date + Day of Year
let lastCalendarKey = '';
function updateCalendar(date) {
  const calKey = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
  if (calKey === lastCalendarKey) return;
  lastCalendarKey = calKey;

  const monthName = MONTH_NAMES[date.getMonth()];
  dateFullEl.textContent = `${monthName} ${date.getFullYear()}`;

  const doy = getDayOfYear(date);
  doyValueEl.textContent = `${doy.day}/${doy.total}`;
  doyFillEl.style.width = `${((doy.day / doy.total) * 100).toFixed(1)}%`;

  // Compute Monday of current week (Mon = 0 .. Sun = 6)
  const monIndexToday = (date.getDay() + 6) % 7;
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate() - monIndexToday);

  weekStripEl.innerHTML = '';
  for (let i = 0; i < 7; i++) {
    const d = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
    const cell = document.createElement('div');
    cell.className = 'day-cell';
    cell.setAttribute('role', 'listitem');

    if (i < monIndexToday) cell.classList.add('past');
    if (i === monIndexToday) cell.classList.add('today');

    cell.innerHTML = `
      <span class="day-name">${DAY_NAMES_MON_FIRST[i]}</span>
      <span class="day-num">${String(d.getDate()).padStart(2, '0')}</span>
    `;
    weekStripEl.appendChild(cell);
    if (state.nextWeek) {
      d.setDate(d.getDate() + 7);
      const next = document.createElement('span');
      next.className = 'next-date';
      next.textContent = String(d.getDate()).padStart(2, '0');
      next.setAttribute('aria-label', 'Próxima semana, ' + d.toLocaleDateString('es-AR'));
      cell.append(next);
    }
  }
}

// Apply Theme, Mode, Brightness, Frame, Location Labels
function applyVisualState(displayDate) {
  const hour = displayDate.getHours();
  const effectiveMode =
    state.modeSetting === 'auto'
      ? isWithinNightSchedule(hour, state.nightStart, state.nightEnd)
        ? 'night'
        : 'day'
      : state.modeSetting;

  if (document.body.dataset.mode !== effectiveMode) {
    document.body.dataset.mode = effectiveMode;
  }
  if (document.body.dataset.accent !== state.accent) {
    document.body.dataset.accent = state.accent;
  }
  const frameVal = state.phoneFrame ? 'on' : 'off';
  if (document.body.dataset.frame !== frameVal) {
    document.body.dataset.frame = frameVal;
    // Let CSS settle then resize canvases
    requestAnimationFrame(() => clockRenderer.resize());
  }

  modeBadgeEl.textContent =
    effectiveMode === 'night'
      ? state.modeSetting === 'auto'
        ? 'NOCHE · AUTO'
        : 'NOCHE · MANUAL'
      : state.modeSetting === 'auto'
        ? 'DÍA · ESCRITORIO'
        : 'DÍA · MANUAL';

  locationBadgeEl.textContent = state.location.city.toUpperCase();
  simBadgeEl.classList.toggle('hidden', !isSimulated);

  // Brightness dimming veil (0 = full bright, 0.85 = 15% intensity)
  const veilOpacity = Math.max(0, Math.min(0.85, 1 - state.brightness / 100));
  dimVeilEl.style.opacity = veilOpacity.toFixed(2);
}

// Sync HUD Inputs from State
function syncHudInputs() {
  modeSegmented.querySelectorAll('button').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.modeOpt === state.modeSetting);
  });
  accentRow.querySelectorAll('button').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.accentOpt === state.accent);
  });
  brightnessSlider.value = String(state.brightness);
  brightnessLabel.textContent = `${state.brightness}%`;
  nightStartInput.value = String(state.nightStart);
  nightEndInput.value = String(state.nightEnd);
  inputCity.value = state.location.city;
  inputLat.value = state.location.lat.toFixed(4);
  inputLon.value = state.location.lon.toFixed(4);
  toggleAwake.checked = state.keepAwake;
  toggleBurnin.checked = state.burnIn;
  toggleFrame.checked = state.phoneFrame;
}

// HUD Drawer Open / Close / Auto-Hide
let hudOpen = false;
let hudHideTimer = null;

function openHud() {
  hudOpen = true;
  document.body.dataset.hud = 'open';
  hudBackdropEl.classList.remove('hidden');
  hudDrawerEl.classList.remove('hidden');

  syncSimulator();
  syncHudInputs();
  resetHudAutoHide();
}

function closeHud() {
  hudOpen = false;
  document.body.dataset.hud = 'closed';
  hudBackdropEl.classList.add('hidden');
  hudDrawerEl.classList.add('hidden');
  if (hudHideTimer) {
    clearTimeout(hudHideTimer);
    hudHideTimer = null;
  }
}

function resetHudAutoHide() {
  if (hudHideTimer) clearTimeout(hudHideTimer);
  if (!hudOpen) return;
  hudHideTimer = setTimeout(() => {
    // Don't close while user is actively typing in a text/number input
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT') {
      resetHudAutoHide();
      return;
    }
    closeHud();
  }, 12000);
}

// ---------- Event Listeners ----------

// Tap on viewport opens settings (unless dragging/swiping)
let pointerDownPos = null;
viewportEl.addEventListener('pointerdown', (e) => {
  if (!e.isPrimary) return;
  pointerDownPos = { x: e.clientX, y: e.clientY, t: performance.now() };
});

viewportEl.addEventListener('pointerup', (e) => {
  if (!e.isPrimary) return;
  if (!pointerDownPos) return;
  const dx = e.clientX - pointerDownPos.x;
  const dy = e.clientY - pointerDownPos.y;
  const dt = performance.now() - pointerDownPos.t;
  pointerDownPos = null;

  // Ignore if user clicked a pill or top-bar fullscreen button
  if (e.target.closest('.module-pill') || e.target.closest('#btn-top-fullscreen')) return;

  // Swipe inside right module pane switches module!
  const inModulePane = Boolean(e.target.closest('#module-pane'));
  if (inModulePane && !e.target.closest('.solar-canvas-wrap') && dt < 650 && (Math.abs(dx) > 42 || Math.abs(dy) > 42)) {
    const dir = Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? 1 : -1) : (dy < 0 ? 1 : -1);
    selectModule(registry.nextId(state.activeModule, dir));
    return;
  }

  // Clean tap opens HUD
  if (Math.hypot(dx, dy) < 14 && dt < 500) {
    if (hudOpen) closeHud();
    else openHud();
  }
});

hudBackdropEl.addEventListener('click', closeHud);
btnCloseHud.addEventListener('click', closeHud);
hudDrawerEl.addEventListener('pointerdown', resetHudAutoHide);
hudDrawerEl.addEventListener('input', resetHudAutoHide);
hudDrawerEl.addEventListener('keydown', resetHudAutoHide);
document.getElementById('hud-content').addEventListener('scroll', resetHudAutoHide, { passive: true });

function syncSimulator() {
  const date = getDisplayDate();
  const minutes = date.getHours() * 60 + date.getMinutes();
  timeSlider.value = String(minutes);
  timeSliderLabel.textContent = isSimulated ? formatMinutesLabel(minutes) : 'REAL';
  simulationDateLabel.textContent = simulationDateFormat.format(date);
}

function setSimulationOffset(offset) {
  simOffsetMs = offset;
  isSimulated = offset !== 0;
  syncSimulator();
  renderUsage();
}

timeSlider.addEventListener('input', () => {
  const minutes = Number(timeSlider.value);
  const now = Date.now();
  const target = new Date(now + simOffsetMs);
  target.setHours(Math.floor(minutes / 60), minutes % 60);
  setSimulationOffset(+target - now);
});

document.querySelectorAll('[data-sim-days]').forEach(button => {
  button.addEventListener('click', () => {
    const now = Date.now();
    const target = new Date(now + simOffsetMs);
    target.setDate(target.getDate() + Number(button.dataset.simDays));
    setSimulationOffset(+target - now);
  });
});

btnTestMinute.addEventListener('click', () => setSimulationOffset(simOffsetMs + 60000));
btnResetTime.addEventListener('click', () => setSimulationOffset(0));

// Mode Switcher
modeSegmented.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-mode-opt]');
  if (!btn) return;
  state.modeSetting = btn.dataset.modeOpt;
  saveState(state);
  syncHudInputs();
});

// Brightness
brightnessSlider.addEventListener('input', () => {
  state.brightness = Number(brightnessSlider.value);
  brightnessLabel.textContent = `${state.brightness}%`;
  saveState(state);
});

// Night Schedule
nightStartInput.addEventListener('change', () => {
  state.nightStart = Math.max(0, Math.min(23, Number(nightStartInput.value) || 0));
  saveState(state);
});
nightEndInput.addEventListener('change', () => {
  state.nightEnd = Math.max(0, Math.min(23, Number(nightEndInput.value) || 0));
  saveState(state);
});

// Accent Selector
accentRow.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-accent-opt]');
  if (!btn) return;
  state.accent = btn.dataset.accentOpt;
  saveState(state);
  syncHudInputs();
});

// Location Controls
btnApplyCoords.addEventListener('click', () => {
  const lat = parseFloat(inputLat.value);
  const lon = parseFloat(inputLon.value);
  if (Number.isFinite(lat) && Number.isFinite(lon)) {
    state.location = {
      city: inputCity.value.trim() || `${lat.toFixed(2)}, ${lon.toFixed(2)}`,
      lat: Math.max(-89.9, Math.min(89.9, lat)),
      lon: Math.max(-180, Math.min(180, lon))
    };
    saveState(state);
    syncHudInputs();
  }
});

btnCordoba.addEventListener('click', () => {
  state.location = { ...DEFAULT_LOCATION };
  saveState(state);
  syncHudInputs();
});

btnGps.addEventListener('click', () => {
  if (!navigator.geolocation) {
    btnGps.textContent = 'SIN GPS';
    return;
  }
  btnGps.textContent = 'UBICANDO...';
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      state.location = {
        city: 'GPS LOCAL',
        lat: Number(pos.coords.latitude.toFixed(4)),
        lon: Number(pos.coords.longitude.toFixed(4))
      };
      saveState(state);
      syncHudInputs();
      btnGps.textContent = 'USAR GPS';
    },
    () => {
      btnGps.textContent = 'GPS DENEGADO';
      setTimeout(() => {
        btnGps.textContent = 'USAR GPS';
      }, 2000);
    },
    { enableHighAccuracy: false, timeout: 7000 }
  );
});

// Toggles
toggleAwake.addEventListener('change', () => {
  state.keepAwake = toggleAwake.checked;
  keepAwake.setEnabled(state.keepAwake);
  saveState(state);
});

toggleBurnin.addEventListener('change', () => {
  state.burnIn = toggleBurnin.checked;
  if (!state.burnIn) {
    burninLayerEl.style.transform = 'translate3d(0px, 0px, 0)';
  }
  saveState(state);
});

toggleFrame.addEventListener('change', () => {
  state.phoneFrame = toggleFrame.checked;
  saveState(state);
});

// Fullscreen + Immersive Navigation Hide + Landscape Lock (Android Chrome & Desktop)
function getFullscreenEl() {
  return document.fullscreenElement || document.webkitFullscreenElement || null;
}

const ICON_FS_ENTER = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="square"><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4"/></svg>`;
const ICON_FS_EXIT = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="square"><path d="M6 2v4H2M10 2v4h4M10 14v-4h4M6 14v-4H2"/></svg>`;

function updateFullscreenButtons() {
  const isFs = Boolean(getFullscreenEl());
  btnFullscreen.textContent = isFs ? 'SALIR FULLSCREEN' : 'PANTALLA COMPLETA';
  btnTopFullscreen.innerHTML = isFs ? ICON_FS_EXIT : ICON_FS_ENTER;
  btnTopFullscreen.classList.toggle('active', isFs);
  btnTopFullscreen.title = isFs ? 'Salir de pantalla completa' : 'Pantalla completa';
}

async function toggleFullscreen(e) {
  if (e) e.stopPropagation();
  const root = document.documentElement;
  try {
    if (!getFullscreenEl()) {
      if (root.requestFullscreen) {
        await root.requestFullscreen({ navigationUI: 'hide' });
      } else if (root.webkitRequestFullscreen) {
        await root.webkitRequestFullscreen();
      }
      if (screen.orientation && screen.orientation.lock) {
        screen.orientation.lock('landscape').catch(() => {});
      }
      state.phoneFrame = false;
      saveState(state);
      syncHudInputs();
      closeHud();
      keepAwake.engage();
    } else {
      if (document.exitFullscreen) {
        await document.exitFullscreen();
      } else if (document.webkitExitFullscreen) {
        await document.webkitExitFullscreen();
      }
    }
  } catch {
    // Fullscreen unsupported or blocked in embedded preview
  } finally {
    updateFullscreenButtons();
    requestAnimationFrame(() => clockRenderer.resize());
  }
}

btnFullscreen.addEventListener('click', toggleFullscreen);
btnTopFullscreen.addEventListener('click', toggleFullscreen);
document.addEventListener('fullscreenchange', () => {
  updateFullscreenButtons();
  requestAnimationFrame(() => clockRenderer.resize());
});
document.addEventListener('webkitfullscreenchange', () => {
  updateFullscreenButtons();
  requestAnimationFrame(() => clockRenderer.resize());
});
updateFullscreenButtons();

// Desktop Keyboard Shortcuts
window.addEventListener('keydown', (e) => {
  if (document.activeElement?.tagName === 'INPUT') return;
  if (e.key === 'Escape' && hudOpen) {
    closeHud();
  } else if (e.key === 's' || e.key === 'S') {
    if (hudOpen) closeHud();
    else openHud();
  } else if (e.key === 'm' || e.key === 'M') {
    setSimulationOffset(simOffsetMs + 60000);
  } else if (e.key === 'ArrowRight') {
    selectModule(registry.nextId(state.activeModule, 1));
  } else if (e.key === 'ArrowLeft') {
    selectModule(registry.nextId(state.activeModule, -1));
  } else if (e.key === 'f' || e.key === 'F') {
    state.phoneFrame = !state.phoneFrame;
    saveState(state);
    syncHudInputs();
  } else if (e.key === 'n' || e.key === 'N') {
    const order = ['auto', 'day', 'night'];
    state.modeSetting = order[(order.indexOf(state.modeSetting) + 1) % order.length];
    saveState(state);
    syncHudInputs();
  }
});

// Subtle OLED Anti Burn-In Pixel Drift (every 45s)
let burnStep = 0;
const burnPattern = [
  [0, 0], [3, 1], [4, -2], [1, -3], [-3, -2], [-4, 1], [-2, 3], [2, 2]
];
setInterval(() => {
  if (!state.burnIn) return;
  burnStep = (burnStep + 1) % burnPattern.length;
  const [bx, by] = burnPattern[burnStep];
  burninLayerEl.style.transform = `translate3d(${bx}px, ${by}px, 0)`;
}, 45000);

// Keep Screen Awake (Native Wake Lock on HTTPS/localhost + silent live video fallback on HTTP LAN)
const AWAKE_LABELS = {
  wakelock: '(WAKELOCK)',
  video: '(ACTIVA)',
  pending: '(TOCAR)',
  off: '(OFF)'
};

const keepAwake = new KeepAwakeController((mode) => {
  if (awakeStatusEl) awakeStatusEl.textContent = AWAKE_LABELS[mode] || '';
});
keepAwake.setEnabled(state.keepAwake);

// Re-engage keep-awake on any pointer/touch gesture (required by Android Chrome policies)
window.addEventListener('pointerdown', () => {
  if (state.keepAwake) keepAwake.engage();
}, { passive: true });

// Register Service Worker for offline execution & PWA installability (on HTTPS / secure origin)
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

// Capture PWA install prompt when browser qualifies (HTTPS or treated-as-secure origin)
let deferredInstallPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  btnInstallPwa.classList.remove('hidden');
});

btnInstallPwa.addEventListener('click', async () => {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  btnInstallPwa.classList.add('hidden');
});

window.addEventListener('appinstalled', () => {
  btnInstallPwa.classList.add('hidden');
});

// Mount initial module and start 60fps main loop
document.body.dataset.hud = 'closed';
selectModule(state.activeModule);
syncHudInputs();
if (renderUsage.pendingServerPrompt) {
  openHud();
  document.getElementById('usage-connection')?.scrollIntoView({ block: 'center' });
}

function tick(perfNow) {
  const displayDate = getDisplayDate();
  applyVisualState(displayDate);
  updateCalendar(displayDate);
  updateSystem(displayDate);
  clockRenderer.render(displayDate, perfNow);

  if (activeModInstance) {
    activeModInstance.update(state, displayDate, perfNow);
  }

  if (hudOpen) {
    hudClockPreviewEl.textContent = format12hWithSeconds(displayDate);
  }

  requestAnimationFrame(tick);
}

requestAnimationFrame(tick);
