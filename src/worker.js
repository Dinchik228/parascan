/* ПараСкан на Cloudflare Workers.
   Статика (public/) раздаётся самим Cloudflare, сюда приходят только /api/*.
   Каждое лобби — отдельный Durable Object: данные хранятся надёжно, а запросы
   двух игроков к одному лобби обрабатываются строго по очереди. */
import { DurableObject } from "cloudflare:workers";

const LOBBY_TTL_MS = 60 * 864e5; // лобби живёт 60 дней
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // без 0/O/1/I

const randInt = (n) => crypto.getRandomValues(new Uint32Array(1))[0] % n;
const newCode = () => Array.from({ length: 6 }, () => CODE_ALPHABET[randInt(CODE_ALPHABET.length)]).join("");
const newToken = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
const cleanName = (s) => String(s || "").replace(/[<>]/g, "").trim().slice(0, 20);
const cleanGender = (g) => (g === "m" || g === "f" ? g : null);
const cleanCode = (c) => String(c || "").toUpperCase().trim();
const publicPlayer = (p) => (p ? { name: p.name, gender: p.gender, progress: p.progress || 0, done: !!p.done } : null);

function cleanAnswers(a) {
  const clean = {};
  if (!a || typeof a !== "object" || Array.isArray(a)) return null;
  for (const [k, v] of Object.entries(a).slice(0, 200)) {
    if (!/^[a-z0-9_]{1,12}$/i.test(k)) continue;
    if (typeof v === "number" && Number.isFinite(v)) clean[k] = v;
    else if (typeof v === "string") clean[k] = v.slice(0, 400);
    else if (Array.isArray(v)) clean[k] = v.filter(Number.isInteger).slice(0, 10);
  }
  return clean;
}

export class Lobby extends DurableObject {
  async load() { return (await this.ctx.storage.get("lobby")) || null; }
  async save(l) { await this.ctx.storage.put("lobby", l); }

  async create(code, name, gender) {
    if (await this.load()) return null; // код занят
    const token = newToken();
    await this.save({ code, created: Date.now(), players: [{ name, gender, token, answers: {}, progress: 0, done: false }, null] });
    await this.ctx.storage.setAlarm(Date.now() + LOBBY_TTL_MS);
    return token;
  }

  async peek() {
    const l = await this.load();
    if (!l) return [404, { error: "Лобби с таким кодом не найдено" }];
    return [200, { host: publicPlayer(l.players[0]), full: !!l.players[1] }];
  }

  async join(name, gender) {
    const l = await this.load();
    if (!l) return [404, { error: "Лобби с таким кодом не найдено" }];
    if (l.players[1]) return [409, { error: "В этом лобби уже двое" }];
    const token = newToken();
    l.players[1] = { name, gender, token, answers: {}, progress: 0, done: false };
    await this.save(l);
    return [200, { code: l.code, token, slot: 1 }];
  }

  async state(token) {
    const l = await this.load();
    const slot = l ? l.players.findIndex((p) => p && p.token === token) : -1;
    if (slot < 0) return [403, { error: "Нет доступа к этому лобби" }];
    const both = l.players.every((p) => p && p.done);
    return [200, {
      code: l.code, slot,
      players: l.players.map(publicPlayer),
      myAnswers: l.players[slot].answers,
      allAnswers: both ? l.players.map((p) => p.answers) : null, // ответы партнёра — только когда оба закончили
    }];
  }

  async answers(token, body) {
    const l = await this.load();
    const slot = l ? l.players.findIndex((p) => p && p.token === token) : -1;
    if (slot < 0) return [403, { error: "Нет доступа к этому лобби" }];
    const p = l.players[slot];
    if (p.done) return [200, { ok: true }];
    const clean = cleanAnswers(body.answers);
    if (clean) p.answers = clean;
    p.progress = Math.max(0, Math.min(1, Number(body.progress) || 0));
    if (body.done === true) { p.done = true; p.progress = 1; }
    await this.save(l);
    return [200, { ok: true }];
  }

  async alarm() { await this.ctx.storage.deleteAll(); }
}

const json = (status, obj) => new Response(JSON.stringify(obj), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
});
const lobby = (env, code) => env.LOBBY.get(env.LOBBY.idFromName(code));

async function handleApi(req, env, url) {
  const route = `${req.method} ${url.pathname}`;
  let b = {};
  if (req.method === "POST") {
    const text = await req.text();
    if (text.length > 64e3) return json(413, { error: "Слишком большой запрос" });
    try { b = text ? JSON.parse(text) : {}; } catch { return json(400, { error: "Bad JSON" }); }
  }
  const q = url.searchParams;

  switch (route) {
    case "GET /api/health": return json(200, { ok: true });

    case "POST /api/lobby": {
      const name = cleanName(b.name), gender = cleanGender(b.gender);
      if (!name || !gender) return json(400, { error: "Укажи имя и пол" });
      for (let i = 0; i < 5; i++) {
        const code = newCode();
        const token = await lobby(env, code).create(code, name, gender);
        if (token) return json(200, { code, token, slot: 0 });
      }
      return json(500, { error: "Не удалось создать лобби, попробуй ещё раз" });
    }

    case "GET /api/peek": {
      const code = cleanCode(q.get("code"));
      if (!/^[A-Z0-9]{6}$/.test(code)) return json(404, { error: "Лобби с таким кодом не найдено" });
      const [s, o] = await lobby(env, code).peek();
      return json(s, o);
    }

    case "POST /api/join": {
      const code = cleanCode(b.code), name = cleanName(b.name), gender = cleanGender(b.gender);
      if (!/^[A-Z0-9]{6}$/.test(code)) return json(404, { error: "Лобби с таким кодом не найдено" });
      if (!name || !gender) return json(400, { error: "Укажи имя и пол" });
      const [s, o] = await lobby(env, code).join(name, gender);
      return json(s, o);
    }

    case "GET /api/state": {
      const code = cleanCode(q.get("code"));
      if (!/^[A-Z0-9]{6}$/.test(code)) return json(403, { error: "Нет доступа к этому лобби" });
      const [s, o] = await lobby(env, code).state(String(q.get("token") || ""));
      return json(s, o);
    }

    case "POST /api/answers": {
      const code = cleanCode(b.code);
      if (!/^[A-Z0-9]{6}$/.test(code)) return json(403, { error: "Нет доступа к этому лобби" });
      const [s, o] = await lobby(env, code).answers(String(b.token || ""), b);
      return json(s, o);
    }
  }
  return json(404, { error: "Not found" });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/api/")) {
      try { return await handleApi(req, env, url); }
      catch (e) { console.error(e); return json(500, { error: "Ошибка сервера" }); }
    }
    return env.ASSETS.fetch(req);
  },
};
