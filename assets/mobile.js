/* ============================================================================
 * 手机端触摸适配层（仅在触屏设备加载，桌面端直接跳过）
 * ----------------------------------------------------------------------------
 *  1. 长按绽放   按住 180ms → 向应用派发 mousedown/mousemove/mouseup，复用其星光绽放逻辑
 *  2. 事件守卫   拦截触屏浏览器补发的合成 mouse*，避免轻点误触发
 *  3. HUD 打标   给关键节点打 data-ct，供 mobile.css 精确定位
 *  4. 视口适配   转屏 / 地址栏收放后让 three.js 重新测量画布
 *  5. 系统手势   屏蔽长按菜单、文字选中与 iOS 整页捏合
 *  6. 降级提示   点击「手势控制」时提示不支持摄像头手势（手机端不加载手势引擎）
 * ========================================================================== */

const doc = document;
const html = doc.documentElement;
const root = doc.getElementById('root');

const isTouch =
  html.classList.contains('ct-touch') ||
  (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
  (navigator.maxTouchPoints || 0) > 0;

if (!isTouch || !root) {
  window.__CT = { isTouch: false };
} else {
  start();
}

function start() {
  html.classList.add('ct-touch');

  /* ---- 常量 ---------------------------------------------------------- */
  // 长按判定时长：默认 180ms，可用 ?hold=150 临时调整（80~800ms）
  const holdParam = parseInt((location.search.match(/[?&]hold=(\d+)/) || [])[1], 10);
  const HOLD_MS = holdParam >= 80 && holdParam <= 800 ? holdParam : 180;
  const MOVE_TOL = 14; // 长按期间允许的手指抖动（px）
  const POINTER_THROTTLE = 50; // 指针同步最小间隔（ms）

  const state = { blooming: false, timer: 0, x: 0, y: 0, startX: 0, startY: 0, dragging: false };
  let suppressed = 0;
  let blooms = 0;
  let lastTouchAt = 0;
  let lastPointerAt = 0;

  /* ---- 1. 拦截触屏浏览器补发的合成鼠标事件 ----------------------------
   * iPhone/安卓在触摸结束后会补发 mousedown/mouseup/mousemove，会让轻点也闪一下绽放。
   * 只拦可信的 mouse* 事件；本层自己派发的（isTrusted === false）放行。
   * click 不拦，所以按钮点击与文件选择不受影响。 */
  const isSynthesized = (ev) => {
    const sc = ev.sourceCapabilities;
    if (sc && typeof sc.firesTouchEvents === 'boolean') return sc.firesTouchEvents;
    return performance.now() - lastTouchAt < 900; // Safari 无 sourceCapabilities，用时间窗兜底
  };

  const guard = (ev) => {
    if (!ev.isTrusted) return;
    if (isSynthesized(ev)) {
      suppressed++;
      ev.stopImmediatePropagation();
    }
  };

  ['mousedown', 'mouseup', 'mousemove'].forEach((type) => doc.addEventListener(type, guard, true));

  /* ---- 2. 长按 → 星光绽放 -------------------------------------------- */
  const ring = doc.createElement('div');
  ring.className = 'ct-bloom-ring';
  const mountRing = () => doc.body && doc.body.appendChild(ring);
  if (doc.body) mountRing();
  else doc.addEventListener('DOMContentLoaded', mountRing);

  const appRoot = () => doc.querySelector('#root > div');

  const fire = (type, buttons) => {
    const target = appRoot();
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

  // 相框放大依赖 handData.x/y 的射线检测：长按时必须补 mousemove 把坐标同步给应用，
  // buttons=1 让应用内部把 gesture 维持为 PINCH（粒子绽放同时保持）。
  const syncPointer = (force) => {
    const now = performance.now();
    if (!force && now - lastPointerAt < POINTER_THROTTLE) return;
    lastPointerAt = now;
    fire('mousemove', 1);
  };

  const cancelTimer = () => {
    if (!state.timer) return;
    clearTimeout(state.timer);
    state.timer = 0;
  };

  const placeRing = () => {
    ring.style.left = state.x + 'px';
    ring.style.top = state.y + 'px';
  };

  // 按住瞬间就给反馈：圆环立刻出现并在判定时长内收拢，避免 180ms 判定显得"没反应"
  const setCharging = (on) => ring.classList.toggle('is-charging', on);

  const startBloom = () => {
    if (state.blooming) return;
    state.blooming = true;
    blooms++;
    setCharging(false);
    placeRing();
    ring.classList.add('is-on');
    fire('mousedown', 1);
    syncPointer(true);
    try {
      navigator.vibrate && navigator.vibrate(12);
    } catch (e) {
      /* 部分浏览器/系统不支持振动，忽略 */
    }
  };

  const endBloom = () => {
    if (!state.blooming) return;
    state.blooming = false;
    ring.classList.remove('is-on');
    fire('mouseup', 0);
  };

  const onTouchStart = (ev) => {
    lastTouchAt = performance.now();
    if (ev.touches.length !== 1) {
      // 多指触摸 = 双指缩放，不能触发绽放
      cancelTimer();
      endBloom();
      setCharging(false);
      state.dragging = false;
      return;
    }
    const t = ev.touches[0];
    state.startX = state.x = t.clientX;
    state.startY = state.y = t.clientY;
    state.dragging = false;
    cancelTimer();
    placeRing();
    setCharging(true);
    state.timer = setTimeout(() => {
      state.timer = 0;
      if (!state.dragging) startBloom();
    }, HOLD_MS);
  };

  const onTouchMove = (ev) => {
    lastTouchAt = performance.now();
    if (ev.touches.length !== 1) {
      cancelTimer();
      return;
    }
    const t = ev.touches[0];
    if (!state.blooming && !state.dragging) {
      const dx = t.clientX - state.startX;
      const dy = t.clientY - state.startY;
      if (Math.hypot(dx, dy) > MOVE_TOL) {
        // 判定前就滑动了 → 视为拖动旋转，不绽放
        state.dragging = true;
        cancelTimer();
        setCharging(false);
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
    if (ev.touches.length > 0) return;
    cancelTimer();
    endBloom();
    setCharging(false);
    state.dragging = false;
  };

  const bindCanvas = () => {
    const canvas = doc.querySelector('#root canvas');
    if (!canvas) return false;
    if (canvas.dataset.ctBound) return true;
    canvas.dataset.ctBound = '1';
    // 全部 passive：本层不阻止默认行为，旋转/缩放交给 OrbitControls 的 Pointer 事件
    const handlers = {
      touchstart: onTouchStart,
      touchmove: onTouchMove,
      touchend: onTouchEnd,
      touchcancel: onTouchEnd,
    };
    Object.keys(handlers).forEach((type) => canvas.addEventListener(type, handlers[type], { passive: true }));
    return true;
  };

  /* ---- 3. HUD 打标（React 会重挂面板，用 MutationObserver 反复补标） ---- */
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
  // 用 setTimeout 而不是 rAF：重 3D 页面掉帧时 rAF 可能几百毫秒才回一次，打标会迟到
  const scheduleScan = () => {
    if (scanQueued) return;
    scanQueued = true;
    setTimeout(() => {
      scanQueued = false;
      bindCanvas();
      tagNodes();
    }, 0);
  };

  /* ---- 4. 视口变化（转屏 / 地址栏收放）让 three.js 重新测量画布 ------ */
  let resizeTimer = 0;
  const nudgeResize = () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => window.dispatchEvent(new Event('resize')), 180);
  };

  ['orientationchange', 'pageshow'].forEach((type) => window.addEventListener(type, nudgeResize));
  window.visualViewport && window.visualViewport.addEventListener('resize', nudgeResize);

  /* ---- 5. 系统手势：长按菜单、文字选中、iOS 整页捏合 ------------------ */
  doc.addEventListener('contextmenu', (ev) => root.contains(ev.target) && ev.preventDefault(), true);
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((type) =>
    doc.addEventListener(type, (ev) => ev.preventDefault(), { passive: false })
  );

  /* ---- 6. 轻提示 + 摄像头手势降级 ------------------------------------- */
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

  // 手机端不加载 20MB+ 手势引擎（iOS 上 MediaPipe wasm 初始化会卡死），点击时直接提示
  doc.addEventListener(
    'click',
    (ev) => {
      const btn = ev.target && ev.target.closest && ev.target.closest('button[title*="手势控制"]');
      if (!btn) return;
      ev.preventDefault();
      ev.stopPropagation();
      toast('当前设备不支持摄像头手势，请使用触摸操作', 4500);
    },
    true
  );

  /* ---- 启动 ---------------------------------------------------------- */
  new MutationObserver(scheduleScan).observe(root, { childList: true, subtree: true });

  // Canvas 由 R3F 在 Suspense 之后挂载，可能晚于本脚本
  if (!bindCanvas()) {
    const watch = setInterval(() => bindCanvas() && clearInterval(watch), 200);
    setTimeout(() => clearInterval(watch), 20000);
  }

  // 兜底：面板/相册是条件渲染的，MutationObserver 偶尔会和 React 的 commit 错开
  setInterval(scheduleScan, 2000);
  scheduleScan();

  /* ---- 调试接口（只读） ---------------------------------------------- */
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
