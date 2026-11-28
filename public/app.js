/* ПараСкан — интерфейс: лобби по коду, тест на двух телефонах, результат */
const app = document.getElementById("app");
const LOGO = `<a class="logo" href="#/"><span>💞</span> ПараСкан</a>`;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const TOTAL_ITEMS = BLOCKS.reduce((s, b) => s + b.items.length, 0);

/* ---------- Хранилище сессий в браузере ---------- */
const store = {
  get() { try { return JSON.parse(localStorage.getItem("parascan") || "{}"); } catch { return {}; } },
  set(v) { localStorage.setItem("parascan", JSON.stringify(v)); },
  session(code) { return (this.get().sessions || {})[code]; },
  saveSession(code, data) {
    const s = this.get(); s.sessions = s.sessions || {};
    s.sessions[code] = { ...(s.sessions[code] || {}), ...data }; s.last = code; this.set(s);
  },
};

/* ---------- API ---------- */
async function api(method, url, body) {
  const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "Ошибка сети");
  return j;
}

/* ---------- Текст с учётом пола ---------- */
// {м|ж} — по полу отвечающего, [м|ж] — по полу партнёра, %P% — имя партнёра
function g(text, me, partner) {
  return String(text)
    .replace(/\{([^|{}]*)\|([^|{}]*)\}/g, (_, m, f) => (me === "f" ? f : me === "m" ? m : `${m}/${f}`))
    .replace(/\[([^|\[\]]*)\|([^|\[\]]*)\]/g, (_, m, f) => (partner?.gender === "f" ? f : partner?.gender === "m" ? m : `${m}/${f}`))
    .replace(/%P%/g, partner?.name || "партнёра");
}
const colorOf = (players, i) => {
  const p = players[i];
  if (players[0] && players[1] && players[0].gender === players[1].gender) return i ? "var(--c)" : p.gender === "f" ? "var(--a)" : "var(--b)";
  return p?.gender === "f" ? "var(--a)" : "var(--b)";
};

/* ---------- Состояние ---------- */
let S = null; // { code, token, slot, players, answers, pos }
let pollTimer = null;
let syncTimer = null;

function render(html) { app.innerHTML = `<div class="fade">${html}</div>`; window.scrollTo(0, 0); }
function stopPoll() { clearInterval(pollTimer); pollTimer = null; }
function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }

async function loadState(code) {
  const sess = store.session(code);
  if (!sess) return null;
  let st;
  try {
    st = await api("GET", `/api/state?code=${encodeURIComponent(code)}&token=${encodeURIComponent(sess.token)}`);
  } catch (e) {
    // Сервер мог перезапуститься и потерять лобби — готовый результат храним на телефоне
    if (sess.all && sess.players) {
      S = { code, token: sess.token, slot: sess.slot, players: sess.players, all: sess.all, answers: sess.answers || {}, pos: sess.pos || 0 };
      return S;
    }
    throw e;
  }
  if (st.allAnswers) store.saveSession(code, { all: st.allAnswers, players: st.players });
  const local = sess.answers || {};
  S = {
    code, token: sess.token, slot: st.slot, players: st.players, all: st.allAnswers,
    answers: Object.keys(local).length >= Object.keys(st.myAnswers || {}).length ? local : st.myAnswers,
    pos: sess.pos || 0,
  };
  return S;
}
const me = () => S.players[S.slot];
const partner = () => S.players[1 - S.slot];

/* ---------- Роутер ---------- */
window.addEventListener("hashchange", route);
async function route() {
  stopPoll();
  const [, page, code] = location.hash.split("/");
  try {
    if (page === "create") return createScreen();
    if (page === "join") return joinScreen((code || "").toUpperCase());
    if (code && !store.session(code)) return joinScreen(code);
    if (page === "lobby") { await loadState(code); return lobbyScreen(); }
    if (page === "quiz") { await loadState(code); return quizScreen(); }
    if (page === "wait") { await loadState(code); return waitScreen(); }
    if (page === "result") { await loadState(code); return S.all ? resultScreen() : waitScreen(); }
    homeScreen();
  } catch (e) {
    render(`${LOGO}<div class="card"><h2>Упс</h2><p>${esc(e.message)}</p><button class="btn" onclick="go('#/')">На главную</button></div>`);
  }
}

/* ---------- Главная ---------- */
function homeScreen() {
  const sessions = Object.entries(store.get().sessions || {});
  render(`${LOGO}
    <div class="hero"><img src="img/couple.webp" alt="Пара"><div class="hero-bubble">Мы уже прошли 💞<br>Теперь ваша очередь</div></div>
    <h1>Тест пары:<br><span class="grad">узнайте правду</span><br>о ваших отношениях</h1>
    <p class="muted">Каждый проходит тест со своего телефона. Один создаёт лобби, второй вводит код — и алгоритм сопоставит ваши ответы.</p>
    <div class="teasers">
      <div class="teaser"><b>🧬</b>Тип привязанности каждого</div>
      <div class="teaser"><b>💞</b>Индекс совместимости</div>
      <div class="teaser"><b>⚔️</b>Баттл из 10 раундов</div>
      <div class="teaser"><b>🗺️</b>Кто лучше знает партнёра</div>
      <div class="teaser"><b>📉</b>Риск расставания</div>
      <div class="teaser"><b>🛠️</b>Инструкция, как всё исправить</div>
    </div>
    <div class="card bonus">
      <div class="tag">🐾 бонус</div>
      <h3 class="h3">Какие вы животные и какой вы мем с котиками</h3>
      <div class="strip">${["an_fox", "an_panda", "cat_cuddle", "an_otter", "cat_sideeye", "an_penguin"].map((f) => `<img src="img/${f}.webp" alt="" loading="lazy">`).join("")}</div>
    </div>
    <button class="btn" onclick="go('#/create')">Создать лобби для пары</button>
    <div style="height:10px"></div>
    <button class="btn ghost" onclick="go('#/join')">У меня есть код</button>
    ${sessions.length ? `<div class="card"><h3 class="h3">Мои тесты</h3>${sessions.reverse().map(([c]) =>
      `<button class="opt" onclick="go('#/lobby/${c}')">Лобби <b>${esc(c)}</b> →</button>`).join("")}</div>` : ""}
    <p class="disclaimer">≈ 10 минут · ${TOTAL_ITEMS} вопросов в ${BLOCKS.length} блоках<br>Основано на теории привязанности, исследованиях Джона Готтмана, модели инвестиций Расбулт и «Большой пятёрке».<br>Результат — оценка по ответам, а не психологическая диагностика.</p>`);
}

/* ---------- Создание / вход ---------- */
function genderPicker() {
  return `<label class="f">Ты</label><div class="seg" id="gender">
    <button type="button" data-g="f" onclick="pickGender(this)">👩 Девушка</button>
    <button type="button" data-g="m" onclick="pickGender(this)">👨 Парень</button></div>`;
}
function pickGender(btn) {
  btn.parentNode.querySelectorAll("button").forEach((b) => b.classList.toggle("sel", b === btn));
}
const chosenGender = () => document.querySelector("#gender .sel")?.dataset.g;

function createScreen() {
  render(`${LOGO}<h2>Создать лобби</h2>
    <p class="muted">Ты получишь код. Отправь его партнёру — и проходите тест одновременно, каждый со своего телефона.</p>
    <label class="f">Твоё имя</label><input class="t" id="name" maxlength="20" placeholder="Например, Маша">
    ${genderPicker()}
    <p class="err" id="err"></p>
    <button class="btn" id="go">Создать</button>`);
  document.getElementById("go").onclick = async () => {
    const name = document.getElementById("name").value.trim(), gender = chosenGender();
    if (!name || !gender) return (document.getElementById("err").textContent = "Введи имя и выбери, кто ты");
    try {
      const r = await api("POST", "/api/lobby", { name, gender });
      store.saveSession(r.code, { token: r.token, slot: r.slot, pos: 0, answers: {} });
      go(`#/lobby/${r.code}`);
    } catch (e) { document.getElementById("err").textContent = e.message; }
  };
}

async function joinScreen(code) {
  render(`${LOGO}<h2>Войти по коду</h2>
    <div id="host" class="muted">Введи код, который прислал партнёр.</div>
    <label class="f">Код лобби</label><input class="t code-in" id="code" maxlength="6" value="${esc(code)}" placeholder="ABC123" autocapitalize="characters">
    <label class="f">Твоё имя</label><input class="t" id="name" maxlength="20">
    ${genderPicker()}
    <p class="err" id="err"></p>
    <button class="btn" id="go">Присоединиться</button>`);
  const codeEl = document.getElementById("code"), hostEl = document.getElementById("host");
  const peek = async () => {
    const c = codeEl.value.trim().toUpperCase();
    if (c.length !== 6) return;
    try {
      const r = await api("GET", `/api/peek?code=${c}`);
      hostEl.innerHTML = r.full ? "⚠️ В этом лобби уже двое." : `<b>${esc(r.host.name)}</b> приглашает тебя пройти тест пары 💌`;
      // предлагаем противоположный пол по умолчанию
      if (!chosenGender()) pickGender(document.querySelector(`#gender [data-g="${r.host.gender === "f" ? "m" : "f"}"]`));
    } catch (e) { hostEl.textContent = e.message; }
  };
  codeEl.oninput = peek; peek();
  document.getElementById("go").onclick = async () => {
    const c = codeEl.value.trim().toUpperCase(), name = document.getElementById("name").value.trim(), gender = chosenGender();
    if (c.length !== 6 || !name || !gender) return (document.getElementById("err").textContent = "Заполни код, имя и выбери, кто ты");
    try {
      const r = await api("POST", "/api/join", { code: c, name, gender });
      store.saveSession(r.code, { token: r.token, slot: r.slot, pos: 0, answers: {} });
      go(`#/lobby/${r.code}`);
    } catch (e) { document.getElementById("err").textContent = e.message; }
  };
}

/* ---------- Лобби ---------- */
function playerChip(i) {
  const p = S.players[i];
  if (!p) return `<div class="pl empty"><div class="av">?</div><div><b>Ждём партнёра…</b><div class="small muted">Отправь код или ссылку</div></div></div>`;
  return `<div class="pl"><img class="av" src="${avatarImg(p.gender)}" alt="" style="border:3px solid ${colorOf(S.players, i)}">
    <div style="flex:1"><b>${esc(p.name)}${i === S.slot ? " (ты)" : ""}</b>
    <div class="mini"><i style="width:${Math.round(p.progress * 100)}%;background:${colorOf(S.players, i)}"></i></div>
    <div class="small muted">${p.done ? "✅ Готово" : p.progress > 0 ? `Отвечает… ${Math.round(p.progress * 100)}%` : p.gender === "f" ? "Ещё не начала" : "Ещё не начал"}</div></div></div>`;
}

function lobbyScreen() {
  const link = `${location.origin}/#/join/${S.code}`;
  const started = Object.keys(S.answers || {}).length > 0;
  render(`${LOGO}
    <div class="card center">
      <div class="small muted">Код вашего лобби</div>
      <div class="bigcode">${S.code}</div>
      <div class="row2"><button class="btn ghost sm" onclick="copyText('${S.code}')">Копировать код</button>
      <button class="btn ghost sm" onclick="shareLink('${link}')">Отправить ссылку</button></div>
    </div>
    <div class="card" id="players">${playerChip(0)}${playerChip(1)}</div>
    <button class="btn" onclick="go('#/${me().done ? "wait" : "quiz"}/${S.code}')">${me().done ? "К результату" : started ? "Продолжить тест" : "Начать тест"}</button>
    <p class="disclaimer">Можно начинать, не дожидаясь партнёра. Ответы партнёра откроются только когда вы оба закончите.</p>`);
  startPoll(() => { const el = document.getElementById("players"); if (el) el.innerHTML = playerChip(0) + playerChip(1); });
}

function startPoll(onUpdate) {
  stopPoll();
  pollTimer = setInterval(async () => {
    try {
      const st = await api("GET", `/api/state?code=${S.code}&token=${S.token}`);
      S.players = st.players; S.all = st.allAnswers;
      onUpdate(st);
    } catch {}
  }, 3000);
}
function copyText(t) { navigator.clipboard?.writeText(t).then(() => toast("Скопировано")); }
function shareLink(url) {
  if (navigator.share) navigator.share({ title: "Пройди со мной тест пары", text: "Пройди со мной тест пары 💞", url }).catch(() => {});
  else copyText(url);
}
function toast(t) {
  const el = document.createElement("div"); el.className = "toast"; el.textContent = t;
  document.body.appendChild(el); setTimeout(() => el.remove(), 1600);
}

/* ---------- Тест ---------- */
const SCREENS = BLOCKS.flatMap((b, bi) => [{ kind: "intro", b, bi }, ...b.items.map((it) => ({ kind: "item", b, bi, it }))]);

function answeredCount() { return Object.keys(S.answers).filter((k) => ITEMS[k]).length; }

function saveAnswer(id, v) {
  S.answers[id] = v;
  store.saveSession(S.code, { answers: S.answers });
  clearTimeout(syncTimer);
  syncTimer = setTimeout(sync, 400);
}
async function sync(done = false) {
  clearTimeout(syncTimer);
  return api("POST", "/api/answers", { code: S.code, token: S.token, answers: S.answers, progress: answeredCount() / TOTAL_ITEMS, done });
}
function setPos(p) { S.pos = p; store.saveSession(S.code, { pos: p }); quizScreen(); }

function quizScreen() {
  if (me().done) return go(`#/wait/${S.code}`);
  if (S.pos >= SCREENS.length) return finish();
  const sc = SCREENS[S.pos];
  const P = partner();
  if (sc.b.needsPartner && !P) return needPartnerScreen();

  const T = (s) => g(s, me().gender, P);
  const head = `${LOGO}
    <div class="qhead"><span class="who" style="background:${colorOf(S.players, S.slot)}">${sc.b.emoji} ${esc(T(sc.b.title))}</span>
      <span class="pchip" id="pchip">${P ? `${esc(P.name)}: ${P.done ? "✅" : Math.round(P.progress * 100) + "%"}` : "партнёр не в лобби"}</span></div>
    <div class="progress"><i style="width:${(answeredCount() / TOTAL_ITEMS) * 100}%"></i></div>`;
  const back = S.pos > 0 ? `<button class="link" onclick="setPos(${S.pos - 1})">← Назад</button>` : "<span></span>";

  if (sc.kind === "intro") {
    render(`${head}<div class="center">
      <div class="big-emoji">${sc.b.emoji}</div>
      <div class="small muted">Блок ${sc.bi + 1} из ${BLOCKS.length}</div>
      <h2 style="margin:8px 0 12px">${esc(T(sc.b.title))}</h2>
      <p class="muted">${esc(T(sc.b.about))}</p></div>
      <button class="btn" onclick="setPos(${S.pos + 1})">Поехали</button>
      <div class="qnav">${back}</div>`);
  } else {
    const it = sc.it, cur = S.answers[it.id];
    let body = "";
    if (it.t === "L" || it.t === "P") {
      const labels = it.t === "L" ? AGREE : PREDICT;
      body = `<div class="likert">${labels.map((l, i) => `<button class="opt ${cur === i + 1 ? "sel" : ""}" onclick="answer('${it.id}', ${i + 1})"><span class="dot d${i + 1}"></span>${l}</button>`).join("")}</div>`;
    } else if (it.t === "C" || it.t === "G") {
      const opts = it.t === "G" ? ITEMS[it.ref].o.map((o) => g(o, P.gender, P)) : it.o.map(T);
      body = opts.map((o, i) => `<button class="opt ${cur === i ? "sel" : ""}" onclick="answer('${it.id}', ${i})">${esc(o)}</button>`).join("");
    } else if (it.t === "N") {
      body = `<div class="nrow"><button class="nb norm ${cur === 1 ? "sel" : ""}" onclick="answer('${it.id}', 1)">👌<br>Норм</button>
        <button class="nb strem ${cur === 0 ? "sel" : ""}" onclick="answer('${it.id}', 0)">🙅<br>Стрём</button></div>`;
    } else if (it.t === "W") {
      const labels = ["Точно я", "Скорее я", "Поровну", `Скорее ${P.name}`, `Точно ${P.name}`];
      body = labels.map((l, i) => `<button class="opt ${cur === i ? "sel" : ""}" onclick="answer('${it.id}', ${i})">${esc(l)}</button>`).join("");
    } else if (it.t === "M") {
      const sel = Array.isArray(cur) ? cur : [];
      body = `<div class="chips">${it.o.map((o, i) => `<button class="chip ${sel.includes(i) ? "sel" : ""}" onclick="toggleMulti('${it.id}', ${i}, ${it.max})">${esc(T(o))}</button>`).join("")}</div>
        <button class="btn" ${sel.length ? "" : "disabled"} onclick="setPos(${S.pos + 1})">Далее</button>`;
    } else if (it.t === "T") {
      body = `<textarea class="t" id="txt" maxlength="300" rows="4" placeholder="Напиши пару слов…">${esc(cur || "")}</textarea>
        <button class="btn" onclick="saveText('${it.id}')">Далее</button>
        <button class="link" style="width:100%" onclick="saveText('${it.id}', true)">Пропустить</button>`;
    }
    render(`${head}<p class="q">${esc(T(it.q))}</p>${body}<div class="qnav">${back}</div>`);
  }
  startPoll(() => {
    const el = document.getElementById("pchip"), p = partner();
    if (el && p) el.textContent = `${p.name}: ${p.done ? "✅" : Math.round(p.progress * 100) + "%"}`;
  });
}

function answer(id, v) {
  saveAnswer(id, v);
  document.querySelectorAll(".opt, .nb").forEach((b) => b.classList.remove("sel"));
  event?.currentTarget?.classList.add("sel");
  setTimeout(() => setPos(S.pos + 1), 200);
}
function toggleMulti(id, i, max) {
  let sel = Array.isArray(S.answers[id]) ? [...S.answers[id]] : [];
  const it = ITEMS[id], noneIdx = it.o.findIndex((o) => o.startsWith("Ничего"));
  if (sel.includes(i)) sel = sel.filter((x) => x !== i);
  else if (i === noneIdx) sel = [i];
  else { sel = sel.filter((x) => x !== noneIdx); if (sel.length < max) sel.push(i); else return toast(`Максимум ${max}`); }
  saveAnswer(id, sel);
  quizScreen();
}
function saveText(id, skip) {
  saveAnswer(id, skip ? "" : document.getElementById("txt").value.trim().slice(0, 300));
  setPos(S.pos + 1);
}

function needPartnerScreen() {
  render(`${LOGO}<div class="center"><div class="big-emoji">⏳</div><h2>Дальше — вопросы про партнёра</h2>
    <p class="muted">Следующие блоки зависят от партнёра. Ждём, пока партнёр зайдёт в лобби по коду:</p>
    <div class="bigcode">${S.code}</div>
    <button class="btn ghost" onclick="shareLink('${location.origin}/#/join/${S.code}')">Отправить ссылку</button></div>`);
  startPoll(() => { if (partner()) quizScreen(); });
}

async function finish() {
  const missing = SCREENS.findIndex((s) => s.kind === "item" && !(s.it.id in S.answers));
  if (missing >= 0) { toast("Остался неотвеченный вопрос"); return setPos(missing); }
  await sync(true);
  S.players[S.slot].done = true;
  go(`#/wait/${S.code}`);
}

/* ---------- Ожидание ---------- */
function waitScreen() {
  if (S.all) return go(`#/result/${S.code}`);
  if (!me().done) return go(`#/quiz/${S.code}`);
  const steps = ["Считаем тип привязанности", "Ищем «всадников» Готтмана", "Оцениваем модель инвестиций", "Сверяем карты любви", "Подбираем архетип пары"];
  render(`${LOGO}<div class="center"><div class="loader"></div>
    <h2>Ты всё ${me().gender === "f" ? "ответила" : "ответил"}!</h2><p class="muted">Ждём, пока закончит ${esc(partner()?.name || "партнёр")}. Результат откроется автоматически.</p></div>
    <div class="card" id="players">${playerChip(0)}${playerChip(1)}</div>
    <ul class="steps">${steps.map((s) => `<li>${s}</li>`).join("")}</ul>`);
  app.querySelectorAll(".steps li").forEach((li, i) => setTimeout(() => li.classList.add("done"), 500 * (i + 1)));
  startPoll((st) => {
    const el = document.getElementById("players"); if (el) el.innerHTML = playerChip(0) + playerChip(1);
    if (st.allAnswers) { stopPoll(); store.saveSession(S.code, { all: st.allAnswers, players: st.players }); go(`#/result/${S.code}`); }
  });
}

/* ---------- Результат ---------- */
function ring(v, size, stroke, col) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  return `<div class="ring" style="width:${size}px;height:${size}px">
    <svg width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="#e7e2fa" stroke-width="${stroke}"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${col}" stroke-width="${stroke}" stroke-linecap="round"
      stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - v / 100)}"/></svg>
    <div class="val" style="font-size:${size / 4.2}px">${v}%</div></div>`;
}
const goodCol = (v, good) => { const x = good ? v : 100 - v; return x >= 65 ? "var(--green)" : x >= 40 ? "#ffad33" : "var(--red)"; };
let SEC = 0; // номера разделов результата идут по порядку автоматически
const sec = (_, title, sub) => `<div class="sec-head"><span class="num">${++SEC}</span><h2>${title}</h2></div>${sub ? `<p class="muted sub">${sub}</p>` : ""}`;
const avatarImg = (gender) => (gender === "f" ? "img/girl.webp" : "img/boy.webp");
const items = (list) => list.map(([ic, t, d]) => `<div class="item"><div class="ic">${ic}</div><div><b>${esc(t)}</b><p>${esc(d)}</p></div></div>`).join("");
const bar = (v, col) => `<div class="axis"><i style="width:${Math.round(v * 100)}%;background:${col}"></i></div>`;

function verdict(c) {
  if (c >= 82) return ["Поздравляем!", "Вы отлично подходите друг другу."];
  if (c >= 68) return ["Крепкая пара", "Хорошая основа и понятные точки роста."];
  if (c >= 54) return ["Есть над чем работать", "Притяжение есть, но и острых углов хватает."];
  if (c >= 40) return ["Сложный, но живой союз", "Придётся постараться — и это может того стоить."];
  return ["Красная зона", "Сейчас вы чаще раните друг друга, чем поддерживаете."];
}

function resultScreen() {
  SEC = 0;
  const R = analyze(S.players, S.all[0], S.all[1]);
  const pl = S.players, N = pl.map((p) => esc(p.name)), C = [0, 1].map((i) => colorOf(pl, i));
  const nm = (i) => `<b style="color:${C[i]}">${N[i]}</b>`;
  const [vh, vt] = verdict(R.compat);
  const P = R.P;
  const flagW = (k) => (P[0].flags[k] === P[1].flags[k] ? null : P[0].flags[k] > P[1].flags[k] ? 0 : 1);
  const gW = flagW("g"), rW = flagW("r");
  const top = STRENGTHS[R.strengths[0]];
  const verb = (i, m, f) => (pl[i].gender === "f" ? f : m);

  const presserHtml = R.presser.who === null
    ? `<div class="center big-emoji sm">🕊️</div><p>Никто! У вас здоровые границы: вы почти не давите друг на друга критикой, презрением, контролем или манипуляциями.</p>`
    : R.presser.who === "both"
    ? `<div class="center big-emoji sm">🤼</div><p>Оба понемногу. Вы по очереди перетягиваете одеяло. Раз оба — то и менять это проще вдвоём.</p>`
    : `<p class="display center" style="font-size:26px;color:${C[R.presser.who]}">${N[R.presser.who]}</p>
       <p>По ответам ${N[R.presser.who]} чаще давит на партнёра — через ${esc(R.presser.how)}. Это не ярлык, а сигнал: как это исправить, смотрите в инструкции.</p>`;

  const gapsHtml = R.gaps.length ? R.gaps.sort((a, b) => b.diff - a.diff).map((x) => {
    const ok = x.diff === 0 ? "🎯" : x.diff === 1 ? "👌" : "😮";
    return `<div class="item"><div class="ic">${ok}</div><div><b>«${esc(g(x.stmt, pl[x.j].gender, pl[x.i]))}»</b>
      <p>${x.diff === 0
        ? `${N[x.i]} ${verb(x.i, "угадал", "угадала")}: ${N[x.j]} ${verb(x.j, "ответил", "ответила")} «${AGREE[x.real - 1].toLowerCase()}».`
        : `${N[x.i]} ${verb(x.i, "думал", "думала")}, что ${N[x.j]} ответит «${AGREE[x.guess - 1].toLowerCase()}», а на самом деле — «${AGREE[x.real - 1].toLowerCase()}».`}</p></div></div>`;
  }).join("") : `<p class="muted">Нет данных.</p>`;

  const picks = (i, id, emoji) => {
    const sel = R.ans[i][id] || [];
    return sel.length ? `<div class="chips">${sel.map((k) => `<span class="chip sel">${emoji[k]} ${esc(ITEMS[id].o[k])}</span>`).join("")}</div>` : `<p class="muted">—</p>`;
  };
  const words = (i, id) => R.ans[i][id] ? `<blockquote>${esc(R.ans[i][id])}</blockquote>` : `<p class="muted small">${N[i]} ${verb(i, "решил", "решила")} промолчать 🤐</p>`;
  const scaleRows = [["Тревожность", "anx"], ["Избегание", "avo"], ["Критика", "crit"], ["Презрение", "cont"], ["Молчанка", "stw"], ["Примирение", "rep"],
    ["Удовлетворённость", "sat"], ["Преданность", "com"], ["Доверие", "tru"], ["Ревность", "jeal"], ["Эмоц. неустойчивость", "neu"], ["Доброжелательность", "agr"]];

  render(`${LOGO}
  <div class="hero-res"><img src="img/couple.webp" alt=""><div>
    <h1>Результат<br><span class="grad">вашей пары</span></h1>
    <p class="muted">${nm(0)} + ${nm(1)}: вот что показали ваши ответы</p></div></div>

  <div class="card">
    ${sec(1, "Ваша совместимость")}
    <div class="ring-wrap">${ring(R.compat, 130, 14, "var(--pink)")}<div><b style="font-size:18px">${vh}</b><p class="muted" style="margin:6px 0 0">${vt}</p></div></div>
    <div class="styles">${P.map((p, i) => `<div class="style-box">
      <div class="nm" style="color:${C[i]}">${N[i]}</div>
      <div class="st">${STYLES[p.style].emoji} ${STYLES[p.style].name}</div>
      <div class="small muted">${STYLES[p.style].short}</div>
      <div class="small" style="margin-top:8px">Тревожность ${p.anxRaw.toFixed(1)}/5</div>${bar(p.anx, "var(--pink)")}
      <div class="small">Избегание ${p.avoRaw.toFixed(1)}/5</div>${bar(p.avo, "var(--violet)")}
    </div>`).join("")}</div>
  </div>

  <div class="card">${sec(2, "Архетип вашей пары")}
    <div class="tag">${R.arch.emoji} архетип</div><h3 class="arch-title display">${R.arch.name}</h3><p>${R.arch.desc}</p></div>
  <div class="card"><div class="tag green">💪 ваша суперсила</div><h3 class="arch-title display">${R.arch.power[0]}</h3><p>${R.arch.power[1]}</p></div>
  <div class="card"><div class="tag red">⚠️ ваша зона риска</div><h3 class="arch-title display">${R.arch.risk[0]}</h3><p>${R.arch.risk[1]}</p></div>
  <div class="card dark title-badge"><div>Вы получили звание:</div><div class="display">${R.arch.title}</div></div>

  <div class="card">${sec(0, "Какие вы животные", "По образу жизни и характеру из ваших ответов.")}
    <div class="animals">${R.animals.map((k, i) => `<div class="animal">
      <img src="${ANIMALS[k].img}" alt="${ANIMALS[k].name}" loading="lazy">
      <div class="small" style="color:${C[i]};font-weight:800">${N[i]}</div>
      <div class="display" style="font-size:18px;margin:2px 0 6px">${ANIMALS[k].name}</div>
      <p class="small">${esc(g(ANIMALS[k].text, pl[i].gender))}</p></div>`).join("")}</div>
    ${R.animals[0] === R.animals[1] ? `<p class="center"><b>Два одинаковых зверя — вы буквально одной породы 🐾</b></p>` : ""}</div>

  <div class="card">${sec(0, "Какой вы мем с котиками", "Ваш общий вайб в одной картинке.")}
    <img class="meme" src="${CAT_MEMES[R.catMeme].img}" alt="${CAT_MEMES[R.catMeme].name}" loading="lazy">
    <h3 class="arch-title display" style="margin-top:14px">${CAT_MEMES[R.catMeme].name}</h3>
    <p>${CAT_MEMES[R.catMeme].text}</p></div>

  <div class="card">${sec(3, "Анатомия вашей пары")}
    <div class="metrics">${R.metrics.map(([l, v, good]) => `<div class="metric">${ring(v, 74, 8, goodCol(v, good))}<div class="lbl">${l}</div></div>`).join("")}</div></div>

  <div class="card">${sec(4, "Кто чаще давит в паре?", "Критика, презрение, манипуляции и контроль по ответам каждого.")}${presserHtml}</div>

  <div class="card">${sec(5, `Баттл: ${N[0]} vs ${N[1]}`, "Половина веса — измеренные шкалы, половина — как вы сами видите друг друга.")}
    <div class="legend"><span style="color:${C[0]}">${N[0]}</span><span style="color:${C[1]}">${N[1]}</span></div>
    ${R.battles.map((b) => `<div class="battle-row"><div class="lbl">${b.label}</div>
      <div class="bar"><div style="width:${b.a}%;background:${C[0]}">${b.a}%</div><div style="width:${b.b}%;background:${C[1]};justify-content:flex-end">${b.b}%</div></div>
      ${b.note ? `<div class="note">${esc(b.note)}</div>` : ""}</div>`).join("")}</div>

  <div class="card">${sec(6, "Флагометр пары", "Сколько грин и ред флагов было в ваших ответах.")}
    <div class="flags">${P.map((p, i) => `<div class="flag g"><div class="small" style="color:${C[i]};font-weight:800">${N[i]}</div><div class="n">${p.flags.g}</div>грин флагов</div>`).join("")}
      ${P.map((p, i) => `<div class="flag r"><div class="small" style="color:${C[i]};font-weight:800">${N[i]}</div><div class="n">${p.flags.r}</div>ред флагов</div>`).join("")}</div>
    <p>🟢 Звание «Грин флаг пары»: <b>${gW === null ? "ничья" : N[gW]}</b><br>
       🔴 Звание «Ред флаг пары»: <b>${rW === null ? (P[0].flags.r === 0 ? "никто 🎉" : "ничья") : N[rW]}</b></p></div>

  <div class="card">${sec(7, "Как вы видите друг друга", `Угадали ли вы, что ответит партнёр. Точность: ${N[0]} — ${Math.round(R.acc[0] * 100)}%, ${N[1]} — ${Math.round(R.acc[1] * 100)}%.`)}${gapsHtml}</div>

  <div class="card dark">${sec(8, "Прогноз")}
    <div class="prob"><div>Вероятность частых ссор<b>${R.quarrel}%</b></div><div>Риск расставания<b>${R.risk}%</b></div></div>
    <p><b>Сколько проживут отношения:</b> ${R.forecast[0]}<br>${R.forecast[1]}</p>
    ${R.issuesMild
      ? `<p><b>Серьёзных угроз не видно.</b> Самое уязвимое место — ${RISKS[R.mainRisk].t.toLowerCase()}, но и оно в норме.</p>`
      : `<p><b>Возможная причина расставания — ${RISKS[R.mainRisk].t.toLowerCase()}.</b> ${RISKS[R.mainRisk].why}</p>`}
    <p class="small" style="opacity:.75">Оценка по факторам из исследований, а не предсказание судьбы.</p></div>

  <div class="card">${sec(9, R.issuesMild ? "Профилактика: что беречь" : "Инструкция: как вам всё исправить")}${items(R.issues.map((k) => ["🛠️", RISKS[k].t, RISKS[k].fix]))}</div>

  <div class="card">${sec(10, "Ваши сильные стороны")}${items(R.strengths.map((k) => STRENGTHS[k]))}</div>
  <div class="card dark center"><div class="small">Почему другие пары вам завидуют?</div><div class="big-emoji sm">${top[0]}</div><div class="display" style="font-size:20px">${top[1]}</div><p>${top[2]} Это ваш козырь — берегите его в кризисы.</p></div>

  <div class="card">${sec(11, "Что о вас говорят за спиной", "Шутливый блок 😏")}${R.gossip.slice(0, 2).map((x) => `<blockquote>${x}</blockquote>`).join("")}</div>

  <div class="card">${sec(12, "Ваш сексуальный ритм")}
    <div class="rhythm">${P.map((p, i) => `<div class="pin" style="left:${Math.round(6 + p.lib * 88 + (R.libGap < 0.08 ? (i ? 4 : -4) : 0))}%;background:${C[i]}">${esc(pl[i].name[0])}</div>`).join("")}</div>
    <div class="rhythm-l"><span>← Слабое влечение</span><span>Сильное влечение →</span></div>
    <p>${R.libGap < 0.25 ? "❤️ Ваш ритм почти совпадает — отличная новость!" : "❤️ У вас разный ритм — это нормально, главное — говорить об этом."}
    Удовлетворённость близостью: ${N[0]} — ${P[0].sexsatRaw}/5, ${N[1]} — ${P[1].sexsatRaw}/5.</p></div>

  <div class="card">${sec(13, "Уязвимость пары к изменам")}
    <div class="ring-wrap">${ring(R.cheat, 100, 12, goodCol(R.cheat, false))}
    <p class="small muted" style="margin:0">Считается по факторам риска из исследований: низкая преданность, ощущение лёгких альтернатив, неудовлетворённость близостью и отношениями, избегание. Это не вероятность того, что кто-то изменяет, а то, насколько пара защищена.</p></div></div>

  <div class="card">${sec(14, "Что раздражает партнёра")}
    ${[0, 1].map((i) => `<p class="pick-h">${nm(i)} ${verb(i, "отметил", "отметила")}:</p>${picks(i, "annoy", ANNOY_EMOJI)}`).join("")}</div>

  <div class="card">${sec(15, "За что вы любите и цените друг друга", "Самый тёплый блок 💗")}
    ${[0, 1].map((i) => `<p class="pick-h">${nm(i)} ценит в партнёре:</p>${picks(i, "value", VALUE_EMOJI)}
      <p class="small muted" style="margin:10px 0 0">${N[i]} о партнёре:</p>${words(i, "t1")}
      <p class="small muted" style="margin:10px 0 0">${N[i]} хочет, чтобы партнёр чаще:</p>${words(i, "t2")}`).join("<hr>")}</div>

  <div class="card">${sec(16, "Методика и ваши шкалы", "Прозрачно: из чего сложился результат.")}
    <div class="scales"><div></div><div style="color:${C[0]}">${N[0]}</div><div style="color:${C[1]}">${N[1]}</div>
      ${scaleRows.map(([l, k]) => `<div class="small">${l}</div><div>${bar(P[0][k], C[0])}</div><div>${bar(P[1][k], C[1])}</div>`).join("")}</div>
    <details><summary>Научные источники</summary><ul class="src">${SOURCES.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>
    <p class="small muted">Утверждения теста — авторские адаптации этих методик, поэтому результат — обоснованная оценка, а не клиническая диагностика.</p></details></div>

  <div class="row2"><button class="btn" onclick="shareLink('${location.origin}')">Позвать друзей</button>
    <button class="btn ghost" onclick="go('#/')">На главную</button></div>
  <p class="disclaimer">*Результаты носят развлекательный и ознакомительный характер и не являются психологической диагностикой или профессиональной рекомендацией. Если в отношениях есть страх, насилие или давление — обратитесь к специалисту.</p>`);
}

route();
