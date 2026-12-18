// hex-bg.js — Global interactive mouse-reactive neon honeycomb background
(function () {
  if (document.getElementById('bv-hex-bg')) return;

  // Inject minimal print-safe & layering CSS
  if (!document.getElementById('bv-hex-bg-style')) {
    const st = document.createElement('style');
    st.id = 'bv-hex-bg-style';
    st.textContent = `
      #bv-hex-bg {
        position: fixed;
        inset: 0;
        width: 100vw;
        height: 100vh;
        pointer-events: none;
        z-index: 1;
        display: block;
      }
      @media print {
        #bv-hex-bg { display: none !important; }
      }
    `;
    document.head.appendChild(st);
  }

  const initHexBg = () => {
    if (document.getElementById('bv-hex-bg')) return;

    const canvas = document.createElement('canvas');
    canvas.id = 'bv-hex-bg';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.prepend(canvas);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let w = 0;
    let h = 0;
    let dpr = 1;
    let rafId = null;

    const targetMouse = { x: -9999, y: -9999, active: false };
    const smoothMouse = { x: -9999, y: -9999 };
    const prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // Precompute unit hexagon vertices for faster rendering
    const HEX_R = 40;
    const DRAW_R = HEX_R - 2;
    const DX = HEX_R * 1.7320508;
    const DY = HEX_R * 1.5;
    const hexVerts = [];
    for (let i = 0; i < 6; i++) {
      const ang = (Math.PI / 3) * i - Math.PI / 6;
      hexVerts.push([DRAW_R * Math.cos(ang), DRAW_R * Math.sin(ang)]);
    }

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (prefersReduced) drawFrame(0);
    }

    window.addEventListener('resize', resize, { passive: true });

    window.addEventListener('mousemove', (e) => {
      targetMouse.x = e.clientX;
      targetMouse.y = e.clientY;
      if (!targetMouse.active) {
        smoothMouse.x = e.clientX;
        smoothMouse.y = e.clientY;
        targetMouse.active = true;
      }
    }, { passive: true });

    window.addEventListener('mouseleave', () => {
      targetMouse.active = false;
      targetMouse.x = -9999;
      targetMouse.y = -9999;
    }, { passive: true });

    window.addEventListener('touchmove', (e) => {
      if (e.touches && e.touches[0]) {
        targetMouse.x = e.touches[0].clientX;
        targetMouse.y = e.touches[0].clientY;
        if (!targetMouse.active) {
          smoothMouse.x = targetMouse.x;
          smoothMouse.y = targetMouse.y;
          targetMouse.active = true;
        }
      }
    }, { passive: true });

    window.addEventListener('touchend', () => {
      targetMouse.active = false;
      targetMouse.x = -9999;
      targetMouse.y = -9999;
    }, { passive: true });

    function drawFrame(time) {
      ctx.clearRect(0, 0, w, h);

      if (targetMouse.active) {
        smoothMouse.x += (targetMouse.x - smoothMouse.x) * 0.16;
        smoothMouse.y += (targetMouse.y - smoothMouse.y) * 0.16;
      } else if (smoothMouse.x > -5000) {
        smoothMouse.x = -9999;
        smoothMouse.y = -9999;
      }

      const pulse = 0.5 + 0.5 * Math.sin(time * 0.0014);
      const centerX = w * 0.5;
      const centerY = h * 0.42;
      const ambientRadius = Math.max(w, h) * 0.75;
      const hoverRadius = 210;
      const waveT = time * 0.0006;
      const rows = Math.ceil(h / DY) + 2;
      const cols = Math.ceil(w / DX) + 2;

      for (let row = -1; row < rows; row++) {
        const y = row * DY;
        const xOffset = (row & 1) ? DX * 0.5 : 0;

        for (let col = -1; col < cols; col++) {
          const cx = col * DX + xOffset;
          const cy = y;

          const distCenter = Math.hypot(cx - centerX, cy - centerY);
          const distMouse = targetMouse.active ? Math.hypot(cx - smoothMouse.x, cy - smoothMouse.y) : 9999;

          const ambient = Math.max(0, 1 - distCenter / ambientRadius);
          const hover = distMouse < hoverRadius ? Math.max(0, 1 - distMouse / hoverRadius) : 0;
          // Slow diagonal light wave that sweeps the whole screen so the grid feels alive edge-to-edge
          const wave = 0.5 + 0.5 * Math.sin((cx + cy) * 0.004 - waveT * 2.2);
          const alpha = 0.045 + ambient * (0.05 + 0.025 * pulse) + wave * 0.035 + hover * 0.42;

          ctx.beginPath();
          ctx.moveTo(cx + hexVerts[0][0], cy + hexVerts[0][1]);
          for (let i = 1; i < 6; i++) {
            ctx.lineTo(cx + hexVerts[i][0], cy + hexVerts[i][1]);
          }
          ctx.closePath();

          ctx.strokeStyle = `rgba(0, 255, 65, ${alpha.toFixed(3)})`;
          ctx.lineWidth = hover > 0.12 ? 1.5 : 0.9;
          ctx.stroke();

          if (hover > 0.05) {
            ctx.fillStyle = `rgba(0, 255, 65, ${(hover * 0.13).toFixed(3)})`;
            ctx.fill();
          }
        }
      }
    }

    function loop(time) {
      drawFrame(time);
      rafId = requestAnimationFrame(loop);
    }

    resize();

    if (prefersReduced) {
      drawFrame(0);
      return;
    }

    const startLoop = () => {
      if (!rafId) rafId = requestAnimationFrame(loop);
    };
    const stopLoop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stopLoop();
      else startLoop();
    });

    startLoop();
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initHexBg);
  } else {
    initHexBg();
  }
})();
