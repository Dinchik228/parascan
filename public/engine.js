/* =========================================================================
   АЛГОРИТМ ПараСкан
   1. Шкалы: среднее по утверждениям (с учётом обратных), 1..5 → 0..1.
   2. Тип привязанности: деление по середине шкалы (>3 из 5 = высокий),
      как принято для двухосевой модели ECR-R (тревожность × избегание).
   3. Индекс отношений: веса взяты по порядку величины связей из метаанализов
      (удовлетворённость и преданность → привязанность → «всадники» Готтмана →
      доверие, ценности, близость → личность → вайб). Слабые предикторы
      (сходство характеров, юмор) весят мало — как и в исследованиях.
   4. Риск расставания — логистическая модель на тех же предикторах
      (модель инвестиций + презрение/молчанка по Готтману). Это оценка,
      а не клинический прогноз.
   Одинаковые ответы всегда дают одинаковый результат.
   ========================================================================= */

const ITEMS = {};
BLOCKS.forEach((b) => b.items.forEach((it) => (ITEMS[it.id] = it)));
const SCALE_KEYS = [...new Set(Object.values(ITEMS).filter((i) => i.t === "L").map((i) => i.k))];

const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const sig = (z) => 1 / (1 + Math.exp(-z));
const mean = (...a) => a.reduce((s, x) => s + x, 0) / a.length;
const pct = (v, lo = 3, hi = 97) => Math.round(clamp(v * 100, lo, hi));

function likert(ans, id) {
  const v = ans[id], it = ITEMS[id];
  if (typeof v !== "number") return null;
  return it.rev ? 6 - v : v;
}

function profile(ans) {
  const p = { flags: { g: 0, r: 0 } };
  const acc = {};
  for (const id in ITEMS) {
    const it = ITEMS[id];
    if (it.t === "L") {
      const v = likert(ans, id);
      if (v == null) continue;
      (acc[it.k] = acc[it.k] || []).push(v);
      if (it.fl) {
        const raw = ans[id];
        if (it.fl === "bad") { if (raw >= 4) p.flags.r++; else if (raw === 1) p.flags.g++; }
        else { if (raw >= 4) p.flags.g++; else if (raw <= 2) p.flags.r++; }
      }
    }
    if (it.t === "N" && it.red && typeof ans[id] === "number") {
      if (ans[id] === 1) p.flags.r++; else p.flags.g++;
    }
  }
  SCALE_KEYS.forEach((k) => {
    const a = acc[k];
    p[k] = a && a.length ? (mean(...a) - 1) / 4 : 0.5;
    p[k + "Raw"] = a && a.length ? mean(...a) : 3;
  });
  p.style = p.anxRaw > 3 && p.avoRaw > 3 ? "F" : p.anxRaw > 3 ? "A" : p.avoRaw > 3 ? "V" : "S";
  p.insec = 0.45 * p.anx + 0.55 * p.avo;
  p.hors = (p.crit + 1.5 * p.cont + p.def + p.stw) / 4.5; // презрение весит больше
  p.lib = LIB_LEVEL[ans.lib ?? 2];
  p.ctlNorm = mean(ans.nm1 === 1 ? 1 : 0, ans.nm6 === 1 ? 1 : 0);
  p.pressure = (p.crit + 1.5 * p.cont + p.man + 0.5 * p.jeal + p.ctlNorm) / 5;
  // Уязвимость к изменам: низкая преданность, привлекательные альтернативы,
  // неудовлетворённость сексом и отношениями, избегание (Mark et al., 2011; Drigotas et al., 1999)
  p.cheat = sig(-3.6 +2.2 * (1 - p.com) + 1.6 * p.alt + 1.2 * (1 - p.sexsat) + 0.8 * p.avo + 0.6 * (1 - p.sat));
  return p;
}

function archetypeKey(a, b) {
  return ARCHETYPES[a + b] ? a + b : b + a;
}

/* Насколько хорошо person знает partner (карта любви) */
function mapAccuracy(mine, theirs) {
  let s = 0, n = 0;
  ["f1", "f2", "f3"].forEach((f) => {
    if (typeof mine["g" + f] === "number" && typeof theirs[f] === "number") { s += mine["g" + f] === theirs[f] ? 1 : 0; n++; }
  });
  [["pr1", "sa1"], ["pr2", "je1"], ["pr3", "co1"]].forEach(([p, ref]) => {
    if (typeof mine[p] === "number" && typeof theirs[ref] === "number") {
      const d = Math.abs(mine[p] - theirs[ref]);
      s += d === 0 ? 1 : d === 1 ? 0.6 : d === 2 ? 0.2 : 0; n++;
    }
  });
  return n ? s / n : 0.5;
}

function analyze(players, ans0, ans1) {
  const ans = [ans0, ans1];
  const P = ans.map(profile);
  const [A, B] = P;
  const names = players.map((p) => p.name);
  const arch = ARCHETYPES[archetypeKey(A.style, B.style)];

  // Совпадения
  const pick = (id, i) => (typeof ans[i][id] === "number" ? ans[i][id] : 0);
  const kids = KIDS_MATCH[pick("kids", 0)][pick("kids", 1)];
  const money = MONEY_MATCH[pick("money", 0)][pick("money", 1)];
  const goal = GOAL_MATCH[pick("goal", 0)][pick("goal", 1)];
  const humor = HUMOR_MATCH[pick("hum", 0)][pick("hum", 1)];
  const normIds = BLOCKS.find((b) => b.id === "norm").items.map((i) => i.id);
  const normSame = normIds.filter((id) => ans0[id] === ans1[id]).length;
  const normsSim = normSame / normIds.length;
  const values = 0.35 * kids + 0.2 * money + 0.25 * goal + 0.2 * normsSim;
  const libGap = Math.abs(A.lib - B.lib);
  const sexComp = 0.5 * (1 - libGap) + 0.5 * mean(A.sexsat, B.sexsat);
  const vibe = 0.5 * (1 - Math.abs(A.ext - B.ext)) + 0.5 * humor;
  const trust = mean(A.tru, B.tru) * (1 - 0.3 * mean(A.jeal, B.jeal));
  const acc = [mapAccuracy(ans0, ans1), mapAccuracy(ans1, ans0)];

  const satMin = Math.min(A.sat, B.sat), comMin = Math.min(A.com, B.com);
  const sat = 0.6 * mean(A.sat, B.sat) + 0.4 * satMin;
  const com = 0.6 * mean(A.com, B.com) + 0.4 * comMin;
  const horsM = mean(A.hors, B.hors);
  const rep = mean(A.rep, B.rep);

  // Индекс отношений (веса — по силе связей из метаанализов)
  const index =
    0.22 * sat + 0.12 * com + 0.16 * (1 - horsM) + 0.06 * rep +
    0.12 * (1 - mean(A.insec, B.insec)) + 0.08 * trust + 0.08 * values +
    0.06 * sexComp + 0.05 * (1 - mean(A.neu, B.neu)) + 0.02 * mean(A.agr, B.agr) + 0.03 * vibe;
  const compat = pct(index, 5, 98);

  // Риск расставания: «слабое звено» решает — берём минимумы и максимумы
  // Калибровка: все ответы «отчасти» ≈ 40%, уверенно хорошая пара ≈ 10%
  const risk = sig(-3.4 +2.6 * (1 - comMin) + 1.8 * (1 - satMin) + 1.2 * Math.max(A.alt, B.alt) +
    1.6 * Math.max(A.cont, B.cont) + 0.8 * Math.max(A.stw, B.stw) + 0.6 * Math.max(A.insec, B.insec) -
    0.8 * rep - 0.6 * mean(A.inv, B.inv));
  const quarrel = sig(-1.5 + 1.5 * horsM + 1.2 * mean(A.neu, B.neu) + 0.8 * mean(A.jeal, B.jeal) +
    0.8 * mean(A.anx, B.anx) - 1.0 * rep + 1.0 * (1 - values));
  const cheat = Math.max(A.cheat, B.cheat);

  const metrics = [
    ["Доверие в паре", pct(trust), true],
    ["Риск расставания", pct(risk), false],
    ["Сексуальная совместимость", pct(sexComp), true],
    ["Уровень токсичности", pct(horsM * 1.15), false],
    ["Удовлетворённость", pct(sat), true],
    ["Совпадение ценностей", pct(values), true],
    ["Совпадение вайба", pct(vibe), true],
    ["Совпадение границ", pct(normsSim), true],
    ["Знание друг друга", pct(mean(...acc)), true],
  ];

  // Баттл: измеренное + как каждый видит пару
  const lean = (id) => {
    const v0 = ans0[id], v1 = ans1[id];
    if (typeof v0 !== "number" || typeof v1 !== "number") return null;
    const s0 = (2 - v0) / 2, s1 = (2 - v1) / 2; // +1 = «точно я»
    return { p: 0.5 + 0.25 * (s0 - s1), s0, s1 };
  };
  const row = (label, a, b, wid) => {
    const e = 0.05, m = a == null ? null : (a + e) / (a + b + 2 * e);
    const l = wid ? lean(wid) : null;
    let share = m != null && l ? 0.5 * m + 0.5 * l.p : m != null ? m : l ? l.p : 0.5;
    let note = "";
    if (l) {
      if (l.s0 > 0 && l.s1 > 0) note = "каждый уверен, что это он сам 😅";
      else if (l.s0 < 0 && l.s1 < 0) note = "каждый уверен, что это партнёр 😅";
      else if (l.s0 > 0 && l.s1 < 0) note = `оба согласны: ${names[0]}`;
      else if (l.s0 < 0 && l.s1 > 0) note = `оба согласны: ${names[1]}`;
    }
    const a0 = Math.round(share * 100);
    return { label, a: a0, b: 100 - a0, note };
  };
  const love = (p) => mean(p.com, p.inv, p.sat);
  const battles = [
    row("Кто сильнее любит?", love(A), love(B), "w1"),
    row("Кто в паре реально «главный»?", null, null, "w2"),
    row("Кто первым идёт мириться?", A.rep, B.rep, "w3"),
    row("Кто ревнивее?", A.jeal, B.jeal, "w4"),
    row("Кто чаще обижается?", mean(A.man, A.neu), mean(B.man, B.neu), "w5"),
    row("Кто душнила?", mean(A.con, A.crit), mean(B.con, B.crit), "w6"),
    row("Кто токсичнее?", A.hors, B.hors),
    row("Кто лучше знает партнёра?", acc[0], acc[1]),
    row("Кто мудрее?", mean(A.rep, 1 - A.neu, A.agr), mean(B.rep, 1 - B.neu, B.agr)),
    row("Кто больше боится потерять другого?", A.anx, B.anx),
  ];

  // Кто чаще давит
  const pMax = Math.max(A.pressure, B.pressure);
  let presser;
  if (pMax < 0.35) presser = { who: null };
  else if (Math.abs(A.pressure - B.pressure) < 0.08) presser = { who: "both" };
  else {
    const w = A.pressure > B.pressure ? 0 : 1, p = P[w];
    const how = [["критику", p.crit], ["презрение и сарказм", p.cont * 1.2], ["обиды и манипуляции", p.man], ["ревность и контроль", mean(p.jeal, p.ctlNorm)]]
      .sort((x, y) => y[1] - x[1]).slice(0, 2).map((x) => x[0]).join(" и ");
    presser = { who: w, how };
  }

  // Факторы риска (острота 0..1)
  const sev = {
    cont: Math.max(A.cont, B.cont) * 1.3, crit: Math.max(A.crit, B.crit), stw: Math.max(A.stw, B.stw),
    def: Math.max(A.def, B.def) * 0.8, com: (1 - comMin) * 1.2, sat: 1 - satMin, alt: Math.max(A.alt, B.alt) * 0.8,
    anx: Math.max(A.anx, B.anx) * 0.9, avo: Math.max(A.avo, B.avo) * 0.9,
    jeal: Math.max(A.jeal, B.jeal, A.ctlNorm, B.ctlNorm) * 0.9, val: 1 - values,
    sex: Math.max(1 - mean(A.sexsat, B.sexsat), libGap), rep: 1 - rep, neu: Math.max(A.neu, B.neu) * 0.8,
    man: Math.max(A.man, B.man) * 0.8,
  };
  const sorted = Object.entries(sev).sort((x, y) => y[1] - x[1]);
  let issues = sorted.filter(([, s]) => s > 0.45).slice(0, 4).map(([k]) => k);
  const issuesMild = !issues.length; // серьёзных проблем нет — даём профилактику
  if (issuesMild) issues = sorted.slice(0, 2).map(([k]) => k);
  const mainRisk = sorted[0][0];

  const strScores = {
    rep, tru: mean(A.tru, B.tru), val: values, hum: humor, sex: sexComp, com: comMin, tox: 1 - Math.max(A.hors, B.hors),
    map: mean(...acc), sec: A.style === "S" && B.style === "S" ? 1 : 0, norm: normsSim, sat: satMin,
  };
  let strengths = Object.entries(strScores).sort((x, y) => y[1] - x[1]).filter(([, s]) => s >= 0.72).slice(0, 4).map(([k]) => k);
  if (!strengths.length) strengths = Object.entries(strScores).sort((x, y) => y[1] - x[1]).slice(0, 1).map(([k]) => k);

  // Как вы видите друг друга: расхождения предсказаний
  const gaps = [];
  [[0, 1], [1, 0]].forEach(([i, j]) => {
    [["pr1", "sa1"], ["pr2", "je1"], ["pr3", "co1"]].forEach(([p, ref]) => {
      const guess = ans[i][p], real = ans[j][ref];
      if (typeof guess === "number" && typeof real === "number")
        gaps.push({ i, j, stmt: ITEMS[ref].q, guess, real, diff: Math.abs(guess - real) });
    });
  });

  // Что говорят за спиной (шутливый блок)
  const gossip = [];
  if (A.ext > 0.6 && B.ext > 0.6) gossip.push("Самая громкая пара в любой компании — с вами точно не скучно.");
  if (A.ext < 0.4 && B.ext < 0.4) gossip.push("Загадочная пара: вас редко видно на тусовках, и все гадают, чем вы там занимаетесь вдвоём.");
  if (horsM > 0.5) gossip.push("Друзья тайно делают ставки, кто из вас первым хлопнет дверью на следующей вечеринке.");
  if (satMin > 0.75 && horsM < 0.35) gossip.push("«Ну почему у нас не так?» — это про вас шепчутся знакомые пары.");
  if (humor >= 0.8) gossip.push("Говорят, у вас свой язык шуток и мемов, который никто, кроме вас, не понимает.");
  if (mean(A.jeal, B.jeal) > 0.6) gossip.push("Шутят, что у вас геолокация друг друга включена круглосуточно.");
  if (normsSim < 0.5) gossip.push("Друзья давно заметили: вы спорите даже о том, что считать нормальным.");
  if (!gossip.length) gossip.push("Говорят, вы удивительно гармонично смотритесь вместе — даже немного бесит.");

  const score = compat - risk * 40;
  const forecast =
    score > 55 ? ["10+ лет и дальше", "Если сохраните то, что уже есть, у вас все шансы стать парой, которая празднует серебряную свадьбу."] :
    score > 40 ? ["5–10 лет", "Хороший фундамент. Проработайте слабые места из инструкции — и срок можно смело продлевать."] :
    score > 25 ? ["2–5 лет", "Чувства есть, но и напряжения хватает. Без изменений отношения начнут уставать примерно через пару лет."] :
    ["До года, если ничего не менять", "Сейчас вы больше раните друг друга, чем поддерживаете. Но вы это увидели — значит, ещё можно всё развернуть."];

  return {
    P, names, players, ans, arch, compat,
    animals: [animalOf(A, ans0), animalOf(B, ans1)], catMeme: catMemeOf(A, B, ans0, ans1), risk: pct(risk), quarrel: pct(quarrel), cheat: pct(cheat),
    metrics, battles, presser, issues, issuesMild, mainRisk, strengths, gaps, gossip, forecast, acc, libGap, normsSim,
  };
}

/* =========================================================================
   БОНУС: животное (на каждого) и котики-мем (на пару).
   Считаются из бонус-вопросов и уже измеренных шкал (экстраверсия,
   тревожность, избегание, эмоциональность, конфликты, преданность).
   Каждый балл нормируется на максимум, чтобы у всех вариантов были равные шансы.
   ========================================================================= */
const is = (v, ...opts) => (opts.includes(v) ? 1 : 0);

function animalOf(p, a) {
  const raw = {
    panda: [(1 - p.ext) * 1.2 + (1 - p.neu) * 0.8 + is(a.x2, 3) + is(a.f1, 0) * 0.6 + is(a.x3, 0, 2) * 0.3, 3.9],
    wolf: [p.com * 1.2 + (1 - p.anx) * 0.6 + p.agr * 0.3 + is(a.w2, 0, 1) * 0.6 + p.tru * 0.3, 3.2],
    fox: [p.ext * 1.2 + is(a.hum, 1) * 0.7 + p.man * 0.5 + is(a.x2, 1) * 0.6 + is(a.f1, 1) * 0.4, 3.4],
    otter: [p.anx * 0.8 + is(a.f2, 0) * 0.8 + is(a.x3, 0) * 0.6 + p.ext * 0.4 + is(a.hum, 2) * 0.3, 2.5],
    owl: [is(a.x1, 0) + p.con * 0.6 + (1 - p.ext) * 0.5 + is(a.hum, 3) * 0.6, 2.7],
    cat: [p.avo * 1.4 + p.alt * 0.4 + is(a.f2, 2) * 0.6 + is(a.x3, 2) * 0.4, 2.8],
    penguin: [p.com * 0.8 + p.sat * 0.6 + p.tru * 0.5 + is(a.kids, 0) * 0.25 + is(a.goal, 0) * 0.25, 2.4],
    hedgehog: [p.neu + p.avo * 0.5 + p.crit * 0.5 + (1 - p.agr) * 0.6 + p.stw * 0.3, 3.1],
  };
  return Object.entries(raw).map(([k, [s, max]]) => [k, s / max]).sort((x, y) => y[1] - x[1])[0][0];
}

function catMemeOf(A, B, a0, a1) {
  const both = (id, ...opts) => is(a0[id], ...opts) + is(a1[id], ...opts); // 0..2
  const horsM = mean(A.hors, B.hors);
  const humor = HUMOR_MATCH[a0.hum ?? 2][a1.hum ?? 2];
  const normIds = BLOCKS.find((b) => b.id === "norm").items.map((i) => i.id);
  const normsSim = normIds.filter((id) => a0[id] === a1[id]).length / normIds.length;
  const raw = {
    loaf: [(1 - mean(A.ext, B.ext)) + both("f1", 0) * 0.4 + both("x3", 0, 2) * 0.3 + both("x2", 3) * 0.3 + (1 - horsM) * 0.4, 3.4],
    drama: [horsM * 1.2 + mean(A.jeal, B.jeal) * 0.6 + both("x3", 3) * 0.5 + both("x4", 2) * 0.5, 3.8],
    cuddle: [mean(A.sat, B.sat) * 0.8 + (1 - horsM) * 0.6 + both("x3", 0) * 0.5 + both("x4", 0) * 0.5, 3.4],
    vibe: [mean(A.ext, B.ext) + both("x3", 4) * 0.5 + both("x2", 1) * 0.4 + both("hum", 0) * 0.2, 3.2],
    sideeye: [humor * 0.5 + both("hum", 1, 2) * 0.4 + both("x4", 1) * 0.4 + both("x3", 1) * 0.3 + normsSim * 0.4, 3.5],
    chaos: [(1 - mean(A.con, B.con)) * 0.8 + mean(A.neu, B.neu) * 0.4 + both("x4", 3) * 0.6 + both("x3", 1) * 0.3 + both("x1", 0) * 0.1, 3.2],
  };
  return Object.entries(raw).map(([k, [s, max]]) => [k, s / max]).sort((x, y) => y[1] - x[1])[0][0];
}
