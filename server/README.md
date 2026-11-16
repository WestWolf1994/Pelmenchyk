# Власний сервер Пельменчука (без сторонніх сервісів)

Один файл `server/server.js` віддає сайт, приймає замовлення й обслуговує адмінку. Без npm-пакетів, потрібен лише **Node.js 22+**. Дані лежать у `data/pelmenchyk.db` (SQLite), фото з адмінки в `data/uploads/`.

## Запуск

```
ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='довгий-пароль' PORT=8080 node server/server.js
```

Сайт: `http://адреса:8080/`, адмінка: `http://адреса:8080/admin.html`. Вхід за e-mail і паролем із змінних вище (пароль від 8 символів, змінити можна перезапуском із новим значенням). Меню при першому запуску береться з `assets/js/data.js`.

Де запускати: будь-який ваш комп'ютер або VPS із Node 22. Для доступу з інтернету поставте перед сервером HTTPS (nginx/Caddy на вашому сервері) або відкрийте порт на роутері. Без HTTPS пароль адміна передається відкрито.

Щоб працювало постійно (Linux), створіть `/etc/systemd/system/pelmenchyk.service`:
```
[Service]
WorkingDirectory=/шлях/до/репозиторію
Environment=ADMIN_EMAIL=you@example.com ADMIN_PASSWORD=довгий-пароль PORT=8080
ExecStart=/usr/bin/node server/server.js
Restart=always
[Install]
WantedBy=multi-user.target
```
далі `systemctl enable --now pelmenchyk`.

## Резервна копія
Копіюйте папку `data/`.

## Обмеження
- Онлайн-оплата (Google Pay тощо) тут не підключена: лише готівка/при отриманні. Для картки потрібен платіжний провайдер, це завжди зовнішній сервіс.
- GitHub Pages цей сервер не запускає. Сайт має відкриватися з адреси вашого сервера.
- Раніше підготовлений варіант на Supabase збережено в `assets/js/api.supabase.js` і `supabase/`.
