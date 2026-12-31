import { createSolarView } from './solar-view.js';
import { getSolarPosition, getDailySolarSummary, formatTime12h } from '../solar-math.js';
import { skyPosition } from '../sky.js';

const DEG = Math.PI / 180;
const TRAIL_MINUTES = 120;
const TRAIL_STEP_MINUTES = 5;
const BODIES = [
  { name: 'Moon', label: 'Luna', dash: [4, 3], radius: 3.8 },
  { name: 'Venus', label: 'Venus', dash: [1, 3], radius: 2.7 },
  { name: 'Mars', label: 'Marte', dash: [3, 3, 1, 3], radius: 2.2 },
  { name: 'Jupiter', label: 'Júpiter', dash: [2, 3], radius: 3.1 },
  { name: 'Saturn', label: 'Saturno', dash: [5, 3, 1, 3], radius: 2.4 }
];

function sampleDay(name, date, lat, lon) {
  const start = new Date(date).setHours(0, 0, 0, 0);
  const end = new Date(date).setHours(24, 0, 0, 0);
  const samples = [];
  for (let t = start; t <= end; t += 15 * 60000) {
    samples.push(skyPosition(name, new Date(t), lat, lon));
  }
  return samples;
}

function drawTrail(ctx, points, radius, rgb, aboveHorizon) {
  const tail = points[0];
  const head = points[points.length - 1];
  const gradient = ctx.createLinearGradient(tail.x, tail.y, head.x, head.y);
  gradient.addColorStop(0, `rgba(${rgb}, 0)`);
  gradient.addColorStop(1, `rgba(${rgb}, ${aboveHorizon ? 0.8 : 0.42})`);

  const edges = points.map((point, i) => {
    const before = points[Math.max(0, i - 1)];
    const after = points[Math.min(i + 1, points.length - 1)];
    const dx = after.x - before.x;
    const dy = after.y - before.y;
    const halfWidth = radius * i / (points.length - 1);
    const scale = halfWidth / (Math.hypot(dx, dy) || 1);
    return { x: point.x, y: point.y, nx: -dy * scale, ny: dx * scale };
  });

  ctx.save();
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.moveTo(tail.x, tail.y);
  for (const { x, y, nx, ny } of edges) ctx.lineTo(x + nx, y + ny);
  for (const { x, y, nx, ny } of edges.reverse()) ctx.lineTo(x - nx, y - ny);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * Check AABB overlap with margin.
 */
function boxesOverlap(a, b, pad = 4) {
  return !(
    a.x + a.w + pad <= b.x ||
    b.x + b.w + pad <= a.x ||
    a.y + a.h + pad <= b.y ||
    b.y + b.h + pad <= a.y
  );
}

/**
 * Shortest squared distance from point (px, py) to segment (ax, ay)-(bx, by).
 */
function distSqPointToSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1e-6) return (px - ax) ** 2 + (py - ay) ** 2;
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / lenSq));
  const cx = ax + t * vx;
  const cy = ay + t * vy;
  return (px - cx) ** 2 + (py - cy) ** 2;
}

/**
 * Check if a line segment intersects or comes within `pad` of an axis-aligned box.
 */
function segmentNearBox(seg, box, pad = 4) {
  const x0 = box.x - pad;
  const y0 = box.y - pad;
  const x1 = box.x + box.w + pad;
  const y1 = box.y + box.h + pad;

  // Sample 8 points along segment (fast & plenty accurate for short labels)
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    const px = seg.ax + (seg.bx - seg.ax) * t;
    const py = seg.ay + (seg.by - seg.ay) * t;
    if (px >= x0 && px <= x1 && py >= y0 && py <= y1) return true;
  }
  return false;
}

/**
 * Find the closest collision-free position for a text label around an anchor point.
 * Evaluates candidate radial offsets and angles so the label hugs its anchor tightly
 * without overlapping canvas edges, cardinal labels, other numbers, sun disc, vectors,
 * horizon rim, or solar trajectory curve.
 */
function placeLabelNearAnchor({
  anchor,
  textW,
  textH,
  preferredAngle,
  bounds,
  obstacleBoxes,
  curvePoints,
  segments,
  sunCircle,
  horizonEllipse,
  bodyLabel = false,
  initialRadius = null
}) {
  const angleOffsetsDeg = [0, -18, 18, -38, 38, -62, 62, -90, 90, -125, 125, 160, 180];
  const clearances = initialRadius === null
    ? [6, 10, 15, 21, 28, 36]
    : [2, 4, 7, 11, 16, 24].map(gap => initialRadius + gap);
  if (bodyLabel && initialRadius === null) clearances.push(46, 58, 72, 88);

  let best = null;
  let bestScore = Infinity;

  for (const clearance of clearances) {
    for (const degOff of angleOffsetsDeg) {
      const ang = preferredAngle + degOff * DEG;
      const ux = Math.cos(ang);
      const uy = Math.sin(ang);

      // Position box so its edge sits at `clearance` away from anchor along (ux, uy)
      const halfDiagX = (textW * 0.5) * Math.abs(ux);
      const halfDiagY = (textH * 0.5) * Math.abs(uy);
      const edgeDistance = initialRadius === null ? Math.hypot(halfDiagX, halfDiagY) : halfDiagX + halfDiagY;
      const centerDist = clearance + edgeDistance;

      const cx = anchor.x + ux * centerDist;
      const cy = anchor.y + uy * centerDist;
      const box = {
        x: cx - textW * 0.5,
        y: cy - textH * 0.5,
        w: textW,
        h: textH,
        cx,
        cy
      };

      let score = clearance * 1.4 + Math.abs(degOff) * (initialRadius === null ? 0.22 : 0.035);

      // 1. Canvas boundary clipping (strict penalty)
      if (
        box.x < bounds.minX ||
        box.x + box.w > bounds.maxX ||
        box.y < bounds.minY ||
        box.y + box.h > bounds.maxY
      ) {
        if (bodyLabel) continue;
        score += 12000;
      }

      // 2. Keep labels OUTSIDE the horizon ellipse interior whenever possible
      if (horizonEllipse) {
        const corners = [
          [box.cx, box.cy],
          [box.x, box.y],
          [box.x + box.w, box.y],
          [box.x, box.y + box.h],
          [box.x + box.w, box.y + box.h]
        ];
        let insideHits = 0;
        for (const [px, py] of corners) {
          const nx = (px - horizonEllipse.cx) / (horizonEllipse.rx + 2);
          const ny = (py - horizonEllipse.cy) / (horizonEllipse.ry + 2);
          if (nx * nx + ny * ny < 1.0) insideHits++;
        }
        if (insideHits > 0) {
          score += 1600 + insideHits * 450;
        }
      }

      // 3. Overlap with previously placed labels or cardinal letters
      if (bodyLabel) {
        if (obstacleBoxes.some(ob => boxesOverlap(box, ob, 2))) continue;
        if (initialRadius === null) {
          const leader = { ax: anchor.x, ay: anchor.y, bx: box.cx, by: box.cy };
          for (const ob of obstacleBoxes) {
            if (!ob.marker && segmentNearBox(leader, ob, 1)) score += 90;
          }
        }
      } else {
        for (const ob of obstacleBoxes) {
          if (boxesOverlap(box, ob, 5)) score += 4500;
        }
      }

      // 4. Overlap with sun disc
      if (sunCircle) {
        const nearX = Math.max(box.x, Math.min(sunCircle.x, box.x + box.w));
        const nearY = Math.max(box.y, Math.min(sunCircle.y, box.y + box.h));
        const dSq = (sunCircle.x - nearX) ** 2 + (sunCircle.y - nearY) ** 2;
        if (dSq < (sunCircle.r + 5) ** 2) {
          if (bodyLabel) continue;
          score += 3200;
        }
      }

      // 5. Overlap with horizon rim or solar trajectory arc points
      const pad = 4;
      for (let i = 0; i < curvePoints.length; i++) {
        const pt = curvePoints[i];
        if (
          pt.x >= box.x - pad &&
          pt.x <= box.x + box.w + pad &&
          pt.y >= box.y - pad &&
          pt.y <= box.y + box.h + pad
        ) {
          score += bodyLabel ? 10 : 550;
        }
      }

      // 6. Overlap with center-to-sun or sunrise/sunset radial vectors
      for (const seg of segments) {
        if (segmentNearBox(seg, box, 4)) {
          score += bodyLabel ? 24 : 700;
        }
      }

      if (score < bestScore) {
        bestScore = score;
        best = box;
      }
    }
  }

  // Clamp into bounds as final safety net
  if (best) {
    best.x = Math.max(bounds.minX, Math.min(bounds.maxX - best.w, best.x));
    best.y = Math.max(bounds.minY, Math.min(bounds.maxY - best.h, best.y));
    best.cx = best.x + best.w * 0.5;
    best.cy = best.y + best.h * 0.5;
  }
  return best;
}

/**
 * 3D Perspective Solar Trajectory Module (Real 100% Offline Astronomical Calculation).
 * Minimalist technical interpretation of the hand-sketched solar chart:
 * - Horizon ellipse with N / S / E / O cardinal axes
 * - Dashed daytime solar arc above horizon + faint nocturnal arc below horizon
 * - Live sun position with fine radial vector from center observer
 * - Sunrise time anchored near sunrise point, sunset time near sunset point,
 *   and live elevation anchored near the sun — all with collision avoidance.
 */
function formatCountdownHHMM(targetDate, nowDate) {
  const remTotalMin = Math.max(0, Math.ceil((targetDate.getTime() - nowDate.getTime()) / 60000));
  const remH = Math.floor(remTotalMin / 60);
  const remM = remTotalMin % 60;
  return `${String(remH).padStart(2, '0')}:${String(remM).padStart(2, '0')}`;
}

export function createSolarModule() {
  let rootEl = null;
  let canvas = null;
  let ctx = null;
  let resizeObserver = null;

  let width = 0;
  let height = 0;
  let dpr = 1;

  let cachedKey = '';
  let cachedSummary = null;
  let cachedNextSunrise = null;
  const paths = new Map();
  let lastFrame = '';
  let view;
  let yaw, tilt;

  function resize() {
    if (!canvas || !canvas.parentElement) return;
    const rect = canvas.parentElement.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    width = rect.width;
    height = rect.height;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    lastFrame = '';
  }

  function project(altDeg, azDeg, cx, cy, R) {
    const alt = altDeg * DEG;
    const az = azDeg * DEG;

    const cosAlt = Math.cos(alt);
    const wx = cosAlt * Math.sin(az); // +East
    const wy = cosAlt * Math.cos(az); // +North
    let wz = Math.sin(alt);           // +Up

    if (wz < 0) wz *= 0.42;

    const rx = wx * Math.cos(yaw) - wy * Math.sin(yaw);
    const ry = wx * Math.sin(yaw) + wy * Math.cos(yaw);

    return {
      x: cx + rx * R,
      y: cy - ry * R * Math.sin(tilt) - wz * R * Math.cos(tilt)
    };
  }

  function readTheme() {
    const cs = getComputedStyle(document.body);
    const rgb = cs.getPropertyValue('--accent-rgb').trim() || '255, 176, 0';
    const textPrimary = cs.getPropertyValue('--text-primary').trim() || '#ffe4a8';
    const accent = cs.getPropertyValue('--accent').trim() || '#ffb000';
    const fontFamily = cs.getPropertyValue('--font-mono').trim() || 'monospace';
    const isNight = document.body.dataset.mode === 'night';
    return { rgb, textPrimary, accent, fontFamily, isNight };
  }

  return {
    id: 'solar',
    title: 'TRAYECTORIA SOLAR',
    shortLabel: 'SOL',
    tag: 'LIVE · OFFLINE',

    mount(container) {
      rootEl = document.createElement('div');
      rootEl.className = 'solar-wrap';
      rootEl.innerHTML = `
        <div class="solar-canvas-wrap">
          <canvas aria-label="Diagrama de trayectoria solar"></canvas>
        </div>
      `;
      container.appendChild(rootEl);

      canvas = rootEl.querySelector('canvas');
      view = createSolarView(canvas);
      ctx = canvas.getContext('2d');
      resize();
      resizeObserver = new ResizeObserver(resize);
      resizeObserver.observe(canvas.parentElement);
    },

    update(state, displayDate) {
      if (!ctx || width < 10) return;

      const { lat, lon } = state.location;
      const dayKey = `${displayDate.getFullYear()}-${displayDate.getMonth()}-${displayDate.getDate()}|${lat.toFixed(3)}|${lon.toFixed(3)}`;
      if (dayKey !== cachedKey) {
        cachedSummary = getDailySolarSummary(displayDate, lat, lon);
        const nextDay = new Date(
          displayDate.getFullYear(),
          displayDate.getMonth(),
          displayDate.getDate() + 1,
          12,
          0,
          0,
          0
        );
        cachedNextSunrise = getDailySolarSummary(nextDay, lat, lon).sunrise;
        cachedKey = dayKey;
        paths.clear();
      }

      yaw = view.heading() * DEG;
      tilt = view.tilt * DEG;
      const selected = BODIES.filter(body => state.skyBodies?.includes(body.name));
      const motion = state.skyMotion ?? 'path';
      const northArrow = state.skyNorthArrow;
      const initials = state.skyInitials;
      const solarTimesMode = state.skySolarTimes === false
        ? 'off'
        : (state.skySolarTimes === 'off' || state.skySolarTimes === 'top' ? state.skySolarTimes : 'diagram');
      const showSunLine = state.skySunLine !== false;
      // Only the camera needs animation at frame rate. Keep static sky views
      // on the canvas between ticks, including during clock animations.
      const frame = [dayKey, Math.floor(+displayDate / 1000), yaw, tilt,
        document.body.dataset.mode, document.body.dataset.accent, state.skyBodies, motion,
        northArrow, initials, solarTimesMode, showSunLine].join('|');
      if (frame === lastFrame) return;
      lastFrame = frame;

      const summary = cachedSummary;
      const pos = getSolarPosition(displayDate, lat, lon);
      const { rgb, textPrimary, accent, fontFamily, isNight } = readTheme();

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      // Leave clean breathing room on left & right when sunrise/sunset times sit beside the horizon ellipse
      const sideMargin = solarTimesMode === 'diagram' ? 134 : 56;
      const R = Math.max(44, Math.min((width - sideMargin) * 0.5, height * 0.42));
      const cx = width * 0.5;
      const cy = Math.min(height * 0.62, height - R * 1.15 * Math.sin(tilt) - 24);
      const horizonEllipse = { cx, cy, rx: R, ry: R * Math.sin(tilt) };

      const curvePoints = [];
      const obstacleBoxes = [];
      const segments = [];

      // 1. Horizon Ellipse
      ctx.beginPath();
      for (let a = 0; a <= 360; a += 6) {
        const p = project(0, a, cx, cy, R);
        if (a === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
        if (a % 12 === 0 && a < 360) curvePoints.push(p);
      }
      ctx.closePath();
      ctx.fillStyle = `rgba(${rgb}, ${isNight ? 0.025 : 0.04})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(${rgb}, ${isNight ? 0.30 : 0.45})`;
      ctx.lineWidth = 1.1;
      ctx.stroke();

      // Project every body's local daily path through the same camera as the Sun.
      // Hollow markers and fainter arcs indicate positions below the horizon.
      const markers = [];
      for (const body of selected) {
        if (!paths.has(body.name)) {
          paths.set(body.name, {});
        }
        const path = paths.get(body.name);
        const second = Math.floor(+displayDate / 1000);
        if (path.second !== second) {
          path.position = skyPosition(body.name, displayDate, lat, lon);
          path.second = second;
        }
        const { alt, az } = path.position;
        const pt = project(alt, az, cx, cy, R);
        markers.push({ ...body, pt, alt });
        obstacleBoxes.push({ x: pt.x - 4, y: pt.y - 4, w: 8, h: 8, marker: true });

        if (motion === 'marker') continue;
        if (motion === 'trail') {
          const minute = Math.floor(+displayDate / 60000);
          if (path.trailMinute !== minute) {
            const length = TRAIL_MINUTES / TRAIL_STEP_MINUTES;
            path.trail = Array.from({ length }, (_, i) => {
              const sampleMinute = minute - TRAIL_MINUTES + i * TRAIL_STEP_MINUTES;
              return skyPosition(body.name, new Date(sampleMinute * 60000), lat, lon);
            });
            path.trailMinute = minute;
          }

          const points = path.trail.map(sample => project(sample.alt, sample.az, cx, cy, R));
          points.push(pt);
          drawTrail(ctx, points, body.radius, rgb, alt >= 0);
          continue;
        }

        path.samples ??= sampleDay(body.name, displayDate, lat, lon);
        ctx.save();
        ctx.lineWidth = 0.95;
        ctx.setLineDash(body.dash);
        let above;
        let previous;
        for (const sample of path.samples) {
          const p = project(sample.alt, sample.az, cx, cy, R);
          if (above !== (sample.alt >= 0)) {
            if (previous) ctx.stroke();
            above = sample.alt >= 0;
            ctx.strokeStyle = `rgba(${rgb}, ${above ? 0.45 : 0.17})`;
            ctx.beginPath();
            ctx.moveTo(previous?.x ?? p.x, previous?.y ?? p.y);
          }
          ctx.lineTo(p.x, p.y);
          previous = p;
        }
        ctx.stroke();
        ctx.restore();
      }
      const description = markers.map(({ label, alt }) => label + ' ' + Math.round(alt) + '°');
      canvas.setAttribute('aria-label', ['Diagrama de trayectoria solar', ...description].join(', '));

      // 2. Cardinal Axes (N-S and E-O)
      const pN = project(0, 0, cx, cy, R);
      const pS = project(0, 180, cx, cy, R);
      const pE = project(0, 90, cx, cy, R);
      const pO = project(0, 270, cx, cy, R);

      ctx.strokeStyle = `rgba(${rgb}, ${isNight ? 0.16 : 0.22})`;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(pN.x, pN.y);
      ctx.lineTo(pS.x, pS.y);
      ctx.moveTo(pE.x, pE.y);
      ctx.lineTo(pO.x, pO.y);
      ctx.stroke();

      // Cardinal Labels (N, S, E, O) + register their boxes as collision obstacles
      const cardFontSize = Math.max(9, Math.round(R * 0.125));
      ctx.font = `600 ${cardFontSize}px ${fontFamily}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = `rgba(${rgb}, ${isNight ? 0.46 : 0.66})`;

      const cardinals = [
        { lbl: 'N', az: 0 },
        { lbl: 'E', az: 90 },
        { lbl: 'S', az: 180 },
        { lbl: 'O', az: 270 }
      ];
      if (northArrow) {
        // The point of the arrow is the north end of the projected axis.
        const direction = Math.atan2(pN.y - cy, pN.x - cx);
        const dx = Math.cos(direction);
        const dy = Math.sin(direction);
        const baseX = pN.x - dx * 9;
        const baseY = pN.y - dy * 9;
        ctx.beginPath();
        ctx.moveTo(pN.x, pN.y);
        ctx.lineTo(baseX - dy * 4, baseY + dx * 4);
        ctx.lineTo(baseX + dy * 4, baseY - dx * 4);
        ctx.closePath();
        ctx.fill();
        obstacleBoxes.push({ x: pN.x - 10, y: pN.y - 10, w: 20, h: 20 });
      } else {
        for (const c of cardinals) {
          const pt = project(0, c.az, cx, cy, R * 1.15);
          ctx.fillText(c.lbl, pt.x, pt.y);
          obstacleBoxes.push({
            x: pt.x - cardFontSize * 0.65,
            y: pt.y - cardFontSize * 0.65,
            w: cardFontSize * 1.3,
            h: cardFontSize * 1.3
          });
        }
      }

      // 3. Sunrise & Sunset Horizon Points + Radial Lines
      let pRise = null;
      let pSet = null;
      if (summary.polarState === 'normal') {
        pRise = project(0, summary.sunriseAz, cx, cy, R);
        pSet = project(0, summary.sunsetAz, cx, cy, R);

        ctx.strokeStyle = `rgba(${rgb}, ${isNight ? 0.22 : 0.36})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(pRise.x, pRise.y);
        ctx.moveTo(cx, cy);
        ctx.lineTo(pSet.x, pSet.y);
        ctx.stroke();

        segments.push({ ax: cx, ay: cy, bx: pRise.x, by: pRise.y });
        segments.push({ ax: cx, ay: cy, bx: pSet.x, by: pSet.y });

        ctx.fillStyle = `rgba(${rgb}, ${isNight ? 0.55 : 0.85})`;
        ctx.beginPath();
        ctx.arc(pRise.x, pRise.y, 2.5, 0, Math.PI * 2);
        ctx.arc(pSet.x, pSet.y, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // 4. Nocturnal Trajectory Arc (below horizon, faint fine dots)
      ctx.save();
      ctx.strokeStyle = `rgba(${rgb}, ${isNight ? 0.24 : 0.14})`;
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 4]);
      let inNightSeg = false;
      ctx.beginPath();
      for (let i = 0; i < summary.samples.length; i++) {
        const s = summary.samples[i];
        if (!s.isDay) {
          const p = project(s.alt, s.az, cx, cy, R);
          if (!inNightSeg) {
            ctx.moveTo(p.x, p.y);
            inNightSeg = true;
          } else {
            ctx.lineTo(p.x, p.y);
          }
          if (i % 3 === 0) curvePoints.push(p);
        } else {
          inNightSeg = false;
        }
      }
      ctx.stroke();
      ctx.restore();

      // 5. Daytime Solar Trajectory Arc (dashed curve above horizon)
      ctx.save();
      ctx.strokeStyle = `rgba(${rgb}, ${isNight ? 0.34 : 0.74})`;
      ctx.lineWidth = 1.45;
      ctx.setLineDash([5, 4]);
      let inDaySeg = false;
      ctx.beginPath();
      for (let i = 0; i < summary.samples.length; i++) {
        const s = summary.samples[i];
        if (s.isDay) {
          const p = project(s.alt, s.az, cx, cy, R);
          if (!inDaySeg) {
            ctx.moveTo(p.x, p.y);
            inDaySeg = true;
          } else {
            ctx.lineTo(p.x, p.y);
          }
          if (i % 2 === 0) curvePoints.push(p);
        } else {
          inDaySeg = false;
        }
      }
      ctx.stroke();
      ctx.restore();

      for (const { name, pt, radius, alt } of markers) {
        ctx.save();
        ctx.strokeStyle = accent;
        ctx.fillStyle = alt < 0 ? '#000' : textPrimary;
        ctx.globalAlpha = alt < 0 ? 0.72 : 1;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, radius, 0, 2 * Math.PI);
        ctx.fill();
        ctx.stroke();
        if (name === 'Saturn') {
          ctx.beginPath();
          ctx.ellipse(pt.x, pt.y, 5, 1.2, -0.42, 0, 2 * Math.PI);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 6. Center Observer Reticle
      ctx.strokeStyle = `rgba(${rgb}, ${isNight ? 0.48 : 0.78})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 3.5);
      ctx.lineTo(cx + 4.5, cy);
      ctx.lineTo(cx, cy + 3.5);
      ctx.lineTo(cx - 4.5, cy);
      ctx.closePath();
      ctx.stroke();

      // 7. Live Sun Marker + Fine Vector from Center Observer
      const pSun = project(pos.alt, pos.az, cx, cy, R);
      const pFoot = project(0, pos.az, cx, cy, R * Math.cos(pos.alt * DEG));
      const sunR = pos.isDay ? (isNight ? 4.2 : 5.2) : 4.2;

      if (showSunLine) {
        segments.push({ ax: cx, ay: cy, bx: pSun.x, by: pSun.y });
        ctx.save();
        ctx.strokeStyle = `rgba(${rgb}, ${pos.isDay
          ? (isNight ? 0.55 : 0.88)
          : (isNight ? 0.28 : 0.35)})`;
        ctx.lineWidth = pos.isDay ? 1.3 : 1;
        if (!pos.isDay) ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(pSun.x, pSun.y);
        ctx.stroke();
        ctx.restore();
      }

      if (pos.isDay) {
        ctx.save();
        ctx.strokeStyle = `rgba(${rgb}, ${isNight ? 0.14 : 0.22})`;
        ctx.lineWidth = 0.8;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(pSun.x, pSun.y);
        ctx.lineTo(pFoot.x, pFoot.y);
        ctx.stroke();
        ctx.restore();

        if (!isNight) {
          const grad = ctx.createRadialGradient(pSun.x, pSun.y, 1, pSun.x, pSun.y, 14);
          grad.addColorStop(0, `rgba(${rgb}, 0.52)`);
          grad.addColorStop(1, `rgba(${rgb}, 0)`);
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(pSun.x, pSun.y, 14, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.fillStyle = isNight ? accent : textPrimary;
        ctx.beginPath();
        ctx.arc(pSun.x, pSun.y, sunR, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.2;
        ctx.stroke();
      } else {
        ctx.fillStyle = '#000000';
        ctx.beginPath();
        ctx.arc(pSun.x, pSun.y, sunR, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = `rgba(${rgb}, ${isNight ? 0.65 : 0.78})`;
        ctx.lineWidth = 1.3;
        ctx.stroke();
      }

      // 8. Anchored Labels with Collision Avoidance:
      //    - Sunrise time near pRise
      //    - Sunset time near pSet
      //    - Elevation angle near pSun
      const bounds = { minX: 4, maxX: width - 4, minY: 4, maxY: height - 4 };
      const sunCircle = { x: pSun.x, y: pSun.y, r: sunR + 3 };

      const timeFontSize = Math.max(9.5, Math.min(11.5, Math.round(R * 0.14)));
      const remFontSize = Math.max(9, Math.min(11, Math.round(R * 0.13)));
      const elevFontSize = Math.max(10.5, Math.min(13.5, Math.round(R * 0.165)));

      // Helper to measure & render a single- or multi-line collision-free label
      const drawPlacedLines = (lines, anchor, preferredAngle, bodyLabel = false, initialRadius = null) => {
        let maxW = 0;
        let totalH = 0;
        const lineGap = 2;

        const measured = lines.map((ln) => {
          ctx.font = `${ln.weight || 600} ${ln.size}px ${fontFamily}`;
          const w = Math.ceil(ctx.measureText(ln.text).width);
          const h = Math.ceil(ln.size * 1.18);
          maxW = Math.max(maxW, w);
          totalH += h;
          return { ...ln, w, h };
        });
        totalH += lineGap * Math.max(0, measured.length - 1);

        const textW = maxW + 4;
        const textH = totalH + 2;

        const box = placeLabelNearAnchor({
          anchor,
          textW,
          textH,
          preferredAngle,
          bounds,
          obstacleBoxes,
          curvePoints: initialRadius === null ? curvePoints : [],
          segments: initialRadius === null ? segments : [],
          sunCircle,
          horizonEllipse: bodyLabel ? null : horizonEllipse,
          bodyLabel,
          initialRadius
        });

        if (!box) return;
        obstacleBoxes.push(box);
        if (bodyLabel && initialRadius === null) {
          ctx.strokeStyle = `rgba(${rgb}, 0.58)`;
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          ctx.moveTo(anchor.x, anchor.y);
          ctx.lineTo(box.cx, box.cy);
          ctx.stroke();
        }

        ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
        ctx.fillRect(box.x - 1, box.y - 1, box.w + 2, box.h + 2);

        let curY = box.y + 1;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const ln of measured) {
          ctx.font = `${ln.weight || 600} ${ln.size}px ${fontFamily}`;
          ctx.fillStyle = ln.color;
          ctx.fillText(ln.text, box.cx, curY + ln.h * 0.5);
          curY += ln.h + lineGap;
        }
      };

      const drawCornerLines = (lines, align) => {
        let maxW = 0;
        let totalH = 0;
        const lineGap = 2;

        const measured = lines.map((ln) => {
          ctx.font = `${ln.weight || 600} ${ln.size}px ${fontFamily}`;
          const w = Math.ceil(ctx.measureText(ln.text).width);
          const h = Math.ceil(ln.size * 1.18);
          maxW = Math.max(maxW, w);
          totalH += h;
          return { ...ln, w, h };
        });
        totalH += lineGap * Math.max(0, measured.length - 1);

        const textW = maxW + 4;
        const textH = totalH + 2;
        const x = align === 'left' ? bounds.minX : bounds.maxX - textW;
        const y = bounds.minY;

        obstacleBoxes.push({
          x,
          y,
          w: textW,
          h: textH,
          cx: x + textW * 0.5,
          cy: y + textH * 0.5
        });

        ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
        ctx.fillRect(x - 1, y - 1, textW + 2, textH + 2);

        let curY = y + 1;
        const textX = align === 'left' ? x + 2 : x + textW - 2;
        ctx.textAlign = align;
        ctx.textBaseline = 'middle';
        for (const ln of measured) {
          ctx.font = `${ln.weight || 600} ${ln.size}px ${fontFamily}`;
          ctx.fillStyle = ln.color;
          ctx.fillText(ln.text, textX, curY + ln.h * 0.5);
          curY += ln.h + lineGap;
        }
      };

      // Place Sunrise time near pRise (or top-left corner), with remaining time until sunrise (HH:MM) while sun is down
      if (solarTimesMode !== 'off' && pRise && summary.sunrise) {
        const isAfterSunset =
          (!pos.isDay && summary.solarNoon && displayDate >= summary.solarNoon) ||
          (summary.sunset && displayDate >= summary.sunset);
        const isBeforeSunrise = !pos.isDay && displayDate < summary.sunrise;
        const nextSunrise = isAfterSunset
          ? cachedNextSunrise
          : (isBeforeSunrise ? summary.sunrise : null);
        const riseLabelDate = (isAfterSunset && cachedNextSunrise) ? cachedNextSunrise : summary.sunrise;
        const riseText = formatTime12h(riseLabelDate);
        const riseAngle = Math.atan2(pRise.y - cy, pRise.x - cx);
        const riseRemLine = (nextSunrise && displayDate < nextSunrise)
          ? {
            text: formatCountdownHHMM(nextSunrise, displayDate),
            size: remFontSize,
            color: accent,
            weight: 600
          }
          : null;
        const riseTimeLine = {
          text: riseText,
          size: timeFontSize,
          color: isNight ? `rgba(${rgb}, 0.72)` : textPrimary,
          weight: 500
        };

        if (solarTimesMode === 'top') {
          drawCornerLines(riseRemLine ? [riseTimeLine, riseRemLine] : [riseTimeLine], 'left');
        } else {
          drawPlacedLines(riseRemLine ? [riseRemLine, riseTimeLine] : [riseTimeLine], pRise, riseAngle);
        }
      }

      // Place Sunset time near pSet (or top-right corner), with remaining daylight (HH:MM) while sun is up
      if (solarTimesMode !== 'off' && pSet && summary.sunset) {
        const setText = formatTime12h(summary.sunset);
        const setAngle = Math.atan2(pSet.y - cy, pSet.x - cx);
        const setRemLine = (pos.isDay && displayDate < summary.sunset)
          ? {
            text: formatCountdownHHMM(summary.sunset, displayDate),
            size: remFontSize,
            color: accent,
            weight: 600
          }
          : null;
        const setTimeLine = {
          text: setText,
          size: timeFontSize,
          color: isNight ? `rgba(${rgb}, 0.72)` : textPrimary,
          weight: 500
        };

        if (solarTimesMode === 'top') {
          drawCornerLines(setRemLine ? [setTimeLine, setRemLine] : [setTimeLine], 'right');
        } else {
          drawPlacedLines(setRemLine ? [setRemLine, setTimeLine] : [setTimeLine], pSet, setAngle);
        }
      }

      // Place Sun Elevation right beside the live sun marker (radially outward from center)
      const altRounded = Math.round(pos.alt);
      const elevText = `${altRounded}°`;
      const sunAngle = Math.atan2(pSun.y - cy, pSun.x - cx);
      drawPlacedLines(
        [
          {
            text: elevText,
            size: elevFontSize,
            color: accent,
            weight: 700
          }
        ],
        pSun,
        sunAngle
      );

      // Solar labels take priority. Shrink to three letters on crowded charts.
      obstacleBoxes.push({ x: cx - 4, y: cy - 4, w: 8, h: 8 });
      for (const { label, pt, alt, radius } of markers) {
        const compact = markers.length > 2 || R < 70;
        const text = label.slice(0, initials ? 1 : compact ? 3 : label.length).toUpperCase();
        drawPlacedLines([{
          text,
          weight: 500,
          size: Math.max(9, Math.min(12, R * 0.11)),
          color: alt >= 0 ? textPrimary : `rgba(${rgb}, 0.72)`
        }], pt, Math.atan2(pt.y - cy, pt.x - cx), true, initials ? radius : null);
      }

      ctx.restore();
    },

    unmount() {
      view.dispose();
      if (resizeObserver) resizeObserver.disconnect();
      if (rootEl && rootEl.parentElement) rootEl.parentElement.removeChild(rootEl);
      rootEl = null;
      canvas = null;
      ctx = null;
      cachedKey = '';
      cachedSummary = null;
      cachedNextSunrise = null;
    }
  };
}
