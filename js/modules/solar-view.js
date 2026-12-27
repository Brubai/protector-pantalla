const DEG = Math.PI / 180;

// Project the screen's right edge onto the horizontal plane. Unlike the
// top edge, it stays horizontal when the phone stands upright on a desk.
function compassHeading(event) {
  const angle = screen.orientation?.angle ?? window.orientation ?? 0;
  if (Number.isFinite(event.webkitCompassHeading)) {
    return event.webkitCompassHeading + angle;
  }
  if (!event.absolute || !Number.isFinite(event.alpha)) return null;
  const beta = event.beta * DEG;
  const gamma = event.gamma * DEG;
  const x = Math.cos(angle * DEG);
  const y = -Math.sin(angle * DEG);
  const east = x * Math.cos(gamma);
  const north = x * Math.sin(beta) * Math.sin(gamma) + y * Math.cos(beta);
  if (Math.hypot(east, north) < 0.15) return null;
  return -event.alpha - Math.atan2(north, east) / DEG;
}

export function createSolarView(canvas) {
  const controls = document.getElementById('solar-controls');
  const button = document.getElementById('solar-compass');
  const reset = document.getElementById('solar-reset');
  const status = document.getElementById('solar-status');
  const lifecycle = new AbortController();
  const options = { signal: lifecycle.signal };
  const manual = 'Arrastrá el diagrama para girarlo e inclinarlo.';
  let yaw = 194;
  let target = null;
  let sensor = null;
  let drag = null;
  controls.hidden = false;
  status.textContent = manual;

  function stop(message = manual) {
    sensor?.abort();
    sensor = null;
    target = null;
    button.setAttribute('aria-pressed', 'false');
    status.textContent = message;
  }

  button.addEventListener('click', async () => {
    if (sensor) return stop();
    const api = window.DeviceOrientationEvent;
    if (!window.isSecureContext) return stop('La brújula requiere HTTPS.');
    if (!api) return stop('Brújula no disponible. Podés girar con el dedo.');
    const session = new AbortController();
    sensor = session;
    const { signal } = session;
    button.setAttribute('aria-pressed', 'true');
    status.textContent = 'Buscando el norte…';
    try {
      if (api.requestPermission && await api.requestPermission(true) !== 'granted') {
        throw new Error('denied');
      }
      if (signal.aborted) return;
      const timeout = setTimeout(() => {
        if (target === null) stop('Sin señal de brújula. Probá de nuevo o girá con el dedo.');
      }, 5000);
      signal.addEventListener('abort', () => clearTimeout(timeout));
      function orient(event) {
        const heading = compassHeading(event);
        if (!Number.isFinite(heading)) return;
        if (target === null) {
          clearTimeout(timeout);
          status.textContent = 'Brújula activa. Arrastrá para volver al giro manual.';
        }
        target = heading;
      }
      window.addEventListener('deviceorientationabsolute', orient, { signal });
      window.addEventListener('deviceorientation', orient, { signal });
    } catch {
      if (!signal.aborted) stop('Sin permiso para usar la brújula. Giro manual activo.');
    }
  }, options);

  const view = {
    tilt: 28,
    heading() {
      if (target !== null) {
        const delta = ((target - yaw) % 360 + 540) % 360 - 180;
        if (Math.abs(delta) > 0.5) yaw = (yaw + delta * 0.13 + 360) % 360;
      }
      return yaw;
    },
    dispose() {
      stop();
      lifecycle.abort();
      controls.hidden = true;
    }
  };

  reset.addEventListener('click', () => {
    stop();
    yaw = 194;
    view.tilt = 28;
  }, options);

  canvas.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, yaw, tilt: view.tilt, moved: false };
  }, options);

  canvas.addEventListener('pointermove', e => {
    if (drag?.id !== e.pointerId) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < 7) return;
      drag.moved = true;
      stop();
    }
    yaw = ((drag.yaw - dx * 240 / canvas.clientWidth) % 360 + 360) % 360;
    view.tilt = Math.max(12, Math.min(72, drag.tilt + dy * 90 / canvas.clientHeight));
  }, options);

  function endDrag(e) {
    if (drag?.id !== e.pointerId) return;
    if (drag.moved) e.stopPropagation();
    drag = null;
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, endDrag, options);
  }
  return view;
}
