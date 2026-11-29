/* ============================================================================
 * 手机端触摸适配层
 * ----------------------------------------------------------------------------
 * 职责（只做触摸交互，不碰桌面端）：
 *   1. 桌面「按住鼠标 → 星光绽放」→ 手机「单指长按 → 星光绽放」
 *   2. 屏蔽触屏浏览器补发的合成鼠标事件（避免轻点误触发效果）
 *   3. 给关键 HUD 节点打 data-ct 标记，供 mobile.css 精确定位
 *   4. 转屏 / 地址栏收放后让 three.js 重新测量画布
 *   5. 长按不弹系统菜单、不选中文字；iOS 捏合不缩放整个页面
 *   6. 手机端（iOS / 安卓）点击「手势控制」时给出明确的降级提示（不支持摄像头手势）
 *
 * 桌面端完全不受影响：非触屏设备在下面第一道判断直接 return。
 * 摄像头手势识别在手机端不可用（iOS 上 MediaPipe 的 wasm 初始化会卡死），
 * 因此手机端不加载手势引擎，只保留触摸操作，并在点击时给出降级提示。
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

  // 长按判定时长：越短越跟手，但太短会被「轻点」误触发。
  // 默认 180ms（常见轻点 60~140ms），可在地址栏用 ?hold=150 之类的参数临时调整。
  var holdParam = parseInt((location.search.match(/[?&]hold=(\d+)/) || [])[1], 10);
  var HOLD_MS = holdParam >= 80 && holdParam <= 800 ? holdParam : 180;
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

  var isIos =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);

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
   *    应用根组件的 onMouseDown/onMouseUp 才是把 gesture 置为 PINCH/HOVER
   *    （=星光绽放）的入口，所以这里向根节点派发合成鼠标事件，复用应用逻辑。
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

  /* 同步“指针位置”给应用：
     3D 场景里的相框放大是靠 handData.x/y + gesture=PINCH 的射线检测实现的。
     手机端只派发 mousedown 没有坐标，射线打不到相框，所以长按时要补 mousemove。
     buttons=1 → 应用内部把 gesture 维持为 PINCH（粒子绽放同时也保持）。 */
  var lastMoveAt = 0;

  function firePointer(force) {
    var now = performance.now();
    if (!force && now - lastMoveAt < 50) return;
    lastMoveAt = now;
    fire('mousemove', 1);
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
    ring.classList.remove('is-charging');
    ring.style.left = state.x + 'px';
    ring.style.top = state.y + 'px';
    ring.classList.add('is-on');
    fire('mousedown', 1);
    // 立刻同步指针位置：相框放大依赖这个坐标做射线检测
    firePointer(true);
    if (navigator.vibrate) {
      try {
        navigator.vibrate(12);
      } catch (e) {
        /* 忽略：部分浏览器/系统不支持 */
      }
    }
  }

  /* 按住瞬间就给视觉反馈：圆环立刻出现并轻微收拢，长按判定一到就转成绽放态。
     这样即使判定时长只有 180ms，手感也不会显得“没反应”。 */
  function showCharge() {
    ring.style.left = state.x + 'px';
    ring.style.top = state.y + 'px';
    ring.classList.add('is-charging');
  }

  function hideCharge() {
    ring.classList.remove('is-charging');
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
      hideCharge();
      state.dragging = false;
      return;
    }
    var t = ev.touches[0];
    state.startX = state.x = t.clientX;
    state.startY = state.y = t.clientY;
    state.dragging = false;
    cancelTimer();
    showCharge();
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
        hideCharge();
      }
    }
    if (state.blooming) {
      state.x = t.clientX;
      state.y = t.clientY;
      ring.style.left = state.x + 'px';
      ring.style.top = state.y + 'px';
      // 手指移动时同步给应用：相框会跟着手指重新做射线命中（悬停到哪张就放大哪张）
      firePointer(false);
    }
  }

  function onTouchEnd(ev) {
    lastTouchAt = performance.now();
    if (ev.touches.length === 0) {
      cancelTimer();
      endBloom();
      hideCharge();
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
    // 这个页面是重 3D 场景，低端机/掉帧时 rAF 可能几百毫秒才回一次，打标会明显迟到。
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
   * 5. 长按不再弹出系统菜单 / 选中文字；iOS 捏合不缩放整页
   * ------------------------------------------------------------------ */
  doc.addEventListener(
    'contextmenu',
    function (ev) {
      if (root.contains(ev.target)) ev.preventDefault();
    },
    true
  );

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
   * 6. 轻提示：iOS 上提示“不支持摄像头手势”
   * ------------------------------------------------------------------ */
  var toastEl = null;
  var toastTimer = 0;

  function toast(message, ms) {
    if (!doc.body) return;
    if (!toastEl) {
      toastEl = doc.createElement('div');
      toastEl.className = 'ct-toast';
      doc.body.appendChild(toastEl);
    }
    toastEl.textContent = message;
    toastEl.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove('is-on');
    }, ms || 4200);
  }

  /* 手机端（iOS 与安卓）摄像头手势不可用：
     点「手势控制」时直接给出降级提示，不加载 20MB+ 的手势引擎。
     注：桌面端不进入本文件（非触屏设备在开头直接 return），
         所以桌面端的摄像头手势识别不受影响。 */
  function gestureFallback(ev) {
    var target = ev.target;
    var btn = target && target.closest ? target.closest('button[title*="手势控制"]') : null;
    if (!btn) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
    toast('当前设备不支持摄像头手势，请使用触摸操作', 4500);
  }

  doc.addEventListener('click', gestureFallback, true);

  /* ------------------------------------------------------------------ *
   * 7. 动态分辨率：在「清晰」和「流畅」之间自动找平衡
   * ----------------------------------------------------------------------------
   * 做法：用 rAF 采样帧率，每 1.5s 调整一次渲染像素比。
   *   - 帧率 < 45 → 降 0.15（更流畅）
   *   - 帧率 > 57 → 升 0.15（更清晰）
   *   - 范围 [1, min(devicePixelRatio, 2)]，起始值沿用 __CT_DPR_CAP
   *
   * 实现要点：R3F 的 setDpr 只会改 viewport.dpr，Canvas 每次渲染又会被 dpr 属性覆盖回来，
   * 所以这里直接调 WebGLRenderer.setPixelRatio + setSize。
   * 后处理的 EffectComposer 每帧会比较 gl 的 pixelRatio，变化后自动 setSize，因此无需额外处理。
   * R3F store 由产物补丁挂到 window.__CT_R3F（拿不到时本模块静默跳过）。
   * ------------------------------------------------------------------ */
  var DPR_MIN = 1;
  var DPR_MAX = Math.min(window.devicePixelRatio || 2, 2);
  var dprNow = Math.min(DPR_MAX, Math.max(DPR_MIN, parseFloat(window.__CT_DPR_CAP) || 1.5));
  var dprApplied = window.__CT_DPR_CAP_APPLIED || dprNow;
  var warmupMs = window.__CT_DPR_WARMUP_MS >= 0 ? window.__CT_DPR_WARMUP_MS : 5000;
  var warmStart = performance.now();
  var sampleStart = 0;
  var sampleFrames = 0;
  var dprLog = [];

  function applyDpr(n) {
    var store = window.__CT_R3F;
    if (!store || typeof store.getState !== 'function') return false;
    var st = store.getState();
    if (!st || !st.gl || typeof st.gl.setPixelRatio !== 'function') return false;
    try {
      st.gl.setPixelRatio(n);
      if (st.size && st.gl.setSize) st.gl.setSize(st.size.width, st.size.height, false);
      dprApplied = n;
      return true;
    } catch (e) {
      return false;
    }
  }

  function adaptiveFrame(now) {
    requestAnimationFrame(adaptiveFrame);
    if (!sampleStart) {
      sampleStart = now;
      sampleFrames = 0;
      return;
    }
    sampleFrames++;
    var span = now - sampleStart;
    if (span < 1500) return;
    var fps = (sampleFrames * 1000) / span;
    sampleStart = now;
    sampleFrames = 0;
    if (now - warmStart < warmupMs) return;

    var next = dprNow;
    if (fps < 45 && dprNow > DPR_MIN + 0.01) next = Math.max(DPR_MIN, dprNow - 0.15);
    else if (fps > 57 && dprNow < DPR_MAX - 0.01) next = Math.min(DPR_MAX, dprNow + 0.15);

    if (next !== dprNow) {
      dprNow = Math.round(next * 100) / 100;
      applyDpr(dprNow);
    } else if (Math.abs(dprApplied - dprNow) > 0.01) {
      // 转屏/窗口变化后 R3F 会用 dpr 属性复位渲染器，这里补回来
      applyDpr(dprNow);
    }
    dprLog.push({ fps: Math.round(fps), dpr: dprNow });
    if (dprLog.length > 30) dprLog.shift();
  }

  requestAnimationFrame(adaptiveFrame);

  /* ------------------------------------------------------------------ *
   * 8. 启动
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

  // 兜底：面板/相册是条件渲染的，MutationObserver 偶尔会和 React 的 commit 错开
  setInterval(scheduleScan, 2000);

  scheduleScan();

  window.__CT = {
    isTouch: true,
    ios: isIos,
    get blooming() {
      return state.blooming;
    },
    get blooms() {
      return state.blooms;
    },
    get suppressed() {
      return state.suppressed;
    },
    get dpr() {
      return dprNow;
    },
    get dprApplied() {
      return dprApplied;
    },
    get dprMax() {
      return DPR_MAX;
    },
    get dprLog() {
      return dprLog.slice();
    },
  };
})();
