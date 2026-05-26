# План развития игры — полноценный мультиплеер

## Этап 7 — Команды (Teams) 🚩

### Серверная логика
- [ ] Команды: Blue (синяя) и Red (красная)
- [ ] Auto-balance при подключении (равное количество)
- [ ] Friendly fire OFF — не наносить урон тиммейтам
- [ ] Команды в Player state, передаются в GameState

### Клиент (визуал)
- [ ] Цвет имени над игроком: синий/красный
- [ ] Цвет HP бара по команде
- [ ] Marker союзника (значок над тиммейтом)
- [ ] Имена врагов красным, союзников зелёным/синим

---

## Этап 8 — Команды на карте (Spawn Points)

### Серверная карта
- [ ] Spawn points для каждой команды отдельно
  - Blue spawn area (одна сторона карты)
  - Red spawn area (другая сторона)
- [ ] Случайный spawn в зоне своей команды
- [ ] Spawn protection 2 секунды после респавна

### JSON формат карты
```json
{
  "name": "test_map",
  "spawnPoints": {
    "blue": [[0,1,-15], [2,1,-15]],
    "red": [[0,1,15], [2,1,15]]
  },
  "objects": [...]
}
```

---

## Этап 9 — Счёт и таблица (Scoreboard)

### Сервер
- [ ] Score tracking: kills, deaths, score per player
- [ ] Team scores: blue total, red total
- [ ] Передача в GameState

### UI
- [ ] **Tab** = открыть scoreboard (overlay)
  - Колонки: Player, Kills, Deaths, Score, Ping
  - Сортировка по score
  - Группировка по командам
- [ ] Top HUD: счёт команд (синий vs красный)
- [ ] Kill feed уже есть — добавить цвета команд

### Win condition
- [ ] Первая команда до X фрагов выигрывает
- [ ] Round end screen
- [ ] Reset round (рестарт игры)

---

## Этап 10 — Лобби и Rooms

### Сервер
- [ ] Rooms (комнаты) — несколько матчей одновременно
- [ ] Каждая комната — своя tick loop, своя карта, свои игроки
- [ ] RoomManager: create/join/leave/list
- [ ] Max players per room (например 10)

### UI лобби
- [ ] Главное меню (entry screen)
  - Username input
  - "Quick Play" — авто-найти комнату
  - "Browse Rooms" — список комнат
  - "Create Room" — своя комната
- [ ] Room browser:
  - Имя комнаты, карта, игроки (3/10), ping
  - Join button
- [ ] Create room dialog:
  - Имя, карта, max players, password (опционально)

### Сетевые пакеты
- `JoinRoom { roomId }`, `LeaveRoom`, `CreateRoom { name, map }`
- `RoomList`, `RoomState`

---

## Этап 11 — Несколько карт

### Карты
- [ ] **dust_small** — пустынная маленькая
- [ ] **office** — закрытое помещение
- [ ] **arena** — открытая арена с укрытиями
- [ ] **tower** — многоэтажная (вертикальный геймплей)

### Загрузка карт
- [ ] Карты в `/maps/*.json`
- [ ] Сервер выбирает карту при создании комнаты
- [ ] Клиент догружает геометрию по имени карты

### Map elements
- [ ] Стены, коробки, лестницы
- [ ] Pickup spots (HP, ammo) — позже
- [ ] Light sources (для атмосферы)

---

## Этап 12 — Game modes (режимы)

### TDM (Team Deathmatch)
- [ ] Цель: первая команда до X фрагов
- [ ] Текущий по умолчанию

### FFA (Free for All)
- [ ] Каждый сам за себя
- [ ] Top-3 leaderboard

### Round-based
- [ ] Раунды по таймеру (3-5 минут)
- [ ] Перерыв между раундами
- [ ] Серия раундов (best of 5)

---

## Этап 13 — UI/UX полировка

### Главное меню
- [ ] Логотип игры
- [ ] Username persistence (localStorage)
- [ ] Settings: чувствительность, FOV, громкость
- [ ] Keybinds customization

### In-game UI
- [ ] Round timer (если round-based)
- [ ] Damage numbers (всплывающие цифры урона)
- [ ] Kill notifications (большие надписи)
- [ ] Team indicator на карте (mini-map позже)

### End screen
- [ ] Round result (Win/Lose)
- [ ] Top players
- [ ] Time to next round

---

## Этап 14 — Дополнительные фичи

### Оружие
- [ ] Несколько видов: Rifle, Pistol, Shotgun
- [ ] Переключение оружия (1, 2, 3)
- [ ] Ammo system — патроны
- [ ] Reload (R) — анимация перезарядки

### Дополнительный геймплей
- [ ] Crouch + slide улучшения
- [ ] Sprint stamina (бесконечный сейчас)
- [ ] Health regeneration (медленное восстановление вне боя)

### Аудио
- [ ] Музыка в меню
- [ ] Round start/end звуки
- [ ] Победа/поражение jingle
- [ ] Distance-based volume для выстрелов

---

## Этап 15 — Производительность и стабильность

- [ ] Binary packets вместо JSON (msgpack)
- [ ] Delta compression (отправлять только изменения)
- [ ] Interest management (не слать данные далёких игроков)
- [ ] Server-side prediction для движения врагов
- [ ] Reconnect логика
- [ ] Server crash recovery

---

## Приоритеты для реализации

**Phase 1 (минимально для играбельности):**
1. ✅ Команды + цвета
2. ✅ Spawn points команд
3. ✅ Счёт + scoreboard
4. ✅ Простое лобби (один auto-room)

**Phase 2 (полноценный мультиплеер):**
5. ✅ Несколько комнат
6. ✅ 2-3 карты
7. ✅ Главное меню
8. ✅ Round-based + win condition

**Phase 3 (контент):**
9. Несколько видов оружия
10. Game modes (TDM, FFA)
11. End screen, statistics

**Phase 4 (production):**
12. Binary packets
13. Optimization
14. Anti-cheat improvements

---

## Что начнём делать первым?

Рекомендую: **Phase 1 → Команды + цвета**, потом spawn points. Это базовый фундамент для всего остального.
