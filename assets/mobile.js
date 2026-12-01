/* 手机端触摸适配层（仅触屏设备；桌面端直接跳过）
 * 长按绽放 / 合成鼠标事件拦截 / HUD 打标 / 视口重算 / 手势降级提示 */
const doc = document;
const html = doc.documentElement;
const root = doc.getElementById('root');

const isTouch =
  html.classList.contains('ct-touch') ||
  (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
  (navigator.maxTouchPoints || 0) > 0;

if (!isTouch || !root) window.__CT = { isTouch: false };
else start();

function start() {
  html.classList.add('ct-touch');

  const holdParam = parseInt((location.search.match(/[?&]hold=(\d+)/) || [])[1], 10);
  const HOLD_MS = holdParam >= 80 && holdParam <= 800 ? holdParam : 180; // 长按判定（?hold= 可调）
  const MOVE_TOL = 14; // 判定前允许的手指抖动（px）
  const POINTER_THROTTLE = 50; // 指针同步最小间隔（ms）

  const state = { blooming: false, timer: 0, x: 0, y: 0, startX: 0, startY: 0, dragging: false };
  let blooms = 0;
  let suppressed = 0;
  let lastTouchAt = 0;
  let lastPointerAt = 0;

  /* 拦截触屏浏览器补发的合成 mouse*：否则轻点也会闪一下绽放。
     只拦可信事件，本层自己派发的（isTrusted=false）放行；click 不拦，按钮照常可用。 */
  const isSynthesized = (ev) => {
    const sc = ev.sourceCapabilities;
    if (sc && typeof sc.firesTouchEvents === 'boolean') return sc.firesTouchEvents;
    return performance.now() - lastTouchAt < 900; // Safari 无 sourceCapabilities，用时间窗兜底
  };

  const guard = (ev) => {
    if (!ev.isTrusted || !isSynthesized(ev)) return;
    suppressed++;
    ev.stopImmediatePropagation();
  };

  ['mousedown', 'mouseup', 'mousemove'].forEach((type) => doc.addEventListener(type, guard, true));

  /* ---- 长按绽放 ---- */
  const ring = doc.createElement('div');
  ring.className = 'ct-bloom-ring';
  const mountRing = () => doc.body && doc.body.appendChild(ring);
  if (doc.body) mountRing();
  else doc.addEventListener('DOMContentLoaded', mountRing);

  const fire = (type, buttons) => {
    const target = doc.querySelector('#root > div');
    if (!target) return;
    target.dispatchEvent(
      new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        view: window,
        button: 0,
        buttons,
        clientX: state.x,
        clientY: state.y,
      })
    );
  };

  // 相框放大依赖 handData.x/y 的射线检测：长按时补 mousemove 同步坐标，
  // buttons=1 让应用内部维持 gesture=PINCH（粒子绽放同时保持）
  const syncPointer = (force) => {
    const now = performance.now();
    if (!force && now - lastPointerAt < POINTER_THROTTLE) return;
    lastPointerAt = now;
    fire('mousemove', 1);
  };

  const placeRing = () => {
    ring.style.left = state.x + 'px';
    ring.style.top = state.y + 'px';
  };

  const cancelTimer = () => {
    if (!state.timer) return;
    clearTimeout(state.timer);
    state.timer = 0;
  };

  const startBloom = () => {
    if (state.blooming) return;
    state.blooming = true;
    blooms++;
    ring.classList.remove('is-charging');
    placeRing();
    ring.classList.add('is-on');
    fire('mousedown', 1);
    syncPointer(true);
    try {
      navigator.vibrate && navigator.vibrate(12);
    } catch (e) {
      /* 部分设备不支持振动 */
    }
  };

  const endBloom = () => {
    if (!state.blooming) return;
    state.blooming = false;
    ring.classList.remove('is-on');
    fire('mouseup', 0);
  };

  const endTouch = () => {
    cancelTimer();
    endBloom();
    ring.classList.remove('is-charging');
    state.dragging = false;
  };

  const onTouchStart = (ev) => {
    lastTouchAt = performance.now();
    if (ev.touches.length !== 1) return endTouch(); // 多指 = 双指缩放，不绽放
    const t = ev.touches[0];
    state.startX = state.x = t.clientX;
    state.startY = state.y = t.clientY;
    state.dragging = false;
    cancelTimer();
    placeRing();
    ring.classList.add('is-charging'); // 按住即给反馈，180ms 判定才不显得“没反应”
    state.timer = setTimeout(() => {
      state.timer = 0;
      if (!state.dragging) startBloom();
    }, HOLD_MS);
  };

  const onTouchMove = (ev) => {
    lastTouchAt = performance.now();
    if (ev.touches.length !== 1) return cancelTimer();
    const t = ev.touches[0];
    if (!state.blooming && !state.dragging) {
      const moved = Math.hypot(t.clientX - state.startX, t.clientY - state.startY);
      if (moved > MOVE_TOL) {
        state.dragging = true; // 判定前滑动 → 视为拖动旋转
        cancelTimer();
        ring.classList.remove('is-charging');
      }
    }
    if (state.blooming) {
      state.x = t.clientX;
      state.y = t.clientY;
      placeRing();
      syncPointer(false);
    }
  };

  const onTouchEnd = (ev) => {
    lastTouchAt = performance.now();
    if (ev.touches.length === 0) endTouch();
  };

  const bindCanvas = () => {
    const canvas = doc.querySelector('#root canvas');
    if (!canvas) return false;
    if (canvas.dataset.ctBound) return true;
    canvas.dataset.ctBound = '1';
    // 全部 passive：本层不阻止默认行为，旋转/缩放交给 OrbitControls
    const handlers = {
      touchstart: onTouchStart,
      touchmove: onTouchMove,
      touchend: onTouchEnd,
      touchcancel: onTouchEnd,
    };
    Object.keys(handlers).forEach((type) => canvas.addEventListener(type, handlers[type], { passive: true }));
    return true;
  };

  /* ---- HUD 打标（React 会重挂面板，用 MutationObserver 反复补标） ---- */
  const TAG_RULES = [
    [['inset-0', 'z-10', 'pointer-events-none'], 'hud'],
    [['w-80', 'top-28'], 'panel'],
    [['w-72', 'top-10'], 'album'],
    [['items-end', 'justify-center', 'pointer-events-none'], 'hintwrap'],
    [['rounded-full', 'px-5', 'py-2'], 'hint'],
  ];

  const tagNodes = () => {
    root.querySelectorAll('div').forEach((el) => {
      if (el.dataset.ct) return;
      const rule = TAG_RULES.find(([classes]) => classes.every((c) => el.classList.contains(c)));
      if (rule) el.dataset.ct = rule[1];
    });
  };

  let scanQueued = false;
  // 用 setTimeout 而非 rAF：重 3D 页面掉帧时 rAF 可能几百毫秒才回一次，打标会迟到
  const scheduleScan = () => {
    if (scanQueued) return;
    scanQueued = true;
    setTimeout(() => {
      scanQueued = false;
      bindCanvas();
      tagNodes();
    }, 0);
  };

  /* ---- 转屏 / 地址栏收放后让 three.js 重新测量画布 ---- */
  let resizeTimer = 0;
  const nudgeResize = () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => window.dispatchEvent(new Event('resize')), 180);
  };
  ['orientationchange', 'pageshow'].forEach((type) => window.addEventListener(type, nudgeResize));
  window.visualViewport && window.visualViewport.addEventListener('resize', nudgeResize);

  /* ---- 系统手势 ---- */
  doc.addEventListener('contextmenu', (ev) => root.contains(ev.target) && ev.preventDefault(), true);
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((type) =>
    doc.addEventListener(type, (ev) => ev.preventDefault(), { passive: false })
  );

  /* ---- 轻提示 + 摄像头手势降级（手机端不加载 20MB+ 手势引擎） ---- */
  let toastEl = null;
  let toastTimer = 0;

  const toast = (message, ms) => {
    if (!doc.body) return;
    if (!toastEl) {
      toastEl = doc.createElement('div');
      toastEl.className = 'ct-toast';
      doc.body.appendChild(toastEl);
    }
    toastEl.textContent = message;
    toastEl.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('is-on'), ms || 4200);
  };

  doc.addEventListener(
    'click',
    (ev) => {
      const btn = ev.target.closest && ev.target.closest('button[title*="手势控制"]');
      if (!btn) return;
      ev.preventDefault();
      ev.stopPropagation();
      toast('当前设备不支持摄像头手势，请使用触摸操作', 4500);
    },
    true
  );

  /* ---- 启动 ---- */
  new MutationObserver(scheduleScan).observe(root, { childList: true, subtree: true });

  // 手机端进入即播放音乐：iOS/Android 只允许在用户手势里启动音频，
  // 应用自带的「自动播放被拦截」降级会把音量静音，这里在首次点击/触摸时补一次播放。
  const unlockAudio = () => {
    const audio = window.__christmasAudio;
    if (audio) {
      audio.muted = false;
      if (audio.paused) audio.play().catch(() => {});
    }
    doc.removeEventListener('touchend', unlockAudio, true);
    doc.removeEventListener('click', unlockAudio, true);
  };
  doc.addEventListener('touchend', unlockAudio, true);
  doc.addEventListener('click', unlockAudio, true);

  // Canvas 由 R3F 在 Suspense 之后挂载，可能晚于本脚本
  if (!bindCanvas()) {
    const watch = setInterval(() => bindCanvas() && clearInterval(watch), 200);
    setTimeout(() => clearInterval(watch), 20000);
  }
  setInterval(scheduleScan, 2000); // 兜底：面板/相册是条件渲染，偶发漏标
  scheduleScan();

  /* ---- 只读调试接口 ---- */
  window.__CT = {
    isTouch: true,
    get blooming() {
      return state.blooming;
    },
    get blooms() {
      return blooms;
    },
    get suppressed() {
      return suppressed;
    },
    get dpr() {
      const store = window.__CT_R3F;
      const st = store && typeof store.getState === 'function' ? store.getState() : null;
      return st && st.gl ? st.gl.getPixelRatio() : null;
    },
    get fpsCap() {
      return window.__CT_FPS_CAP || 0;
    },
  };
}
