/*
 * Клієнт власного сервера (server/server.js). Той самий інтерфейс PM_API, що й раніше,
 * але без сторонніх сервісів: усе працює на тому ж домені, що й сайт.
 */
(function () {
  "use strict";
  var CFG = window.PELMENCHYK_CONFIG || {};
  var SESSION_KEY = "pelmenchyk.admin.session";
  function enabled() { return !!CFG.selfHosted; }
  function loadSession() { try { return JSON.parse(localStorage.getItem(SESSION_KEY) || "null"); } catch (e) { return null; } }
  function saveSession(s) { try { s ? localStorage.setItem(SESSION_KEY, JSON.stringify(s)) : localStorage.removeItem(SESSION_KEY); } catch (e) { /* ігноруємо */ } }

  function request(path, opts, auth) {
    opts = opts || {};
    var h = Object.assign({}, opts.headers || {});
    if (auth) {
      var s = loadSession();
      if (!s) { var e = new Error("Потрібен вхід"); e.status = 401; return Promise.reject(e); }
      h.Authorization = "Bearer " + s.token;
    }
    var init = { method: opts.method || "GET", headers: h, body: opts.body };
    if (typeof AbortController !== "undefined") {
      var c = new AbortController(); setTimeout(function () { c.abort(); }, opts.timeoutMs || 15000); init.signal = c.signal;
    }
    return fetch("api" + path, init).then(function (res) {
      return res.text().then(function (txt) {
        var body = null; try { body = txt ? JSON.parse(txt) : null; } catch (e) { body = null; }
        if (!res.ok) {
          if (res.status === 401 && auth) saveSession(null);
          var err = new Error((body && body.error) || ("HTTP " + res.status)); err.status = res.status; throw err;
        }
        return body;
      });
    });
  }
  var JH = { "Content-Type": "application/json" };
  function j(o) { return JSON.stringify(o); }

  window.PM_API = {
    enabled: enabled,
    session: loadSession,
    isLoggedIn: function () { return !!loadSession(); },
    login: function (email, password) {
      return request("/login", { method: "POST", headers: JH, body: j({ email: email, password: password }) })
        .then(function (b) { var s = { token: b.token, email: email }; saveSession(s); return s; });
    },
    logout: function () { var s = loadSession(); saveSession(null); if (s) request("/logout", { method: "POST" }, false).catch(function () {}); },
    getPublic: function () { return request("/public"); },
    rpc: function (name, args) {
      if (name === "create_order") return request("/order", { method: "POST", headers: JH, body: j(args) });
      if (name === "order_status") return request("/order-status?number=" + encodeURIComponent(args.p_number));
      return Promise.reject(new Error("unknown rpc"));
    },
    isAdmin: function () { return request("/admin/me", {}, true).then(function () { return true; }, function (e) { if (e.status === 401 || e.status === 403) return false; throw e; }); },
    orders: function (limit) { return request("/admin/orders?limit=" + (limit || 200), {}, true); },
    updateOrder: function (id, patch) { return request("/admin/orders/" + encodeURIComponent(id), { method: "PATCH", headers: JH, body: j(patch) }, true); },
    deleteOrder: function (id) { return request("/admin/orders/" + encodeURIComponent(id), { method: "DELETE" }, true); },
    allProducts: function () { return request("/admin/products", {}, true); },
    createProduct: function (p) { return request("/admin/products", { method: "POST", headers: JH, body: j(p) }, true); },
    updateProduct: function (id, p) { return request("/admin/products/" + encodeURIComponent(id), { method: "PATCH", headers: JH, body: j(p) }, true); },
    deleteProduct: function (id) { return request("/admin/products/" + encodeURIComponent(id), { method: "DELETE" }, true); },
    createCategory: function (c) { return request("/admin/categories", { method: "POST", headers: JH, body: j(c) }, true); },
    updateCategory: function (id, c) { return request("/admin/categories/" + encodeURIComponent(id), { method: "PATCH", headers: JH, body: j(c) }, true); },
    deleteCategory: function (id) { return request("/admin/categories/" + encodeURIComponent(id), { method: "DELETE" }, true); },
    saveSettings: function (rows) { return request("/admin/settings", { method: "POST", headers: JH, body: j(rows) }, true); },
    upload: function (blob, name, type) {
      return request("/admin/upload?name=" + encodeURIComponent(name), { method: "POST", headers: { "Content-Type": type }, body: blob, timeoutMs: 60000 }, true)
        .then(function (r) { return r.url; });
    },
    payment: function () { return Promise.reject(new Error("Онлайн-оплата не підключена")); }
  };
})();
