// お試し用の架空のロボット。Home Assistant と同じ形の hass を作り、カードに渡す
export function makeDemo(card, opt = {}) {
  const P = card.c?.prefix || 'himori_1', S = {}, calls = [];
  const put = (id, state, attributes = {}) => { S[id] = { entity_id: id, state: String(state), attributes: { ...S[id]?.attributes, ...attributes } }; };
  const r = { x: 0, y: -1.1, th: Math.PI / 2, v: 0, w: 0, until: 0, bat: 82, seq: 0, on: true }, cv = document.createElement('canvas'); cv.width = 640; cv.height = 480;
  const STEP = { 小: [.05, 15], 中: [.1, 30], 大: [.2, 60] }, g = cv.getContext('2d');
  put(`select.${P}_tele_step`, '小'); put(`light.${P}_akari`, 'on', { effect: 'ろうそく', rgb_color: [255, 180, 107], brightness: 153 });
  for (const k of ['stop', 'tele_fwd', 'tele_back', 'tele_left', 'tele_right']) put(`button.${P}_${k}`, 'unknown');
  const W = 2, H = 2.2, near = () => { const c = Math.cos(r.th), s = Math.sin(r.th); return Math.min(c > 0 ? (W - r.x) / c : c < 0 ? (-W - r.x) / c : 9, s > 0 ? (W - r.y) / s : s < 0 ? (-W - r.y) / s : 9); };
  function draw() {                                          // 4 m 四方の座敷を、ロボットの目の高さから描く
    const L = S[`light.${P}_akari`], lit = L.state === 'on', C = lit ? L.attributes.rgb_color.map(v => 0.45 + 0.55 * v / 255) : [.55, .55, .62], sh = (a, b, c) => `rgb(${[a, b, c].map((v, i) => v * C[i] | 0)})`;
    const f = 430, cam = (x, y, z) => { const dx = x - r.x, dy = y - r.y; return [dx * Math.cos(r.th) + dy * Math.sin(r.th), dx * Math.sin(r.th) - dy * Math.cos(r.th), z - .28]; };
    const poly = (pts, col, line) => {
      const c = pts.map(p => cam(...p)), o = [], n = .06;
      c.forEach((a, i) => { const b = c[(i + 1) % c.length]; if (a[0] >= n) o.push(a); if ((a[0] >= n) !== (b[0] >= n)) { const t = (n - a[0]) / (b[0] - a[0]); o.push(a.map((v, j) => v + (b[j] - v) * t)); } });
      if (o.length < 3) return; g.beginPath(); o.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](320 + f * p[1] / p[0], 235 - f * p[2] / p[0])); g.closePath(); if (col) { g.fillStyle = col; g.fill(); } if (line) { g.strokeStyle = line; g.lineWidth = 2; g.stroke(); }
    };
    g.fillStyle = sh(92, 74, 56); g.fillRect(0, 0, 640, 480);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) poly([[-W + i, -W + 2 * j, 0], [-W + i + 1, -W + 2 * j, 0], [-W + i + 1, -W + 2 * j + 2, 0], [-W + i, -W + 2 * j + 2, 0]], (i + j) % 2 ? sh(168, 166, 112) : sh(158, 157, 104), sh(60, 58, 40));
    for (const [a, b] of [[[-W, W], [W, W]], [[W, W], [W, -W]], [[W, -W], [-W, -W]], [[-W, -W], [-W, W]]]) {
      const q = (t, z) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, z], tok = a[1] === W && b[1] === W;
      for (let i = 0; i < 4; i++) {
        const t = i / 4, wall = tok && (i === 1 || i === 2); poly([q(t, 0), q(t + .25, 0), q(t + .25, H), q(t, H)], wall ? sh(150, 128, 92) : sh(238, 230, 212), sh(74, 52, 36));
        if (!wall) { poly([q(t, 0), q(t + .25, 0), q(t + .25, .4), q(t, .4)], sh(120, 88, 58), sh(74, 52, 36)); for (let k = 1; k < 4; k++) poly([q(t + k / 16, .4), q(t + k / 16 + .002, .4), q(t + k / 16 + .002, H), q(t + k / 16, H)], sh(74, 52, 36)); for (let k = 1; k < 5; k++) poly([q(t, .4 + k * .36), q(t + .25, .4 + k * .36), q(t + .25, .415 + k * .36), q(t, .415 + k * .36)], sh(74, 52, 36)); }
      }
      if (tok) poly([q(.44, .55), q(.56, .55), q(.56, 1.75), q(.44, 1.75)], sh(246, 240, 224), sh(110, 60, 40)), poly([q(.485, .9), q(.515, .9), q(.515, 1.4), q(.485, 1.4)], sh(60, 48, 40));
    }
    return cv.toDataURL('image/jpeg', .7);
  }
  function push() {
    if (r.on) put(`sensor.${P}_rx`, ++r.seq);
    for (const [k, v] of [['battery_pct', r.bat], ['speed', r.v], ['heading', (r.th * 180 / Math.PI) % 360], ['nearest', near()], ['cpu_temp', 51 + Math.sin(r.seq / 9) * 2]]) put(`sensor.${P}_${k}`, r.on ? v : 'unavailable');
    if (!r.on) put(`sensor.${P}_rx`, 'unavailable');
    put(`camera.${P}_camera`, r.on ? 'idle' : 'unavailable', { entity_picture: draw() }); give();
  }
  const give = () => { card.hass = { states: { ...S }, themes: { darkMode: matchMedia('(prefers-color-scheme:dark)').matches }, callService }; };
  async function callService(d, s, data) {
    calls.push([d, s, data.entity_id.split(P + '_')[1], data, performance.now()]); const k = data.entity_id.split(P + '_')[1], now = performance.now();
    if (opt.fail) throw new Error('つながりません');
    if (d === 'select') put(data.entity_id, data.option);
    if (d === 'light') { const { entity_id, brightness_pct, ...a } = data; if (brightness_pct) a.brightness = brightness_pct * 2.55; put(entity_id, s === 'turn_on' ? 'on' : 'off', a); }
    if (k === 'stop') r.v = r.w = 0;
    const [m, deg] = STEP[S[`select.${P}_tele_step`].state];
    if (k === 'tele_fwd' || k === 'tele_back') { r.w = 0; r.v = k === 'tele_fwd' ? .1 : -.1; r.until = now + m / .1 * 1000; }
    if (k === 'tele_left' || k === 'tele_right') { r.v = 0; r.w = k === 'tele_left' ? .8 : -.8; r.until = now + deg / 45.84 * 1000; }
    give();
  }
  let last = performance.now();
  setInterval(() => {
    const now = performance.now(), dt = Math.min(.2, (now - last) / 1000); last = now; if (now > r.until) r.v = r.w = 0; r.th += r.w * dt;
    const c = x => Math.max(-W + .35, Math.min(W - .35, x)); r.x = c(r.x + r.v * dt * Math.cos(r.th)); r.y = c(r.y + r.v * dt * Math.sin(r.th));
  }, 50);
  setInterval(push, 400); push();
  return { r, S, calls, push };
}
