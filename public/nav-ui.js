// nav-ui.js — Global Tech-Minimalist Notification Popover & Account Menu across all pages
(function () {
  const STUDIO_TZ = 'America/Argentina/Buenos_Aires';

  const esc = (str) => String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  const formatTimestampArg = (ts) => {
    if (!ts) return '';
    try {
      return new Intl.DateTimeFormat('es-AR', {
        timeZone: STUDIO_TZ,
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
      }).format(new Date(ts));
    } catch {
      return '';
    }
  };

  const injectStyles = () => {
    if (document.getElementById('bv-nav-ui-styles')) return;
    const style = document.createElement('style');
    style.id = 'bv-nav-ui-styles';
    style.textContent = `
      .bv-nav-right {
        display: inline-flex;
        align-items: center;
        gap: 0.55rem;
        position: relative;
        z-index: 210;
        flex-shrink: 0;
      }

      /* Bell Button */
      .bv-bell-wrap, .bv-user-wrap {
        position: relative;
        display: inline-flex;
        align-items: center;
      }
      .bv-bell-btn {
        position: relative;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 38px;
        height: 38px;
        border-radius: 10px;
        background: rgba(255, 255, 255, 0.045);
        border: 1px solid rgba(255, 255, 255, 0.1);
        color: #d1d5db;
        cursor: pointer;
        transition: all 0.2s cubic-bezier(0.23, 1, 0.32, 1);
      }
      .bv-bell-btn:hover, .bv-bell-btn.open {
        border-color: #00ff41;
        color: #00ff41;
        background: rgba(0, 255, 65, 0.1);
        box-shadow: 0 0 14px rgba(0, 255, 65, 0.12);
      }
      .bv-bell-badge {
        position: absolute;
        top: -5px;
        right: -5px;
        min-width: 18px;
        height: 18px;
        padding: 0 5px;
        border-radius: 999px;
        background: #ff3b30;
        color: #fff;
        font-family: 'JetBrains Mono', ui-monospace, monospace;
        font-size: 0.64rem;
        font-weight: 700;
        display: none;
        align-items: center;
        justify-content: center;
        box-shadow: 0 0 10px rgba(255, 59, 48, 0.55);
        pointer-events: none;
      }

      /* User Menu Trigger (Avatar + Compact Menu Icon) */
      .bv-user-btn {
        display: inline-flex;
        align-items: center;
        gap: 0.5rem;
        height: 38px;
        padding: 0 0.7rem 0 0.35rem;
        border-radius: 10px;
        background: rgba(255, 255, 255, 0.045);
        border: 1px solid rgba(255, 255, 255, 0.1);
        color: #f4f6f8;
        cursor: pointer;
        font-family: 'Outfit', sans-serif;
        font-size: 0.85rem;
        font-weight: 600;
        transition: all 0.2s cubic-bezier(0.23, 1, 0.32, 1);
      }
      .bv-user-btn:hover, .bv-user-btn.open {
        border-color: rgba(0, 255, 65, 0.5);
        background: rgba(0, 255, 65, 0.08);
      }
      .bv-user-avatar {
        width: 26px;
        height: 26px;
        border-radius: 7px;
        background: rgba(0, 255, 65, 0.14);
        border: 1px solid rgba(0, 255, 65, 0.4);
        color: #00ff41;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 0.78rem;
        font-weight: 700;
        text-transform: uppercase;
      }
      .bv-user-name {
        max-width: 110px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .bv-user-lines {
        display: inline-flex;
        flex-direction: column;
        gap: 3px;
        margin-left: 2px;
      }
      .bv-user-lines span {
        width: 13px;
        height: 1.6px;
        border-radius: 2px;
        background: #9ca3af;
        transition: all 0.2s ease;
      }
      .bv-user-btn:hover .bv-user-lines span,
      .bv-user-btn.open .bv-user-lines span {
        background: #00ff41;
      }

      /* Floating Popover Shared Base */
      .bv-popover {
        position: absolute;
        top: calc(100% + 10px);
        right: 0;
        background: rgba(12, 15, 19, 0.96);
        backdrop-filter: blur(22px);
        -webkit-backdrop-filter: blur(22px);
        border: 1px solid rgba(255, 255, 255, 0.1);
        border-radius: 14px;
        box-shadow: 0 24px 60px rgba(0, 0, 0, 0.75), 0 0 0 1px rgba(0, 255, 65, 0.06);
        opacity: 0;
        visibility: hidden;
        transform: translateY(-8px) scale(0.97);
        transform-origin: top right;
        transition: opacity 0.2s ease, transform 0.22s cubic-bezier(0.23, 1, 0.32, 1), visibility 0.2s;
        z-index: 9999;
        overflow: hidden;
      }
      .bv-popover.open {
        opacity: 1;
        visibility: visible;
        transform: translateY(0) scale(1);
      }

      /* Notification Popover Window */
      .bv-notif-popover {
        width: 370px;
        max-width: calc(100vw - 24px);
      }
      .bv-pop-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding: 0.85rem 1rem;
        border-bottom: 1px solid rgba(255, 255, 255, 0.07);
      }
      .bv-pop-title {
        font-size: 0.9rem;
        font-weight: 700;
        color: #fff;
        display: inline-flex;
        align-items: center;
        gap: 0.45rem;
      }
      .bv-pop-count {
        font-family: 'JetBrains Mono', monospace;
        font-size: 0.68rem;
        padding: 0.1rem 0.45rem;
        border-radius: 999px;
        background: rgba(0, 255, 65, 0.12);
        color: #00ff41;
        border: 1px solid rgba(0, 255, 65, 0.28);
      }
      .bv-pop-link-btn {
        background: none;
        border: none;
        color: #8b949e;
        font-size: 0.74rem;
        font-weight: 600;
        cursor: pointer;
        font-family: inherit;
        padding: 0.2rem 0.4rem;
        border-radius: 6px;
        transition: all 0.18s ease;
      }
      .bv-pop-link-btn:hover {
        color: #00ff41;
        background: rgba(0, 255, 65, 0.08);
      }
      .bv-notif-body {
        max-height: 340px;
        overflow-y: auto;
        padding: 0.5rem;
        display: flex;
        flex-direction: column;
        gap: 0.4rem;
      }
      .bv-notif-item {
        background: rgba(0, 255, 65, 0.04);
        border: 1px solid rgba(0, 255, 65, 0.2);
        border-left: 3px solid #00ff41;
        border-radius: 9px;
        padding: 0.65rem 0.75rem;
        transition: all 0.18s ease;
      }
      .bv-notif-item.is-read {
        background: rgba(255, 255, 255, 0.02);
        border-color: rgba(255, 255, 255, 0.06);
        border-left-color: #4b5563;
        opacity: 0.56;
        filter: grayscale(0.7);
      }
      .bv-notif-item-top {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 0.5rem;
      }
      .bv-notif-item-title {
        font-size: 0.82rem;
        font-weight: 700;
        color: #fff;
        line-height: 1.3;
        display: flex;
        align-items: center;
        gap: 0.35rem;
      }
      .bv-notif-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: #00ff41;
        box-shadow: 0 0 8px #00ff41;
        flex-shrink: 0;
      }
      .bv-notif-item.is-read .bv-notif-dot {
        background: #6b7280;
        box-shadow: none;
      }
      .bv-notif-item-msg {
        font-size: 0.77rem;
        color: #c9d1d9;
        margin: 0.22rem 0 0.4rem 0;
        line-height: 1.38;
      }
      .bv-notif-item-foot {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 0.5rem;
      }
      .bv-notif-time {
        font-family: 'JetBrains Mono', monospace;
        font-size: 0.67rem;
        color: #8b949e;
      }
      .bv-notif-mini-actions {
        display: inline-flex;
        gap: 0.25rem;
      }
      .bv-mini-btn {
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.09);
        color: #d1d5db;
        font-size: 0.68rem;
        font-weight: 600;
        padding: 0.16rem 0.45rem;
        border-radius: 5px;
        cursor: pointer;
        font-family: inherit;
        transition: all 0.15s ease;
        text-decoration: none;
      }
      .bv-mini-btn:hover { background: rgba(255, 255, 255, 0.12); color: #fff; }
      .bv-mini-btn.primary { border-color: rgba(0, 255, 65, 0.3); color: #00ff41; background: rgba(0, 255, 65, 0.1); }
      .bv-mini-btn.primary:hover { background: #00ff41; color: #000; }
      .bv-mini-btn.danger { border-color: rgba(239, 68, 68, 0.28); color: #f87171; background: rgba(239, 68, 68, 0.08); }
      .bv-mini-btn.danger:hover { background: #ef4444; color: #fff; }

      .bv-pop-footer {
        padding: 0.65rem 0.85rem;
        border-top: 1px solid rgba(255, 255, 255, 0.07);
        background: rgba(255, 255, 255, 0.02);
      }
      .bv-show-all-btn {
        width: 100%;
        padding: 0.55rem 0.9rem;
        border-radius: 9px;
        border: 1px solid rgba(0, 255, 65, 0.35);
        background: rgba(0, 255, 65, 0.1);
        color: #00ff41;
        font-family: 'Outfit', sans-serif;
        font-size: 0.82rem;
        font-weight: 700;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 0.45rem;
        transition: all 0.2s ease;
      }
      .bv-show-all-btn:hover {
        background: #00ff41;
        color: #000;
      }

      /* User Account Dropdown */
      .bv-user-popover {
        width: 255px;
        max-width: calc(100vw - 24px);
      }
      .bv-user-pop-header {
        padding: 0.9rem 1rem;
        border-bottom: 1px solid rgba(255, 255, 255, 0.07);
      }
      .bv-user-pop-name {
        font-size: 0.9rem;
        font-weight: 700;
        color: #fff;
        margin: 0;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .bv-user-pop-email {
        font-size: 0.74rem;
        color: #8b949e;
        margin: 0.12rem 0 0.45rem 0;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .bv-user-pop-role {
        display: inline-block;
        font-family: 'JetBrains Mono', monospace;
        font-size: 0.64rem;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.06em;
        padding: 0.14rem 0.48rem;
        border-radius: 5px;
        background: rgba(0, 255, 65, 0.12);
        color: #00ff41;
        border: 1px solid rgba(0, 255, 65, 0.26);
      }
      .bv-menu-list {
        padding: 0.4rem;
        display: flex;
        flex-direction: column;
        gap: 0.15rem;
      }
      .bv-menu-item {
        width: 100%;
        padding: 0.56rem 0.75rem;
        border-radius: 8px;
        border: none;
        background: transparent;
        color: #d1d5db;
        font-family: 'Outfit', sans-serif;
        font-size: 0.84rem;
        font-weight: 500;
        text-decoration: none;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.6rem;
        text-align: left;
        transition: all 0.15s ease;
      }
      .bv-menu-item-left {
        display: inline-flex;
        align-items: center;
        gap: 0.6rem;
      }
      .bv-menu-item:hover {
        background: rgba(255, 255, 255, 0.06);
        color: #fff;
      }
      .bv-menu-item.danger {
        color: #f87171;
      }
      .bv-menu-item.danger:hover {
        background: rgba(239, 68, 68, 0.12);
        color: #ff6b6b;
      }
      .bv-menu-divider {
        height: 1px;
        background: rgba(255, 255, 255, 0.07);
        margin: 0.3rem 0.4rem;
      }

      .bv-empty-pop {
        text-align: center;
        padding: 1.75rem 1rem;
        color: #8b949e;
        font-size: 0.82rem;
      }

      @media (max-width: 768px) {
        .bv-nav-right { margin-left: auto; margin-right: 0.55rem; }
        .bv-user-name { display: none; }
        .bv-user-btn { padding: 0 0.5rem 0 0.35rem; }
        .bv-notif-popover {
          position: fixed;
          top: 76px;
          right: 12px;
          left: 12px;
          width: auto;
          max-width: none;
        }
        .bv-user-popover {
          position: fixed;
          top: 76px;
          right: 12px;
        }
      }
    `;
    document.head.appendChild(style);
  };

  const initNavUI = () => {
    if (document.documentElement.classList.contains('is-presentacion') || window.__BV_PRESENTACION__) return;
    injectStyles();

    const token = localStorage.getItem('birraverde_token');
    const nav = document.querySelector('nav');
    if (!nav) return;

    const navContainer = nav.querySelector('.container, .container-wide') || nav;
    const navLinks = nav.querySelector('#navLinks') || nav.querySelector('.nav-links');
    const hamburger = nav.querySelector('#hamburger');

    // If NOT logged in, ensure clean login button and stop
    if (!token) {
      const authLink = document.getElementById('navAuthLink');
      if (authLink) {
        authLink.innerText = 'Iniciar Sesión';
        authLink.href = '/login';
      }
      return;
    }

    // Logged in: remove legacy inline auth/logout/bell buttons from navLinks so there's zero clutter or confusion
    const legacyAuth = nav.querySelector('#navAuthLink');
    if (legacyAuth) legacyAuth.closest('li')?.remove();

    const legacyLogout = nav.querySelector('#logoutBtn');
    if (legacyLogout) legacyLogout.closest('li')?.remove();

    const legacyBell = nav.querySelector('#navBellBtn');
    if (legacyBell) legacyBell.closest('li')?.remove();

    const legacyNotifLi = nav.querySelector('#navNotifLi');
    if (legacyNotifLi) legacyNotifLi.remove();

    // Remove redundant "Dashboard" plain link inside navLinks when we have the sleek user menu
    if (navLinks) {
      Array.from(navLinks.querySelectorAll('a')).forEach(a => {
        if (a.getAttribute('href') === '/perfil/' && a.textContent.trim().toLowerCase() === 'dashboard') {
          a.closest('li')?.remove();
        }
      });
    }

    // Avoid duplicate mount
    if (document.getElementById('bvNavRightControls')) return;

    let currentUser = {};
    try { currentUser = JSON.parse(localStorage.getItem('birraverde_user') || '{}'); } catch {}
    let cachedNotifs = [];
    let unreadCount = 0;

    const controls = document.createElement('div');
    controls.id = 'bvNavRightControls';
    controls.className = 'bv-nav-right';
    controls.innerHTML = `
      <div class="bv-bell-wrap">
        <button type="button" id="bvBellBtn" class="bv-bell-btn" title="Notificaciones" aria-label="Notificaciones" aria-expanded="false">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path><path d="M13.73 21a2 2 0 0 1-3.46 0"></path></svg>
          <span id="bvBellBadge" class="bv-bell-badge">0</span>
        </button>
        <div id="bvNotifPopover" class="bv-popover bv-notif-popover" role="dialog" aria-label="Notificaciones">
          <div class="bv-pop-header">
            <span class="bv-pop-title">Notificaciones <span id="bvPopUnreadCount" class="bv-pop-count" style="display:none;">0</span></span>
            <button type="button" id="bvPopMarkAllRead" class="bv-pop-link-btn" style="display:none;">Dejar en gris</button>
          </div>
          <div id="bvNotifPopBody" class="bv-notif-body">
            <div class="bv-empty-pop">Cargando notificaciones...</div>
          </div>
          <div class="bv-pop-footer">
            <button type="button" id="bvShowAllNotifsBtn" class="bv-show-all-btn">
              Mostrar todas las notificaciones
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>
            </button>
          </div>
        </div>
      </div>

      <div class="bv-user-wrap">
        <button type="button" id="bvUserMenuBtn" class="bv-user-btn" title="Menú de Cuenta" aria-label="Menú de Cuenta" aria-expanded="false">
          <span id="bvUserAvatar" class="bv-user-avatar">${esc((currentUser.name || 'U').charAt(0))}</span>
          <span id="bvUserShortName" class="bv-user-name">${esc((currentUser.name || 'Cuenta').split(' ')[0])}</span>
          <span class="bv-user-lines" aria-hidden="true"><span></span><span></span><span></span></span>
        </button>
        <div id="bvUserPopover" class="bv-popover bv-user-popover" role="menu">
          <div class="bv-user-pop-header">
            <p id="bvUserFullName" class="bv-user-pop-name">${esc(currentUser.name || 'Usuario')}</p>
            <p id="bvUserFullEmail" class="bv-user-pop-email">${esc(currentUser.email || '')}</p>
            <span id="bvUserRoleChip" class="bv-user-pop-role">...</span>
          </div>
          <div id="bvUserMenuItems" class="bv-menu-list"></div>
        </div>
      </div>
    `;

    // Place controls right before the mobile hamburger (or at the end of nav container)
    if (hamburger && hamburger.parentElement === navContainer) {
      navContainer.insertBefore(controls, hamburger);
    } else {
      navContainer.appendChild(controls);
    }

    const bellBtn = document.getElementById('bvBellBtn');
    const bellBadge = document.getElementById('bvBellBadge');
    const notifPop = document.getElementById('bvNotifPopover');
    const notifPopBody = document.getElementById('bvNotifPopBody');
    const popUnreadCount = document.getElementById('bvPopUnreadCount');
    const popMarkAllRead = document.getElementById('bvPopMarkAllRead');
    const showAllBtn = document.getElementById('bvShowAllNotifsBtn');

    const userBtn = document.getElementById('bvUserMenuBtn');
    const userPop = document.getElementById('bvUserPopover');
    const userMenuItems = document.getElementById('bvUserMenuItems');

    const isOnDashboard = window.location.pathname.startsWith('/perfil');

    const closeAllPopovers = () => {
      notifPop.classList.remove('open');
      bellBtn.classList.remove('open');
      bellBtn.setAttribute('aria-expanded', 'false');
      userPop.classList.remove('open');
      userBtn.classList.remove('open');
      userBtn.setAttribute('aria-expanded', 'false');
    };

    const navigateToDashboardTab = (tabName) => {
      closeAllPopovers();
      if (isOnDashboard && typeof window.bvSwitchTab === 'function') {
        const map = {
          'notifications': 'tab-notifications',
          'room-requests': 'tab-room-requests',
          'accounting': 'tab-accounting',
          'account': 'tab-account',
          'dashboard': (currentUser.role === 'admin' || currentUser.role === 'worker' || currentUser.role === 'contabilidad') ? 'tab-all-bookings' : 'tab-bookings'
        };
        window.bvSwitchTab(map[tabName] || tabName);
      } else {
        window.location.href = tabName && tabName !== 'dashboard' ? `/perfil/?tab=${encodeURIComponent(tabName)}` : '/perfil/';
      }
    };

    const renderUserMenu = () => {
      const roleMap = { admin: 'Administrador', worker: 'Trabajador', contabilidad: 'Contabilidad', client: 'Cliente' };
      const roleLabel = roleMap[currentUser.role] || 'Cliente';

      document.getElementById('bvUserAvatar').textContent = (currentUser.name || 'U').charAt(0);
      document.getElementById('bvUserShortName').textContent = (currentUser.name || 'Cuenta').split(' ')[0];
      document.getElementById('bvUserFullName').textContent = currentUser.name || 'Usuario';
      document.getElementById('bvUserFullEmail').textContent = currentUser.email || '';
      document.getElementById('bvUserRoleChip').textContent = roleLabel;

      const isAdmin = currentUser.role === 'admin';
      const isAcc = isAdmin || currentUser.role === 'contabilidad';

      userMenuItems.innerHTML = `
        <button type="button" class="bv-menu-item" data-nav="dashboard">
          <span class="bv-menu-item-left">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>
            Dashboard
          </span>
        </button>
        <a href="/sala/" class="bv-menu-item">
          <span class="bv-menu-item-left">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
            Reservar Sala
          </span>
        </a>
        <button type="button" class="bv-menu-item" data-nav="notifications">
          <span class="bv-menu-item-left">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
            Notificaciones
          </span>
          ${unreadCount > 0 ? `<span class="bv-pop-count">${unreadCount > 99 ? '99+' : unreadCount}</span>` : ''}
        </button>
        ${isAdmin ? `
        <button type="button" class="bv-menu-item" data-nav="room-requests">
          <span class="bv-menu-item-left">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/></svg>
            Solicitudes de Sala
          </span>
        </button>` : ''}
        ${isAcc ? `
        <button type="button" class="bv-menu-item" data-nav="accounting">
          <span class="bv-menu-item-left">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>
            Contabilidad y Facturas
          </span>
        </button>` : ''}
        <button type="button" class="bv-menu-item" data-nav="account">
          <span class="bv-menu-item-left">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
            Mi Cuenta
          </span>
        </button>
        <div class="bv-menu-divider"></div>
        <button type="button" class="bv-menu-item danger" id="bvMenuLogoutBtn">
          <span class="bv-menu-item-left">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
            Cerrar Sesión
          </span>
        </button>
      `;

      userMenuItems.querySelectorAll('[data-nav]').forEach(btn => {
        btn.onclick = () => navigateToDashboardTab(btn.getAttribute('data-nav'));
      });

      const logoutBtn = document.getElementById('bvMenuLogoutBtn');
      if (logoutBtn) {
        logoutBtn.onclick = () => {
          localStorage.removeItem('birraverde_token');
          localStorage.removeItem('birraverde_user');
          window.location.href = '/';
        };
      }
    };

    const renderNotifPopover = () => {
      const badgeTxt = unreadCount > 99 ? '99+' : String(unreadCount);
      bellBadge.textContent = badgeTxt;
      bellBadge.style.display = unreadCount > 0 ? 'inline-flex' : 'none';
      popUnreadCount.textContent = badgeTxt;
      popUnreadCount.style.display = unreadCount > 0 ? 'inline-flex' : 'none';
      popMarkAllRead.style.display = unreadCount > 0 ? 'inline-block' : 'none';

      renderUserMenu();

      if (cachedNotifs.length === 0) {
        notifPopBody.innerHTML = `<div class="bv-empty-pop">No tienes notificaciones por ahora.</div>`;
        return;
      }

      const preview = cachedNotifs.slice(0, 7);
      notifPopBody.innerHTML = preview.map(n => `
        <div class="bv-notif-item ${n.read ? 'is-read' : ''}">
          <div class="bv-notif-item-top">
            <div class="bv-notif-item-title">
              <span class="bv-notif-dot"></span>
              <span>${esc(n.title)}</span>
            </div>
          </div>
          <div class="bv-notif-item-msg">${esc(n.message)}</div>
          <div class="bv-notif-item-foot">
            <span class="bv-notif-time">${formatTimestampArg(n.createdAt)}</span>
            <div class="bv-notif-mini-actions">
              ${n.link ? `<button type="button" class="bv-mini-btn primary bv-pop-jump" data-link="${esc(n.link)}">Abrir</button>` : ''}
              <button type="button" class="bv-mini-btn bv-pop-toggle" data-id="${n.id}" data-read="${n.read ? '1' : '0'}">${n.read ? 'Restaurar' : 'Gris'}</button>
              <button type="button" class="bv-mini-btn danger bv-pop-del" data-id="${n.id}" title="Borrar">✕</button>
            </div>
          </div>
        </div>
      `).join('');

      notifPopBody.querySelectorAll('.bv-pop-jump').forEach(btn => {
        btn.onclick = () => {
          const link = btn.getAttribute('data-link');
          if (link.startsWith('tab-')) {
            const tabKey = link.replace(/^tab-/, '');
            navigateToDashboardTab(tabKey);
          } else {
            closeAllPopovers();
            window.location.href = link;
          }
        };
      });

      notifPopBody.querySelectorAll('.bv-pop-toggle').forEach(btn => {
        btn.onclick = async () => {
          const id = btn.getAttribute('data-id');
          const currentlyRead = btn.getAttribute('data-read') === '1';
          const currentToken = localStorage.getItem('birraverde_token');
          if (!currentToken) return;
          try {
            const r = await fetch(`/api/notifications/${id}/read`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${currentToken}` },
              body: JSON.stringify({ read: !currentlyRead })
            });
            if (r.ok) {
              await fetchNotifications();
              if (typeof window.bvRefreshDashboardNotifications === 'function') window.bvRefreshDashboardNotifications();
            }
          } catch {}
        };
      });

      notifPopBody.querySelectorAll('.bv-pop-del').forEach(btn => {
        btn.onclick = async () => {
          const id = btn.getAttribute('data-id');
          const currentToken = localStorage.getItem('birraverde_token');
          if (!currentToken) return;
          try {
            const r = await fetch(`/api/notifications/${id}`, {
              method: 'DELETE',
              headers: { 'Authorization': `Bearer ${currentToken}` }
            });
            if (r.ok) {
              await fetchNotifications();
              if (typeof window.bvRefreshDashboardNotifications === 'function') window.bvRefreshDashboardNotifications();
            }
          } catch {}
        };
      });
    };

    const fetchNotifications = async () => {
      const currentToken = localStorage.getItem('birraverde_token');
      if (!currentToken) return;
      try {
        const res = await fetch('/api/notifications', {
          headers: { 'Authorization': `Bearer ${currentToken}` }
        });
        if (res.ok) {
          const data = await res.json();
          cachedNotifs = data.notifications || [];
          unreadCount = data.unreadCount || 0;
          renderNotifPopover();
        }
      } catch {}
    };

    const syncMe = async () => {
      const currentToken = localStorage.getItem('birraverde_token');
      if (!currentToken) return;
      try {
        const res = await fetch('/api/auth/me', {
          headers: { 'Authorization': `Bearer ${currentToken}` }
        });
        if (res.ok) {
          const data = await res.json();
          currentUser = data.user || currentUser;
          if (data.token) localStorage.setItem('birraverde_token', data.token);
          localStorage.setItem('birraverde_user', JSON.stringify(currentUser));
          renderUserMenu();
        }
      } catch {}
    };

    bellBtn.onclick = (e) => {
      e.stopPropagation();
      const willOpen = !notifPop.classList.contains('open');
      closeAllPopovers();
      if (willOpen) {
        notifPop.classList.add('open');
        bellBtn.classList.add('open');
        bellBtn.setAttribute('aria-expanded', 'true');
        fetchNotifications();
      }
    };

    userBtn.onclick = (e) => {
      e.stopPropagation();
      const willOpen = !userPop.classList.contains('open');
      closeAllPopovers();
      if (willOpen) {
        userPop.classList.add('open');
        userBtn.classList.add('open');
        userBtn.setAttribute('aria-expanded', 'true');
      }
    };

    popMarkAllRead.onclick = async () => {
      const currentToken = localStorage.getItem('birraverde_token');
      if (!currentToken) return;
      try {
        const r = await fetch('/api/notifications/read-all', {
          method: 'PATCH',
          headers: { 'Authorization': `Bearer ${currentToken}` }
        });
        if (r.ok) {
          await fetchNotifications();
          if (typeof window.bvRefreshDashboardNotifications === 'function') window.bvRefreshDashboardNotifications();
        }
      } catch {}
    };

    showAllBtn.onclick = () => navigateToDashboardTab('notifications');

    document.addEventListener('click', (e) => {
      if (!controls.contains(e.target)) closeAllPopovers();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeAllPopovers();
    });

    // Public sync hook for Dashboard page
    window.bvNavUI = {
      refreshNotifications: fetchNotifications,
      setNotifications: (list, unread) => {
        cachedNotifs = list || [];
        unreadCount = unread || 0;
        renderNotifPopover();
      },
      syncUser: (userObj) => {
        if (userObj) { currentUser = userObj; renderUserMenu(); }
      }
    };

    renderUserMenu();
    fetchNotifications();
    if (!isOnDashboard) syncMe();

    setInterval(() => {
      if (localStorage.getItem('birraverde_token')) fetchNotifications();
    }, 60 * 1000);
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initNavUI);
  } else {
    initNavUI();
  }
})();
