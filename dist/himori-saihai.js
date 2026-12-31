// 灯守 采配 (himori-saihai): 提灯ロボット HIMORI を Home Assistant から動かすカード
// SPDX-License-Identifier: Apache-2.0
const VERSION = '0.1.0';
const HOLD_MS = 320;          // これより長く押したら「押している間だけ動く」。離すと止まる
const MAX_HOLD_MS = 10000;    // 押しっぱなしの上限。指を離して押し直す
const STALE_MS = 6000;        // 便りがこの時間とだえたら、動かすボタンを閉じる
// 1 回の指示でロボットが動く時間 (ミリ秒)。ブリッジ側の歩幅と同じ値
const MOVE_MS = { 小: [500, 327], 中: [1000, 654], 大: [2000, 1309] };
const MOVES = [['tele_fwd', '前へ', 'ArrowUp'], ['tele_left', '左に回る', 'ArrowLeft'], ['tele_right', '右に回る', 'ArrowRight'], ['tele_back', '後ろへ', 'ArrowDown']];
const EFFECTS = [['off', '消す'], ['ともす', 'ともす'], ['ろうそく', 'ろうそく'], ['よぶ', 'よぶ']];
const COLORS = [['電球色', [255, 180, 107]], ['朱', [235, 60, 25]], ['藍', [40, 80, 255]], ['若草', [90, 220, 70]], ['藤', [170, 90, 255]]];
const BAD = new Set(['unavailable', 'unknown', undefined, null, '']);

const CSS = `
:host{--ji:#f7f3ea;--kami:#fffdf8;--sumi:#2b2622;--usu:#6f665c;--sen:#d8cfbf;--shu:#b8331b;--kin:#80601a;--oshi:#ece4d4;display:block;container-type:inline-size;color:var(--sumi);
 font-family:"Hiragino Sans","Noto Sans JP","Yu Gothic",Meiryo,sans-serif;font-size:15px;line-height:1.6;-webkit-tap-highlight-color:transparent}
:host([yoru]){--ji:#1b1815;--kami:#24201c;--sumi:#efe7da;--usu:#aca193;--sen:#453d34;--shu:#cf4327;--kin:#d9b365;--oshi:#3a332b}
*{box-sizing:border-box;margin:0}.all{background:var(--ji);border-radius:6px;padding:20px;display:grid;gap:18px 28px;grid-template-columns:minmax(0,1fr)}
h1,h2{font-family:"Hiragino Mincho ProN","Yu Mincho","Noto Serif JP",serif;font-weight:600}h1{font-size:1.65rem;letter-spacing:.12em;line-height:1.3}h2{font-size:1.05rem;letter-spacing:.08em;margin-bottom:10px}
header{display:flex;align-items:flex-end;gap:6px 18px;flex-wrap:wrap;border-bottom:1px solid var(--sumi);padding-bottom:12px}header p{color:var(--usu)}header .bat{margin-left:auto;font-variant-numeric:tabular-nums}
.live:before{content:"";display:inline-block;width:.6em;height:.6em;border-radius:50%;margin-right:.45em;background:var(--usu)}.live.on:before{background:#4c8a4a}.live.wait:before{background:#c58a1d}
.cam{position:relative;background:#14110f;aspect-ratio:4/3;border-radius:4px;overflow:hidden;display:grid;place-items:center;color:#cfc5b7}.cam img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain}.cam p{padding:1em;text-align:center}
.cond{display:grid;grid-template-columns:repeat(4,1fr);margin-top:10px}.cond div{padding:2px 10px;border-left:1px solid var(--sen)}.cond div:first-child{border:0;padding-left:0}.cond dt{font-size:.8rem;color:var(--usu)}.cond dd{font-variant-numeric:tabular-nums;font-weight:600}
button{font:inherit;color:inherit;background:var(--kami);border:1px solid var(--sen);border-radius:4px;min-height:44px;padding:6px 12px;cursor:pointer;touch-action:manipulation;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
button:hover{border-color:var(--usu)}button:active,button.on{background:var(--oshi)}button:focus-visible,input:focus-visible,.pad:focus-visible{outline:3px solid var(--kin);outline-offset:2px}
button:disabled{opacity:.42;cursor:not-allowed}button[aria-pressed=true]{background:var(--sumi);color:var(--ji);border-color:var(--sumi)}
.pad{position:relative;width:min(100%,300px);aspect-ratio:1;margin:0 auto;border-radius:50%;border:1px solid var(--sumi);background:var(--kami);overflow:hidden}
.pad button.mv{position:absolute;inset:0;width:100%;height:100%;border:0;border-radius:0;background:transparent;touch-action:none;padding:0}.pad button.mv.on,.pad button.mv:active{background:var(--oshi)}
.pad .tele_fwd{clip-path:polygon(0 0,100% 0,50% 50%)}.pad .tele_right{clip-path:polygon(100% 0,100% 100%,50% 50%)}.pad .tele_back{clip-path:polygon(0 100%,100% 100%,50% 50%)}.pad .tele_left{clip-path:polygon(0 0,0 100%,50% 50%)}
.pad .mv span{position:absolute;display:grid;justify-items:center;font-size:.86rem;line-height:1.3;transform:translate(-50%,-50%)}.pad svg{width:30px;height:30px;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}
.tele_fwd span{left:50%;top:14.5%}.tele_back span{left:50%;top:85.5%}.tele_left span{left:14.5%;top:50%}.tele_right span{left:85.5%;top:50%}
.pad .mv:focus-visible{outline:0;background:var(--oshi)}
.halt{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:41%;height:41%;border-radius:50%;background:var(--shu)!important;color:#fff;border:0;font:600 1.3rem "Hiragino Mincho ProN","Yu Mincho","Noto Serif JP",serif;letter-spacing:.08em;padding:0;box-shadow:0 0 0 7px var(--kami)}
.halt:active{filter:brightness(.82)}.halt:focus-visible{outline-offset:8px}
.row{display:flex;gap:8px;flex-wrap:wrap}.row>button{flex:1 1 auto}.seg{display:flex;gap:0;margin-top:14px;align-items:center}.seg>span{color:var(--usu);margin-right:12px;font-size:.9rem;white-space:nowrap}.seg button{flex:1;border-radius:0;margin-left:-1px}.seg button:first-of-type{border-radius:4px 0 0 4px}.seg button:last-of-type{border-radius:0 4px 4px 0}
.say{min-height:1.6em;margin-top:10px;font-size:.92rem;color:var(--usu);text-align:center}.say.bad{color:var(--shu);font-weight:600}
.lamp{display:grid;grid-template-columns:92px minmax(0,1fr);gap:18px;align-items:center}.lamp svg{width:92px;height:128px;overflow:visible}.lamp .paper{fill:var(--c,#e9e0d0);transition:fill .5s}.lamp .glow{opacity:var(--g,0);fill:var(--c);filter:blur(13px);transition:opacity .5s}
.lamp .rib{stroke:#0003;fill:none}.lamp .cap{fill:var(--sumi)}@media(prefers-reduced-motion:no-preference){.lamp[data-e="ろうそく"] .glow{animation:yure 2.3s ease-in-out infinite}.lamp[data-e="よぶ"] .glow{animation:yure 1.2s ease-in-out infinite}@keyframes yure{40%{opacity:.25}65%{opacity:.6}}}
.iro{display:flex;gap:8px;margin:12px 0 6px}.iro button{flex:0 1 44px;aspect-ratio:1;min-height:0;min-width:0;padding:0;border-radius:50%;background:var(--v);box-shadow:inset 0 0 0 5px var(--ji)}.iro button[aria-pressed=true]{border:2px solid var(--sumi)}
label.lv{display:flex;align-items:center;gap:12px;font-size:.9rem;color:var(--usu);white-space:nowrap}input[type=range]{flex:1;min-width:0;height:44px;accent-color:var(--kin)}
.heard{margin-top:10px;padding-left:12px;border-left:2px solid var(--kin);min-height:1.6em}.akari,.koe{border-top:1px solid var(--sen);padding-top:16px}
@container (min-width:760px){.all{grid-template-columns:minmax(0,1.25fr) minmax(300px,.95fr);padding:26px 30px}.all>*{grid-column:1}.all>header{grid-column:1/-1}.all>.aruku{grid-column:2;grid-row:2/span 3}.all{grid-template-rows:auto auto auto 1fr}}
@container (max-width:430px){.all{padding:16px 14px}.cond{grid-template-columns:1fr 1fr;row-gap:6px}.cond div:nth-child(3){border:0;padding-left:0}h1{font-size:1.4rem}}
[hidden]{display:none!important}`;

const ARROW = { tele_fwd: 'M15 25V6M7 14l8-8 8 8', tele_back: 'M15 5v19M7 16l8 8 8-8', tele_left: 'M24 23a10 10 0 1 0-18-9M5 6v8h8', tele_right: 'M6 23a10 10 0 1 1 18-9M25 6v8h-8' };
const HTML = `<div class="all">
<header><h1></h1><p class="live" role="status"></p><p class="bat"></p></header>
<div><div class="cam"><p></p><img alt="ロボットのカメラの映像" hidden></div>
<dl class="cond"><div><dt>近い障害物</dt><dd id="nearest"></dd></div><div><dt>速さ</dt><dd id="speed"></dd></div><div><dt>向き</dt><dd id="heading"></dd></div><div><dt>頭脳の温度</dt><dd id="cpu_temp"></dd></div></dl></div>

<section class="aruku"><h2>歩く</h2><div class="pad" role="group" tabindex="0" aria-label="歩く。矢印キーで動き、Escキーで止まる">
${MOVES.map(([k, n]) => `<button class="mv ${k}" data-k="${k}" aria-label="${n}"><span><svg viewBox="0 0 30 30" aria-hidden="true"><path d="${ARROW[k]}"/></svg></span></button>`).join('')}<button class="halt">とまれ</button></div>
<p class="say" role="status"></p><div class="seg" role="group" aria-label="歩幅"><span>歩幅</span>${['小', '中', '大'].map(s => `<button data-s="${s}">${s}</button>`).join('')}</div>
<div class="row" style="margin-top:12px"><button class="otomo" hidden></button></div></section>
<section class="akari"><h2>灯り</h2><div class="lamp"><svg viewBox="0 0 92 128" aria-hidden="true"><ellipse class="glow" cx="46" cy="64" rx="50" ry="56"/><rect class="cap" x="28" y="6" width="36" height="9" rx="1.5"/><path class="paper" d="M28 15C2 30 2 98 28 113H64C90 98 90 30 64 15Z"/><path class="rib" d="M17 28H75M11 41H81M9 54H83M9 67H83M10 80H82M15 93H77M22 105H70"/><rect class="cap" x="28" y="113" width="36" height="9" rx="1.5"/></svg>
<div><div class="row ef">${EFFECTS.map(([k, n]) => `<button data-e="${k}">${n}</button>`).join('')}</div><div class="iro" role="group" aria-label="灯りの色">${COLORS.map(([n, c]) => `<button data-c="${c}" style="--v:rgb(${c})" aria-label="${n}" title="${n}"></button>`).join('')}</div>
<label class="lv">明るさ<input type="range" min="5" max="100" step="5" value="60"></label></div></div><p class="say nolamp" hidden>この機体には、灯りがまだつながっていません</p></section>
<section class="koe" hidden><h2>声</h2><div class="row"></div><p class="heard" hidden aria-live="polite"></p></section></div>`;

class HimoriSaihai extends HTMLElement {
  setConfig(c) {
    if (!c || !/^[a-z0-9_]+$/.test(c.prefix || '')) throw new Error('prefix に機体の番号を書いてください (例: himori_1)');
    this.c = { title: '灯守', name: '', ...c };
    if (!this.$) this.build();
    this.$('h1').textContent = [this.c.title, this.c.name].filter(Boolean).join(' ');
    if (this.h) this.draw();
  }
  static getStubConfig() { return { prefix: 'himori_1' }; }
  getCardSize() { return 14; }
  getGridOptions() { return { columns: 'full', min_columns: 6 }; }

  set hass(h) {
    this.h = h;
    const s = this.st('sensor', 'rx');                       // 便りが新しくなった時刻を、この画面の時計で数える (時計のずれに左右されない)
    if (s && !BAD.has(s.state) && s.state !== this.rx) { if (this.rx !== undefined) this.seen = performance.now(); this.rx = s.state; }
    if (this.$) this.draw();
  }
  id(d, k) { return this.c.entities?.[k] || `${d}.${this.c.prefix}_${k}`; }
  st(d, k) { return this.h?.states[this.id(d, k)]; }
  val(d, k) { const v = this.st(d, k)?.state; return BAD.has(v) ? null : v; }
  alive() { return this.val('sensor', 'rx') !== null && this.seen !== undefined && performance.now() - this.seen < STALE_MS; }

  build() {
    const r = this.attachShadow({ mode: 'open' });
    r.innerHTML = `<style>${CSS}</style>${HTML}`;
    this.$ = q => r.querySelector(q); this.$$ = q => [...r.querySelectorAll(q)];
    for (const b of this.$$('.mv')) {
      b.addEventListener('pointerdown', e => { if (e.button) return; e.preventDefault(); this.$('.pad').focus({ preventScroll: true }); try { b.setPointerCapture(e.pointerId); } catch { /* 模擬の入力 */ } this.go(b.dataset.k); });
      for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(t, () => this.release(b.dataset.k));
      b.addEventListener('click', e => { if (e.detail === 0) { this.go(b.dataset.k); this.release(b.dataset.k); } });       // キーボードや読み上げ機能からの操作
      b.addEventListener('contextmenu', e => e.preventDefault());
    }
    this.$('.pad').addEventListener('keydown', e => {
      const m = MOVES.find(x => x[2] === e.key);
      if (m) { e.preventDefault(); if (!e.repeat) this.go(m[0]); } else if (e.key === 'Escape') this.halt();
    });
    this.$('.pad').addEventListener('keyup', e => { const m = MOVES.find(x => x[2] === e.key); if (m) this.release(m[0]); });
    this.$('.pad').addEventListener('focusout', () => { if (this.now) this.release(this.now.k, true); });
    this.$('.halt').addEventListener('pointerdown', e => { e.preventDefault(); this.halt(); });                             // 離すのを待たずに、触れた瞬間に送る
    this.$('.halt').addEventListener('click', e => { if (e.detail === 0) this.halt(); });
    for (const b of this.$$('[data-s]')) b.onclick = () => this.call('select', 'select_option', this.id('select', 'tele_step'), { option: b.dataset.s });
    this.$('.otomo').onclick = () => this.call('button', 'press', this.id('button', 'follow_toggle'));
    for (const b of this.$$('[data-e]')) b.onclick = () => b.dataset.e === 'off' ? this.light('turn_off') : this.light('turn_on', { effect: b.dataset.e });
    for (const b of this.$$('[data-c]')) b.onclick = () => this.light('turn_on', { rgb_color: b.dataset.c.split(',').map(Number) });
    this.$('input').onchange = e => { this.sliding = false; this.light('turn_on', { brightness_pct: +e.target.value }); };
    this.$('input').oninput = () => { this.sliding = true; };
    const img = this.$('.cam img');
    img.onload = () => { img.hidden = false; this.camT = setTimeout(() => this.shot(), 450); };
    img.onerror = () => { img.hidden = true; this.camT = setTimeout(() => this.shot(), 3000); };
  }
  connectedCallback() {
    this.away = () => { if (this.now) this.release(this.now.k, true); };
    this.vis = () => { if (document.hidden) this.away(); else this.shot(); };
    addEventListener('blur', this.away); addEventListener('pagehide', this.away); document.addEventListener('visibilitychange', this.vis);
    this.tick = setInterval(() => this.h && this.$ && this.draw(), 1000);
    if (this.h && this.$) this.shot();
  }
  disconnectedCallback() {
    this.away(); clearInterval(this.tick); clearTimeout(this.camT); this.camT = null;
    removeEventListener('blur', this.away); removeEventListener('pagehide', this.away); document.removeEventListener('visibilitychange', this.vis);
  }

  async call(d, s, id, data = {}) {
    try { await this.h.callService(d, s, { entity_id: id, ...data }); return true; } catch (e) { this.say(`送れませんでした: ${e?.message || e}`, true); return false; }
  }
  light(s, data) { return this.call('light', s, this.id('light', 'akari'), data); }
  say(t, bad = false) { const p = this.$('.say'); p.textContent = t; p.classList.toggle('bad', bad); }

  go(k) {
    if (this.now) this.release(this.now.k, true);
    if (!this.alive()) return this.say('ロボットとつながっていないので、動かせません', true);
    const step = MOVE_MS[this.val('select', 'tele_step')] || MOVE_MS.小;
    const every = Math.max(200, step[/left|right/.test(k) ? 1 : 0] - 120);      // 前の動きが終わる少し前に、次を送る
    const now = this.now = { k, t: performance.now() };
    const send = () => {
      if (this.now !== now) return;
      if (now.sent && performance.now() - now.t > MAX_HOLD_MS) { this.release(k, true); return this.say('10 秒たったので止めました。続けるなら押し直してください'); }
      if (now.sent && !this.alive()) { this.release(k, true); return this.say('つながりが切れたので止めました', true); }
      now.sent = true; this.call('button', 'press', this.id('button', k)); now.timer = setTimeout(send, every);
    };
    send(); this.say(`${MOVES.find(m => m[0] === k)[1]}`); this.mark();
  }
  release(k, force = false) {
    const n = this.now;
    if (!n || n.k !== k) return;
    clearTimeout(n.timer); this.now = null; this.mark();
    if (force || performance.now() - n.t > HOLD_MS) this.halt('とまりました'); // 短く押したときは、その 1 歩を最後まで歩く
  }
  halt(msg = '「とまれ」を送りました') {
    if (this.now) { clearTimeout(this.now.timer); this.now = null; this.mark(); }
    this.say(msg);
    return this.call('button', 'press', this.id('button', 'stop'));              // つながりの表示に関係なく、いつでも送る
  }
  mark() { for (const b of this.$$('.mv')) b.classList.toggle('on', this.now?.k === b.dataset.k); }

  shot() {
    clearTimeout(this.camT);
    const p = this.st('camera', 'camera'), img = this.$('.cam img');
    if (!this.isConnected || document.hidden) return;
    if (!p || BAD.has(p.state) || !p.attributes.entity_picture) { img.hidden = true; this.camOn = false; return; }
    this.camOn = true;
    const u = p.attributes.entity_picture;
    img.src = u.startsWith('data:') || u.startsWith('blob:') ? u : (this.h.hassUrl?.(u) ?? u) + (u.includes('?') ? '&' : '?') + 't=' + Date.now();
  }
  draw() {
    const live = this.alive(), rx = this.val('sensor', 'rx'), waiting = rx !== null && this.seen === undefined, txt = (q, t) => { const e = this.$(q); if (e.textContent !== t) e.textContent = t; };
    this.toggleAttribute('yoru', this.c.theme === 'yoru' || (this.c.theme !== 'hiru' && !!this.h.themes?.darkMode));
    const L = this.$('.live'); txt('.live', live ? 'つながっています' : waiting ? '便りを待っています' : rx === null ? '留守です(電源が入っていません)' : '便りがとだえています');
    L.classList.toggle('on', live); L.classList.toggle('wait', !live && rx !== null);
    const pct = this.val('sensor', 'battery_pct'); txt('.bat', pct === null ? '電池 —' : `電池 ${Math.round(pct)} %`); this.$('.bat').style.color = pct !== null && pct < 20 ? 'var(--shu)' : '';
    for (const [k, u, d] of [['nearest', ' m', 2], ['speed', ' m/s', 2], ['heading', '°', 0], ['cpu_temp', ' ℃', 0]]) { const v = this.val('sensor', k); txt('#' + k, v === null || isNaN(v) ? '—' : (+v).toFixed(d).replace(/^-(0(\.0+)?)$/, '$1') + u); }
    if (this.now && !live) { this.release(this.now.k, true); this.say('つながりが切れたので止めました', true); }
    for (const b of this.$$('.mv,[data-s],.otomo')) b.disabled = !live;
    const step = this.val('select', 'tele_step'); for (const b of this.$$('[data-s]')) b.setAttribute('aria-pressed', b.dataset.s === step);
    const note = this.val('sensor', 'note'); if (note !== this.note) { this.note = note; if (note && note !== '通常') this.say(note, true); }

    const f = this.st('button', 'follow_toggle'), on = this.val('binary_sensor', 'follow') === 'on', o = this.$('.otomo'); o.hidden = !f; txt('.otomo', on ? 'お供をやめる' : 'お供する'); o.setAttribute('aria-pressed', on);
    const cam = this.st('camera', 'camera'), camOk = cam && !BAD.has(cam.state); txt('.cam p', cam ? 'カメラは休んでいます' : 'カメラがありません'); if (camOk && !this.camOn) this.shot();

    const li = this.st('light', 'akari'), ok = li && !BAD.has(li.state), A = this.$('.lamp'), lit = ok && li.state === 'on', a = li?.attributes || {};
    A.hidden = !li; this.$('.nolamp').hidden = !!li;
    const rgb = a.rgb_color || COLORS[0][1], br = a.brightness ?? 153;
    A.style.setProperty('--c', lit ? `rgb(${rgb})` : 'var(--oshi)'); A.style.setProperty('--g', lit ? .25 + .45 * br / 255 : 0); A.dataset.e = lit ? a.effect || '' : '';
    for (const b of this.$$('[data-e]')) { b.disabled = !ok; b.setAttribute('aria-pressed', !!ok && (b.dataset.e === 'off' ? !lit : lit && a.effect === b.dataset.e)); }
    for (const b of this.$$('[data-c]')) { b.disabled = !ok; b.setAttribute('aria-pressed', !!lit && b.dataset.c === rgb.join()); }
    const r = this.$('input'); r.disabled = !ok; if (!this.sliding && lit) r.value = Math.round(br / 2.55);

    const vs = Object.values(this.h.states).filter(e => e.entity_id.startsWith(this.id('button', 'voice_'))), hear = this.st('button', 'listen'), sig = vs.map(e => e.entity_id + e.state.replace(/^\d.*/, 'ok')).join() + hear?.state?.replace(/^\d.*/, 'ok');
    this.$('.koe').hidden = !vs.length && !hear;
    if (sig !== this.sig) {
      this.sig = sig;
      this.$('.koe .row').replaceChildren(...[...vs, hear].filter(Boolean).map(e => {
        const b = document.createElement('button'); b.textContent = e === hear ? '聞く' : (e.attributes.friendly_name || e.entity_id).replace(/^.*鳴き声\s*/, '');
        b.disabled = e.state === 'unavailable'; b.onclick = () => this.call('button', 'press', e.entity_id); return b;
      }));
    }
    const hd = this.val('sensor', 'heard'); this.$('.heard').hidden = !hd; if (hd) txt('.heard', hd);
  }
}
if (!customElements.get('himori-saihai')) customElements.define('himori-saihai', HimoriSaihai);
(window.customCards = window.customCards || []).push({ type: 'himori-saihai', name: '灯守 采配', description: '提灯ロボット HIMORI を動かす和風の操作盤', documentationURL: 'https://github.com/ATSU3/himori-saihai' });
console.info(`himori-saihai ${VERSION}`);
