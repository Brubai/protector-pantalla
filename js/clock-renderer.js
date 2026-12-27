/**
 * High-DPI Technical Clock Renderer:
 * - Crisp fine-stroke instrument rectangle framing the 12h AM/PM time.
 * - Continuous 60fps perimeter seconds dot starting at top-center (12 o'clock), clockwise:
 *   NO trail; maintains a clean empty gap/margin in the rectangle border around the dot
 *   (including smoothly across corners).
 * - Static non-blinking ":" separator.
 * - Per-digit in-place pixel disintegration: only the changed digit reduces into crisp pixels
 *   that gradually fade away while new pixels simultaneously spawn over the incoming digit.
 */

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function easeOutQuad(t) {
  return 1 - (1 - t) * (1 - t);
}

/**
 * Map unwrapped distance along rectangle perimeter (0 = top-center, clockwise)
 * to (x, y) coordinates.
 */
function pointAtPerimeterDist(dist, x, y, w, h) {
  const P = 2 * (w + h);
  let d = ((dist % P) + P) % P;

  const halfW = w / 2;
  if (d <= halfW) return { x: x + halfW + d, y };
  d -= halfW;

  if (d <= h) return { x: x + w, y: y + d };
  d -= h;

  if (d <= w) return { x: x + w - d, y: y + h };
  d -= w;

  if (d <= h) return { x, y: y + h - d };
  d -= h;

  return { x: x + d, y };
}

/**
 * Stroke a single unwrapped perimeter span [startDist, endDist] along the rectangle,
 * turning cleanly at any corners strictly inside the span.
 */
function strokePerimeterSpan(ctx, rx, ry, rw, rh, startDist, endDist) {
  if (endDist - startDist < 0.25) return;
  const P = 2 * (rw + rh);

  const baseCorners = [
    rw / 2,               // top-right
    rw / 2 + rh,          // bottom-right
    rw / 2 + rh + rw,     // bottom-left
    rw / 2 + rh + rw + rh // top-left
  ];

  const breakpoints = [];
  for (const offset of [0, P]) {
    for (const c of baseCorners) {
      const val = c + offset;
      if (val > startDist + 0.001 && val < endDist - 0.001) {
        breakpoints.push(val);
      }
    }
  }
  breakpoints.sort((a, b) => a - b);

  const pStart = pointAtPerimeterDist(startDist, rx, ry, rw, rh);
  ctx.beginPath();
  ctx.moveTo(pStart.x, pStart.y);
  for (const bp of breakpoints) {
    const pt = pointAtPerimeterDist(bp, rx, ry, rw, rh);
    ctx.lineTo(pt.x, pt.y);
  }
  const pEnd = pointAtPerimeterDist(endDist, rx, ry, rw, rh);
  ctx.lineTo(pEnd.x, pEnd.y);
  ctx.stroke();
}

/**
 * Stroke the rectangle perimeter with multiple empty gaps (in perimeter distance [0, P)):
 * - A fixed cut at dist = 0 (top-center, 0 seconds mark)
 * - A moving empty margin around the seconds dot
 * Automatically merges overlapping gaps when the dot passes through 0s.
 */
function strokeRectWithGaps(ctx, rx, ry, rw, rh, gaps) {
  const P = 2 * (rw + rh);
  const intervals = [];

  for (const { center, half } of gaps) {
    const c = ((center % P) + P) % P;
    const a = c - half;
    const b = c + half;

    if (a < 0) {
      intervals.push([0, Math.min(P, b)]);
      intervals.push([Math.max(0, P + a), P]);
    } else if (b > P) {
      intervals.push([Math.max(0, a), P]);
      intervals.push([0, Math.min(P, b - P)]);
    } else {
      intervals.push([a, b]);
    }
  }

  intervals.sort((x, y) => x[0] - y[0]);
  const merged = [];
  for (const iv of intervals) {
    if (!merged.length || iv[0] > merged[merged.length - 1][1]) {
      merged.push([iv[0], iv[1]]);
    } else {
      merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], iv[1]);
    }
  }

  let cursor = 0;
  for (const [gStart, gEnd] of merged) {
    if (gStart > cursor) {
      strokePerimeterSpan(ctx, rx, ry, rw, rh, cursor, gStart);
    }
    cursor = Math.max(cursor, gEnd);
  }
  if (cursor < P) {
    strokePerimeterSpan(ctx, rx, ry, rw, rh, cursor, P);
  }
}

/**
 * Rasterize a single glyph onto an offscreen canvas and return pixel-grid cells
 * relative to the glyph's center.
 */
function sampleGlyphPixels(char, fontSpec, boxW, boxH, step) {
  const off = document.createElement('canvas');
  const cw = Math.max(16, Math.ceil(boxW));
  const ch = Math.max(16, Math.ceil(boxH));
  off.width = cw;
  off.height = ch;

  const octx = off.getContext('2d', { willReadFrequently: true });
  octx.clearRect(0, 0, cw, ch);
  octx.font = fontSpec;
  octx.fillStyle = '#ffffff';
  octx.textAlign = 'center';
  octx.textBaseline = 'middle';
  octx.fillText(char, cw / 2, ch / 2 + ch * 0.03);

  const img = octx.getImageData(0, 0, cw, ch).data;
  const pts = [];
  const halfStep = Math.floor(step / 2);

  for (let py = halfStep; py < ch; py += step) {
    for (let px = halfStep; px < cw; px += step) {
      const alpha = img[(py * cw + px) * 4 + 3];
      if (alpha > 45) {
        pts.push({
          x: px - cw / 2,
          y: py - ch / 2,
          baseAlpha: alpha / 255
        });
      }
    }
  }
  return pts;
}

export class ClockRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.width = 0;
    this.height = 0;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);

    this.lastDigits = null; // ['0','8','2','6']
    this.transitions = [null, null, null, null]; // per digit slot: H1, H2, M1, M2
    this.layout = null;

    this.resize();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas.parentElement || canvas);
  }

  resize() {
    const parent = this.canvas.parentElement || this.canvas;
    const rect = parent.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;

    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.width = rect.width;
    this.height = rect.height;

    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.computeLayout();
  }

  computeLayout() {
    const padX = Math.max(10, this.width * 0.028);
    const padY = Math.max(6, this.height * 0.042);
    const rx = Math.round(padX) + 0.5;
    const ry = Math.round(padY) + 0.5;
    const rw = Math.round(this.width - padX * 2);
    const rh = Math.round(this.height - padY * 2);

    // Fit 4 big digits + colon + AM/PM column cleanly inside the sleeker rectangle
    const fontByH = rh * 0.72;
    const fontByW = (rw * 0.78) / 3.15;
    const fontSize = Math.max(36, Math.min(fontByH, fontByW));

    const fontFamily = getComputedStyle(document.body).getPropertyValue('--font-mono') || 'monospace';
    const fontSpec = `600 ${fontSize}px ${fontFamily}`;

    const digitW = fontSize * 0.62;
    const colonW = fontSize * 0.34;
    const ampmFontSize = Math.max(12, Math.round(fontSize * 0.205));
    const ampmGap = fontSize * 0.14;
    const ampmW = ampmFontSize * 1.65;

    const totalW = digitW * 4 + colonW + ampmGap + ampmW;
    const startX = rx + (rw - totalW) / 2;
    const centerY = ry + rh / 2;

    const slots = [
      { cx: startX + digitW * 0.5, cy: centerY, w: digitW * 1.14, h: fontSize * 1.06 },
      { cx: startX + digitW * 1.5, cy: centerY, w: digitW * 1.14, h: fontSize * 1.06 },
      { cx: startX + digitW * 2.5 + colonW, cy: centerY, w: digitW * 1.14, h: fontSize * 1.06 },
      { cx: startX + digitW * 3.5 + colonW, cy: centerY, w: digitW * 1.14, h: fontSize * 1.06 }
    ];

    const colonX = startX + digitW * 2 + colonW * 0.5;
    const ampmX = startX + digitW * 4 + colonW + ampmGap + ampmW * 0.45;

    // Fine micro-pixel grid (~2.5-3px): clearly finer than chunky blocks, yet crisp & luminous on OLED
    const pixelStep = Math.max(2, Math.min(3, Math.round(fontSize / 34)));

    this.layout = {
      rx,
      ry,
      rw,
      rh,
      fontSize,
      fontFamily,
      fontSpec,
      ampmFontSize,
      slots,
      colonX,
      ampmX,
      centerY,
      pixelStep
    };
  }

  /**
   * Fine-pixel breeze disintegration & simultaneous spawning (slow, unhurried):
   * - Old digit breaks into fine micro-pixels that detach and disperse on a gentle
   *   breeze (coherent drift + subtle downward gravity + turbulent curl) while fading out.
   * - Simultaneously, fine pixels spawn in place directly over the incoming digit.
   */
  triggerDigitTransition(slotIdx, oldChar, newChar, nowMs, isNight) {
    if (!this.layout) return;
    const slot = this.layout.slots[slotIdx];
    const step = this.layout.pixelStep;
    const fontSize = this.layout.fontSize;

    const oldPts = sampleGlyphPixels(oldChar, this.layout.fontSpec, slot.w, slot.h, step);
    const newPts = sampleGlyphPixels(newChar, this.layout.fontSpec, slot.w, slot.h, step);

    // Subtle breeze direction: mostly rightward (+X) with gentle downward drift (+Y)
    const breezeScale = isNight ? 0.65 : 1.0;

    const oldCells = oldPts.map((p) => {
      // Gentle breeze erosion from right/bottom edge + organic randomness
      const normX = clamp((p.x / (slot.w * 0.5) + 1) * 0.5, 0, 1); // 0 left .. 1 right
      const normY = clamp((p.y / (slot.h * 0.5) + 1) * 0.5, 0, 1); // 0 top .. 1 bottom
      const waveBias = (1 - normX) * 0.14 + (1 - normY) * 0.08;
      const drag = 0.6 + Math.random() * 1.05;

      return {
        x: p.x,
        y: p.y,
        baseAlpha: p.baseAlpha,
        dropStart: 0.02 + waveBias + Math.random() * 0.24,
        dropDur: 0.50 + Math.random() * 0.22,
        // Coherent breeze blowing right & slightly down with organic dispersion
        windX: fontSize * (0.36 + Math.random() * 0.62) * drag * breezeScale,
        fallY: fontSize * (0.18 + Math.random() * 0.40) * drag * breezeScale,
        liftY: (Math.random() - 0.52) * fontSize * 0.30 * breezeScale,
        swirlAmp: (3 + Math.random() * 8) * breezeScale,
        swirlFreq: 2.5 + Math.random() * 3.5,
        swirlPhase: Math.random() * Math.PI * 2,
        sizeScale: 0.82 + Math.random() * 0.30
      };
    });

    const newCells = newPts.map((p) => ({
      x: p.x,
      y: p.y,
      baseAlpha: p.baseAlpha,
      // Overlapping slow pixel-by-pixel spawning across t = 0.22 .. 0.98
      spawnStart: 0.22 + Math.random() * 0.50,
      spawnDur: 0.22 + Math.random() * 0.14
    }));

    this.transitions[slotIdx] = {
      startMs: nowMs,
      durationMs: isNight ? 3200 : 2600,
      newChar,
      step,
      oldCells,
      newCells
    };
  }

  readTheme() {
    const cs = getComputedStyle(document.body);
    const rgb = cs.getPropertyValue('--accent-rgb').trim() || '255, 176, 0';
    const textPrimary = cs.getPropertyValue('--text-primary').trim() || '#ffe4a8';
    const accent = cs.getPropertyValue('--accent').trim() || '#ffb000';
    const isNight = document.body.dataset.mode === 'night';
    return { rgb, textPrimary, accent, isNight };
  }

  render(displayDate, perfNow) {
    if (!this.layout || this.width < 10) return;
    const ctx = this.ctx;
    const { rgb, textPrimary, accent, isNight } = this.readTheme();

    const h24 = displayDate.getHours();
    const h12 = h24 % 12 || 12;
    const mins = displayDate.getMinutes();
    const secs = displayDate.getSeconds();
    const ms = displayDate.getMilliseconds();
    const ampm = h24 >= 12 ? 'PM' : 'AM';

    const hh = String(h12).padStart(2, '0');
    const mm = String(mins).padStart(2, '0');
    const digits = [hh[0], hh[1], mm[0], mm[1]];

    if (this.lastDigits !== null) {
      for (let i = 0; i < 4; i++) {
        if (digits[i] !== this.lastDigits[i]) {
          this.triggerDigitTransition(i, this.lastDigits[i], digits[i], perfNow, isNight);
        }
      }
    }
    this.lastDigits = digits;

    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.clearRect(0, 0, this.width, this.height);

    const { rx, ry, rw, rh, slots, colonX, ampmX, centerY, fontSpec, ampmFontSize, fontFamily } =
      this.layout;

    // 1. Rectangle border with fixed 0s cut (top-center) + empty margin around moving dot
    const P = 2 * (rw + rh);
    const secProgress = (secs + ms / 1000) / 60;
    const dotDist = secProgress * P;
    const dotRadius = isNight ? 3.0 : 3.6;
    const gapHalf = Math.max(13, Math.min(20, rh * 0.095));

    ctx.strokeStyle = `rgba(${rgb}, ${isNight ? 0.34 : 0.56})`;
    ctx.lineWidth = 1.35;
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'miter';
    strokeRectWithGaps(ctx, rx, ry, rw, rh, [
      { center: 0, half: gapHalf },
      { center: dotDist, half: gapHalf }
    ]);

    // 2. Clean single seconds dot inside the empty margin (NO trail)
    const head = pointAtPerimeterDist(dotDist, rx, ry, rw, rh);
    if (!isNight) {
      ctx.fillStyle = `rgba(${rgb}, 0.24)`;
      ctx.beginPath();
      ctx.arc(head.x, head.y, dotRadius + 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = isNight ? accent : textPrimary;
    ctx.beginPath();
    ctx.arc(head.x, head.y, dotRadius, 0, Math.PI * 2);
    ctx.fill();

    // Reserve the same measured space for the digits and their animation.
    const strip = document.getElementById('usage-widget');
    const clockDays = document.getElementById('clock-days');
    const fullStrip = !strip.hidden && strip.parentElement === this.canvas.parentElement;
    const digitBottom = fullStrip ? strip.offsetTop - 5 : ry + rh * (clockDays.hidden ? 1 : .845);
    const lift = fullStrip ? Math.max(0, (ry + rh - digitBottom) / 2) : 0;
    ctx.translate(0, -lift);
    // 3. Static non-blinking colon separator ":"
    ctx.font = fontSpec;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = textPrimary;
    ctx.fillText(':', colonX, centerY - this.layout.fontSize * 0.04);

    // 4. Digits (static crisp glyph OR in-place pixel fade-out + simultaneous pixel spawn-in)
    for (let i = 0; i < 4; i++) {
      const slot = slots[i];
      const tr = this.transitions[i];

      if (!tr) {
        ctx.font = fontSpec;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = textPrimary;
        ctx.fillText(digits[i], slot.cx, slot.cy + slot.h * 0.03);
      } else {
        const rawT = (perfNow - tr.startMs) / tr.durationMs;
        if (rawT >= 1) {
          this.transitions[i] = null;
          ctx.font = fontSpec;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = textPrimary;
          ctx.fillText(digits[i], slot.cx, slot.cy + slot.h * 0.03);
        } else {
          this.renderInPlacePixelDissolve(ctx, slot, tr, rawT, rgb, textPrimary, isNight, digitBottom + lift);
        }
      }
    }

    // 5. AM / PM Technical Stacked Badge
    ctx.font = `600 ${ampmFontSize}px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const amY = centerY - ampmFontSize * 0.82;
    const pmY = centerY + ampmFontSize * 0.82;
    const activeAm = ampm === 'AM';

    ctx.fillStyle = activeAm ? accent : `rgba(${rgb}, ${isNight ? 0.16 : 0.24})`;
    ctx.fillText('AM', ampmX, amY);

    ctx.fillStyle = !activeAm ? accent : `rgba(${rgb}, ${isNight ? 0.16 : 0.24})`;
    ctx.fillText('PM', ampmX, pmY);

    const activeY = activeAm ? amY : pmY;
    ctx.fillStyle = accent;
    ctx.fillRect(ampmX - ampmFontSize * 0.92, activeY - ampmFontSize * 0.35, 2, ampmFontSize * 0.7);

    ctx.restore();
  }

  renderInPlacePixelDissolve(ctx, slot, tr, rawT, rgb, textPrimary, isNight, digitBottom) {
    const step = tr.step;
    // Full seamless tile size (+0.4px overlap eliminates sub-pixel gaps so resting & settled
    // digits match the exact brightness of static vector digits with zero brightness pop).
    const seamlessSize = step + 0.4;
    const fineGrainSize = Math.max(1.3, step * 0.58);

    // Clip dispersing pixels cleanly inside the clock rectangle interior
    const { rx, ry, rw, fontSpec } = this.layout;
    ctx.save();
    ctx.beginPath();
    ctx.rect(rx + 2, ry + 2, rw - 4, Math.max(0, digitBottom - ry - 4));
    ctx.clip();

    // 1. Old digit: stays seamless & solid at rest (u = 0), then separates into fine
    //    micro-pixels ONLY as each pixel catches the breeze and drifts away.
    for (let j = 0; j < tr.oldCells.length; j++) {
      const p = tr.oldCells[j];
      const u = clamp((rawT - p.dropStart) / p.dropDur, 0, 1);
      if (u >= 1) continue;

      if (u <= 0) {
        // Not detached yet: seamless full coverage matching the solid static digit
        ctx.globalAlpha = p.baseAlpha;
        ctx.fillStyle = textPrimary;
        ctx.fillRect(
          slot.cx + p.x - seamlessSize * 0.5,
          slot.cy + p.y - seamlessSize * 0.5,
          seamlessSize,
          seamlessSize
        );
        continue;
      }

      const accel = 0.28 * u + 0.72 * Math.pow(u, 1.55);
      const grav = u * u;
      const swirl = Math.sin(u * p.swirlFreq + p.swirlPhase) * p.swirlAmp * u;

      const dx = accel * p.windX + swirl * 0.4;
      const dy = grav * p.fallY + u * p.liftY + swirl;

      const alpha = Math.max(0, 1 - Math.pow(u, 1.9)) * p.baseAlpha;
      if (alpha <= 0.02) continue;

      // Shrink smoothly from seamless tile -> fine dust grain as it lifts off
      const shrinkT = Math.min(1, u * 3.2);
      const targetGrain = fineGrainSize * p.sizeScale;
      const sz = seamlessSize + (targetGrain - seamlessSize) * shrinkT;

      ctx.globalAlpha = alpha * (isNight ? 0.85 : 1);
      ctx.fillStyle = u > 0.14 ? `rgb(${rgb})` : textPrimary;
      ctx.fillRect(
        slot.cx + p.x + dx - sz * 0.5,
        slot.cy + p.y + dy - sz * 0.5,
        sz,
        sz
      );
    }

    // 2. New digit: spawns as fine pixels and fuses seamlessly into full tile coverage
    //    as each pixel settles (u -> 1), avoiding any end-of-transition brightness jump.
    for (let j = 0; j < tr.newCells.length; j++) {
      const p = tr.newCells[j];
      if (rawT < p.spawnStart) continue;
      const u = clamp((rawT - p.spawnStart) / p.spawnDur, 0, 1);
      const eased = easeOutQuad(u);
      const alpha = eased * p.baseAlpha;
      if (alpha <= 0.02) continue;

      // Grow from fine spawning grain -> full seamless tile as it locks into place
      const sz = fineGrainSize + (seamlessSize - fineGrainSize) * eased;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = u < 0.42 ? `rgb(${rgb})` : textPrimary;
      ctx.fillRect(slot.cx + p.x - sz * 0.5, slot.cy + p.y - sz * 0.5, sz, sz);
    }

    // 3. Seamless final handoff: sharpen edges with crisp native glyph on top (constant 100% brightness)
    const vectorFade = rawT > 0.88 ? clamp((rawT - 0.88) / 0.12, 0, 1) : 0;
    if (vectorFade > 0.01) {
      ctx.globalAlpha = vectorFade;
      ctx.font = fontSpec;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = textPrimary;
      ctx.fillText(tr.newChar, slot.cx, slot.cy + slot.h * 0.03);
    }

    ctx.globalAlpha = 1;
    ctx.restore();
  }

  destroy() {
    this.resizeObserver.disconnect();
  }
}
