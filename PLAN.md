# OneShot — Браузерный FPS Прототип

## Статус задач

### Этап 1 — Базовая структура ✅
- [x] Структура проекта: /client, /server, /shared, /assets, /maps
- [x] Client: Vite + TypeScript + Babylon.js
- [x] Server: Node.js + TypeScript + uWebSockets.js
- [x] Shared: packet types, constants, weapon config
- [x] FPS камера с pointer lock и WASD movement
- [x] Tick loop 30Hz на сервере
- [x] Networking: WebSocket подключение, синхронизация позиций
- [x] Тестовая карта (JSON + генерация геометрии)
- [x] Стрельба: hitscan на сервере, эффекты на клиенте
- [x] Interpolation для плавности других игроков
- [x] Сборка и запуск проверены
- [x] Единая команда запуска: npm run dev
- [x] Белый IP (0.0.0.0)

### Этап 2 — Movement (TODO)
- [x] Коллизии с объектами карты (capsule vs box) на сервере
- [x] Серверная валидация позиций
- [x] Client-side prediction с reconciliation
- [x] Crouch
- [x] Slide

### Этап 3 — Стрельба и оружие (TODO)
- [x] Визуальные эффекты выстрела (muzzle flash)
- [x] Recoil (отдача)
- [x] Hit marker на клиенте
- [x] Kill feed UI
- [x] Модель оружия от первого лица

### Этап 4 — Плавность и оптимизация (TODO)
- [x] Client-side prediction с reconciliation
- [x] Lag compensation на сервере
- [x] FPS counter UI
- [x] Ping display
- [x] Оптимизация пакетов (throttle input)

### Этап 5 — Аудио и эффекты (TODO)
- [x] Звук выстрела (WebAudio)
- [x] Звук попадания
- [x] Звук шагов
- [x] Damage indicator (направление урона)

### Этап 6 — Тестирование (TODO)
- [ ] Тест при высоком ping
- [ ] Тест packet loss
- [ ] Стресс-тест (много игроков)
- [ ] Профилирование FPS

---

## Правила разработки

1. **Никаких кастомных велосипедов** — используем стандартные механики Babylon.js
2. **Server authoritative** — сервер решает всё: позиции, попадания, урон
3. **Минимум кода** — только то, что нужно для работы
4. **Low poly** — простая геометрия, высокий FPS
5. **JSON пакеты сначала** — binary потом, когда всё работает
6. **Capsule collider** — НЕ rigidbody для игрока
7. **Hitscan** — raycast на сервере, без projectile physics
8. **30 ticks/sec** — достаточно для прототипа
9. **WebSocket only** — без WebRTC, без P2P
10. **Стабильность > фичи** — сначала core gameplay работает идеально

---

## Стек

| Компонент | Технология |
|-----------|-----------|
| Движок | Babylon.js |
| Язык | TypeScript |
| Сборка | Vite |
| Сервер | Node.js + uWebSockets.js |
| Физика | Havok (позже) |
| Аудио | WebAudio API |
| UI | HTML + CSS |

---

## Запуск

```bash
npm run dev
```

Клиент: http://0.0.0.0:3000
Сервер: ws://0.0.0.0:9001

---

## Структура

```
/client    — рендер, камера, input, UI, эффекты
/server    — позиции, попадания, урон, tick loop
/shared    — packet types, constants, weapon configs
/assets    — модели, текстуры, звуки
/maps      — JSON карты
```
