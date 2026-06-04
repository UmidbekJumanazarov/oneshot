import { fillIcons } from '../icons.js';
import { fillTranslations } from '../i18n.js';

export function setupLobbyDOM(): void {
  const root = document.getElementById('app-ui');
  if (!root) return;

  root.innerHTML = `
    <!-- ─── LOBBY ─── -->
    <div id="menu-rooms" class="menu-screen" style="display:none;">
      <div class="scanlines"></div>
      <div class="ambient-glow"></div>
      <div class="ambient-glow orange"></div>

      <!-- REDESIGNED TOP NAVIGATION BAR (VALORANT / CS2 STYLE) -->
      <header class="top-nav-bar">
        <div class="top-nav-left">
          <div id="header-profile-widget" class="header-profile-widget">
            <div class="header-avatar">
              <span id="header-avatar-letter">P</span>
            </div>
            <span id="header-username">PLAYER</span>
          </div>
        </div>

        <nav class="top-nav-menu">
          <div id="lobby-servers-btn" class="nav-item active" data-dtab="servers">
            <span class="nav-icon" data-icon="server" data-icon-size="14"></span>
            <span data-t="servers"></span>
          </div>
          <div id="lobby-skins-btn" class="nav-item" data-dtab="skins">
            <span class="nav-icon" data-icon="zap" data-icon-size="14"></span>
            <span>SKINS</span>
          </div>
          <div id="lobby-rating-btn" class="nav-item" data-dtab="rating">
            <span class="nav-icon" data-icon="trophy" data-icon-size="14"></span>
            <span>RATING</span>
          </div>
          <div id="lobby-settings-btn" class="nav-item" data-dtab="settings">
            <span class="nav-icon" data-icon="settings" data-icon-size="14"></span>
            <span data-t="settings"></span>
          </div>
        </nav>

        <div class="top-nav-right">
          <!-- Hidden to satisfy main.ts standard queries -->
          <div id="main-header-right" style="display:none;"></div>
          <div id="locale-switcher" style="display:none;"></div>

          <!-- Hidden title/icon elements to satisfy main.ts standard queries -->
          <span id="main-header-icon" style="display:none;"></span>
          <span id="main-header-title" style="display:none;"></span>
          <button id="mobile-lobby-settings" style="display:none;"></button>
        </div>
      </header>

      <!-- Master input synced with profile panel username -->
      <input id="lobby-username-input" type="hidden" maxlength="16" />

      <!-- MAIN CONTENT PANEL AREA -->
      <main class="main-content-panel">
        <!-- Dual Column servers tab container -->
        <div class="servers-tab-content">
          <!-- Left Column: Servers list -->
          <div id="room-area" class="room-area"></div>

          <!-- Right Column: Sidebar widgets for servers -->
          <div class="servers-right-col">
            <div class="action-widget">
              <button id="quick-play-btn" class="quick-btn">
                <span class="btn-content">
                  <span data-icon="zap" data-icon-size="16"></span>
                  <span data-t="quickStart"></span>
                </span>
              </button>
              <button id="open-create-btn" class="quick-btn secondary" data-dtab="create">
                <span class="btn-content">
                  <span data-icon="plus" data-icon-size="16"></span>
                  <span data-t="createRoom"></span>
                </span>
              </button>
            </div>

            <div class="telemetry-widget">
              <div class="stats-box">
                <div class="stats-title" data-t="liveStats"></div>
                <div class="stats-grid">
                  <div class="stat-item">
                    <span data-icon="users" data-icon-size="16"></span>
                    <div id="stat-online" class="stat-num">0</div>
                    <div class="stat-lbl" data-t="online"></div>
                  </div>
                  <div class="stat-item">
                    <span data-icon="grid" data-icon-size="16"></span>
                    <div id="stat-rooms" class="stat-num">0</div>
                    <div class="stat-lbl" data-t="rooms"></div>
                  </div>
                  <div class="stat-item">
                    <span data-icon="globe" data-icon-size="16"></span>
                    <div id="header-region-value" class="stat-num">—</div>
                    <div class="stat-lbl">REGION</div>
                  </div>
                  <div class="stat-item">
                    <div style="display: flex; justify-content: center; align-items: center; height: 16px; margin-bottom: 4px;">
                      <span id="header-ping-dot"></span>
                    </div>
                    <div id="header-ping-value" class="stat-num">— MS</div>
                    <div class="stat-lbl">PING</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>



        <!-- Mobile-only profile panel -->
        <div id="mobile-profile-host" class="sub-panel-host" style="display:none;">
          <!-- Logged Out View -->
          <div id="profile-logged-out-view" class="auth-card-wrapper">
            <div class="auth-header">
              <div class="guest-avatar player-avatar" id="guest-avatar-box">
                <img id="guest-current-avatar-img" src="" style="display:none; width:100%; height:100%; border-radius:8px;" />
                <span id="guest-current-avatar-fallback" data-icon="user-minus" data-icon-size="36" data-icon-color="#888"></span>
                <div id="guest-change-avatar-btn" class="change-avatar-overlay">
                  <span data-icon="edit" data-icon-size="16"></span>
                </div>
              </div>
              <div class="auth-title" data-t="guestProfile">GUEST PROFILE</div>
              <div class="auth-subtitle">SIGN IN TO SAVE STATISTICS</div>
            </div>

            <div class="guest-name-edit">
              <div class="section-label" data-t="displayName"></div>
              <div class="guest-name-input-wrap">
                <span data-icon="user" data-icon-size="16" data-icon-color="#c3f400"></span>
                <input id="profile-username-input" maxlength="16" data-tp="yourName" />
              </div>
            </div>

            <div class="google-auth-box">
              <div class="google-auth-title">SIGN IN WITH GOOGLE</div>
              <div id="google-signin-btn"></div>
              <div id="auth-error-msg"></div>
            </div>
          </div>

          <!-- Logged In Profile Stats Dashboard -->
          <div id="profile-logged-in-view" class="profile-dashboard-wrapper" style="display:none;">
            <!-- Top Card: User Info & Balance -->
            <div class="profile-user-card">
              <div class="profile-user-left">
                <div class="player-avatar" id="profile-current-avatar-box">
                  <img id="profile-current-avatar-img" src="" style="display:none; width:100%; height:100%; border-radius:8px;" />
                  <span id="profile-current-avatar-fallback" data-icon="user" data-icon-size="24" data-icon-color="#c3f400"></span>
                  <div id="profile-change-avatar-btn" class="change-avatar-overlay">
                    <span data-icon="edit" data-icon-size="16"></span>
                  </div>
                </div>
                <div class="player-name-wrapper">
                  <div id="username-view-mode">
                    <span id="profile-logged-in-title">PLAYER</span>
                    <button id="profile-edit-trigger-btn" title="Change Username">
                      <span data-icon="edit" data-icon-size="14"></span>
                    </button>
                  </div>
                  
                  <div id="username-edit-mode" style="display:none;">
                    <input id="profile-edit-username-input" maxlength="16" placeholder="New username" />
                    <button id="profile-save-username-btn">SAVE</button>
                    <button id="profile-cancel-username-btn">CANCEL</button>
                  </div>
                  
                  <div id="profile-username-msg"></div>
                </div>
              </div>

              <div class="profile-user-right">
                <div class="balance-badge">
                  <span class="badge-label">BALANCE</span>
                  <div class="badge-value-wrap">
                    <span>🪙</span>
                    <span id="profile-balance-value">0</span>
                  </div>
                </div>
                <div class="inventory-badge">
                  <span class="badge-label">INVENTORY</span>
                  <div id="profile-skins-count-badge">0 OWNED</div>
                </div>
              </div>
            </div>

            <!-- Bottom Card: Global Stats Grid -->
            <div class="profile-stats-card">
              <div class="stats-header">
                <span class="stats-header-title">GLOBAL STATISTICS</span>
                <button id="auth-logout-btn">
                  <span data-icon="logout" data-icon-size="12"></span> LOG OUT
                </button>
              </div>

              <div class="stats-dashboard-grid">
                <div class="stats-dashboard-item">
                  <span class="item-icon" data-icon="crosshair" data-icon-size="12" data-icon-color="#888"></span>
                  <div id="global-stat-kills" class="item-value">0</div>
                  <div class="item-label">KILLS</div>
                </div>
                <div class="stats-dashboard-item">
                  <span class="item-icon" data-icon="skull" data-icon-size="12" data-icon-color="#888"></span>
                  <div id="global-stat-deaths" class="item-value">0</div>
                  <div class="item-label">DEATHS</div>
                </div>
                <div class="stats-dashboard-itemhighlight">
                  <span class="item-icon" data-icon="flame" data-icon-size="12" data-icon-color="#c3f400"></span>
                  <div id="global-stat-kd" class="item-value">0.00</div>
                  <div class="item-label">K/D RATIO</div>
                </div>
                <div class="stats-dashboard-item">
                  <span class="item-icon" data-icon="trophy" data-icon-size="12" data-icon-color="#888"></span>
                  <div id="global-stat-wins" class="item-value">0</div>
                  <div class="item-label">WINS</div>
                </div>
                <div class="stats-dashboard-item">
                  <span class="item-icon" data-icon="refresh" data-icon-size="12" data-icon-color="#888"></span>
                  <div id="global-stat-losses" class="item-value">0</div>
                  <div class="item-label">LOSSES</div>
                </div>
                <div class="stats-dashboard-itemhighlight">
                  <span class="item-icon" data-icon="zap" data-icon-size="12" data-icon-color="#c3f400"></span>
                  <div id="global-stat-accuracy" class="item-value">0.0%</div>
                  <div class="item-label">ACCURACY</div>
                </div>
                <div class="stats-dashboard-item">
                  <span class="item-icon" data-icon="target" data-icon-size="12" data-icon-color="#888"></span>
                  <div id="global-stat-headshots" class="item-value">0</div>
                  <div class="item-label">HEADSHOTS</div>
                </div>
                <div class="stats-dashboard-item">
                  <span class="item-icon" data-icon="shield" data-icon-size="12" data-icon-color="#888"></span>
                  <div id="global-stat-fired" class="item-value">0</div>
                  <div class="item-label">SHOTS FIRED</div>
                </div>
                <div class="stats-dashboard-item">
                  <span class="item-icon" data-icon="globe" data-icon-size="12" data-icon-color="#888"></span>
                  <div id="global-stat-playtime" class="item-value">0m</div>
                  <div class="item-label">PLAYTIME</div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Skins Store Tab Host -->
        <div id="lobby-skins-host" class="sub-panel-host" style="display:none;"></div>

        <!-- Rating Tab Host -->
        <div id="lobby-rating-host" class="sub-panel-host" style="display:none;">
          <div class="rating-panel">
            <div class="rating-panel-header">
              <span data-icon="trophy" data-icon-size="22" data-icon-color="#ffd700"></span>
              <span class="rating-title">GLOBAL LEADERBOARD</span>
            </div>
            <div class="rating-panel-subtitle">TOP PLAYERS BY KILLS</div>
            <div class="rating-list" id="rating-list-body">
              <!-- Injected dynamically -->
            </div>
          </div>
        </div>

        <!-- Settings Tab Host -->
        <div id="mobile-settings-host" class="sub-panel-host" style="display:none;"></div>

        <!-- Create Room Tab Host -->
        <div id="lobby-create-host" class="sub-panel-host" style="display:none;">
          <div class="create-room-panel">
            <div class="create-room-header">
              <span data-icon="plus" data-icon-size="22" data-icon-color="#c3f400"></span>
              <span data-t="createNewRoom"></span>
            </div>
            <div class="create-room-subtitle" data-t="configureNewMatch"></div>

            <div class="create-form-section">
              <div class="form-label" data-t="protocolName"></div>
              <div class="form-input-wrap">
                <span data-icon="folder" data-icon-size="14" style="opacity:0.5;"></span>
                <input id="room-name" placeholder="My room" maxlength="20" />
              </div>
            </div>

            <div class="create-form-section">
              <div class="form-label" data-t="map"></div>
              <select id="room-map" style="display:none;">
                <option value="dustfield">DUSTFIELD</option>
              </select>
              <div id="map-picker-grid" class="map-grid"></div>
            </div>

            <div class="create-form-section">
              <div class="form-label" data-t="roundDuration"></div>
              <div id="duration-picker" class="picker-group">
                <button data-duration="5">5 <span data-t="minutes"></span></button>
                <button data-duration="10">10 <span data-t="minutes"></span></button>
                <button data-duration="20">20 <span data-t="minutes"></span></button>
              </div>
            </div>

            <div class="create-form-section">
              <div class="form-label" data-t="gameMode"></div>
              <div id="hpregen-picker" class="picker-group mode-picker">
                <button data-hpregen="1">
                  <div data-t="modeModern"></div>
                  <div class="picker-hint" data-t="modeModernHint"></div>
                </button>
                <button data-hpregen="0">
                  <div data-t="modeClassic"></div>
                  <div class="picker-hint" data-t="modeClassicHint"></div>
                </button>
              </div>
            </div>

            <button id="create-btn" class="create-submit-btn" data-t="create"></button>
          </div>
        </div>
      </main>

        <!-- Mobile-only icon sidebar (Standoff 2 style) -->
      <nav id="mobile-icon-sidebar" style="display:none;">
        <button data-mtab="profile" class="msb mobile-avatar-btn" style="margin-bottom: 12px;">
          <div class="mobile-avatar">
            <span id="mobile-avatar-letter">P</span>
          </div>
        </button>
        <button data-mtab="servers" class="msb active">
          <span data-icon="server" data-icon-size="22"></span>
        </button>
        <button id="mobile-skins-btn" data-mtab="skins" class="msb">
          <span data-icon="zap" data-icon-size="22"></span>
        </button>
        <button id="mobile-rating-btn" data-mtab="rating" class="msb">
          <span data-icon="trophy" data-icon-size="22"></span>
        </button>
        <div style="flex:1;"></div>
        <button data-mtab="settings" class="msb">
          <span data-icon="settings" data-icon-size="22"></span>
        </button>
      </nav>
    </div>

    <!-- ─── SETTINGS SCREEN OVERLAY ─── -->
    <div id="menu-settings" class="menu-screen" style="display:none;">
      <div class="scanlines"></div>
      <header class="settings-header">
        <div id="settings-back-btn" class="settings-back">
          <span data-icon="arrow-left" data-icon-size="20"></span>
          <span class="settings-title" data-t="settings"></span>
        </div>
      </header>
      <div id="settings-content" class="settings-scroll-area">
        <div class="settings-container">
          <!-- Injected dynamically by main.ts -->
        </div>
      </div>
    </div>

    <!-- ─── LOADING SCREEN ─── -->
    <div id="loading">
      <div class="ld-grid"></div>
      <div class="ld-scan"></div>
      <div class="ld-vignette"></div>
      <div class="ld-card">
        <div class="ld-logo">ONESHOT</div>
        <div class="ld-tag">TACTICAL · MULTIPLAYER · FPS</div>
        <div class="ld-spinner"></div>
        <div id="loading-text" data-t="connecting"></div>
      </div>
    </div>

    <!-- ─── RECONNECT OFFER MODAL ─── -->
    <div id="reconnect-modal" style="display:none;">
      <div id="reconnect-card">
        <div class="reconnect-card-top-accent"></div>
        <div class="reconnect-icon-wrapper">
          <div id="reconnect-icon-ring">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#c3f400" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/>
              <path d="M3 3v5h5"/>
            </svg>
          </div>
        </div>
        <div class="reconnect-title" data-t="reconnectTitle"></div>
        <div class="reconnect-room-info">
          <div id="reconnect-room-name"></div>
          <div id="reconnect-map-name"></div>
        </div>
        <div class="reconnect-timer-section">
          <div class="reconnect-timer-labels">
            <span data-t="reconnectSessionExpires"></span>
            <span id="reconnect-timer">30s</span>
          </div>
          <div class="reconnect-bar-bg">
            <div id="reconnect-timer-bar"></div>
          </div>
        </div>
        <div class="reconnect-buttons">
          <button id="reconnect-accept-btn">
            <span data-icon="play" data-icon-size="16"></span>
            <span data-t="reconnectBtn"></span>
          </button>
          <button id="reconnect-leave-btn">
            <span data-icon="logout" data-icon-size="16"></span>
            <span data-t="reconnectLeaveBtn"></span>
          </button>
        </div>
      </div>
    </div>

    <!-- ─── CUSTOM CONFIRM MODAL ─── -->
    <div id="confirm-modal" class="confirm-modal-overlay" style="display:none;">
      <div class="confirm-modal-card">
        <div class="confirm-modal-accent"></div>
        <div class="confirm-modal-icon-wrap">
          <span data-icon="shopping-cart" data-icon-size="28" data-icon-color="#c3f400"></span>
        </div>
        <div class="confirm-modal-title">CONFIRM PURCHASE</div>
        <div class="confirm-modal-body" id="confirm-modal-body">
          Do you want to buy this skin?
        </div>
        <div class="confirm-modal-buttons">
          <button id="confirm-modal-cancel-btn" class="confirm-btn secondary">CANCEL</button>
          <button id="confirm-modal-accept-btn" class="confirm-btn primary">BUY NOW</button>
        </div>
      </div>
    </div>
    
    <div id="avatar-picker-modal" style="display:none;">
      <div id="avatar-picker-card">
        <div class="avatar-picker-header">
          <div class="avatar-picker-title">SELECT AVATAR</div>
          <button id="avatar-picker-close-btn"><span data-icon="x" data-icon-size="16"></span></button>
        </div>
        <div class="avatar-grid" id="avatar-picker-grid">
          <!-- Avatars will be injected here via JS -->
        </div>
      </div>
    </div>
  </div>
  `;

  // Process Lucide Icons and i18n Translations on the generated nodes
  fillIcons();
  fillTranslations();
}
