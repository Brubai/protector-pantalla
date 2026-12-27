/**
 * Offline astronomical solar position & daily path calculator (NOAA equations).
 * Accurate to within ~1 minute for sunrise/sunset and <0.2° for altitude/azimuth.
 */

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function normDeg(d) {
  return ((d % 360) + 360) % 360;
}

/**
 * Compute Julian Day from a JS Date (UTC-exact).
 */
export function toJulianDay(date) {
  return date.getTime() / 86400000 + 2440587.5;
}

/**
 * Compute solar declination (deg), equation of time (min), and solar altitude/azimuth (deg)
 * for a given JS Date, latitude (-90..90), and longitude (-180..180).
 * Azimuth convention: 0° = North, 90° = East, 180° = South, 270° = West.
 */
export function getSolarPosition(date, lat, lon) {
  const jd = toJulianDay(date);
  const T = (jd - 2451545.0) / 36525.0;

  const L0 = normDeg(280.46646 + T * (36000.76983 + 0.0003032 * T));
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);

  const Mrad = M * DEG;
  const C =
    Math.sin(Mrad) * (1.914602 - T * (0.004817 + 0.000014 * T)) +
    Math.sin(2 * Mrad) * (0.019993 - 0.000101 * T) +
    Math.sin(3 * Mrad) * 0.000289;

  const trueLong = L0 + C;
  const omega = 125.04 - 1934.136 * T;
  const lambda = trueLong - 0.00569 - 0.00478 * Math.sin(omega * DEG);

  const eps0 =
    23 +
    (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const eps = eps0 + 0.00256 * Math.cos(omega * DEG);

  const declRad = Math.asin(Math.sin(eps * DEG) * Math.sin(lambda * DEG));
  const decl = declRad * RAD;

  const y = Math.tan((eps * DEG) / 2) ** 2;
  const L0rad = L0 * DEG;
  const eqTime =
    4 *
    RAD *
    (y * Math.sin(2 * L0rad) -
      2 * e * Math.sin(Mrad) +
      4 * e * y * Math.sin(Mrad) * Math.cos(2 * L0rad) -
      0.5 * y * y * Math.sin(4 * L0rad) -
      1.25 * e * e * Math.sin(2 * Mrad));

  const utcMin =
    date.getUTCHours() * 60 +
    date.getUTCMinutes() +
    date.getUTCSeconds() / 60 +
    date.getUTCMilliseconds() / 60000;

  const trueSolarTime = (((utcMin + eqTime + 4 * lon) % 1440) + 1440) % 1440;
  const hourAngle = trueSolarTime / 4 - 180; // deg (-180..+180)

  const latRad = lat * DEG;
  const haRad = hourAngle * DEG;

  const sinAlt =
    Math.sin(latRad) * Math.sin(declRad) +
    Math.cos(latRad) * Math.cos(declRad) * Math.cos(haRad);
  const altRad = Math.asin(clamp(sinAlt, -1, 1));
  const alt = altRad * RAD;

  const cosAzDenom = Math.cos(latRad) * Math.cos(altRad);
  let az = 0;
  if (Math.abs(cosAzDenom) > 1e-6) {
    const cosAz = clamp(
      (Math.sin(declRad) - Math.sin(latRad) * Math.sin(altRad)) / cosAzDenom,
      -1,
      1
    );
    const azBase = Math.acos(cosAz) * RAD;
    az = hourAngle > 0 ? normDeg(360 - azBase) : normDeg(azBase);
  }

  return {
    alt,
    az,
    decl,
    eqTime,
    hourAngle,
    isDay: alt >= -0.833
  };
}

/**
 * Compute sunrise, solar noon, sunset (as Date objects on the same local calendar day),
 * sunrise/sunset azimuths, and daylight duration in minutes.
 */
export function getDailySolarSummary(baseDate, lat, lon) {
  // Reference local noon on the same calendar day
  const localNoon = new Date(
    baseDate.getFullYear(),
    baseDate.getMonth(),
    baseDate.getDate(),
    12,
    0,
    0,
    0
  );
  const midPos = getSolarPosition(localNoon, lat, lon);
  const tzOffsetMin = -localNoon.getTimezoneOffset(); // e.g., -180 for UTC-3

  // Solar noon in local minutes from local midnight
  const solarNoonMin = 720 - 4 * lon - midPos.eqTime + tzOffsetMin;

  const latRad = lat * DEG;
  const declRad = midPos.decl * DEG;
  const cosH0 =
    (Math.cos(90.833 * DEG) - Math.sin(latRad) * Math.sin(declRad)) /
    (Math.cos(latRad) * Math.cos(declRad));

  const dayStart = new Date(
    baseDate.getFullYear(),
    baseDate.getMonth(),
    baseDate.getDate(),
    0,
    0,
    0,
    0
  );

  const noonDate = new Date(dayStart.getTime() + solarNoonMin * 60000);
  const noonPos = getSolarPosition(noonDate, lat, lon);

  let sunrise = null;
  let sunset = null;
  let sunriseAz = 90;
  let sunsetAz = 270;
  let daylightMinutes = 0;
  let polarState = 'normal';

  if (cosH0 <= -1) {
    polarState = 'polar_day';
    daylightMinutes = 1440;
  } else if (cosH0 >= 1) {
    polarState = 'polar_night';
    daylightMinutes = 0;
  } else {
    const H0 = Math.acos(cosH0) * RAD; // degrees
    const halfDayMin = H0 * 4;
    const sunriseMin = solarNoonMin - halfDayMin;
    const sunsetMin = solarNoonMin + halfDayMin;

    sunrise = new Date(dayStart.getTime() + sunriseMin * 60000);
    sunset = new Date(dayStart.getTime() + sunsetMin * 60000);
    daylightMinutes = halfDayMin * 2;

    sunriseAz = getSolarPosition(sunrise, lat, lon).az;
    sunsetAz = getSolarPosition(sunset, lat, lon).az;
  }

  // Sample the full 24h trajectory (every 10 minutes = 145 points)
  const samples = [];
  for (let m = 0; m <= 1440; m += 10) {
    const t = new Date(dayStart.getTime() + m * 60000);
    const p = getSolarPosition(t, lat, lon);
    samples.push({
      minutes: m,
      alt: p.alt,
      az: p.az,
      isDay: p.alt >= -0.833
    });
  }

  return {
    sunrise,
    sunset,
    solarNoon: noonDate,
    noonAlt: noonPos.alt,
    noonAz: noonPos.az,
    sunriseAz,
    sunsetAz,
    daylightMinutes,
    polarState,
    samples
  };
}

/**
 * Format a Date to 12h AM/PM (e.g. "06:13 AM").
 */
export function formatTime12h(date) {
  if (!date || Number.isNaN(date.getTime())) return '--:--';
  const h24 = date.getHours();
  const m = date.getMinutes();
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 || 12;
  return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${suffix}`;
}
