/*
 * Налаштування сайту. Змінюйте тут, не чіпаючи решту коду.
 */
window.PELMENCHYK_CONFIG = {
  // Куди надсилати замовлення. GitHub Pages — статичний хостинг, власного сервера в нього немає.
  // Вставте адресу сервісу, який приймає POST із JSON: Formspree, Google Apps Script,
  // Make/Zapier, власний сервер. Приклад: "https://formspree.io/f/xxxxxxx"
  // Поки адреса порожня, сайт працює в ДЕМО-режимі: замовлення лишається тільки в браузері клієнта.
  orderEndpoint: "",

  // Supabase: база замовлень, меню, адмінка. Дані беруться в Supabase → Project Settings → API.
  // Підставте ваші дані з проекту Supabase. Anon / publishable key — публічний, але він потрібний
  // для клієнтського JS. service_role не вставляйте сюди.
  selfHosted: true,   // сайт працює з власним сервером server/server.js (без Supabase)
  supabaseUrl: "",
  supabaseAnonKey: "",

  // true — показувати вибір «Оплатити онлайн» (потрібна розгорнута функція payment, див. README).
  onlinePayment: false,

  // Мінімальна пауза між замовленнями з одного браузера (мілісекунди). Захист від повторного надсилання.
  orderCooldownMs: 30000,

  // Як довго чекати відповіді сервісу замовлень (мілісекунди).
  requestTimeoutMs: 10000,

  // Автоперемикання страв у головному блоці (мілісекунди).
  showcaseIntervalMs: 5200
};
