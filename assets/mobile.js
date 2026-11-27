/* ============================================================================
 * 手机端交互适配层
 * ----------------------------------------------------------------------------
 * 分工（与桌面端严格对应）：
 *   桌面 滚轮缩放            → 手机 双指捏合缩放      （沿用 OrbitControls，本层不接管）
 *   桌面 按住鼠标→星光绽放    → 手机 单指长按→星光绽放  （本层用合成 mousedown/mouseup 驱动）
 *
 * 为什么不直接改 React 状态：仓库只有打包产物，根组件的
 *   onMouseDown/onMouseUp 才是把 gesture 置为 PINCH/HOVER（=星光绽放）的入口。
 * 因此这里向根节点派发合成鼠标事件，复用应用自己的逻辑，避免二次实现特效。
 *
 * 桌面端完全不受影响：非触屏设备会在下面第一道判断直接 return。
 * ========================================================================== */
(function () {
  'use strict';

  var doc = document;
  var html = doc.documentElement;
  var root = doc.getElementById('root');

  var touchCapable =
    html.classList.contains('ct-touch') ||
    (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
    (navigator.maxTouchPoints || 0) > 0;

  if (!touchCapable || !root) {
    window.__CT = { isTouch: false };
    return;
  }

  html.classList.add('ct-touch');

  var HOLD_MS = 320; // 长按判定时长
  var MOVE_TOL = 14; // 长按期间允许的手指抖动（px）
  var state = {
    blooming: false,
    timer: 0,
    x: 0,
    y: 0,
    startX: 0,
    startY: 0,
    dragging: false,
    suppressed: 0,
    blooms: 0,
  };

  /* ------------------------------------------------------------------ *
   * 1. 屏蔽触屏浏览器“补发”的合成鼠标事件
   *    iPhone/安卓在触摸结束后会补发 mousedown/mouseup/mousemove，
   *    那会让「轻点」也闪一下星光绽放。这里只拦截由触摸合成的可信事件，
   *    我们自己派发的事件（isTrusted === false）照常放行。
   *    注意：只拦 mouse*，不碰 click，所以按钮点击、文件选择不受影响。
   * ------------------------------------------------------------------ */
  var lastTouchAt = 0;

  function isTouchSynthesized(ev) {
    var sc = ev.sourceCapabilities;
    if (sc && typeof sc.firesTouchEvents === 'boolean') return sc.firesTouchEvents;
    // Safari 没有 sourceCapabilities，用时间窗兜底
    return performance.now() - lastTouchAt < 900;
  }

  function guard(ev) {
    if (!ev.isTrusted) return;
    if (isTouchSynthesized(ev)) {
      state.suppressed++;
      ev.stopImmediatePropagation();
    }
  }

  ['mousedown', 'mouseup', 'mousemove'].forEach(function (type) {
    doc.addEventListener(type, guard, true);
  });

  /* ------------------------------------------------------------------ *
   * 2. 长按 → 星光绽放
   * ------------------------------------------------------------------ */
  var ring = doc.createElement('div');
  ring.className = 'ct-bloom-ring';
  if (doc.body) {
    doc.body.appendChild(ring);
  } else {
    doc.addEventListener('DOMContentLoaded', function () {
      doc.body.appendChild(ring);
    });
  }

  function appRoot() {
    return doc.querySelector('#root > div');
  }

  function fire(type, buttons) {
    var target = appRoot();
    if (!target) return false;
    target.dispatchEvent(
      new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        view: window,
        button: 0,
        buttons: buttons,
        clientX: state.x,
        clientY: state.y,
      })
    );
    return true;
  }

  function cancelTimer() {
    if (state.timer) {
      clearTimeout(state.timer);
      state.timer = 0;
    }
  }

  function startBloom() {
    if (state.blooming) return;
    state.blooming = true;
    state.blooms++;
    ring.style.left = state.x + 'px';
    ring.style.top = state.y + 'px';
    ring.classList.add('is-on');
    fire('mousedown', 1);
    if (navigator.vibrate) {
      try {
        navigator.vibrate(12);
      } catch (e) {
        /* 忽略：部分浏览器/系统不支持 */
      }
    }
  }

  function endBloom() {
    if (!state.blooming) return;
    state.blooming = false;
    ring.classList.remove('is-on');
    fire('mouseup', 0);
  }

  function onTouchStart(ev) {
    lastTouchAt = performance.now();
    // 多指触摸 = 双指缩放，不能触发绽放
    if (ev.touches.length !== 1) {
      cancelTimer();
      endBloom();
      state.dragging = false;
      return;
    }
    var t = ev.touches[0];
    state.startX = state.x = t.clientX;
    state.startY = state.y = t.clientY;
    state.dragging = false;
    cancelTimer();
    state.timer = setTimeout(function () {
      state.timer = 0;
      if (!state.dragging) startBloom();
    }, HOLD_MS);
  }

  function onTouchMove(ev) {
    lastTouchAt = performance.now();
    if (ev.touches.length !== 1) {
      cancelTimer();
      return;
    }
    var t = ev.touches[0];
    if (!state.blooming && !state.dragging) {
      var dx = t.clientX - state.startX;
      var dy = t.clientY - state.startY;
      if (Math.sqrt(dx * dx + dy * dy) > MOVE_TOL) {
        // 手指在长按判定前就滑动了 → 判定为拖动旋转，不绽放
        state.dragging = true;
        cancelTimer();
      }
    }
    if (state.blooming) {
      state.x = t.clientX;
      state.y = t.clientY;
      ring.style.left = state.x + 'px';
      ring.style.top = state.y + 'px';
    }
  }

  function onTouchEnd(ev) {
    lastTouchAt = performance.now();
    if (ev.touches.length === 0) {
      cancelTimer();
      endBloom();
      state.dragging = false;
    }
  }

  function bindCanvas() {
    var canvas = doc.querySelector('#root canvas');
    if (!canvas) return false;
    if (canvas.dataset.ctBound) return true;
    canvas.dataset.ctBound = '1';
    // 全部使用 passive：本层不阻止默认行为，旋转/缩放交给 OrbitControls 的 Pointer 事件
    canvas.addEventListener('touchstart', onTouchStart, { passive: true });
    canvas.addEventListener('touchmove', onTouchMove, { passive: true });
    canvas.addEventListener('touchend', onTouchEnd, { passive: true });
    canvas.addEventListener('touchcancel', onTouchEnd, { passive: true });
    return true;
  }

  /* ------------------------------------------------------------------ *
   * 3. 给关键 HUD 节点打上 data-ct 标记，供 mobile.css 精确定位
   *    （React 会重新挂载面板，所以靠 MutationObserver 反复补标）
   * ------------------------------------------------------------------ */
  function tagNodes() {
    var nodes = root.querySelectorAll('div');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (el.dataset.ct) continue;
      var c = el.classList;
      if (c.contains('inset-0') && c.contains('z-10') && c.contains('pointer-events-none')) {
        el.dataset.ct = 'hud';
      } else if (c.contains('w-80') && c.contains('top-28')) {
        el.dataset.ct = 'panel';
      } else if (c.contains('w-72') && c.contains('top-10')) {
        el.dataset.ct = 'album';
      } else if (c.contains('items-end') && c.contains('justify-center') && c.contains('pointer-events-none')) {
        el.dataset.ct = 'hintwrap';
      } else if (c.contains('rounded-full') && c.contains('px-5') && c.contains('py-2')) {
        el.dataset.ct = 'hint';
      } else if (
        c.contains('rounded-xl') &&
        c.contains('px-3') &&
        c.contains('py-2') &&
        c.contains('backdrop-blur-md')
      ) {
        el.dataset.ct = 'status';
      }
    }
  }

  var scanQueued = false;

  function scheduleScan() {
    if (scanQueued) return;
    scanQueued = true;
    // 用 setTimeout 而不是 requestAnimationFrame：
    // 这个页面是重 3D 场景，低端机/掉帧时 rAF 可能几百毫秒才回一次，
    // 打标会明显迟到（相册打开后按钮尺寸不对）。
    setTimeout(function () {
      scanQueued = false;
      bindCanvas();
      tagNodes();
    }, 0);
  }

  /* ------------------------------------------------------------------ *
   * 4. 视口变化（转屏 / 地址栏收放）后让 three.js 重新测量画布
   * ------------------------------------------------------------------ */
  var resizeTimer = 0;

  function nudgeResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      window.dispatchEvent(new Event('resize'));
    }, 180);
  }

  window.addEventListener('orientationchange', nudgeResize);
  window.addEventListener('pageshow', nudgeResize);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', nudgeResize);
  }

  /* ------------------------------------------------------------------ *
   * 5. 长按不再弹出系统菜单 / 选中文字
   * ------------------------------------------------------------------ */
  doc.addEventListener(
    'contextmenu',
    function (ev) {
      if (root.contains(ev.target)) ev.preventDefault();
    },
    true
  );

  // iOS Safari 专有的页面级捏合事件：不拦截的话双指会缩放整个网页而不是 3D 场景
  ['gesturestart', 'gesturechange', 'gestureend'].forEach(function (type) {
    doc.addEventListener(
      type,
      function (ev) {
        ev.preventDefault();
      },
      { passive: false }
    );
  });

  /* ------------------------------------------------------------------ *
   * 6. 启动
   * ------------------------------------------------------------------ */
  var observer = new MutationObserver(scheduleScan);
  observer.observe(root, { childList: true, subtree: true });

  // Canvas 由 R3F 在 Suspense 之后挂载，可能晚于本脚本
  bindCanvas();
  var bindWatch = setInterval(function () {
    if (bindCanvas()) clearInterval(bindWatch);
  }, 200);
  setTimeout(function () {
    clearInterval(bindWatch);
  }, 20000);

  // 兜底：面板/相册是条件渲染的，MutationObserver 偶尔会和 React 的 commit 错开，
  // 低频补扫一次，保证 data-ct 标记始终存在。
  setInterval(scheduleScan, 2000);

  scheduleScan();

  window.__CT = {
    isTouch: true,
    get blooming() {
      return state.blooming;
    },
    get blooms() {
      return state.blooms;
    },
    get suppressed() {
      return state.suppressed;
    },
  };
})();
