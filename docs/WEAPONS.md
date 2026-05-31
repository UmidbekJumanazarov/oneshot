# WEAPONS — Документация

Полный гайд: как добавлять, настраивать, заменять оружие в проекте. Покрывает FP (от 1-го лица), 3P (от 3-го), звуки, скины, серверную сторону.

---

## 📂 Структура файлов

```
shared/src/weapons.ts            — статы оружий + getTeamWeapon(team)
client/public/models/
  ├── arms.glb                  — модель рук (одна на всех)
  ├── player.glb                — модель персонажа (3-е лицо)
  └── weapons/
      ├── ak47.glb              — модель оружия
      ├── m4a1.glb
      ├── index.json            — манифест (для редактора)
      └── ... (любые .glb)
client/public/models/weapons-config.json  — позиции/повороты/скейлы оружий
client/public/sounds/
  ├── ak47_1.mp3, ak47_2.mp3, ak47_3.mp3   — звуки выстрела AK
  ├── m4_1.mp3, m4_2.mp3, m4_3.mp3         — звуки M4
  ├── reload.mp3                            — перезарядка
  └── fs1..4.mp3                            — шаги
client/src/audio.ts              — playShoot, playShootAt, playReload, playReloadAt
client/src/shooting.ts           — логика стрельбы FP, загрузка оружия
client/src/players.ts            — рендер игроков, attachWeaponToBone (3P)
client/src/weaponSkins.ts        — генерация процедурных скинов
server/src/Room.ts               — серверная логика стрельбы, ammo, reload
```

---

## 🔫 Добавление нового оружия (полный workflow)

Допустим хочешь добавить **снайперку (sniper)** для Blue команды.

### Шаг 1. Stats — `shared/src/weapons.ts`

Добавь конфиг в `WEAPONS`:

```ts
export const WEAPONS: Record<string, WeaponConfig> = {
  ak: { ... },
  m4: { ... },
  sniper: {
    name: 'AWP',
    damage: 100,           // одношотный body kill
    fireRate: 1,           // 1 выстрел/сек
    range: 200,
    spread: 0.005,         // очень точное
    spreadIncreasePerShot: 0.05,
    spreadRecoverPerSec: 0.2,
    magazineSize: 5,
    reloadTimeMs: 3500,
  },
};
```

### Шаг 2. Назначение по команде — `shared/src/weapons.ts`

Если меняешь существующую команду — обнови `getTeamWeapon`:

```ts
export function getTeamWeapon(team: number): string {
  return team === 0 ? 'sniper' : 'ak';   // blue=sniper теперь
}
```

Или сделай поле `currentWeapon` в Player на сервере (если хочешь runtime-смену).

### Шаг 3. Модель — кладёшь GLB

```bash
cp my_sniper.glb client/public/models/weapons/sniper.glb
```

Потом обнови манифест:

```bash
npm run weapons:index
```

Создаст `index.json` со списком файлов — нужен для dropdown'а в редакторах.

### Шаг 4. FP позиция в руках — `/weapon-editor.html`

Открываешь редактор:
```
http://localhost:5173/weapon-editor.html
```

1. Жмёшь **LOAD FROM GAME** (загружает текущий `weapons-config.json`)
2. Переключаешь в **BLUE / M4** или **RED / AK** (нужная команда)
3. В **WEAPON MODEL** dropdown выбираешь свой `sniper`
4. Тащишь оружие гизмо или слайдерами в правильную позицию рук
5. Если в `arms.glb` встроенное оружие конфликтует — отметь меши в **ARMS MESHES** для скрытия
6. Подгоняешь **MUZZLE POINT** — позиция вылета пули
7. **COPY TO CLIPBOARD** → JSON

### Шаг 5. 3P позиция на персонаже — `/weapon-editor-3p.html`

```
http://localhost:5173/weapon-editor-3p.html
```

1. **LOAD FROM GAME**
2. Переключаешь команду
3. Выбираешь модель
4. Гизмо/слайдеры — крутишь оружие в правую руку модели
5. **COPY TO CLIPBOARD**

### Шаг 6. Сохранение конфига

Объединяешь FP и 3P JSON в `client/public/models/weapons-config.json`. Структура:

```json
{
  "blue": {
    "armsPosition": [0.4, -2.8, 0.13],
    "armsScale": 0.879,

    "weaponModel": "sniper",
    "weaponPosition": [0.4, -0.3, 1.5],
    "weaponRotation": [0, 0, 0],
    "weaponScale": 0.06,
    "muzzlePosition": [0.25, -0.2, 2.7],
    "hiddenMeshes": ["Object_7", "Object_5"],

    "tpWeaponPosition": [0, 0, 0],
    "tpWeaponRotation": [0, 0, 0],
    "tpWeaponScale": 0.5
  },
  "red": { ... }
}
```

### Шаг 7. (Опционально) Звуки выстрела

Если хочешь свой звук вместо AK/M4:

1. Положи 2-3 mp3 в `client/public/sounds/sniper_1.mp3, sniper_2.mp3, sniper_3.mp3`
2. В `client/src/audio.ts`:

```ts
const SNIPER_FILES = ['/sounds/sniper_1.mp3', '/sounds/sniper_2.mp3', '/sounds/sniper_3.mp3'];
SNIPER_FILES.forEach(loadSample);

export function playShoot(team: number = 1): void {
  if (team === 0) {  // blue = sniper теперь
    const f = SNIPER_FILES[Math.floor(Math.random() * SNIPER_FILES.length)];
    if (playSampleLocalShot(f, 0.55)) return;
  }
  // ...AK fallback
}

export function playShootAt(x, y, z, team = 1): void {
  const panner = makePanner(x, y, z);
  if (team === 0) {
    const f = SNIPER_FILES[Math.floor(Math.random() * SNIPER_FILES.length)];
    if (playSample(f, 0.85, panner)) return;
  }
  // ...
}
```

### Шаг 8. (Опционально) Скины для нового оружия

Скины применяются автоматически (через `applyWeaponSkin`). Никаких новых файлов. Если хочешь специальный скин для снайпера — добавь case в `client/src/weaponSkins.ts` `makeWeaponTexture()`.

---

## 🛠 Где что меняется

### Изменить ammo / damage / fire rate
`shared/src/weapons.ts` → `WEAPONS[key]`. Сервер сразу применит.

### Изменить позицию оружия в руках
Открой `weapon-editor.html` → подкрути → копируй JSON → сохрани в `weapons-config.json`.

### Изменить позицию оружия в 3P
Открой `weapon-editor-3p.html` → так же.

### Изменить muzzle (откуда вылетает пуля)
В `weapon-editor.html` есть **MUZZLE POINT** секция. Тащишь красную сферку или слайдеры → копируй.

### Изменить скин по умолчанию
`client/src/weaponSkins.ts` → метод `makeWeaponTexture` → case в switch.

### Добавить новый скин
1. В `weaponSkins.ts` — добавь case
2. В `main.ts` функция `showSkinsModal` — добавь в массив `SKINS`

---

## 🔒 Серверная сторона (важно знать)

Сервер использует `WEAPONS[getTeamWeapon(player.team)]` для:
- Damage calc (`applyDamage`)
- Fire rate enforcement (`handleShoot` minInterval)
- Ammo / reload (magazineSize, reloadTimeMs)
- Range (raycast distance)

Если меняешь `getTeamWeapon` или `WEAPONS` — серверу нужно перезапуститься (`tsx watch` сам ребилдит).

**Yaw consistency check** (anticheat) — server проверяет что направление выстрела совпадает с куда смотрит игрок ±30°. Если оружие имеет специфическую ось "вперёд" в модели — пули летят правильно потому что направление берём из камеры/rotationY.

---

## 🎨 Workflow добавления оружия (краткий чеклист)

1. ✅ Положил `.glb` в `/client/public/models/weapons/`
2. ✅ `npm run weapons:index`
3. ✅ Добавил статы в `shared/src/weapons.ts`
4. ✅ (если новая команда-оружие связь) Обновил `getTeamWeapon`
5. ✅ Настроил FP в `/weapon-editor.html` → JSON
6. ✅ Настроил 3P в `/weapon-editor-3p.html` → JSON
7. ✅ Сохранил `weapons-config.json`
8. ✅ (опц) Добавил mp3-семплы и обновил `audio.ts`
9. ✅ Перезапустил сервер
10. ✅ Перезагрузил клиент → проверил в игре

---

## 🐛 Troubleshooting

### Оружие не появилось в редакторе
- `npm run weapons:index` после копирования файла
- В редакторе жми **REFRESH LIST**
- Проверь что .glb в `/client/public/models/weapons/`

### Оружие огромное / микроскопическое в редакторе
Используй слайдер `SCALE` — диапазон 0.001..20. В 3P часто нужен большой scale (4-8) из-за маленького скейла bone-ов в Mixamo.

### Гизмо не на оружии
Bbox центрирование автоматическое — если не работает, оружие должно быть Mesh (а не TransformNode). Проверь консоль на ошибки.

### Скин не применяется
- Перезагрузи (Ctrl+Shift+R) — кеш браузера
- Проверь что `applyWeaponSkin` вызывается (логи в консоли)
- Open Network → должен загрузиться weapons-config.json

### Враги слышат не тот звук выстрела
Проверь team в `network.ts` лог `[shot] shooterId=N foundInPlayers=true team=0/1`. Если `team=undefined` или `foundInPlayers=false` — issue с timing или server-side data.

### 3P оружие в неправильной руке / положении
Открой `weapon-editor-3p.html` → подкрути значения. Mixamo bones имеют свой странный масштаб (типа scale 0.01) — иногда position values получаются большие (десятки), это нормально.

### "Setting visibility on instanced mesh has no effect" warning
Замени `mesh.isVisible = ...` на `mesh.setEnabled(...)` для InstancedMesh.

---

## 📋 Структура `weapons-config.json` (полная)

```jsonc
{
  "blue": {
    // ── FP (от 1-го лица) ──
    "armsPosition": [x, y, z],          // позиция рук в camera-local
    "armsScale": 0.879,
    "weaponModel": "m4a1",              // имя GLB без .glb
    "weaponPosition": [x, y, z],        // позиция оружия в camera-local
    "weaponRotation": [x, y, z],        // Euler радианы
    "weaponScale": 0.059,
    "muzzlePosition": [x, y, z],        // откуда вылетают пули/трейсер
    "hiddenMeshes": ["Object_7", ...],  // меши arms.glb которые скрываем

    // ── 3P (от 3-го лица, на персонаже) ──
    "tpWeaponPosition": [x, y, z],      // в bone-local frame
    "tpWeaponRotation": [x, y, z],
    "tpWeaponScale": 5.067              // обычно большое из-за bone scale
  },
  "red": { /* same structure */ }
}
```

---

## 🔗 Связанные системы

- **Skins** — `client/src/weaponSkins.ts`. 5 процедурных, синхронизируются через server packet `SetSkin`
- **Tracer** — `shooting.ts initTracerSystem()`. Спавнится из muzzlePoint
- **Hitbox** — `shared/src/constants.ts` HITBOX_*. Не зависит от оружия
- **Server-side ammo** — `server/src/Room.ts` `Player.ammo`, `reloadingUntil`
- **Per-team voice/sound** — `audio.ts` `playShoot(team)`, `playShootAt(x,y,z,team)`

---

Если нужны примеры кода для конкретных действий — спрашивай.
