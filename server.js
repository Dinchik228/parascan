/* ПараСкан — сервер лобби. Без зависимостей: node server.js
   PORT — порт (по умолчанию 8790). Данные хранятся в data/lobbies.json. */
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = Number(process.env.PORT) || 8790;
const PUBLIC = path.join(__dirname, "public");
// На хостинге укажите DATA_DIR = путь к постоянному диску (volume), иначе лобби пропадут при перезапуске
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "lobbies.json");
const LOBBY_TTL_DAYS = 60;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // без 0/O/1/I

let db = {};
try { db = JSON.parse(fs.readFileSync(DB_FILE, "utf8")); } catch { db = {}; }

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = DB_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, DB_FILE);
  }, 300);
}

function cleanup() {
  const limit = Date.now() - LOBBY_TTL_DAYS * 864e5;
  for (const c in db) if (db[c].created < limit) delete db[c];
  save();
}
cleanup();
setInterval(cleanup, 36e5);

function newCode() {
  for (;;) {
    let c = "";
    for (let i = 0; i < 6; i++) c += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
    if (!db[c]) return c;
  }
}
const newToken = () => crypto.randomBytes(16).toString("hex");
const cleanName = (s) => String(s || "").replace(/[<>]/g, "").trim().slice(0, 20);
const cleanGender = (g) => (g === "m" || g === "f" ? g : null);

function publicPlayer(p) {
  return p ? { name: p.name, gender: p.gender, progress: p.progress || 0, done: !!p.done } : null;
}

function findPlayer(code, token) {
  const lobby = db[String(code || "").toUpperCase()];
  if (!lobby) return {};
  const slot = lobby.players.findIndex((p) => p && p.token === token);
  return { lobby, slot };
}

/* ---------- API ---------- */
const api = {
  "GET /api/health": () => [200, { ok: true, lobbies: Object.keys(db).length }],

  "POST /api/lobby": (b) => {
    const name = cleanName(b.name), gender = cleanGender(b.gender);
    if (!name || !gender) return [400, { error: "Укажи имя и пол" }];
    const code = newCode(), token = newToken();
    db[code] = { code, created: Date.now(), players: [{ name, gender, token, answers: {}, progress: 0, done: false }, null] };
    save();
    return [200, { code, token, slot: 0 }];
  },

  "GET /api/peek": (b, q) => {
    const lobby = db[String(q.get("code") || "").toUpperCase()];
    if (!lobby) return [404, { error: "Лобби с таким кодом не найдено" }];
    return [200, { host: publicPlayer(lobby.players[0]), full: !!lobby.players[1] }];
  },

  "POST /api/join": (b) => {
    const code = String(b.code || "").toUpperCase().trim();
    const lobby = db[code];
    if (!lobby) return [404, { error: "Лобби с таким кодом не найдено" }];
    if (lobby.players[1]) return [409, { error: "В этом лобби уже двое" }];
    const name = cleanName(b.name), gender = cleanGender(b.gender);
    if (!name || !gender) return [400, { error: "Укажи имя и пол" }];
    const token = newToken();
    lobby.players[1] = { name, gender, token, answers: {}, progress: 0, done: false };
    save();
    return [200, { code, token, slot: 1 }];
  },

  "GET /api/state": (b, q) => {
    const { lobby, slot } = findPlayer(q.get("code"), q.get("token"));
    if (!lobby || slot < 0) return [403, { error: "Нет доступа к этому лобби" }];
    const both = lobby.players.every((p) => p && p.done);
    return [200, {
      code: lobby.code, slot,
      players: lobby.players.map(publicPlayer),
      myAnswers: lobby.players[slot].answers,
      // Ответы партнёра открываются только когда оба закончили
      allAnswers: both ? lobby.players.map((p) => p.answers) : null,
    }];
  },

  "POST /api/answers": (b) => {
    const { lobby, slot } = findPlayer(b.code, b.token);
    if (!lobby || slot < 0) return [403, { error: "Нет доступа к этому лобби" }];
    const p = lobby.players[slot];
    if (p.done) return [200, { ok: true }]; // после завершения ответы не меняются
    if (b.answers && typeof b.answers === "object" && !Array.isArray(b.answers)) {
      const clean = {};
      for (const [k, v] of Object.entries(b.answers).slice(0, 200)) {
        if (!/^[a-z0-9_]{1,12}$/i.test(k)) continue;
        if (typeof v === "number" && Number.isFinite(v)) clean[k] = v;
        else if (typeof v === "string") clean[k] = v.slice(0, 400);
        else if (Array.isArray(v)) clean[k] = v.filter(Number.isInteger).slice(0, 10);
      }
      p.answers = clean;
    }
    p.progress = Math.max(0, Math.min(1, Number(b.progress) || 0));
    if (b.done === true) { p.done = true; p.progress = 1; }
    save();
    return [200, { ok: true }];
  },
};

/* ---------- Статика ---------- */
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };

function serveStatic(req, res, pathname) {
  let file = path.normalize(path.join(PUBLIC, pathname === "/" ? "index.html" : pathname));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end("Not found"); }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-cache" });
    res.end(buf);
  });
}

function send(res, status, obj) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(obj));
}

http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const handler = api[`${req.method} ${url.pathname}`];
  if (!handler) return serveStatic(req, res, decodeURIComponent(url.pathname));
  let body = "";
  req.on("data", (c) => { body += c; if (body.length > 64e3) req.destroy(); });
  req.on("end", () => {
    let b = {};
    try { b = body ? JSON.parse(body) : {}; } catch { return send(res, 400, { error: "Bad JSON" }); }
    try { const [s, o] = handler(b, url.searchParams); send(res, s, o); }
    catch (e) { console.error(e); send(res, 500, { error: "Ошибка сервера" }); }
  });
}).listen(PORT, () => console.log(`ПараСкан: http://localhost:${PORT}`));
