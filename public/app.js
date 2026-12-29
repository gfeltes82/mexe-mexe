import { arrange, problem, tidy, bySuit, byRank, isJoker, rankOf, suitOf } from './rules.js';

const $ = (q) => document.querySelector(q);
const app = $('#app');
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* modo privado */ } },
};
let token = store.get('mm-token');
if (!token) {
  token = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  store.set('mm-token', token);
}

let solo = false; // criou a sala para jogar contra o computador
let code = (new URLSearchParams(location.search).get('sala') || '').toUpperCase();
let ws = null;
let st = null; // último estado recebido
let table = []; // mesa como eu estou vendo (e mexendo, se for minha vez)
let undo = [];
let sel = new Set();
let sort = store.get('mm-sort') || 'suit'; // suit | rank | own (a ordem que a pessoa montou)
let ready = []; // jogos separados na mão, prontos para baixar
let order = []; // ordem própria das cartas da mão
let endsAt = null;
let clockFull = 1;
let retry = 0;
let leaving = false;
let drag = null;

// ---------- cartas ----------
const RANK = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const RNAME = ['Ás', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'Valete', 'Dama', 'Rei'];
const SUIT = ['♠', '♥', '♣', '♦'].map((x) => x + '\uFE0E');
const SNAME = ['espadas', 'copas', 'paus', 'ouros'];
function card(c, cls = '') {
  const j = isJoker(c);
  const r = j ? '' : RANK[rankOf(c)];
  const s = j ? '' : SUIT[suitOf(c)];
  const red = j ? 'joker' : suitOf(c) % 2 ? 'red' : '';
  const name = j ? 'Curinga' : `${RNAME[rankOf(c)]} de ${SNAME[suitOf(c)]}`;
  return `<button type="button" class="card ${red} ${cls}" data-c="${c}" aria-label="${name}" aria-pressed="${sel.has(c)}">${j ? '<b>J<br>O<br>K<br>E<br>R</b><em></em>' : `<span>${r}<small>${s}</small></span><em>${s}</em>`}</button>`;
}

/** Carta só de enfeite, sem interação. */
const still = (c, style = '') => card(c).replace(/ data-c="\d+"| aria-pressed="\w+"| type="button"/g, '')
  .replace('<button', `<div role="img" style="${style}"`).replace('</button>', '</div>');
for (const el of document.querySelectorAll('[data-ex]')) el.innerHTML = el.dataset.ex.split(',').map((c) => still(+c)).join('');

const HUES = ['#ffd166', '#7bdff2', '#ff9f80', '#b8e986', '#f7aef8', '#9db4ff', '#ffe5b4', '#6ee7b7'];
const avatar = (p, inner = '') => `<div class="av" style="--c:${HUES[p.id % 8]}">${p.bot ? ICON.bot : esc([...p.name][0].toUpperCase())}${inner}</div>`;
const REACT = ['Boa! 👏', 'Anda logo! ⏰', 'Que sorte! 🍀', 'Quase! 😬', 'Não acredito! 😱', 'Kkkkk 😂', 'Vou bater! 😎', 'Desculpa aí 😅'];
const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const ICON = {
  menu: svg('M4 7h16M4 12h16M4 17h16'),
  undo: svg('M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3'),
  sort: svg('M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4'),
  bot: svg('M12 7V3M6 7h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2zM9 12v1M15 12v1M9.5 16h5'),
  smile: svg('M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5v.5M15 9.5v.5'),
  talk: svg('M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-7l-5 4v-4H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM8 10.5h.01M12 10.5h.01M16 10.5h.01'),
  again: svg('M4 5v5h5M4.5 10a8 8 0 1 1-.5 4'),
  phone: svg('M12 4v11M7 11l5 5 5-5M5 20h14'),
  share: svg('M12 15V3M7 8l5-5 5 5M5 13v7h14v-7'),
};
const calm = matchMedia('(prefers-reduced-motion:reduce)');

// ---------- sons ----------
let audio = null, mute = store.get('mm-mute') === '1';
addEventListener('pointerdown', () => {
  try { audio ??= new AudioContext(); if (audio.state !== 'running') audio.resume(); loadClips(); } catch { /* sem som */ }
}, true);
function sound(notes, gap = 0.09, vol = 0.12) {
  if (mute || audio?.state !== 'running') return;
  notes.forEach((f, i) => {
    const t = audio.currentTime + i * gap, o = audio.createOscillator(), g = audio.createGain();
    o.type = 'triangle';
    o.frequency.value = f;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    o.connect(g).connect(audio.destination);
    o.start(t);
    o.stop(t + 0.24);
  });
}
const soundLabel = () => { $('[data-sound]').textContent = mute ? 'Som: desligado' : 'Som: ligado'; };
soundLabel();

// ---------- voz ----------
// Primeiro as gravações de public/voz; se não carregarem, a voz em português do aparelho.
const CLIPS = {
  start: ['comeco', 'buenas', 'banco'],
  turn: ['acorda', 'mostra', 'louco', 'firme'],
  hurry: ['relogio', 'lesma'],
  nag: ['dormiu', 'costelao'],
  draw: ['compra', 'colecao'],
  big: ['jogada', 'vivente'],
  bad: ['naovale'],
  short: ['faltando'],
  last: ['olho'],
  win: ['bateu', 'churrasco'],
  lose: ['naofoi', 'estilo'],
  robot: ['maquina', 'maquina', 'naofoi', 'estilo'], // a do robô sai mais vezes
};
const clips = new Map(); // nome -> AudioBuffer
let playing = null, lastClip = '';
function loadClips() {
  if (loadClips.done || !voiceOn) return;
  loadClips.done = true;
  for (const n of new Set(Object.values(CLIPS).flat())) {
    fetch(`voz/${n}.mp3`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(r.status)))
      .then((b) => audio.decodeAudioData(b)).then((b) => clips.set(n, b)).catch(() => { /* fica a voz do aparelho */ });
  }
}
function playClip(kind) {
  const ready = CLIPS[kind].filter((n) => clips.has(n));
  if (!ready.length || audio?.state !== 'running') return false;
  const fresh = ready.filter((n) => n !== lastClip);
  const pool = fresh.length ? fresh : ready;
  lastClip = pool[Math.floor(Math.random() * pool.length)];
  playing = audio.createBufferSource();
  playing.buffer = clips.get(lastClip);
  playing.connect(audio.destination);
  playing.start();
  return true;
}
const synth = window.speechSynthesis;
let voiceOn = store.get('mm-voice') !== '0';
let unlocked = false;
let nagged = 0; // vez em que já apressou
let draws = 0; // compras minhas: a voz comenta uma sim, uma não
let close = new Set(); // quem está com uma carta só
let turnAt = 0; // quando a minha vez começou
const isPt = (v) => /^pt/i.test(v.lang);
function pickVoice() {
  const score = (v) => (/br/i.test(v.lang) ? 4 : 0) + (/natural|neural|enhanced|premium|aprimorad/i.test(v.name) ? 3 : 0)
    + (/google|luciana|francisca|siri/i.test(v.name) ? 1 : 0);
  return synth.getVoices().filter(isPt).sort((a, b) => score(b) - score(a))[0];
}
// Lista vazia pode ser só demora para carregar; com vozes e nenhuma em português, não dá.
const canSpeak = () => !!synth && (!synth.getVoices().length || synth.getVoices().some(isPt));
function speak(kind, wait = 0) {
  hush();
  if (!voiceOn) return;
  speak.t = setTimeout(() => playClip(kind) || robot(SAY[kind]), wait);
}
function robot(lines) {
  if (!canSpeak()) return;
  const me = st?.players.find((p) => p.id === st.me)?.name ?? '';
  const name = me.replace(/[^\p{L}\p{N} ]/gu, ' ').trim();
  const text = lines[Math.floor(Math.random() * lines.length)].replace('{nome}', name).replace(/^\W*, */, '');
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'pt-BR';
  const v = pickVoice();
  if (v) u.voice = v;
  u.rate = 1.05;
  synth.speak(u);
}
const hush = () => {
  clearTimeout(speak.t);
  synth?.cancel();
  try { playing?.stop(); } catch { /* já acabou */ }
  playing = null;
};
const SAY = {
  start: ['Cartas na mão, tchê! Que vença o melhor!', 'Buenas, gurizada! Bora mexer essas cartas!'],
  lose: ['Não foi dessa vez, tchê! Bora pra outra!', 'Perdeu, mas perdeu com estilo!'],
  robot: ['Mas que vergonha, tchê! Perdeu pra uma máquina!'],
  draw: ['Não deu, né? Compra e te aquieta!', 'Mais uma pra coleção, tchê!'],
  big: ['Bah, que jogada! Tri legal!', 'Mas olha só, o vivente sabe jogar!'],
  bad: ['Opa, opa! Assim não vale, tchê!'],
  short: ['Tá faltando carta aí, vivente!'],
  last: ['Abre o olho, que tem gente quase batendo!'],
  turn: [
    'Bah, {nome}, é a tua vez, tchê!',
    'Te mexe, {nome}, que agora é contigo!',
    'Ô {nome}, larga o mate e joga, tchê!',
    'Vamos, {nome}, mostra a que veio, tchê!',
    'Oigalê, {nome}, chegou a tua vez!',
  ],
  hurry: [
    'Bah, {nome}, te apura, que o tempo está acabando!',
    'Te apressa, {nome}, tchê! Faltam poucos segundos!',
  ],
  nag: [
    'Mas bah, {nome}, está todo mundo te esperando, tchê!',
    'Capaz, {nome}! Vai dormir em cima das cartas? Joga, tchê!',
  ],
  win: [
    'Mas bah, tchê! {nome}, tu ganhou! Que barbaridade!',
    'Tri legal, {nome}! Tu ganhou, tchê!',
  ],
};
// O iPhone só libera a voz depois de um toque na tela.
addEventListener('click', () => {
  if (unlocked || !synth || !voiceOn) return;
  unlocked = true;
  const u = new SpeechSynthesisUtterance(' ');
  u.volume = 0;
  synth.speak(u);
}, true);
const voiceLabel = () => {
  $('[data-voice]').textContent = voiceOn ? 'Voz: ligada' : 'Voz: desligada';
};
voiceLabel();

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.style.bottom = `${($('.hand')?.offsetHeight ?? 0) + 14}px`;
  t.classList.add('on');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('on'), 2600);
}

// ---------- instalar no celular ----------
let prompter = null;
const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = matchMedia('(display-mode:standalone)').matches || navigator.standalone === true;
const canInstall = () => !installed && (!!prompter || ios);
const offerInstall = () => {
  $('#menu [data-install]').hidden = !canInstall();
  // o convite do navegador costuma chegar depois da tela de entrada
  if (canInstall() && !st && $('.links') && !$('.links [data-install]')) {
    $('.links').insertAdjacentHTML('beforeend', `<button type="button" class="quiet" data-install>${ICON.phone}Instalar</button>`);
  }
};
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); prompter = e; offerInstall(); });
addEventListener('appinstalled', () => {
  prompter = null;
  for (const b of document.querySelectorAll('[data-install]')) b.hidden = true;
  toast('Pronto! O jogo está na tela inicial.');
});
offerInstall();
function install() {
  if (!prompter) return $('#ios').showModal();
  $('#menu').close();
  prompter.prompt();
  prompter = null; // só pode ser usado uma vez
}

// ---------- entrada ----------
function door(msg) {
  const fan = [0, 14, 104, 41, 12]; // só enfeite
  const back = /^[A-Z]{5}$/.test(store.get('mm-room') || '') && store.get('mm-room');
  app.innerHTML = `<div class="door"><div class="poster"><div class="fan">${fan.map((c, i) => still(c, `transform:rotate(${(i - 2) * 11}deg)`)).join('')}</div></div>
  <form class="panel"><h1>Mexe-Mexe</h1>
    ${msg ? `<div class="alert" role="alert">${esc(msg)}</div>` : ''}
    <p>${code ? `Convite para a sala <b>${esc(code)}</b>. Digite seu nome e entre.` : 'Crie uma sala, mande o link para a turma e jogue de qualquer lugar.'}</p>
    <label>Seu nome<input type="text" id="name" maxlength="16" autocomplete="nickname" value="${esc(store.get('mm-name') || '')}"></label>
    ${code
      ? '<button class="main">Entrar na mesa</button><button type="button" class="quiet" id="other">Criar outra sala</button>'
      : `<button class="main">Criar sala</button>
        <button type="submit" id="solo">${ICON.bot}Jogar contra o computador</button>
        ${back ? `<button type="button" id="back">Voltar para a sala ${esc(back)}</button>` : ''}
        <div class="row"><input type="text" id="code" maxlength="5" placeholder="Código da sala" aria-label="Código da sala" autocomplete="off"><button type="button" id="enter">Entrar</button></div>`}
    <div class="row links"><button type="button" class="quiet" data-help>Como jogar</button>${canInstall() ? `<button type="button" class="quiet" data-install>${ICON.phone}Instalar</button>` : ''}</div>
  </form></div>`;
  const named = () => {
    const n = $('#name').value.trim();
    if (!n) { toast('Digite seu nome.'); $('#name').focus(); return false; }
    store.set('mm-name', n);
    return true;
  };
  const enter = () => {
    const c = $('#code').value.trim().toUpperCase();
    if (!/^[A-Z]{5}$/.test(c)) return toast('O código tem 5 letras.');
    if (named()) go(c);
  };
  $('.panel').onsubmit = async (e) => {
    e.preventDefault();
    if (!code && $('#code').value.trim() && e.submitter?.id !== 'solo') return enter();
    if (!named()) return;
    if (code) return go(code);
    solo = e.submitter?.id === 'solo';
    const b = e.submitter ?? $('.panel .main');
    b.disabled = true;
    try {
      const r = await fetch('/api/rooms', { method: 'POST' });
      if (!r.ok) throw 0;
      go((await r.json()).code);
    } catch {
      b.disabled = false;
      toast('Não deu para criar a sala. Tente de novo.');
    }
  };
  $('#enter')?.addEventListener('click', enter);
  $('#back')?.addEventListener('click', () => { if (named()) go(back); });
  $('#other')?.addEventListener('click', home);
}
function home() {
  code = '';
  history.replaceState(null, '', '/');
  door();
}
function go(c) {
  code = c;
  history.replaceState(null, '', '/?sala=' + c);
  app.innerHTML = '<div class="door"><div></div><div class="panel"><h1>Entrando…</h1></div></div>';
  connect();
}

// ---------- conexão ----------
function connect() {
  leaving = false;
  const sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/${code}`);
  ws = sock;
  sock.onopen = () => sock.send(JSON.stringify({ type: 'join', token, name: store.get('mm-name') }));
  sock.onmessage = (e) => {
    if (sock !== ws || e.data === 'pong') return;
    const m = JSON.parse(e.data);
    if (m.type === 'state') { retry = 0; store.set('mm-room', m.code); receive(m); }
    else if (m.type === 'react') { if (REACT[m.n] && !quiet.has(m.id)) bubble(m.id, REACT[m.n]); }
    else if (m.type === 'chat') hear(m);
    else if (m.type === 'gone') { store.set('mm-room', ''); leaving = true; st = null; code = ''; history.replaceState(null, '', '/'); door('Essa sala não existe mais.'); }
    else if (m.type === 'error') {
      if (st) toast(m.msg);
      else { leaving = true; sock.close(); door(m.msg); }
    }
  };
  sock.onclose = () => {
    if (sock !== ws || leaving) return;
    if (st) toast('Conexão caiu. Reconectando…');
    setTimeout(() => { if (sock === ws && !leaving) connect(); }, Math.min(8000, 500 * 2 ** retry++));
  };
}
setInterval(() => { if (ws?.readyState === 1) ws.send('ping'); }, 25000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && st && ws?.readyState > 1) connect();
});
function send(m) {
  if (ws?.readyState !== 1) return toast('Sem conexão. Aguarde um instante.');
  ws.send(JSON.stringify(m));
}
const move = (type, extra) => send({ type, turnNo: st.turnNo, ...extra });

const mine = () => st?.phase === 'playing' && st.turn === st.me;

function receive(m) {
  const old = st;
  // Enquanto eu mexo, a minha tela manda; só refaço se a vez mudou ou se reconectei.
  const keep = !m.sync && old && mine() && m.turn === m.me && m.turnNo === old.turnNo && old.sock === ws;
  st = m;
  st.sock = ws;
  if (solo && m.phase === 'lobby') { solo = false; send({ type: 'bot' }); }
  if (!keep) { table = m.table.map((g) => [...g]); undo = []; }
  // Partida nova: os números das cartas se repetem, então a arrumação antiga não vale.
  const dealt = !!old && old.phase !== 'playing' && m.phase === 'playing';
  if (dealt) { order = []; store.set('mm-order', ''); }
  syncOrder();
  syncReady(dealt);
  // Quem só arruma a própria mão não é interrompido quando a vez muda.
  if (old?.turnNo !== m.turnNo || old?.phase !== m.phase) {
    // Quem está escolhendo cartas da mão fora da vez não perde a escolha.
    sel = new Set(m.phase === 'playing' ? [...sel].filter((c) => m.hand.includes(c)) : []);
    if (!drag?.tidy) drag?.cancel();
  }
  const have = new Set([...m.hand, ...table.flat()]);
  sel = new Set([...sel].filter((c) => have.has(c)));
  endsAt = m.left === null ? null : Date.now() + m.left;
  if (old?.turnNo !== m.turnNo || (m.left ?? 0) > clockFull) clockFull = Math.max(m.left ?? 1, 1);
  const started = mine() && !(old?.phase === 'playing' && old.turn === old.me);
  if (!mine() && old?.phase === 'playing' && old.turn === old.me) hush();
  if (!mine()) for (const a of $('#banner').getAnimations()) a.cancel();
  // Só conta quando a jogada termina: durante a vez, a pessoa ainda pode pegar as cartas de volta.
  const one = new Set(m.players.filter((p) => p.in && p.id !== m.me && p.count === 1 && (p.id !== m.turn || close.has(p.id))).map((p) => p.id));
  const alert = !!old && !dealt && m.phase === 'playing' && [...one].some((id) => !close.has(id));
  close = m.phase === 'playing' ? one : new Set();
  if (dealt) draws = 0;
  if (!started && (dealt || alert)) speak(dealt ? 'start' : 'last', 450);
  if (started) {
    navigator.vibrate?.(120);
    sound([523, 784]);
    turnAt = Date.now();
    speak(dealt ? 'start' : alert ? 'last' : 'turn', 450);
    if (!calm.matches) {
      $('#banner').animate([
        { opacity: 0, transform: 'scale(.8)' }, { opacity: 1, transform: 'scale(1)', offset: 0.2 },
        { opacity: 1, transform: 'scale(1)', offset: 0.75 }, { opacity: 0, transform: 'scale(1.05)' },
      ], { duration: 1000, easing: 'ease-out' });
    }
  }
  if (m.phase === 'over' && old?.phase === 'playing') {
    $('#toast').classList.remove('on');
    const won = m.winners.includes(m.me);
    sound(won ? [523, 659, 784, 1047] : [392, 330], 0.13);
    // Quem entrou no meio e só assistiu não ouve que perdeu.
    if (won) speak('win', 900);
    else if (m.players.find((p) => p.id === m.me)?.in) speak(m.players.some((p) => p.bot && m.winners.includes(p.id)) ? 'robot' : 'lose', 900);
    if (won && !calm.matches) confetti();
  }
  if (m.phase !== 'playing' && m.phase !== 'over') $('#menu').close();
  document.title = mine() ? 'Sua vez! Mexe-Mexe' : 'Mexe-Mexe online';
  render();
  replayTurn();
  if (chatOpen()) showChat();
  if (m.event && old && m.event.seq !== old.event?.seq && m.phase !== 'over') announce(m.event);
  if (m.phase === 'over' && old?.phase === 'playing') $('.board').scrollTop = 0;
}
// Balão que sai do avatar; fica fora da mesa para sobreviver aos redesenhos.
function bubble(id, text) {
  const seat = document.querySelector(`.seat[data-p="${id}"], .people [data-p="${id}"]`);
  if (!seat) return false;
  document.querySelector(`.bubble[data-of="${id}"]`)?.remove();
  const r = seat.getBoundingClientRect();
  const el = document.createElement('div');
  el.className = 'bubble';
  el.textContent = text;
  el.dataset.of = id;
  const ms = Math.min(7000, 2200 + text.length * 60); // texto maior fica mais tempo
  el.style.animationDuration = `${ms}ms`;
  document.body.append(el);
  const w = el.offsetWidth;
  const x = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2));
  el.style.left = `${x}px`;
  el.style.top = `${r.bottom + 4}px`;
  el.style.setProperty('--tip', `${Math.max(14, Math.min(w - 14, r.left + r.width / 2 - x))}px`);
  sound([660, 880], 0.05, 0.05);
  setTimeout(() => el.remove(), ms);
  return true;
}

// ---------- conversa ----------
const chatBox = $('#react');
const chatOpen = () => chatBox.classList.contains('on');
/** Tem mais alguém de verdade na sala? Com robô não há com quem conversar. */
const company = () => !!st?.players.some((p) => p.id !== st.me && !p.bot);
let chat = [], seen = 0, quiet = new Set(); // quiet: quem eu silenciei, só neste aparelho
const unread = () => (company() ? chat.filter((c) => c.n > seen && c.id !== st?.me && !quiet.has(c.id)).length : 0);
const badge = () => { const n = unread(); return n ? `<b class="dot" aria-label="${n} ${n === 1 ? 'mensagem nova' : 'mensagens novas'}">${n > 9 ? '9+' : n}</b>` : ''; };
const saveChat = () => store.set('mm-chat', JSON.stringify({ code, seen, quiet: [...quiet] }));
function hear({ all, msg }) {
  if (all) {
    chat = all;
    let saved = null;
    try { saved = JSON.parse(store.get('mm-chat')); } catch { /* nada guardado */ }
    const same = saved?.code === code;
    // Quem acabou de chegar não recebe a conversa antiga como novidade.
    seen = same ? saved.seen : all.at(-1)?.n ?? 0;
    quiet = new Set(same && Array.isArray(saved.quiet) ? saved.quiet : []);
    saveChat();
  } else {
    chat = [...chat.filter((c) => c.n !== msg.n), msg].slice(-40);
    if (!quiet.has(msg.id) && !chatOpen() && !bubble(msg.id, msg.text)) toast(`${msg.name}: ${msg.text}`);
  }
  showChat();
}
function showChat() {
  const open = chatOpen(), here = company();
  if (open && chat.length) { seen = chat.at(-1).n; saveChat(); }
  const b = $('[data-react-open]');
  if (b) b.innerHTML = (here ? ICON.talk + badge() : ICON.smile);
  $('#say').hidden = $('#log').hidden = $('#hush').hidden = !here;
  if (!open || !here) return;
  const log = $('#log');
  const list = chat.filter((c) => !quiet.has(c.id));
  log.innerHTML = list.map((c) => `<p class="${c.id === st.me ? 'me' : ''}"><b style="--c:${HUES[c.id % 8]}">${c.id === st.me ? 'Você' : esc(c.name)}</b> ${esc(c.text)}</p>`).join('')
    || '<p class="none">Nenhuma mensagem ainda. Todos na sala leem o que você mandar.</p>';
  log.scrollTop = log.scrollHeight;
  $('#hush').innerHTML = st.players.filter((p) => p.id !== st.me && !p.bot)
    .map((p) => `<button type="button" data-quiet="${p.id}" aria-pressed="${quiet.has(p.id)}">${quiet.has(p.id) ? 'Voltar a ouvir' : 'Silenciar'} ${esc(p.name)}</button>`).join('');
}
$('#say').onsubmit = (e) => {
  e.preventDefault();
  const box = $('#say input'), text = box.value.trim();
  if (!text) return;
  if (ws?.readyState !== 1) return toast('Sem conexão. Aguarde um instante.');
  if (Date.now() - (showChat.sent ?? 0) < 800) return; // o servidor também segura quem dispara
  showChat.sent = Date.now();
  send({ type: 'chat', text });
  box.value = '';
};

// ---------- rever a última jogada ----------
const same = (a, b) => a.length === b.length && a.every((c) => b.includes(c));
/** Só os jogos que mudaram: antes, depois e as cartas que saíram da mão. */
function lastPlay() {
  const r = st?.replay;
  if (!r) return null;
  const after = st.base;
  return {
    who: r.id === st.me ? 'Você' : r.name, played: r.played,
    before: r.before.filter((g) => !after.some((h) => same(g, h))),
    after: after.filter((g) => !r.before.some((h) => same(g, h))),
    still: after.filter((g) => r.before.some((h) => same(g, h))).length,
  };
}
const replayBox = $('#replay');
let scene = null;
function replay() {
  scene = lastPlay();
  if (!scene) return;
  if (!replayBox.open) replayBox.showModal();
  replayBox.scrollTop = 0;
  replayTurn();
  const { who, played, before, after, still: kept } = scene;
  const n = `${played.length} ${played.length === 1 ? 'carta' : 'cartas'}`;
  const from = new Map(before.flatMap((g, i) => g.map((c) => [c, i])));
  // Mexeu de lugar: a carta da mesa que foi parar longe da maioria do jogo dela.
  const moved = new Set(after.flatMap((g) => {
    const home = g.filter((c) => from.has(c)).map((c) => from.get(c));
    const main = home.sort((a, b) => home.filter((x) => x === b).length - home.filter((x) => x === a).length)[0];
    return g.filter((c) => from.has(c) && from.get(c) !== main);
  }));
  const face = (c, cls) => still(c).replace('class="card', `data-k="${c}" class="card ${cls}`);
  const draw = (groups, loose) => {
    $('#scene').innerHTML = (loose ? `<div class="from"><small>${who === 'Você' ? 'Da sua mão' : `Da mão de ${esc(who)}`}</small><div class="cards">${played.map((c) => face(c, 'fresh')).join('')}</div></div>` : '')
      + groups.map((g) => `<div class="meld ${g.length > 5 ? 'long' : ''}"><div class="cards">${g.map((c) => face(c, played.includes(c) ? 'fresh' : !loose && moved.has(c) ? 'moved' : '')).join('')}</div></div>`).join('');
  };
  $('#replay h2').textContent = `Jogada de ${who === 'Você' ? 'você' : who}`.replace('Jogada de você', 'Sua jogada');
  const rest = kept ? ` ${kept === 1 ? 'O outro jogo da mesa não mudou.' : `Os outros ${kept} jogos da mesa não mudaram.`}` : '';
  $('#told').textContent = before.length ? 'Antes: a mesa estava assim.' : 'Antes: as cartas ainda na mão.';
  draw(before, true);
  // Reserva a altura das duas cenas, para a janela não pular.
  const box = $('#scene');
  box.style.minHeight = '';
  const tall = box.offsetHeight;
  draw(after, false);
  box.style.minHeight = `${Math.max(tall, box.offsetHeight)}px`;
  draw(before, true);
  clearTimeout(replay.t);
  replay.t = setTimeout(() => {
    if (!replayBox.open) return;
    const at = new Map([...box.querySelectorAll('[data-k]')].map((el) => [el.dataset.k, el.getBoundingClientRect()]));
    draw(after, false);
    $('#told').textContent = `${who} baixou ${n}${moved.size ? ` e mudou ${moved.size} de lugar na mesa` : ''}.${rest}`;
    if (calm.matches) return;
    let i = 0;
    for (const el of box.querySelectorAll('[data-k]')) {
      const a = at.get(el.dataset.k), b = el.getBoundingClientRect();
      if (!a) continue;
      const mark = el.matches('.moved,.fresh');
      el.style.zIndex = mark ? 2 : 1;
      el.animate([{ translate: `${a.left - b.left}px ${a.top - b.top}px` }, { translate: '0 0' }],
        { duration: 900, delay: mark ? 500 + i++ * 220 : 0, easing: 'cubic-bezier(.3,.7,.2,1)', fill: 'backwards' });
    }
  }, 1700);
}
const replayTurn = () => { $('#yourturn').hidden = !mine(); };
replayBox.addEventListener('close', () => clearTimeout(replay.t));
function confetti() {
  const box = document.createElement('div');
  box.className = 'bits';
  box.innerHTML = Array.from({ length: 70 }, (_, i) => `<i style="left:${Math.random() * 100}%;background:${HUES[i % 8]};animation-delay:${Math.random() * 0.7}s;--x:${Math.random() * 160 - 80}px;--r:${Math.random() * 1400 - 700}deg"></i>`).join('');
  document.body.append(box);
  setTimeout(() => box.remove(), 3600);
}
function announce(e) {
  if (e.kind === 'play') sound([330, 440], 0.06, 0.08);
  if (e.kind === 'draw') sound([240], 0, 0.07);
  if (e.id === st.me && !mine()) {
    if (e.kind === 'draw' && draws++ % 2 === 0) speak('draw', 250);
    if (e.kind === 'play' && e.n >= 4) speak('big', 250);
  }
  if (e.id === st.me && ['play', 'pass', 'join'].includes(e.kind)) return;
  const who = e.id === st.me ? 'Você' : e.name;
  const msg = {
    join: `${who} entrou na sala`,
    leave: `${who} saiu`,
    start: `${who} começa`,
    play: `${who} baixou ${e.n} ${e.n === 1 ? 'carta' : 'cartas'}`,
    draw: `${who} comprou uma carta`,
    pass: `${who} passou`,
    timeout: `Acabou o tempo de ${e.id === st.me ? 'você' : who}`,
  }[e.kind];
  if (e.kind === 'timeout' && e.id === st.me) toast('Seu tempo acabou');
  else if (msg) toast(msg);
}

// ---------- telas ----------
// Redesenhar entre apertar e soltar faria o toque se perder; espera soltar.
let pressed = false, stale = false;
// O mesmo vale para a rolagem com o dedo: trocar a mesa no meio cortaria o movimento.
let touching = false, gliding = false, glideEnd = 0;
const settle = () => {
  clearTimeout(glideEnd);
  glideEnd = setTimeout(() => {
    if (touching) return;
    gliding = false;
    if (stale) render();
  }, 160);
};
addEventListener('touchstart', () => { touching = true; }, { capture: true, passive: true });
for (const t of ['touchend', 'touchcancel']) {
  addEventListener(t, (e) => { touching = e.touches.length > 0; if (gliding) settle(); }, { capture: true, passive: true });
}
addEventListener('scroll', () => { if (gliding) settle(); }, true);
addEventListener('pointercancel', (e) => { if (e.pointerType === 'touch') { gliding = true; settle(); } }, true);
const release = () => { pressed = false; if (stale) render(); };
addEventListener('pointerdown', () => { pressed = true; }, true);
addEventListener('click', () => { pressed = gliding = false; if (stale) setTimeout(render); }, true);
for (const t of ['pointerup', 'pointercancel']) addEventListener(t, () => setTimeout(release, 60), true);

/** keep: carta que não pode sair do lugar na tela. show: carta que precisa ficar visível. */
function render({ keep, show } = {}) {
  if (pressed || gliding) { stale = true; return; }
  stale = false;
  if (!st) return;
  const before = new Map([...document.querySelectorAll('.game [data-c]')].map((el) => [el.dataset.c, el.getBoundingClientRect()]));
  const scroll = [$('.board')?.scrollTop, $('.hand .cards')?.scrollTop, $('.seats')?.scrollLeft];
  const focus = document.activeElement?.dataset?.c ?? null;
  if (st.phase === 'lobby') return lobby();
  app.innerHTML = gameHtml();
  if ($('#toast').classList.contains('on')) $('#toast').style.bottom = `${($('.hand')?.offsetHeight ?? 0) + 14}px`;
  if (scroll[0]) $('.board').scrollTop = scroll[0];
  if (scroll[1] && $('.hand .cards')) $('.hand .cards').scrollTop = scroll[1];
  if (scroll[2]) $('.seats').scrollLeft = scroll[2];
  const board = $('.board');
  const pin = keep !== undefined && before.get(String(keep));
  const pinned = pin && board.querySelector(`[data-c="${keep}"]`);
  if (pinned) board.scrollTop += pinned.getBoundingClientRect().top - pin.top;
  if (show !== undefined) board.querySelector(`[data-c="${show}"]`)?.closest('.meld').scrollIntoView({ block: 'nearest' });
  if (focus !== null) document.querySelector(`.game [data-c="${focus}"]`)?.focus({ preventScroll: true });
  tick();
  if (calm.matches) return;
  // Carta que já estava na tela desliza; carta nova vem do monte (mão) ou de quem jogou (mesa).
  const deck = $('.stock i')?.getBoundingClientRect();
  const from = document.querySelector(`.seat[data-p="${st.event?.id}"] .av`)?.getBoundingClientRect() ?? deck;
  const deal = before.size === 0;
  let n = 0;
  for (const el of document.querySelectorAll('.game [data-c]')) {
    const known = before.get(el.dataset.c);
    const a = known ?? (el.closest('.hand') ? deck : deal ? null : from);
    if (!a) continue;
    const b = el.getBoundingClientRect();
    const dx = a.left - b.left, dy = a.top - b.top;
    if (Math.abs(dx) + Math.abs(dy) < 3) continue;
    const start = known ? {} : { opacity: 0.2, scale: '.5' };
    el.animate([{ translate: `${dx}px ${dy}px`, ...start }, { translate: '0 0' }],
      { duration: known ? 180 : 320, delay: known ? 0 : n++ * 45, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'backwards' });
  }
}

const levelHtml = () => {
  const bots = st.players.filter((p) => p.bot);
  if (!bots.length) return '';
  const now = st.opts.level ?? 'medium';
  return `<div><div class="cap">${bots.length === 1 ? `Nível de ${esc(bots[0].name)}` : 'Nível dos robôs'}</div><div class="seg three">${[['easy', 'Fácil'], ['medium', 'Médio'], ['hard', 'Difícil']]
    .map(([v, t]) => `<label><input type="radio" name="level" value="${v}" ${v === now ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div></div>`;
};
const optsHtml = (host) => {
  const o = st.opts, d = host ? '' : 'disabled';
  return `<fieldset id="opts" ${d} aria-label="Regras da mesa">${levelHtml()}
    <div><div class="cap">Tempo por jogada</div><div class="seg">${[[60, '1 min'], [90, '1:30'], [180, '3 min'], [0, 'Livre']]
      .map(([v, t]) => `<label><input type="radio" name="timer" value="${v}" ${v === o.timer ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div></div>
    <label class="check">Quem compra ainda pode jogar na mesma vez<input type="checkbox" id="o-draw" ${o.playAfterDraw ? 'checked' : ''}></label>
    <label class="check">Jogar com 4 curingas<input type="checkbox" id="o-jokers" ${o.jokers ? 'checked' : ''}></label></fieldset>`;
};
const botHtml = () => (st.host === st.me && st.players.length < 8
  ? `<button data-do="bot">${ICON.bot}Chamar robô</button>` : '');
const startHtml = (label) => {
  const host = st.players.find((p) => p.id === st.host);
  const n = st.players.filter((p) => p.online).length;
  if (st.host !== st.me) return `<p>Esperando ${esc(host?.name)} começar…</p>`;
  return `<button class="main" data-do="start" ${n < 2 ? 'disabled' : ''}>${n < 2 ? 'Esperando mais gente…' : label}</button>`;
};

function lobby() {
  const free = Math.max(0, Math.min(8, Math.ceil((st.players.length + 1) / 4) * 4) - st.players.length);
  app.innerHTML = `<div class="panel lobby">
    <h1>Sala de espera</h1>
    <div class="ticket"><div><small>Código da sala</small><span class="code">${esc(st.code)}</span></div><button data-do="share">${ICON.share}Convidar</button></div>
    <ul class="people">${st.players.map((p) => `<li class="${p.online ? '' : 'off'}" data-p="${p.id}">${avatar(p)}${p.bot && st.host === st.me ? `<button class="x" data-kick="${p.id}" aria-label="Tirar ${esc(p.name)}">×</button>` : ''}<div class="nm">${esc(p.name)}</div><i>${p.bot ? 'robô' : p.online ? (p.id === st.me ? 'você' : p.id === st.host ? 'comanda' : 'na mesa') : 'fora do ar'}</i></li>`).join('')}${'<li class="free"><div class="av">+</div><i>livre</i></li>'.repeat(free)}</ul>
    ${botHtml()}
    ${optsHtml(st.host === st.me)}
    ${startHtml('Começar partida')}
    <div class="row"><button class="quiet" data-help>Como jogar</button><button class="quiet" data-do="leave">Sair da sala</button></div></div>`;
}

const inHand = () => {
  const on = new Set(table.flat());
  const cmp = { suit: bySuit, rank: byRank, own: (a, b) => order.indexOf(a) - order.indexOf(b) }[sort] ?? bySuit;
  return st.hand.filter((c) => !on.has(c)).sort(cmp);
};
/** Jogos separados com as cartas que ainda estão na mão; o que já foi para a mesa some daqui, e volta se desfizer. */
const readyNow = () => {
  const hand = new Set(inHand());
  return ready.map((g, i) => ({ i, cards: tidy(g.filter((c) => hand.has(c))) })).filter((g) => g.cards.length);
};
const loose = () => { const on = new Set(ready.flat()); return inHand().filter((c) => !on.has(c)); };
const saveReady = () => store.set('mm-ready', JSON.stringify({ code, ready }));
function unready(cards) {
  ready = ready.map((g) => g.filter((c) => !cards.includes(c))).filter((g) => g.length > 1);
}
function syncReady(fresh) {
  if (fresh) ready = [];
  else if (!syncReady.done) {
    try {
      const saved = JSON.parse(store.get('mm-ready'));
      if (saved?.code === st.code && Array.isArray(saved.ready)) ready = saved.ready;
    } catch { /* nada guardado */ }
  }
  syncReady.done = true;
  unready(ready.flat().filter((c) => !st.hand.includes(c)));
  saveReady();
}
/** Separa cartas em um jogo novo ou junta a um que já existe. */
function split(cards, to) {
  const target = to === undefined ? null : ready[to];
  const rest = cards.filter((c) => !target?.includes(c));
  if (!rest.length) return;
  ready = ready.map((g) => (g === target ? [...g, ...rest] : g.filter((c) => !cards.includes(c))));
  if (!target) ready.push(cards);
  ready = ready.filter((g) => g.length > 1);
  sel.clear();
  saveReady();
  render();
}
const saveOrder = () => {
  store.set('mm-sort', sort);
  store.set('mm-order', JSON.stringify({ code, order }));
};
/** Mantém a ordem própria em dia: tira o que saiu da mão e põe carta nova no fim. */
function syncOrder() {
  if (!order.length) {
    try {
      const saved = JSON.parse(store.get('mm-order'));
      if (saved?.code === st.code && Array.isArray(saved.order)) order = saved.order;
    } catch { /* nada guardado */ }
  }
  const known = order.filter((c) => st.hand.includes(c));
  // Mão toda nova (outra partida): começa separada por naipe.
  order = known.length ? [...known, ...st.hand.filter((c) => !known.includes(c))] : [...st.hand].sort(bySuit);
  saveOrder();
}
/** Põe as cartas antes de uma outra da mão (ou no fim) e passa a usar a ordem própria. */
function reorder(cards, before) {
  const wasReady = ready.flat().some((c) => cards.includes(c));
  unready(cards);
  saveReady();
  const shown = loose();
  const rest = shown.filter((c) => !cards.includes(c));
  const at = before === undefined ? rest.length : rest.indexOf(before);
  const next = [...rest.slice(0, at), ...shown.filter((c) => cards.includes(c)), ...rest.slice(at)];
  if (next.every((c, i) => c === shown[i])) return wasReady ? render() : undefined;
  order = [...next, ...st.hand.filter((c) => !next.includes(c))];
  sort = 'own';
  sel.clear();
  saveOrder();
  render();
}
const nextSort = () => ({ suit: 'rank', rank: 'own', own: 'suit' }[sort] ?? 'suit');
const SORTS = { suit: 'Por naipe', rank: 'Por valor', own: 'Minha ordem' };
const placed = () => { const h = new Set(st.hand); return table.flat().filter((c) => h.has(c)); };

function gameHtml() {
  const my = mine();
  const me = st.players.find((p) => p.id === st.me);
  const cur = st.players.find((p) => p.id === st.turn);
  const put = my ? placed() : [];
  const fresh = new Set(put.length ? put : st.fresh);
  const bad = table.filter((g) => !arrange(g)).length;
  const hand = inHand();
  const title = st.phase === 'over' ? 'Fim da partida'
    : my ? (st.drewThisTurn ? 'Jogue ou passe a vez' : 'Sua vez!') : `Vez de ${esc(cur?.name)}`;
  const seats = st.players.filter((p) => p.in).map((p) => {
    const n = p.id === st.me ? hand.length : p.count;
    return `<div class="seat ${p.id === st.turn ? 'now' : ''} ${p.online ? '' : 'off'}" data-p="${p.id}">${avatar(p, `<b aria-label="${n} cartas">${n}</b>`)}<div class="nm">${p.id === st.me ? 'Você' : esc(p.name)}</div></div>`;
  }).join('');
  const melds = table.map((g, i) => {
    const ok = arrange(g);
    const target = my && sel.size && ![...sel].every((c) => g.includes(c));
    const fits = target && arrange([...g.filter((c) => !sel.has(c)), ...sel]);
    return `<div class="meld ${ok ? '' : 'bad'} ${fits ? 'fits' : ''} ${g.length > 8 ? 'long' : ''}" data-g="${i}"><div class="cards">${g
      .map((c) => card(c, `${sel.has(c) ? 'sel' : ''} ${fresh.has(c) ? 'fresh' : ''}`)).join('')}</div>${ok ? '' : `<small>${problem(g)}</small>`}${target ? `<button data-to="${i}">Pôr aqui</button>` : ''}</div>`;
  }).join('');

  let foot;
  if (!me?.in) foot = '<div class="hand"><div class="watch">Você está assistindo. Entra na próxima partida.</div></div>';
  else {
    const free = loose(), groups = readyNow();
    const good = groups.filter((g) => arrange(g.cards)).length;
    const busy = my && (put.length || undo.length);
    const handOnly = sel.size > 1 && [...sel].every((c) => hand.includes(c));
    const draws = st.stock > 0 && !st.drewThisTurn;
    const acts = !my ? '' : `
      ${put.length || undo.length ? `<button data-do="undo">${ICON.undo}Desfazer</button>${handOnly ? '' : '<button data-do="reset">Voltar tudo</button>'}` : ''}
      ${put.length
        ? `<button class="main" data-do="commit" ${bad ? 'aria-disabled="true"' : ''}>${bad ? table.some((g) => problem(g) === 'Precisa de 3 naipes') ? 'Trinca sem 3 naipes' : 'Tem jogo incompleto' : hand.length ? 'Confirmar' : 'Bater!'}</button>`
        : good
          ? `<button data-do="${draws ? 'draw' : 'pass'}">${draws ? 'Comprar' : 'Passar'}</button><button class="main" data-do="lay">Baixar ${good > 1 ? `${good} jogos` : 'jogo'}</button>`
        : draws
          ? `<button class="main" data-do="draw">${st.opts.playAfterDraw ? 'Comprar carta' : 'Comprar e passar'}</button>`
          : '<button class="main" data-do="pass">Passar a vez</button>'}`;
    const max = innerWidth < 700 ? 12 : 24;
    const rows = Math.max(1, Math.ceil(free.length / max)), per = Math.ceil(free.length / rows);
    const kept = groups.length ? `<div class="kept" aria-label="Jogos separados">${groups.map((g) => {
      const ok = arrange(g.cards);
      return `<div class="rg ${ok ? 'ok' : ''}" data-r="${g.i}"><div class="mini">${g.cards.map((c) => card(c, sel.has(c) ? 'sel' : '')).join('')}</div>${
        my && ok && good > 1 ? `<button data-lay="${g.i}">Baixar</button>` : `<small>${ok ? 'Pronto' : problem(g.cards)}</small>`
      }<button class="x" data-unready="${g.i}" aria-label="Devolver para a mão">×</button></div>`;
    }).join('')}</div>` : '';
    foot = `<div class="hand ${rows > 1 ? 'two' : ''}" data-hand>${kept}
      <div class="cards">${Array.from({ length: rows }, (_, r) => `<div class="line" style="--n:${Math.max(2, per)}">${free.slice(r * per, r * per + per)
        .map((c) => card(c, `${sel.has(c) ? 'sel' : ''} ${c === st.drew ? 'fresh' : ''}`)).join('')}</div>`).join('')}</div>
      ${st.phase === 'playing' ? `<div class="acts ${busy ? 'busy' : ''}">${busy || (my && good) ? '' : `<button data-do="sort" aria-label="Ordenar: ${SORTS[nextSort()]}">${ICON.sort}<span>${SORTS[nextSort()]}</span></button>`}${
        busy && !handOnly ? '' : `<button data-do="split" class="${!handOnly ? '' : arrange([...sel]) ? 'good' : my ? 'pick' : 'main'}">Separar${handOnly ? ` ${sel.size}` : ''}</button>`}${acts}${!my && !handOnly && !groups.length ? '<p class="tip">Escolha cartas e toque em Separar para deixar um jogo pronto.</p>' : ''}</div>` : ''}</div>`;
  }
  return `<div class="game ${my ? 'mine' : ''}">
    <header class="top"><div class="seats">${seats}</div><button data-react-open aria-label="${company() ? 'Conversar e reagir' : 'Reagir'}">${company() ? ICON.talk + badge() : ICON.smile}</button><button data-menu aria-label="Menu">${ICON.menu}</button></header>
    <section class="board">
      ${st.phase === 'over' ? overHtml() : ''}
      <div class="status"><h2>${title}</h2><div class="stock"><span id="secs"></span><i></i><span aria-label="${st.stock} cartas no monte">${st.stock}</span></div></div>
      ${st.replay ? `<button class="rerun" data-rerun>${ICON.again}${st.replay.id === st.me ? 'Rever a sua jogada' : `Rever a jogada de ${esc(st.replay.name)}`}</button>` : ''}
      <div class="melds ${my && sel.size ? 'picking' : ''}">${melds}${my
        ? `<button class="new" data-to="new" ${sel.size ? '' : 'disabled'}>Novo jogo</button>`
        : table.length || st.phase === 'over' ? '' : '<p class="empty">A mesa está vazia. A primeira trinca ou sequência aparece aqui.</p>'}</div>
    </section>${foot}</div>`;
}

function overHtml() {
  const names = st.players.filter((p) => st.winners.includes(p.id)).map((p) => (p.id === st.me ? 'Você' : p.name));
  const why = { stuck: 'O monte acabou e ninguém tinha jogo. Ganha quem ficou com menos cartas; no empate, menos pontos.', alone: 'Todo mundo saiu da mesa.' }[st.event?.kind];
  const score = [...st.players].sort((a, b) => a.points - b.points).map((p) => `<li class="${st.winners.includes(p.id) ? 'win' : ''}">${avatar(p)}
    <div><b>${p.id === st.me ? 'Você' : esc(p.name)}</b><small>${p.wins} ${p.wins === 1 ? 'vitória' : 'vitórias'}${p.round === null ? '' : ` · +${p.round} nesta partida`}</small></div>
    <strong>${p.points}<small>pontos</small></strong></li>`).join('');
  return `<div class="done"><h2>${esc(names.join(' e ') || 'Alguém')} ${names.length > 1 ? 'ganharam' : 'ganhou'}!</h2>
    ${why ? `<p>${why}</p>` : ''}<ol>${score}</ol><p>Quem tem menos pontos está na frente.</p>${st.host === st.me && levelHtml() ? `<fieldset id="opts" aria-label="Nível do robô">${levelHtml()}</fieldset>` : ''}<div class="row">${startHtml('Jogar de novo')}${botHtml()}<button data-do="share">Convidar</button></div></div>`;
}

function tick() {
  const secs = $('#secs'), now = $('.seat.now');
  if (!secs) return;
  const left = endsAt === null ? null : Math.max(0, endsAt - Date.now());
  const hurry = left !== null && left < 15000;
  // Apressa uma vez por jogada: no fim do tempo ou, sem limite, depois de 40 segundos.
  if (mine() && nagged !== st.turnNo && (left === null ? turnAt && Date.now() - turnAt > 40000 : hurry && left > 4000)) {
    nagged = st.turnNo;
    speak(left === null ? 'nag' : 'hurry');
  }
  secs.textContent = left === null ? '' : `${Math.ceil(left / 1000)}s`;
  secs.classList.toggle('hurry', hurry);
  now?.classList.toggle('hurry', hurry);
  now?.firstElementChild.style.setProperty('--p', left === null ? 1 : Math.min(1, left / clockFull));
}
setInterval(tick, 250);

// ---------- mexer nas cartas ----------
const handCards = () => new Set(st.hand);

function change(next, where) {
  undo.push(table);
  table = next.filter((g) => g.length).map(tidy);
  sel.clear();
  move('draft', { table });
  render(where);
}
function moveTo(cards, to) {
  if (!mine() || !cards.length) return;
  const set = new Set(cards);
  if (to === 'hand') {
    const h = handCards(), on = new Set(table.flat());
    if (!cards.some((c) => on.has(c))) return; // já estavam na mão
    if (cards.some((c) => !h.has(c))) return toast('Carta da mesa não volta para a mão.');
  } else if (to !== 'new' && cards.every((c) => table[to].includes(c))) return;
  const next = table.map((g) => g.filter((c) => !set.has(c)));
  if (to === 'new') next.push(cards);
  else if (to !== 'hand') next[to].push(...cards);
  // Os botões "Pôr aqui" somem e a mesa encolhe: segura o jogo de destino onde estava.
  change(next, to === 'hand' ? {} : { keep: to === 'new' ? undefined : table[to].find((c) => !set.has(c)), show: cards[0] });
}
function toggle(c) {
  if (!mine() && !(st.phase === 'playing' && st.hand.includes(c))) return;
  if (!sel.delete(c)) sel.add(c);
  render({ keep: c });
}

const acts = {
  split() {
    if (sel.size < 2) return toast('Toque em 2 ou mais cartas da sua mão e depois em Separar.');
    if (![...sel].every((c) => inHand().includes(c))) return toast('Só dá para separar cartas da sua mão.');
    split([...sel]);
  },
  lay() {
    const go = readyNow().map((g) => g.cards).filter(arrange);
    if (mine() && go.length) change([...table, ...go], { show: go[0][0] });
  },
  bot: () => send({ type: 'bot' }),
  start: () => send({ type: 'start' }),
  commit() {
    const wrong = table.filter((g) => !arrange(g));
    if (!wrong.length) return move('commit', { table });
    const short = wrong.some((g) => g.length < 3);
    speak(short ? 'short' : 'bad');
    toast(short ? 'Cada jogo precisa de pelo menos 3 cartas.' : 'O jogo com contorno vermelho não vale. Arrume antes de confirmar.');
  },
  draw: () => { table = st.base; undo = []; sel.clear(); move('draw'); },
  pass: () => { table = st.base; undo = []; sel.clear(); move('pass'); },
  undo() {
    if (!undo.length) return acts.reset();
    table = undo.pop();
    sel.clear();
    move('draft', { table });
    render();
  },
  reset() { change(st.base); undo = []; render(); },
  sort() { sort = nextSort(); saveOrder(); render(); toast({ suit: 'Mão por naipe', rank: 'Mão por valor', own: 'Mão na sua ordem' }[sort]); },
  leave() {
    if (st.phase === 'playing' && !acts.leave.sure) {
      acts.leave.sure = true;
      const b = $('#menu [data-do=leave]');
      b.textContent = 'Toque de novo para sair';
      setTimeout(() => { acts.leave.sure = false; b.textContent = 'Sair da partida'; }, 4000);
      return;
    }
    acts.leave.sure = false;
    $('#menu').close();
    leaving = true;
    store.set('mm-room', '');
    send({ type: 'leave' });
    st = null;
    home();
  },
  async share() {
    $('#menu').close();
    const url = `${location.origin}/?sala=${st.code}`;
    if (navigator.share && matchMedia('(pointer:coarse)').matches) {
      try { return await navigator.share({ title: 'Mexe-Mexe', text: 'Bora jogar mexe-mexe?', url }); }
      catch (e) { if (e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(url); toast('Link copiado. É só colar na conversa.'); }
    catch { toast(url); }
  },
};

document.addEventListener('click', (e) => {
  // composedPath: silenciar redesenha a lista e tira o botão tocado da página.
  if (!e.composedPath().some((n) => n.id === 'react' || n.dataset?.reactOpen !== undefined)) chatBox.classList.remove('on');
  const el = e.target.closest('button');
  if (!el) return;
  if ('sound' in el.dataset) {
    mute = !mute;
    store.set('mm-mute', mute ? '1' : '0');
    soundLabel();
    return sound([523]);
  }
  if ('voice' in el.dataset) {
    voiceOn = !voiceOn;
    store.set('mm-voice', voiceOn ? '1' : '0');
    voiceLabel();
    if (audio) loadClips();
    return voiceOn ? speak('turn', 300) : hush();
  }
  if ('install' in el.dataset) return install();
  if ('reactOpen' in el.dataset) {
    if (chatBox.classList.toggle('on')) for (const b of document.querySelectorAll('.bubble')) b.remove();
    return showChat();
  }
  if (el.dataset.quiet) { const id = +el.dataset.quiet; if (!quiet.delete(id)) quiet.add(id); saveChat(); return showChat(); }
  if ('rerun' in el.dataset) return replay();
  if (el.dataset.react) { $('#react').classList.remove('on'); return send({ type: 'react', n: +el.dataset.react }); }
  if (el.dataset.kick) return send({ type: 'bot', remove: +el.dataset.kick });
  if ('menu' in el.dataset) return $('#menu').showModal();
  if ('help' in el.dataset) { $('#help').showModal(); $('#help').scrollTop = 0; return; }
  if (!st) return;
  if (el.dataset.lay) { const g = readyNow().find((r) => r.i === +el.dataset.lay); return g && mine() && change([...table, g.cards], { show: g.cards[0] }); }
  if (el.dataset.unready) { ready.splice(+el.dataset.unready, 1); saveReady(); return render(); }
  if (el.dataset.do) return acts[el.dataset.do]();
  if (el.dataset.to) return moveTo([...sel], el.dataset.to === 'new' ? 'new' : +el.dataset.to);
  if (el.dataset.c) toggle(+el.dataset.c);
});
document.addEventListener('change', (e) => {
  if (!e.target.closest('#opts')) return;
  // No fim da partida só o nível aparece; o que não está na tela fica como estava.
  send({ type: 'opts', opts: {
    timer: $('[name=timer]') ? +$('[name=timer]:checked').value : undefined,
    playAfterDraw: $('#o-draw')?.checked, jokers: $('#o-jokers')?.checked, level: $('[name=level]:checked')?.value,
  } });
});

// Arrastar: na mão e com mouse começa ao mover; carta da mesa no toque pede segurar um instante,
// senão não daria para rolar a mesa com o dedo.
document.addEventListener('pointerdown', (e) => {
  const el = e.target.closest('.game [data-c]');
  if (!el || drag || e.button) return;
  const tidying = !mine(); // fora da vez só dá para arrumar a mão
  if (tidying && !(st?.phase === 'playing' && el.closest('.hand'))) return;
  const c = +el.dataset.c;
  const x0 = e.clientX, y0 = e.clientY;
  const hold = e.pointerType === 'touch' && !!el.closest('.board');
  let ready = !hold, ghost = null, over = null, last = e, frame = 0;
  const lift = (on) => document.querySelector(`.game [data-c="${c}"]`)?.classList.toggle('lift', on);
  const timer = hold && setTimeout(() => { ready = true; lift(true); navigator.vibrate?.(15); }, 180);
  const cards = () => (sel.has(c) ? [...sel] : [c]);

  // Onde cada carta da mão está no começo do arrasto, para saber em que vão soltar.
  const slots = [...document.querySelectorAll('.hand .line')].map((line) => {
    const els = [...line.children].filter((k) => !cards().includes(+k.dataset.c));
    const boxes = els.map((k) => k.getBoundingClientRect());
    return { bottom: line.getBoundingClientRect().bottom, els, mid: boxes.map((b, i) => b.left + Math.min(b.width, (boxes[i + 1]?.left ?? Infinity) - b.left) / 2) };
  });
  const gap = (ev) => {
    const row = slots.find((s) => ev.clientY < s.bottom + 4) ?? slots.at(-1);
    if (!row) return {};
    const i = row.mid.filter((x) => x < ev.clientX).length;
    const later = slots.slice(slots.indexOf(row) + 1).flatMap((s) => s.els);
    return { left: row.els[i - 1], right: row.els[i], next: row.els[i] ?? later[0] };
  };
  const nudge = (g) => {
    for (const k of document.querySelectorAll('.nudge-l,.nudge-r')) k.classList.remove('nudge-l', 'nudge-r');
    g?.left?.classList.add('nudge-l');
    g?.right?.classList.add('nudge-r');
  };
  const at = (ev) => {
    const t = document.elementFromPoint(ev.clientX, ev.clientY);
    const kept = t?.closest('.rg');
    if (kept && !cards().some((k) => table.flat().includes(k))) return kept;
    if (tidying) return t?.closest('[data-hand]');
    return t?.closest('.meld') || t?.closest('.new') || t?.closest('[data-hand]') || (t?.closest('.board') ? $('.new') : null);
  };
  const aim = () => {
    const o = at(last);
    nudge(o && 'hand' in o.dataset && !fixed ? gap(last) : null);
    if (o !== over) { over?.classList.remove('over'); o?.classList.add('over'); over = o; }
  };
  // Perto da borda de cima ou de baixo da mesa, ela rola sozinha; quanto mais perto, mais rápido.
  const fixed = cards().some((k) => !st.hand.includes(k));
  let entered = !!el.closest('.board'), then = 0;
  const glide = (now) => {
    frame = requestAnimationFrame(glide);
    const dt = Math.min(40, now - (then || now));
    then = now;
    if (tidying) return;
    const board = $('.board'), r = board.getBoundingClientRect();
    const zone = Math.min(80, r.height / 4), y = last.clientY;
    if (y > r.top && y < r.bottom) entered = true;
    let pull = 0;
    if (entered && y < r.top + zone) pull = -Math.min(1, (r.top + zone - y) / zone);
    // Sobre a mão só continua rolando se a carta é da mesa, que não pode voltar para lá.
    else if (entered && y > r.bottom - zone && (y <= r.bottom || fixed)) pull = Math.min(1, (y - r.bottom + zone) / zone);
    if (!pull) return;
    board.scrollTop += Math.sign(pull) * Math.max(1, Math.abs(pull) * dt * 0.75);
    aim();
  };
  const onMove = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    last = ev;
    if (!ghost) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < (hold ? 10 : 7)) return;
      if (!ready) return end(); // é rolagem
      drag.on = true;
      ghost = document.createElement('div');
      ghost.className = 'ghost';
      ghost.innerHTML = cards().map((k) => card(k)).join('');
      document.body.append(ghost);
      const list = cards();
      if (!tidying) $('.melds').classList.add('picking');
      if (!tidying) for (const m of document.querySelectorAll('.meld')) {
        const g = table[+m.dataset.g].filter((k) => !list.includes(k));
        const home = list.every((k) => table[+m.dataset.g].includes(k));
        if (!home && g.length && arrange([...g, ...list])) m.classList.add('fits');
      }
      frame = requestAnimationFrame(glide);
      for (const k of cards()) document.querySelector(`.game [data-c="${k}"]`)?.classList.add('held');
    }
    ghost.style.transform = `translate(${ev.clientX}px,${ev.clientY}px) translate(-24px,-70%)`;
    aim();
  };
  const end = () => {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    lift(false);
    ghost?.remove();
    const was = drag?.on;
    drag = null;
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', onUp);
    document.removeEventListener('pointercancel', onCancel);
    if (was) { pressed = false; render(); }
  };
  const onUp = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    if (!ghost) return end();
    // o clique que vem depois de arrastar não pode selecionar a carta
    const eat = (k) => { k.stopPropagation(); k.preventDefault(); };
    addEventListener('click', eat, { capture: true, once: true });
    setTimeout(() => removeEventListener('click', eat, true), 0);
    const o = at(ev), list = cards();
    const next = gap(ev).next;
    end();
    if (!o) return;
    if (o.dataset.r !== undefined) return split(list, +o.dataset.r);
    if ('hand' in o.dataset && !fixed) {
      const back = list.some((k) => table.flat().includes(k));
      if (back) moveTo(list, 'hand');
      if (!back || sort === 'own') reorder(list, next && +next.dataset.c);
      return;
    }
    moveTo(list, 'hand' in o.dataset ? 'hand' : o.dataset.g !== undefined ? +o.dataset.g : 'new');
  };
  const onCancel = (ev) => { if (ev.pointerId === e.pointerId) end(); };
  drag = { on: false, tidy: tidying, ready: () => ready, cancel: end };
  document.addEventListener('pointermove', onMove);
  document.addEventListener('pointerup', onUp);
  document.addEventListener('pointercancel', onCancel);
});
document.addEventListener('touchmove', (e) => { if (drag?.ready() && e.cancelable) e.preventDefault(); }, { passive: false });
document.addEventListener('contextmenu', (e) => { if (e.target.closest('.game .card')) e.preventDefault(); });
document.addEventListener('dragstart', (e) => e.preventDefault());

$('#faces').innerHTML = REACT.map((t, i) => `<button data-react="${i}">${t}</button>`).join('');

// Recarregou a página no meio do jogo: volta direto para a mesa.
if (code && !/^[A-Z]{5}$/.test(code)) code = '';
if (code && store.get('mm-room') === code && store.get('mm-name')) go(code);
else door();
