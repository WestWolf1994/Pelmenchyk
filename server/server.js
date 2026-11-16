/*
 * Власний сервер Пельменчука: сайт + замовлення + адмінка. Без npm-залежностей.
 * Потрібен Node.js 22+. Запуск: ADMIN_EMAIL=... ADMIN_PASSWORD=... node server/server.js
 * Дані зберігаються у файлі data/pelmenchyk.db (SQLite), фото з адмінки — у data/uploads/.
 */
"use strict";
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const vm = require("node:vm");
const { DatabaseSync } = require("node:sqlite");

const ROOT = path.resolve(__dirname, "..");
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, "data");
const UPLOADS = path.join(DATA_DIR, "uploads");
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || "0.0.0.0";
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
if (!ADMIN_EMAIL || ADMIN_PASSWORD.length < 8) {
  console.error("Задайте ADMIN_EMAIL та ADMIN_PASSWORD (щонайменше 8 символів). Див. server/README.md");
  process.exit(1);
}
fs.mkdirSync(UPLOADS, { recursive: true });

/* ---------- База ---------- */
const db = new DatabaseSync(path.join(DATA_DIR, "pelmenchyk.db"));
db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS categories (id TEXT PRIMARY KEY, name TEXT NOT NULL, bg TEXT NOT NULL DEFAULT '#E4CBA8', image TEXT NOT NULL DEFAULT '', art TEXT NOT NULL DEFAULT 'pelmeni', sauce TEXT NOT NULL DEFAULT '#FFFDF8', sort INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY AUTOINCREMENT, category TEXT, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', price REAL NOT NULL CHECK (price >= 0), weight TEXT NOT NULL DEFAULT '', image TEXT NOT NULL DEFAULT '', art TEXT NOT NULL DEFAULT 'pelmeni', sauce TEXT NOT NULL DEFAULT '#FFFDF8', available INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT UNIQUE NOT NULL, created_at TEXT NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL, delivery TEXT NOT NULL, address TEXT NOT NULL DEFAULT '', comment TEXT NOT NULL DEFAULT '', items TEXT NOT NULL, total REAL NOT NULL, payment_method TEXT NOT NULL, payment_status TEXT NOT NULL DEFAULT 'unpaid', status TEXT NOT NULL DEFAULT 'new');
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, expires INTEGER NOT NULL);
`);

// Стартове меню береремо з assets/js/data.js (лише коли база порожня)
if (db.prepare("SELECT COUNT(*) c FROM categories").get().c === 0) {
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "assets/js/data.js"), "utf8"), ctx);
  const D = ctx.window.PELMENCHYK_DATA;
  const ic = db.prepare("INSERT INTO categories (id,name,bg,image,art,sauce,sort) VALUES (?,?,?,?,?,?,?)");
  D.categories.forEach((c, i) => ic.run(c.id, c.name, c.bg || "#E4CBA8", c.image || "", c.art || "pelmeni", c.sauce || "#FFFDF8", i));
  const ip = db.prepare("INSERT INTO products (category,name,description,price,weight,image,art,sauce,available,sort) VALUES (?,?,?,?,?,?,?,?,?,?)");
  D.products.forEach((p, i) => ip.run(p.category, p.name, p.description || "", p.price, p.weight || "", p.image || "", p.art || "pelmeni", p.sauce || "#FFFDF8", p.available === false ? 0 : 1, i));
  const is = db.prepare("INSERT OR IGNORE INTO settings (key,value) VALUES (?,?)");
  Object.entries({
    phone: "[+380 XX XXX XX XX]", phone_href: "+380000000000", instagram_label: "[@your_instagram]",
    instagram_url: "https://www.instagram.com/your_instagram/", telegram_url: "", facebook_url: "",
    address: "[Місто, вулиця, номер]", hours: "[Пн–Нд, 10:00–21:00]", about1: "", about2: ""
  }).forEach(([k, v]) => is.run(k, v));
}

/* ---------- Допоміжне ---------- */
const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json", ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml", ".ico": "image/x-icon" };
const PUBLIC_FILES = /^\/(index\.html|admin\.html|privacy\.html|robots\.txt|sitemap\.xml|assets\/.+)$/;

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const send = (res, status, body, headers) => {
  const data = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, Object.assign({ "Content-Type": "application/json; charset=utf-8", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin" }, headers || {}));
  res.end(data);
};
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on("data", (c) => { size += c.length; if (size > limit) { reject(new HttpError(413, "Файл завеликий")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}
const readJson = async (req) => { try { return JSON.parse((await readBody(req, 200 * 1024)).toString("utf8") || "{}"); } catch (e) { if (e instanceof HttpError) throw e; throw new HttpError(400, "bad json"); } };
const safeEq = (a, b) => { const x = crypto.createHash("sha256").update(String(a)).digest(), y = crypto.createHash("sha256").update(String(b)).digest(); return crypto.timingSafeEqual(x, y); };
const str = (v, max) => String(v == null ? "" : v).trim().slice(0, max);

// Обмеження спроб входу та замовлень (у пам'яті)
const loginFails = new Map();
function checkLoginRate(ip) { const r = loginFails.get(ip); if (r && r.n >= 8 && Date.now() - r.t < 15 * 60e3) throw new HttpError(429, "Забагато спроб. Спробуйте за 15 хвилин."); }
function noteLogin(ip, ok) { if (ok) { loginFails.delete(ip); return; } const r = loginFails.get(ip) || { n: 0, t: Date.now() }; r.n++; r.t = Date.now(); loginFails.set(ip, r); }

function auth(req) {
  const m = /^Bearer (\w{20,})$/.exec(req.headers.authorization || "");
  if (!m) throw new HttpError(401, "Потрібен вхід");
  const s = db.prepare("SELECT expires FROM sessions WHERE token = ?").get(m[1]);
  if (!s || s.expires < Date.now()) throw new HttpError(401, "Сесія завершена");
  return m[1];
}

const prodOut = (p) => ({ ...p, available: !!p.available });
const orderOut = (o) => ({ ...o, items: JSON.parse(o.items) });
const ORDER_STATUSES = ["new", "confirmed", "cooking", "done", "cancelled"];
const PAY_STATUSES = ["unpaid", "pending", "paid", "failed"];

/* ---------- API ---------- */
async function api(req, res, url) {
  const p = url.pathname.slice(4), m = req.method;
  const ip = req.socket.remoteAddress || "";

  if (p === "/public" && m === "GET") {
    return send(res, 200, {
      categories: db.prepare("SELECT * FROM categories ORDER BY sort, id").all(),
      products: db.prepare("SELECT * FROM products ORDER BY sort, id").all().map(prodOut),
      settings: db.prepare("SELECT key, value FROM settings").all()
    }, { "Cache-Control": "no-cache" });
  }

  if (p === "/order" && m === "POST") {
    const b = await readJson(req);
    const name = str(b.p_name, 80), phone = str(b.p_phone, 30), delivery = b.p_delivery, address = str(b.p_address, 200);
    if (name.length < 2) throw new HttpError(400, "bad name");
    const digits = phone.replace(/\D/g, "").length;
    if (digits < 10 || digits > 13) throw new HttpError(400, "bad phone");
    if (!["pickup", "delivery"].includes(delivery)) throw new HttpError(400, "bad delivery");
    if (delivery === "delivery" && address.length < 5) throw new HttpError(400, "bad address");
    if (!Array.isArray(b.p_items) || !b.p_items.length || b.p_items.length > 40) throw new HttpError(400, "bad items");
    const recent = db.prepare("SELECT COUNT(*) c FROM orders WHERE phone = ? AND created_at > ?").get(phone, new Date(Date.now() - 600e3).toISOString()).c;
    if (recent >= 5) throw new HttpError(429, "too many orders");
    let total = 0; const items = [];
    for (const it of b.p_items) {
      const qty = Math.min(99, Math.max(1, parseInt(it.qty, 10) || 1));
      const row = db.prepare("SELECT id, name, price FROM products WHERE id = ? AND available = 1").get(Number(it.id));
      if (!row) throw new HttpError(400, "unavailable item");
      items.push({ id: row.id, name: row.name, price: row.price, qty, sum: row.price * qty });
      total += row.price * qty;   // ціну беремо з бази, а не з браузера
    }
    const kyiv = new Date().toLocaleString("sv-SE", { timeZone: "Europe/Kyiv" }).replace(/[-: ]/g, "").slice(2); // YYMMDDHHMMSS
    const number = "PM-" + kyiv.slice(0, 6) + "-" + kyiv.slice(6) + crypto.randomBytes(1).toString("hex").toUpperCase();
    db.prepare("INSERT INTO orders (number,created_at,name,phone,delivery,address,comment,items,total,payment_method,payment_status) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
      .run(number, new Date().toISOString(), name, phone, delivery, delivery === "delivery" ? address : "", str(b.p_comment, 500), JSON.stringify(items), total, "cash", "unpaid");
    return send(res, 200, { number, total });
  }

  if (p === "/order-status" && m === "GET") {
    const o = db.prepare("SELECT number, payment_status, payment_method, total FROM orders WHERE number = ?").get(url.searchParams.get("number") || "");
    return send(res, 200, o || null);
  }

  if (p === "/login" && m === "POST") {
    checkLoginRate(ip);
    const b = await readJson(req);
    const ok = safeEq(String(b.email || "").trim().toLowerCase(), ADMIN_EMAIL) & safeEq(b.password || "", ADMIN_PASSWORD);
    noteLogin(ip, !!ok);
    if (!ok) throw new HttpError(401, "Невірний e-mail або пароль");
    const token = crypto.randomBytes(32).toString("hex");
    db.prepare("DELETE FROM sessions WHERE expires < ?").run(Date.now());
    db.prepare("INSERT INTO sessions (token, expires) VALUES (?, ?)").run(token, Date.now() + 14 * 864e5);
    return send(res, 200, { token });
  }
  if (p === "/logout" && m === "POST") { try { db.prepare("DELETE FROM sessions WHERE token = ?").run(auth(req)); } catch (e) { /* вже вийшли */ } return send(res, 200, {}); }

  /* ---- Далі лише для адміністратора ---- */
  if (!p.startsWith("/admin/")) throw new HttpError(404, "not found");
  auth(req);
  const seg = p.split("/").slice(2);  // ["orders", "12"]
  const [res_, id] = seg;

  if (res_ === "me") return send(res, 200, { ok: true });

  if (res_ === "orders") {
    if (m === "GET" && !id) return send(res, 200, db.prepare("SELECT * FROM orders ORDER BY created_at DESC LIMIT ?").all(Math.min(1000, Number(url.searchParams.get("limit")) || 200)).map(orderOut));
    if (m === "PATCH" && id) {
      const b = await readJson(req);
      if (b.status !== undefined) { if (!ORDER_STATUSES.includes(b.status)) throw new HttpError(400, "bad status"); db.prepare("UPDATE orders SET status = ? WHERE id = ?").run(b.status, Number(id)); }
      if (b.payment_status !== undefined) { if (!PAY_STATUSES.includes(b.payment_status)) throw new HttpError(400, "bad payment"); db.prepare("UPDATE orders SET payment_status = ? WHERE id = ?").run(b.payment_status, Number(id)); }
      return send(res, 200, {});
    }
    if (m === "DELETE" && id) { db.prepare("DELETE FROM orders WHERE id = ?").run(Number(id)); return send(res, 200, {}); }
  }

  if (res_ === "products") {
    const fields = (b) => {
      const price = Number(b.price);
      if (!str(b.name, 100) || !isFinite(price) || price < 0) throw new HttpError(400, "bad product");
      return [b.category || null, str(b.name, 100), str(b.description, 500), price, str(b.weight, 40), str(b.image, 500), str(b.art || "pelmeni", 20), str(b.sauce || "#FFFDF8", 20), b.available === false ? 0 : 1];
    };
    if (m === "GET") return send(res, 200, db.prepare("SELECT * FROM products ORDER BY sort, id").all().map(prodOut));
    if (m === "POST") {
      const b = await readJson(req);
      const r = db.prepare("INSERT INTO products (category,name,description,price,weight,image,art,sauce,available,sort) VALUES (?,?,?,?,?,?,?,?,?,?)").run(...fields(b), Number(b.sort) || 0);
      return send(res, 200, prodOut(db.prepare("SELECT * FROM products WHERE id = ?").get(r.lastInsertRowid)));
    }
    if (m === "PATCH" && id) {
      const b = await readJson(req);
      db.prepare("UPDATE products SET category=?,name=?,description=?,price=?,weight=?,image=?,art=?,sauce=?,available=? WHERE id=?").run(...fields(b), Number(id));
      return send(res, 200, {});
    }
    if (m === "DELETE" && id) { db.prepare("DELETE FROM products WHERE id = ?").run(Number(id)); return send(res, 200, {}); }
  }

  if (res_ === "categories") {
    if (m === "POST") { const b = await readJson(req); db.prepare("INSERT INTO categories (id,name,sort) VALUES (?,?,?)").run(str(b.id, 60), str(b.name, 40), Number(b.sort) || 0); return send(res, 200, {}); }
    if (m === "PATCH" && id) { const b = await readJson(req); db.prepare("UPDATE categories SET name = ? WHERE id = ?").run(str(b.name, 40), id); return send(res, 200, {}); }
    if (m === "DELETE" && id) { db.prepare("UPDATE products SET category = NULL WHERE category = ?").run(id); db.prepare("DELETE FROM categories WHERE id = ?").run(id); return send(res, 200, {}); }
  }

  if (res_ === "settings" && m === "POST") {
    const rows = await readJson(req);
    if (!Array.isArray(rows)) throw new HttpError(400, "bad settings");
    const up = db.prepare("INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
    rows.forEach((r) => { if (/^[a-z0-9_]{1,40}$/.test(r.key)) up.run(r.key, str(r.value, 2000)); });
    return send(res, 200, {});
  }

  if (res_ === "upload" && m === "POST") {
    const type = (req.headers["content-type"] || "").split(";")[0];
    const ext = { "image/webp": ".webp", "image/jpeg": ".jpg", "image/png": ".png" }[type];
    if (!ext) throw new HttpError(400, "Дозволені лише webp, jpg, png");
    const buf = await readBody(req, 5 * 1024 * 1024);
    const name = "p" + Date.now().toString(36) + crypto.randomBytes(3).toString("hex") + ext;
    fs.writeFileSync(path.join(UPLOADS, name), buf);
    return send(res, 200, { url: "uploads/" + name });
  }

  throw new HttpError(404, "not found");
}

/* ---------- Статика ---------- */
function serveFile(res, file, cache) {
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, "Not found", { "Content-Type": "text/plain" });
    send(res, 200, buf, { "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream", "Cache-Control": cache });
  });
}

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://x");
    let p = decodeURIComponent(url.pathname);
    if (p.startsWith("/api/")) return await api(req, res, url);
    if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "method not allowed");
    if (p === "/") p = "/index.html";
    if (p.startsWith("/uploads/")) {
      const f = path.join(UPLOADS, path.basename(p));
      return serveFile(res, f, "public, max-age=31536000, immutable");
    }
    if (!PUBLIC_FILES.test(p) || p.includes("..")) return send(res, 404, "Not found", { "Content-Type": "text/plain" });
    return serveFile(res, path.join(ROOT, p), p.startsWith("/assets/img/") ? "public, max-age=86400" : "no-cache");
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message });
    if (e && /UNIQUE/.test(e.message)) return send(res, 409, { error: "Такий запис уже існує" });
    console.error(e);
    send(res, 500, { error: "Помилка сервера" });
  }
}).listen(PORT, HOST, () => console.log("Пельменчук: http://localhost:" + PORT + "  (адмінка: /admin.html)"));
