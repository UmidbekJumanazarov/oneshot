# DEPLOYMENT — Production setup guide

Полная инструкция как поднять prod: client на static-хостинге, server на VDS, mobile через Capacitor.

---

## 🏗 Архитектура

```
┌────────────────────┐  WebSocket  ┌────────────────────┐
│ CLIENT             │   (WSS)     │ SERVER             │
│ Static files       │◄───────────►│ Node.js (uWS)      │
│ Vercel/Netlify/CF  │             │ VDS + nginx + SSL  │
│                    │             │                    │
│ + Mobile apps      │             │ Domain:            │
│ via Capacitor      │             │ api.your-game.com  │
└────────────────────┘             └────────────────────┘
       ↑
       └─ user opens https://your-game.com
```

---

## 🌐 Client deploy (Vercel / Netlify / Cloudflare Pages)

### 1. Build команда

```bash
cd client && npm run build
```

Создаёт `client/dist/` со всеми статичными файлами.

### 2. Vercel пример

`vercel.json` в корне `client/`:
```json
{
  "buildCommand": "npm run build",
  "outputDirectory": "dist",
  "framework": null
}
```

Или через Vercel CLI / dashboard:
- **Root Directory:** `client`
- **Build Command:** `npm run build`
- **Output Directory:** `dist`

### 3. Environment Variables

В Vercel/Netlify dashboard добавь:
```
VITE_SERVER_URL=wss://api.your-game.com
```

(WebSocket Secure URL — обязательно `wss://` если client на HTTPS)

### 4. SPA fallback (важно)

В Vercel/Netlify настрой fallback на `index.html` для всех маршрутов кроме `/assets/`. В `vercel.json`:
```json
{
  "rewrites": [
    { "source": "/(.*)", "destination": "/index.html" }
  ]
}
```

---

## 🖥 Server deploy (VDS / Ubuntu)

### 1. Подготовка VDS

```bash
# Установить Node.js LTS
curl -fsSL https://deb.nodesource.com/setup_lts.x | sudo -E bash -
sudo apt install -y nodejs

# Установить nginx + certbot для SSL
sudo apt install -y nginx certbot python3-certbot-nginx

# Получить SSL сертификат
sudo certbot --nginx -d api.your-game.com
```

### 2. Залить код на VDS

```bash
# На сервере:
cd /opt
git clone https://github.com/UmidbekJumanazarov/oneshot.git
cd oneshot
npm install -ws
cd shared && npx tsc && cd ..
```

### 3. Настроить env

`/opt/oneshot/server/.env`:
```
PORT=9001
ALLOWED_ORIGINS=https://your-game.com,https://www.your-game.com,capacitor://localhost,https://localhost
```

### 4. Запуск через systemd (рекомендую)

`/etc/systemd/system/oneshot.service`:
```ini
[Unit]
Description=OneShot game server
After=network.target

[Service]
Type=simple
User=oneshot
WorkingDirectory=/opt/oneshot/server
EnvironmentFile=/opt/oneshot/server/.env
ExecStart=/usr/bin/node --import tsx src/main.ts
Restart=always
RestartSec=5
StandardOutput=append:/var/log/oneshot.log
StandardError=append:/var/log/oneshot.err.log

[Install]
WantedBy=multi-user.target
```

```bash
sudo useradd -r -s /bin/false oneshot
sudo chown -R oneshot:oneshot /opt/oneshot
sudo systemctl daemon-reload
sudo systemctl enable oneshot
sudo systemctl start oneshot
sudo systemctl status oneshot
```

### 5. nginx reverse proxy с WSS

`/etc/nginx/sites-available/oneshot`:
```nginx
server {
    listen 443 ssl http2;
    server_name api.your-game.com;

    ssl_certificate /etc/letsencrypt/live/api.your-game.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/api.your-game.com/privkey.pem;

    # WebSocket upgrade headers
    location / {
        proxy_pass http://127.0.0.1:9001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_read_timeout 3600s;  # WS connections stay open
        proxy_send_timeout 3600s;
    }
}

server {
    listen 80;
    server_name api.your-game.com;
    return 301 https://$server_name$request_uri;
}
```

```bash
sudo ln -s /etc/nginx/sites-available/oneshot /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
```

---

## 📱 Mobile (Capacitor)

### 1. Установка

```bash
cd client
npm install @capacitor/core @capacitor/cli
npx cap init "OneShot" "com.yourdomain.oneshot"
```

### 2. Сборка под платформу

```bash
# iOS (нужен macOS + Xcode)
npm install @capacitor/ios
npx cap add ios

# Android (нужен Android Studio)
npm install @capacitor/android
npx cap add android

# Build web first
npm run build

# Sync to native
npx cap sync
```

### 3. Конфиг

`capacitor.config.ts`:
```ts
import type { CapacitorConfig } from '@capacitor/cli';
const config: CapacitorConfig = {
  appId: 'com.yourdomain.oneshot',
  appName: 'OneShot',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
};
export default config;
```

### 4. Server URL для mobile

В `client/.env.local` (используется при `npm run build` для Capacitor):
```
VITE_SERVER_URL=wss://api.your-game.com
```

Эта переменная **захардкодится в bundle** на этапе билда. Mobile app будет коннектиться к этому URL.

### 5. Origin для mobile

В server `.env`:
```
ALLOWED_ORIGINS=https://your-game.com,capacitor://localhost,https://localhost
```

iOS использует `capacitor://localhost`, Android — `https://localhost`.

### 6. Запуск

```bash
npx cap open ios     # открывает Xcode
npx cap open android # открывает Android Studio
```

Билдишь и публикуешь как обычное native приложение.

---

## 🔒 Безопасность production

### Обязательно

- ✅ HTTPS / WSS (Let's Encrypt)
- ✅ Origin whitelist в `ALLOWED_ORIGINS`
- ✅ Server за nginx (не expose порт 9001 напрямую)
- ✅ ufw firewall: пропустить только 80, 443, 22
- ✅ fail2ban на ssh

### Желательно

- Rate limit per IP в nginx (помимо in-app rate limit)
- Логи в Loki / journald
- Prometheus metrics endpoint (когда добавим)
- Регулярные бэкапы БД (когда добавим)

---

## 🛠 Workflow для апдейтов

```bash
# Локально
git push

# На VDS
ssh user@vds
cd /opt/oneshot
git pull
cd shared && npx tsc && cd ..
sudo systemctl restart oneshot
```

Client деплоится автоматически через Vercel при push в main.

Mobile — нужно сбилдить новую версию и публиковать в App Store / Google Play.

---

## 🧪 Окружения

| Окружение | URL clients | URL server |
|---|---|---|
| **Local dev** | http://localhost:3000 | ws://localhost:9001 (same host fallback) |
| **Production web** | https://your-game.com | wss://api.your-game.com |
| **Mobile (iOS/Android)** | bundled into app | wss://api.your-game.com |

В каждом окружении `VITE_SERVER_URL` или `ALLOWED_ORIGINS` настраиваются индивидуально.

---

## ❓ Частые вопросы

**Q: Можно ли всё (client + server) на одном VDS?**
A: Да, в /etc/nginx настроить два server блока — один для статики из `/opt/oneshot/client/dist/`, второй для WS proxy. Тогда `VITE_SERVER_URL` не нужен (same-host fallback).

**Q: Что если у меня нет VDS?**
A: Можно поставить server на Render.com / Railway.app / Fly.io — они держат Node.js процессы. Но цена выше. Для multiplayer FPS лучше реальный VDS.

**Q: Нужно ли купить домен?**
A: Для prod — да (для SSL). Для тестов можно использовать `nip.io` поддомены или Cloudflare Tunnel.

**Q: Как масштабировать когда станет много игроков?**
A: Несколько серверов с разными портами, перед ними HAProxy/nginx с sticky sessions по WebSocket. Каждый сервер держит свои rooms. Игрок попадает на server с свободным slot. Пока пишу для одного VDS — 100-150 игроков легко выдержит.
