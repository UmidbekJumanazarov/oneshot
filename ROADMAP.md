# ROADMAP — что не хватает и план развития

Состояние на: 2026-05-30
Текущий head: см. `git log -1`

Используется как чеклист. Ставим `[x]` после закрытия пункта + commit hash.

---

## 🔥 Этап A — Стабилизация (КРИТИЧНО, 1-2 недели)

База без которой нельзя двигаться дальше. Без этого retention = 0.

### A1. Persistence (база данных)
- [ ] Выбор: SQLite (проще) vs PostgreSQL (масштаб)
- [ ] Схема: `users`, `matches`, `match_players`, `kills_log`
- [ ] Миграции (knex/drizzle/raw SQL)
- [ ] Сохранение: kill/death при каждом kill, match при round end
- [ ] Защита БД (SQL injection — параметризованные запросы)

### A2. Аккаунты и идентификация
- [ ] Guest mode: сейчас работает, оставить
- [ ] Регистрация: email + password (bcrypt), или magic link
- [ ] JWT session token в localStorage
- [ ] При WS connect → отправлять token, сервер валидирует и подставляет `userId`
- [ ] Endpoint: `/api/register`, `/api/login`, `/api/me`
- [ ] UI: tab "Sign in" в главном меню (rendre опциональным)

### A3. Reconnect with session
- [ ] При reconnect использовать тот же session token
- [ ] Сервер: если пользователь был в комнате X и комната жива — вернуть в неё
- [ ] Восстанавливать kills/deaths/team из памяти (не из DB — текущий раунд)
- [ ] Timeout: 30 секунд на reconnect, потом игрок дропается

### A4. Protocol versioning
- [ ] `PROTOCOL_VERSION = 1` в `shared/constants.ts`
- [ ] Hello packet: добавить `protocolVersion`
- [ ] Сервер: если version mismatch → отклонить с `{ type: 'version_mismatch', server: N }`
- [ ] Клиент: показать "Update game" overlay

### A5. Динамическая загрузка карт
- [ ] Удалить хардкод `MAPS = ['test_map', ...]` из `Room.ts` и `main.ts`
- [ ] `fs.readdirSync('maps/')` при старте сервера
- [ ] Endpoint `/api/maps` — список доступных карт
- [ ] Клиент тянет список с сервера, не из своего public/maps/

### A6. Health & monitoring (минимум)
- [ ] `/health` HTTP endpoint (200 OK + uptime + room count + player count)
- [ ] `/metrics` Prometheus format (опционально — можно позже)
- [ ] Structured logging через `pino` (а не console.log)
- [ ] Логи в файл с ротацией

### A7. Тесты (минимальный набор)
- [ ] Vitest или Node test runner
- [ ] `shared/physics.test.ts`: simulateMovement edge cases (jump, friction, bhop)
- [ ] `shared/collision.test.ts`: AABB resolve, raycast hit/miss, capsule
- [ ] `shared/weapons.test.ts`: damage calc with armor
- [ ] CI: GitHub Actions — run `tsc --noEmit` + `npm test` на каждый push

### A8. Production deployment
- [ ] systemd unit file для server (auto-restart on crash)
- [ ] nginx reverse proxy конфиг (WSS, SSL via Let's Encrypt)
- [ ] PM2 как альтернатива systemd
- [ ] Origin check на WS upgrade (whitelist домена)
- [ ] Rate limit per IP (max 1 connection per 100ms)

---

## 🎮 Этап B — Контент и геймплей (2-3 недели)

После стабилизации — расширяем игру чтобы было интересно играть.

### B1. Multi-weapon system
- [ ] Расширить `WEAPONS` в shared: pistol, shotgun, sniper, smg, ak (есть)
- [ ] `currentWeapon` в Player state
- [ ] Server-side: использовать `WEAPONS[player.currentWeapon]` а не `WEAPONS.rifle`
- [ ] Client UI: weapon HUD slot (1-5 hotkeys или scroll)
- [ ] Animation switch на реме оружия
- [ ] GLB модели оружия (минимум 3 разных)
- [ ] Reload animation per weapon
- [ ] Audio per weapon (pistol vs sniper vs shotgun отличаются)

### B2. Weapon pickups на карте
- [ ] `MapPickup` extend с `type: 'weapon'` + `weapon: 'sniper'`
- [ ] При подборе → переключить currentWeapon
- [ ] Спавн оружий на карте раз в N секунд

### B3. Map rotation
- [ ] После round end — переходить на следующую карту из списка
- [ ] `nextMapIndex` в Room state
- [ ] При переходе → broadcast `MapChange` packet → клиенты загружают новую
- [ ] Voting: между раундами 15 сек на голосование (top-3 кандидата)

### B4. Game modes
- [ ] `GameMode` enum: TDM (есть), FFA, KOTH, S&D, HORDE
- [ ] Параметр на CreateRoom: `mode`
- [ ] FFA: один team, личный счёт, без friendly fire concept
- [ ] KOTH: control point на карте, очки за время удержания
- [ ] S&D: bomb plant/defuse (сложно, на будущее)
- [ ] **HORDE (Deadhunt-style PvE)**: Кооперативное или соло выживание против нарастающих волн монстров
  - [ ] AI: Простые зомби-боты, бегущие по прямой к игроку и наносящие урон в ближнем бою
  - [ ] Waves: Автоматический менеджер спавна волн зомби с возрастающим количеством и силой врагов
  - [ ] Runes/Pickups: Выпадение полезных бонусов при убийстве монстров (скорострельность, замедление времени, двойной урон, аптечки/броня)


### B5. Spectator mode
- [ ] При смерти: free-cam привязанная к убийце 3 сек, потом свободный полёт
- [ ] Tab → можно переключаться на других игроков (POV)
- [ ] Spectators не присутствуют в game state как игроки

### B6. Text chat
- [ ] `T` — открыть чат, `Enter` — отправить, `Esc` — закрыть
- [ ] Chat packet: `{ type: 'chat', message }`
- [ ] Сервер: broadcast в комнату, фильтр против повторов (anti-spam)
- [ ] Команды: `/team`, `/all`, `/me`, `/help`
- [ ] UI: левый-низ, последние 5 сообщений, fade out 8 сек

### B7. Больше карт
- [ ] Цель: 8 карт минимум
- [ ] Стили: indoor / outdoor / vertical / arena / claustrophobic
- [ ] Текстуры разные

### B8. Round-end leaderboard improvement
- [ ] Сейчас есть top 5
- [ ] Добавить: K/D ratio, accuracy %, time alive, longest streak
- [ ] MVP screen с трофеями

---

## 🚀 Этап C — Production-grade (1-2 недели)

Когда есть что-то стоящее показать публике.

### C1. Logging stack
- [ ] pino + pino-pretty в dev
- [ ] Logs в Loki или просто файл с logrotate
- [ ] Per-request correlation ID (для отладки)

### C2. Metrics
- [ ] Prometheus endpoint
- [ ] Метрики: `tick_duration_ms`, `rooms_active`, `players_online`, `packets_per_sec`, `bytes_sent`, `bots_count`
- [ ] Grafana dashboard (опционально)

### C3. Crash recovery
- [ ] Server save state каждые 30s в `state.json` (komna ты, игроки минимум)
- [ ] При запуске → restore state если файл есть и свежий (<5 мин)
- [ ] При sigterm → graceful shutdown, save state, дать клиентам 5s reconnect window

### C4. Security hardening
- [ ] Origin whitelist на WS upgrade
- [ ] Rate limit per IP (helmet-style для WS)
- [ ] CSP headers на статике
- [ ] Validate ALL packet fields (не только direction length)
- [ ] Max packet size 10KB
- [ ] Username profanity filter (опционально)

### C5. Anti-cheat (базовый)
- [ ] Server-side accuracy tracking: shots fired vs hits (если >70% headshot ratio за 100+ shots → flag)
- [ ] Server-side movement validation: проверять что player не ускорился больше PHYSICS_MAX
- [ ] Server-side aim snap detection: если rotationY изменилась >180° за tick → подозрительно
- [ ] Logging подозрений в БД, alert админу

### C6. Match replay
- [ ] Записывать все packets в файл во время матча
- [ ] Воспроизводить через debug page
- [ ] Полезно для отладки и защиты от ложных банов

---

## 🌟 Этап D — Полировка и комьюнити (после релиза)

### D1. Voice chat
- [ ] WebRTC peer-to-peer mesh внутри team
- [ ] Push-to-talk (V key)
- [ ] Mute UI на scoreboard

### D2. Friends + parties
- [ ] Add friend по username
- [ ] Создать party (joingroup) → автоматически в одну комнату
- [ ] Friends online status

### D3. Cosmetics (если есть аудитория)
- [ ] Skins для оружия (текстуры/материалы)
- [ ] Скины для персонажа (texture swap)
- [ ] Только косметика, не P2W
- [ ] Earn по achievements или time played

### D4. Achievements
- [ ] First blood, 100 kills, headshot master (1000 headshots), etc.
- [ ] DB таблица + UI tab
- [ ] Иконки в профиле

### D5. Custom maps from community
- [ ] Upload через editor → сервер сохраняет в `maps/community/`
- [ ] Voting / rating
- [ ] Custom map browser

### D6. Mobile app wrapper
- [ ] Capacitor wrap для iOS/Android
- [ ] Push notifications когда друг онлайн
- [ ] App Store submission

### D7. Replay sharing / spectator
- [ ] Сохранять реплеи матчей публично
- [ ] Top kills highlights автогенерация
- [ ] Share links

---

## 🐛 Известные баги и technical debt

### Баги (минорные, не блокируют)
- [ ] `pendingClients.delete(ws)` не вызывается если клиент шлёт CreateRoom 2x подряд через 3s rate limit (пользователь всё равно может переподключиться, но cleanup стоит починить)
- [ ] `positionHistory` создаёт Map allocation каждый tick — можно ring buffer (40 alloc/sec/room)
- [ ] HitConfirm и Damaged идут через JSON, могли бы msgpack (минор оптимизация)

### Technical debt — рефакторинг
- [ ] `client/src/hud.ts` (41KB) → разделить на `hud/Scoreboard.ts`, `hud/PauseMenu.ts`, `hud/DamageNumbers.ts`, `hud/KillFeed.ts`, `hud/DeathBanner.ts`
- [ ] `client/src/players.ts` (41KB) → `RemotePlayer.ts`, `LocalPlayer.ts`, `PlayerAnimator.ts`, `PlayerNameTags.ts`
- [ ] `client/src/main.ts` (39KB) → `App.ts`, `Lobby.ts`, `GameSession.ts`, `Settings.ts`, `Locale.ts`
- [ ] `server/src/Room.ts` (28KB) → выделить `BotManager.ts`, `Pickups.ts`, `RoundManager.ts`
- [ ] Удалить `assets/` если не используется (видимо, было экспериментом)
- [ ] `bug.png` — 4MB в client/, удалить из репо

### Code quality
- [ ] Включить ESLint (или Biome) с базовым набором правил
- [ ] Prettier config + format on save
- [ ] Husky + lint-staged для pre-commit checks

---

## ✅ Что уже СДЕЛАНО (для контекста)

### Core gameplay
- [x] Server-authoritative движение и hit detection
- [x] Lag compensation (position history 600ms)
- [x] Quake-style physics (accel, friction, bhop, airstrafe)
- [x] AK-47 weapon с armor system + headshot multiplier x4
- [x] Multi-segment hitbox (head/torso/legs)
- [x] HP regen out of combat
- [x] Spawn protection 2s
- [x] Round timer + win condition + reset
- [x] Pickups (health + mega) с respawn
- [x] Streaks (first blood, double/triple/multi kill, killing spree, unstoppable, godlike, headshot)

### Multiplayer
- [x] Rooms (default + user-created)
- [x] Team auto-balance + remove bot from larger team
- [x] Friendly fire OFF
- [x] msgpack binary state (40Hz)
- [x] Per-room tick loop
- [x] Bots: 4 personality profiles, FSM (patrol/chase/attack), spread, dodge, stuck detection
- [x] Bots only spawn when humans present (CPU saver)
- [x] No screen flash when player joins (skip loadMap if same map)

### UI / UX
- [x] CS2-style flat HUD (HP/Armor/Ammo/score-bar/crosshair/reload-ring)
- [x] DOM scoreboard (PLAYER K D PING, blue/red columns)
- [x] DOM pause menu (CONTINUE/SETTINGS/LEAVE)
- [x] DOM damage numbers (pooled, no leak)
- [x] DOM death banner (compact, pointer-events:none)
- [x] Streak overlay disabled (was blocking)
- [x] Kill feed
- [x] Hide touch buttons during scoreboard/pause/round-end
- [x] CS2-flat settings menu

### Maps
- [x] 4 maps (test_map, dustfield, bunker, fy_iceworld)
- [x] In-browser map editor (BOX, WALL, CYLINDER, SPHERE, SPAWN BLUE/RED, PICKUP, SELECT)
- [x] Per-object texture override
- [x] Cylinder + sphere shapes (visual, AABB collision)

### Audio
- [x] Real CS sound samples (AK, footsteps, mag-eject/insert, bolt-rack)
- [x] AudioContext unlock on first gesture
- [x] Spatial audio для shots (distance attenuation)

### Mobile
- [x] Touch joystick + 4 action buttons (FIRE/JUMP/RELOAD/CROUCH)
- [x] SVG icons на кнопках (lucide pack)
- [x] Edit-mode для перемещения кнопок
- [x] Apple Silicon detection (M2 path: HW scale 1.0x, MSAA off, bloom off)
- [x] Rotate device overlay для portrait

### i18n
- [x] EN / RU / UZ translations
- [x] Locale switcher

### Performance fixes (исторически)
- [x] Per-frame allocation cleanup (Ray, Vector3, testPoints reuse)
- [x] Mesh merging by material для статичной геометрии
- [x] Distance + behind-camera cull с гистерезисом
- [x] Name-tag occlusion ray throttle
- [x] 12 client hitbox meshes удалены (server has authority)
- [x] Skip fov set when unchanged
- [x] Reuse activeIds Set in network diff

### Bugs fixed
- [x] Shared team texture больше не disposed при выходе игрока (mat.dispose(false, false))
- [x] No screen flash при join (mapName check)
- [x] Bot rebalance: remove from larger team

---

## Приоритеты на ближайшие 2 недели

**Неделя 1-2:** Этап A1-A4 (DB + accounts + reconnect + protocol version)
**Неделя 3:** Этап A5-A8 (dynamic maps, health, tests, deployment)
**Неделя 4-5:** Этап B1-B2 (multi-weapon)
**Неделя 6:** Этап B3-B4 (map rotation, FFA mode)

После этого — релиз beta и сбор feedback.

---

## Заметки

- VDS: 1 ядро 2.4GHz, 1GB RAM. Боты только когда есть люди — корректно.
- Сейчас 32 max rooms, рассчитано чтобы всегда оставался запас.
- Apple Silicon detection включает консервативный pipeline — это намеренно (M2 fanless).
- При добавлении новой механики сначала тест на M2, потом push.
