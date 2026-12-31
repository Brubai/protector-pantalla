const A = window.Astronomy;
const DEG = Math.PI / 180;
const names = {Moon:'Luna', Venus:'Venus', Mars:'Marte', Jupiter:'Júpiter', Saturn:'Saturno'};
const planets = [
  // name, mean distance in AU, period in days, diagram radius, marker size
  ['Venus', .723, 224.7, .23, 2.3],
  ['Earth', 1, 365.26, .37, 3],
  ['Mars', 1.524, 687, .53, 2.2],
  ['Jupiter', 5.203, 4332.6, .73, 3.8],
  ['Saturn', 9.537, 10759, .93, 3.1]
];

export function skyPosition(name, date, lat, lon) {
  const observer = new A.Observer(lat, lon, 0);
  const eq = A.Equator(name, date, observer, true, true);
  const p = A.Horizon(date, observer, eq.ra, eq.dec, 'normal');
  return {alt:p.altitude, az:p.azimuth};
}

// Tilt ecliptic coordinates about the horizontal axis. Compress the distance
// between orbits, retaining inclination and eccentricity within each orbit.
function heliocentric([name, au, , radius], date) {
  const {vec} = A.Ecliptic(A.HelioVector(name, date));
  const k = radius / au;
  return [vec.x*k, vec.y*k, vec.z*k];
}

function buildOrbits(date) {
  return planets.map(body => Array.from({length: 81}, (_,i) =>
    heliocentric(body, new Date(+date + body[2]*86400000*(i/80-.5)))));
}

function localPoint(p) {
  const a = p.alt*DEG, b = p.az*DEG;
  return [-Math.cos(a)*Math.sin(b), -Math.cos(a)*Math.cos(b), Math.sin(a)];
}

export function setupSky(state, save) {
  const canvas = document.getElementById('orrery');
  const panel = canvas.parentElement;
  const ctx = canvas.getContext('2d');
  const choices = document.querySelectorAll('#system-mode button');
  const inputs = document.getElementById('sky-bodies');
  state.skyBodies ??= [];
  state.systemMode ??= 'off';
  const displayOptions = [
    ['sky-north-arrow', 'skyNorthArrow', false],
    ['sky-initials', 'skyInitials', false],
    ['sky-sun-line', 'skySunLine', true],
    ['system-icon-large', 'systemIconLarge', true]
  ];
  for (const [id, setting, initial] of displayOptions) {
    const input = document.getElementById(id);
    state[setting] ??= initial;
    input.checked = state[setting];
    input.onchange = () => {
      state[setting] = input.checked;
      canvas.classList.toggle('orrery-large', state.systemIconLarge);
      save();
    };
  }
  canvas.classList.toggle('orrery-large', state.systemIconLarge);
  const iconOption = document.getElementById('system-icon-option');
  const motionChoices = [...document.querySelectorAll('#sky-motion button')];
  if (!motionChoices.some(button => button.dataset.motion === state.skyMotion)) {
    state.skyMotion = 'path';
  }
  function syncMotionChoices() {
    for (const button of motionChoices) {
      const active = button.dataset.motion === state.skyMotion;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
  }
  for (const button of motionChoices) {
    button.onclick = () => {
      state.skyMotion = button.dataset.motion;
      syncMotionChoices();
  if (state.skySolarTimes === false) state.skySolarTimes = 'off';
  else if (state.skySolarTimes === true || state.skySolarTimes == null) state.skySolarTimes = 'diagram';
  const solarTimesChoices = [...document.querySelectorAll('#sky-solar-times button')];
  if (!solarTimesChoices.some(button => button.dataset.solarTimes === state.skySolarTimes)) {
    state.skySolarTimes = 'diagram';
  }
  function syncSolarTimesChoices() {
    for (const button of solarTimesChoices) {
      const active = button.dataset.solarTimes === state.skySolarTimes;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
  }
  for (const button of solarTimesChoices) {
    button.onclick = () => {
      state.skySolarTimes = button.dataset.solarTimes;
      syncSolarTimesChoices();
      save();
    };
  }
  syncSolarTimesChoices();
      save();
    };
  }
  syncMotionChoices();
  if (state.skySolarTimes === false) state.skySolarTimes = 'off';
  else if (state.skySolarTimes === true || state.skySolarTimes == null) state.skySolarTimes = 'diagram';
  const solarTimesChoices = [...document.querySelectorAll('#sky-solar-times button')];
  if (!solarTimesChoices.some(button => button.dataset.solarTimes === state.skySolarTimes)) {
    state.skySolarTimes = 'diagram';
  }
  function syncSolarTimesChoices() {
    for (const button of solarTimesChoices) {
      const active = button.dataset.solarTimes === state.skySolarTimes;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
  }
  for (const button of solarTimesChoices) {
    button.onclick = () => {
      state.skySolarTimes = button.dataset.solarTimes;
      syncSolarTimesChoices();
      save();
    };
  }
  syncSolarTimesChoices();
  for (const [key,label] of Object.entries(names)) {
    const item = document.createElement('label');
    item.className = 'toggle-item';
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = state.skyBodies.includes(key);
    check.onchange = () => {
      state.skyBodies = state.skyBodies.filter(v => v !== key);
      if (check.checked) state.skyBodies.push(key);
      save();
    };
    item.append(check, label);
    inputs.append(item);
  }
  let lastKey, orbitDay, orbits, localKey, tracks;
  function mode(value) {
    state.systemMode = value;
    canvas.hidden = value === 'off';
    canvas.classList.toggle('orrery-corner', value === 'icon');
    iconOption.hidden = value !== 'icon';
    lastKey = '';
    for (const btn of choices) {
      const active = btn.dataset.mode === value;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
  }
  choices.forEach(btn => btn.onclick = () => { mode(btn.dataset.mode); save(); });
  mode(state.systemMode);

  return date => {
    if (canvas.hidden) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const {lat,lon} = state.location;
    const earth = state.systemMode === 'earth';
    const icon = state.systemMode === 'icon';
    const dpr = Math.min(3, devicePixelRatio || 1);
    const key = [Math.floor(+date/10000),w,h,dpr,lat,lon,earth,document.body.dataset.mode,document.body.dataset.accent].join('/');
    if (lastKey === key || w < 10 || h < 10) return;
    lastKey = key;
    canvas.width = Math.round(w*dpr);
    canvas.height = Math.round(h*dpr);
    ctx.scale(dpr,dpr);
    const css = getComputedStyle(document.body);
    const accent = css.getPropertyValue('--accent');
    ctx.fillStyle = ctx.strokeStyle = accent;
    const iconScale = state.systemIconLarge ? 3 : 1;
    ctx.lineWidth = icon ? (state.systemIconLarge ? 1.05 : .7) : .85;
    const cx = w/2, cy = h*(earth ? .78 : .5);
    const radius = icon ? Math.min(w, h) * .39 : Math.min(w*.445,h*2);
    const tilt = icon ? Math.PI / 2 : Math.asin(Math.min(.65,h*(earth ? .135 : .36)/radius));
    function project([x,y,z]) {
      return [cx + x*radius, cy - y*radius*Math.sin(tilt) - z*(earth?h*.6:radius)*Math.cos(tilt)];
    }
    function path(points,alpha) {
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      points.forEach((p,i) => {
        const [x,y] = project(p);
        if (i) ctx.lineTo(x,y); else ctx.moveTo(x,y);
      });
      ctx.stroke();
    }
    const markers = [];
    function add(name, point, size, dim=false) {
      const [x,y] = project(point);
      markers.push({name,x,y,size:icon ? size * .48 * iconScale : size,dim});
    }
    const day = new Date(date.getFullYear(),date.getMonth(),date.getDate());
    if (icon) {
      const earthRadius = planets[1][3];
      ctx.globalAlpha = .65;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * earthRadius, 0, 2 * Math.PI);
      ctx.stroke();
      add('Sun', [0, 0, 0], 4.4);
      for (const body of planets) {
        const [name, , , , size] = body;
        const position = heliocentric(body, date);
        if (name === 'Earth') {
          // Place the marker on the simplified circular orbit at its actual longitude.
          const longitude = Math.atan2(position[1], position[0]);
          add(name, [earthRadius * Math.cos(longitude), earthRadius * Math.sin(longitude), 0], 3.4);
        } else {
          add(name, position, size);
        }
      }
    } else if (!earth) {
      if (+day !== orbitDay) {
        orbits = buildOrbits(day);
        orbitDay = +day;
      }
      for (const orbit of orbits) path(orbit,.38);
      add('Sun',[0,0,0],4.4);
      planets.forEach(body => add(body[0],heliocentric(body,date),body[4]));
    } else {
      const id = [+day,lat,lon].join('/');
      if (id !== localKey) {
        localKey = id;
        tracks = new Map();
      }
      path(Array.from({length:81},(_,i)=>[Math.cos(i*Math.PI/40),Math.sin(i*Math.PI/40),0]),.55);
      add('Earth',[0,0,0],3.4);
      for (const [name,,,,size] of [['Sun',0,0,0,4],...planets]) {
        if (name === 'Earth') continue;
        const pos = skyPosition(name,date,lat,lon);
        if (pos.alt < 0 && name !== 'Sun') continue;
        if (!tracks.has(name)) {
          // Split at the horizon so the hidden part never draws a chord across the sky.
          const samples = Array.from({length:97},(_,i)=>skyPosition(name,new Date(+day+i*900000),lat,lon));
          const segments = [[]];
          for (const p of samples) {
            const segment = segments[segments.length-1];
            if (p.alt >= 0) segment.push(localPoint(p));
            else if (segment.length) segments.push([]);
          }
          tracks.set(name,segments);
        }
        ctx.setLineDash(name === 'Sun' ? [4,3] : [1.5,3]);
        for (const segment of tracks.get(name)) path(segment,name === 'Sun' ? .65 : .28);
        ctx.setLineDash([]);
        const point = localPoint(pos);
        if (pos.alt < 0) point[2] *= .2;
        add(name,point,size,pos.alt < 0);
      }
    }
    const labels = {...names,Earth:'Tierra',Sun:'Sol'};
    canvas.setAttribute('aria-label',(earth?'Desde la Tierra':'Sistema solar') + ' · ' +
      markers.map(p=>labels[p.name]+(p.dim?' bajo el horizonte':'')).join(', '));
    const occupied = markers.map(p=>[p.x,p.y,p.size+2]);
    ctx.font = '600 ' + Math.max(8,Math.min(11,h*.13)) + 'px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const {name,x,y,size,dim} of markers) {
      ctx.globalAlpha = dim ? .4 : 1;
      ctx.beginPath();
      ctx.arc(x,y,size,0,2*Math.PI);
      ctx.fillStyle = name === 'Earth' || dim ? '#000' : name === 'Sun' ? css.getPropertyValue('--text-primary') : accent;
      ctx.fill();
      ctx.stroke();
      if (name === 'Saturn') {
        ctx.beginPath();
        ctx.ellipse(x,y,size*1.9,size*.56,-.42,0,2*Math.PI);
        ctx.stroke();
      }
      if (icon || name === 'Sun') continue;
      for (const [dx,dy] of [[0,-10],[0,10],[11,0],[-11,0],[9,-9],[-9,9],[9,9],[-9,-9],[0,-17],[0,17]]) {
        const tx = x+dx, ty = y+dy;
        if (tx<5 || tx>w-5 || ty<6 || ty>h-6 || occupied.some(([a,b,r])=>Math.hypot(a-tx,b-ty)<r+4)) continue;
        occupied.push([tx,ty,6]);
        ctx.fillStyle = '#000';
        ctx.fillRect(tx-4,ty-5,8,10);
        ctx.fillStyle = accent;
        ctx.fillText(labels[name][0],tx,ty);
        break;
      }
    }
  };
}
