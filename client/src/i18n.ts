// Localization: English / Russian / Uzbek

export type Locale = 'en' | 'ru' | 'uz';

const TRANSLATIONS = {
  en: {
    // Lobby sidebar
    yourName: 'YOUR NAME',
    quickStart: 'QUICK START',
    createRoom: 'CREATE ROOM',
    home: 'HOME',
    servers: 'SERVERS',
    liveStats: 'LIVE STATS',
    online: 'ONLINE',
    rooms: 'ROOMS',
    multiplayerFps: 'MULTIPLAYER FPS',
    // Lobby main
    gameRooms: 'GAME ROOMS',
    serversOnline: 'SERVERS ONLINE',
    clickToJoin: 'CLICK TO JOIN',
    noRooms: 'NO ACTIVE PROTOCOLS',
    noRoomsDesc: 'No rooms available. Initiate a new protocol below to begin combat.',
    join: 'JOIN',
    full: 'FULL',
    waiting: 'WAITING FOR SOLDIERS',
    locked: 'LOCKED',
    players: 'PLAYERS',
    // Create modal
    createNewRoom: 'CREATE NEW ROOM',
    protocolName: 'PROTOCOL NAME',
    map: 'MAP',
    roundDuration: 'ROUND DURATION',
    cancel: 'CANCEL',
    create: 'CREATE',
    minutes: 'MIN',
    // HUD
    health: 'HEALTH',
    armor: 'ARMOR',
    timeLeft: 'TIME LEFT',
    // Pause
    paused: 'PAUSED',
    gamePaused: 'GAME PAUSED',
    settings: 'SETTINGS',
    mouseSensitivity: 'MOUSE SENSITIVITY',
    crosshair: 'CROSSHAIR',
    continue: 'CONTINUE',
    leaveRoom: 'LEAVE ROOM',
    escClose: '[ ESC TO CLOSE ]',
    // Death
    youWereEliminated: 'YOU WERE ELIMINATED',
    youDied: 'YOU DIED',
    killedBy: 'KILLED BY',
    respawningIn: 'RESPAWNING IN',
    // Round end
    roundComplete: 'ROUND COMPLETE',
    teamWins: 'TEAM WINS',
    newRoundIn: 'NEW ROUND IN 8s',
    topOperatives: 'TOP OPERATIVES',
    mvp: 'MVP',
    // Scoreboard
    tacticalOverview: 'TACTICAL OVERVIEW',
    scoreboard: 'SCOREBOARD',
    operative: 'OPERATIVE',
    blue: 'BLUE',
    red: 'RED',
    // Streaks
    firstBlood: 'FIRST BLOOD',
    headshot: 'HEADSHOT',
    doubleKill: 'DOUBLE KILL',
    tripleKill: 'TRIPLE KILL',
    multiKill: 'MULTI KILL',
    killingSpree: 'KILLING SPREE',
    unstoppable: 'UNSTOPPABLE',
    godlike: 'GODLIKE',
    youGot: 'YOU GOT',
    killEvent: 'KILL EVENT',
    // Loading
    connecting: 'CONNECTING...',
    waitingServer: 'WAITING FOR SERVER...',
    buildingWorld: 'BUILDING WORLD...',
    loadingAssets: 'LOADING ASSETS...',
  },
  ru: {
    yourName: 'ВАШЕ ИМЯ',
    quickStart: 'БЫСТРАЯ ИГРА',
    createRoom: 'СОЗДАТЬ КОМНАТУ',
    home: 'ГЛАВНАЯ',
    servers: 'СЕРВЕРЫ',
    liveStats: 'СТАТИСТИКА',
    online: 'ОНЛАЙН',
    rooms: 'КОМНАТ',
    multiplayerFps: 'МУЛЬТИПЛЕЕР FPS',
    gameRooms: 'ИГРОВЫЕ КОМНАТЫ',
    serversOnline: 'СЕРВЕРЫ В СЕТИ',
    clickToJoin: 'НАЖМИТЕ ЧТОБЫ ВОЙТИ',
    noRooms: 'НЕТ АКТИВНЫХ ПРОТОКОЛОВ',
    noRoomsDesc: 'Нет доступных комнат. Создайте новый протокол ниже чтобы начать бой.',
    join: 'ВОЙТИ',
    full: 'ПОЛНО',
    waiting: 'ОЖИДАНИЕ БОЙЦОВ',
    locked: 'ЗАКРЫТО',
    players: 'ИГРОКОВ',
    createNewRoom: 'СОЗДАТЬ КОМНАТУ',
    protocolName: 'ИМЯ ПРОТОКОЛА',
    map: 'КАРТА',
    roundDuration: 'ДЛИТЕЛЬНОСТЬ РАУНДА',
    cancel: 'ОТМЕНА',
    create: 'СОЗДАТЬ',
    minutes: 'МИН',
    health: 'ЗДОРОВЬЕ',
    armor: 'БРОНЯ',
    timeLeft: 'ОСТАЛОСЬ',
    paused: 'ПАУЗА',
    gamePaused: 'ИГРА НА ПАУЗЕ',
    settings: 'НАСТРОЙКИ',
    mouseSensitivity: 'ЧУВСТВ. МЫШИ',
    crosshair: 'ПРИЦЕЛ',
    continue: 'ПРОДОЛЖИТЬ',
    leaveRoom: 'ВЫЙТИ',
    escClose: '[ ESC ЧТОБЫ ЗАКРЫТЬ ]',
    youWereEliminated: 'ВЫ УБИТЫ',
    youDied: 'ВЫ МЕРТВЫ',
    killedBy: 'УБИЛ',
    respawningIn: 'ВОЗРОЖДЕНИЕ ЧЕРЕЗ',
    roundComplete: 'РАУНД ОКОНЧЕН',
    teamWins: 'КОМАНДА ПОБЕДИЛА',
    newRoundIn: 'НОВЫЙ РАУНД ЧЕРЕЗ 8с',
    topOperatives: 'ЛУЧШИЕ ИГРОКИ',
    mvp: 'MVP',
    tacticalOverview: 'ТАКТИЧЕСКИЙ ОБЗОР',
    scoreboard: 'ТАБЛИЦА ОЧКОВ',
    operative: 'БОЕЦ',
    blue: 'СИНИЕ',
    red: 'КРАСНЫЕ',
    firstBlood: 'ПЕРВАЯ КРОВЬ',
    headshot: 'В ГОЛОВУ',
    doubleKill: 'ДВОЙНОЕ УБИЙСТВО',
    tripleKill: 'ТРОЙНОЕ УБИЙСТВО',
    multiKill: 'МУЛЬТИ-УБИЙСТВО',
    killingSpree: 'СЕРИЯ УБИЙСТВ',
    unstoppable: 'НЕОСТАНОВИМЫЙ',
    godlike: 'БОГОПОДОБНЫЙ',
    youGot: 'ВЫ СДЕЛАЛИ',
    killEvent: 'УБИЙСТВО',
    connecting: 'ПОДКЛЮЧЕНИЕ...',
    waitingServer: 'ОЖИДАНИЕ СЕРВЕРА...',
    buildingWorld: 'СОЗДАНИЕ МИРА...',
    loadingAssets: 'ЗАГРУЗКА...',
  },
  uz: {
    yourName: 'ISMINGIZ',
    quickStart: 'TEZ START',
    createRoom: 'XONA YARATISH',
    home: 'BOSH SAHIFA',
    servers: 'SERVERLAR',
    liveStats: 'STATISTIKA',
    online: 'ONLAYN',
    rooms: 'XONALAR',
    multiplayerFps: 'KO\'P O\'YINCHILI FPS',
    gameRooms: 'O\'YIN XONALARI',
    serversOnline: 'SERVERLAR ONLAYN',
    clickToJoin: 'KIRISH UCHUN BOSING',
    noRooms: 'FAOL XONALAR YO\'Q',
    noRoomsDesc: 'Hozir xonalar mavjud emas. Yangi xona yarating va jangni boshlang.',
    join: 'KIRISH',
    full: 'TO\'LIQ',
    waiting: 'JANGCHI KUTILMOQDA',
    locked: 'YOPIQ',
    players: 'O\'YINCHILAR',
    createNewRoom: 'YANGI XONA YARATISH',
    protocolName: 'XONA NOMI',
    map: 'XARITA',
    roundDuration: 'JANG VAQTI',
    cancel: 'BEKOR',
    create: 'YARATISH',
    minutes: 'DAQ',
    health: 'JON',
    armor: 'ZIRH',
    timeLeft: 'QOLDI',
    paused: 'PAUZA',
    gamePaused: 'O\'YIN PAUZADA',
    settings: 'SOZLAMALAR',
    mouseSensitivity: 'SICHQONCHA SEZGIRLIGI',
    crosshair: 'NISHOLG\'ICH',
    continue: 'DAVOM ETISH',
    leaveRoom: 'CHIQISH',
    escClose: '[ ESC YOPISH ]',
    youWereEliminated: 'SIZ O\'LDIRILDINGIZ',
    youDied: 'SIZ O\'LDINGIZ',
    killedBy: 'O\'LDIRDI',
    respawningIn: 'QAYTA TIRILISH',
    roundComplete: 'JANG TUGADI',
    teamWins: 'JAMOA G\'OLIB',
    newRoundIn: 'YANGI JANG 8s',
    topOperatives: 'ENG YAXSHI O\'YINCHILAR',
    mvp: 'MVP',
    tacticalOverview: 'TAKTIK KO\'RINISH',
    scoreboard: 'NATIJALAR',
    operative: 'JANGCHI',
    blue: 'KO\'K',
    red: 'QIZIL',
    firstBlood: 'BIRINCHI QON',
    headshot: 'BOSHGA',
    doubleKill: 'IKKI O\'LDIRISH',
    tripleKill: 'UCH O\'LDIRISH',
    multiKill: 'KO\'P O\'LDIRISH',
    killingSpree: 'O\'LDIRISH SERIYASI',
    unstoppable: 'TO\'XTATIB BO\'LMAYDIGAN',
    godlike: 'XUDODEK',
    youGot: 'SIZ QILDINGIZ',
    killEvent: 'O\'LDIRISH',
    connecting: 'ULANISH...',
    waitingServer: 'SERVER KUTILMOQDA...',
    buildingWorld: 'DUNYO YARATILMOQDA...',
    loadingAssets: 'YUKLANMOQDA...',
  },
} as const;

type Key = keyof typeof TRANSLATIONS['en'];

let currentLocale: Locale = (localStorage.getItem('locale') as Locale) || 'uz';

export function t(key: Key): string {
  return TRANSLATIONS[currentLocale][key] || TRANSLATIONS.en[key] || key;
}

export function getLocale(): Locale {
  return currentLocale;
}

export function setLocale(locale: Locale): void {
  currentLocale = locale;
  localStorage.setItem('locale', locale);
}

/** Find all [data-t] elements and fill them with translations. */
export function fillTranslations(root: ParentNode = document): void {
  const els = root.querySelectorAll<HTMLElement>('[data-t]');
  els.forEach(el => {
    const key = el.dataset.t as Key;
    el.textContent = t(key);
  });
  const phEls = root.querySelectorAll<HTMLElement>('[data-tp]');
  phEls.forEach(el => {
    const key = el.dataset.tp as Key;
    if (el instanceof HTMLInputElement) {
      el.placeholder = t(key);
    }
  });
}
