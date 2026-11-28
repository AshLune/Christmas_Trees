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
    frameSize: '',
    frameAt: 0,
    tappedAt: 0,
    selfTest: '',
    wasmFetch: '',
    wasmCompile: '',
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
    var nodes = root.querySelectorAll('div,button');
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
      } else if (c.contains('fixed') && c.contains('bottom-4') && c.contains('right-4')) {
        // 摄像头预览容器（手势识别打开后由 Hz 渲染）
        el.dataset.ct = 'camwrap';
      } else if (c.contains('bg-black/90') && c.contains('rounded-lg')) {
        // 摄像头预览画面
        el.dataset.ct = 'campanel';
      } else if (el.tagName === 'BUTTON' && (el.title || '').indexOf('手势控制') >= 0) {
        // 顶栏里的“手势控制（需要摄像头）”开关
        el.dataset.ct = 'handbtn';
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
   * 6. 摄像头 / 手势识别（MediaPipe Hands）在手机上的适配
   *    - 手机浏览器只允许 https / localhost 页面调用摄像头，
   *      非安全上下文下直接给出可操作的提示，避免白等 24MB 引擎资源
   *    - 取流约束补上前置摄像头与 640x480 上限：
   *      手机默认 {video:true} 可能给后置相机或 1080p，推理会明显变慢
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
    }, ms || 4500);
  }

  var secureContext = window.isSecureContext !== false;

  // 非安全上下文：部分浏览器会完全隐藏 mediaDevices，
  // 这里补一个会明确拒绝的实现，避免第三方组件走旧接口报 TypeError。
  if (!secureContext) {
    var hasMd = 'mediaDevices' in navigator && navigator.mediaDevices;
    if (!hasMd) {
      try {
        Object.defineProperty(navigator, 'mediaDevices', {
          configurable: true,
          value: {
            getUserMedia: function () {
              var err = new DOMException('camera requires a secure context', 'NotAllowedError');
              err.__ctInsecure = true;
              return Promise.reject(err);
            },
          },
        });
      } catch (e) {
        /* 某些浏览器不允许改写 navigator，忽略即可 */
      }
    }
    if (window.MediaStreamTrack && !window.MediaStreamTrack.getSources) {
      window.MediaStreamTrack.getSources = function (cb) {
        try {
          cb([]);
        } catch (e) {
          /* noop */
        }
      };
    }
  }

  // 给 getUserMedia 补手机端摄像头约束（不影响显式传入的 deviceId）
  (function patchCameraConstraints() {
    var md = navigator.mediaDevices;
    if (!md || typeof md.getUserMedia !== 'function' || md.__ctPatched) return;
    var orig = md.getUserMedia.bind(md);

    function normalize(constraints) {
      var out = constraints ? Object.assign({}, constraints) : {};
      if (!('video' in out)) return out; // 纯音频调用不处理
      var v = out.video;
      if (v === false) return out;
      if (v === true || v == null) v = {};
      if (typeof v !== 'object') return out;
      var next = Object.assign({}, v);
      if (!next.facingMode && !next.deviceId) next.facingMode = 'user';
      if (!next.width) next.width = { ideal: 640 };
      if (!next.height) next.height = { ideal: 480 };
      out.video = next;
      return out;
    }

    md.getUserMedia = function (constraints) {
      return orig(normalize(constraints)).catch(function (err) {
        var name = err && err.name;
        if (name === 'OverconstrainedError' || name === 'NotFoundError' || name === 'TypeError') {
          // 个别机型不接受 ideal 尺寸，退回最小约束重试一次
          return orig({ audio: constraints && constraints.audio, video: { facingMode: 'user' } });
        }
        if (!err || !err.__ctInsecure) {
          if (name === 'NotAllowedError' || name === 'SecurityError') {
            toast('需要摄像头权限：请在浏览器地址栏的站点设置里允许摄像头，然后重新打开', 6000);
          } else if (name === 'NotReadableError') {
            toast('摄像头被占用：请先关闭其它正在使用摄像头的应用', 5000);
          }
        }
        throw err;
      });
    };
    md.__ctPatched = true;
  })();

  /* ------------------------------------------------------------------ *
   * 推理帧转换（iOS 关键）
   *   iOS Safari 把 <video> 直接交给 MediaPipe 上传成 WebGL 纹理会卡住，
   *   表现为 frames=1 / results=0 且不报错。这里先把视频画进 canvas
   *   （长边限 480，tflite 输入本来就只有 224，画小一点也更快）再送进引擎。
   * ------------------------------------------------------------------ */
  (function installFrameAdapter() {
    var canvas = null;
    var ctx = null;
    window.__CT_FRAME = function (video) {
      try {
        if (!video || !video.videoWidth || !video.videoHeight) return video;
        var vw = video.videoWidth;
        var vh = video.videoHeight;
        var scale = Math.min(1, 480 / Math.max(vw, vh));
        var w = Math.max(2, Math.round(vw * scale));
        var h = Math.max(2, Math.round(vh * scale));
        if (!canvas) {
          canvas = document.createElement('canvas');
          ctx = canvas.getContext('2d', { alpha: false });
        }
        if (!ctx) return video;
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        ctx.drawImage(video, 0, 0, w, h);
        state.frameSize = w + 'x' + h;
        state.frameAt = Date.now();
        return canvas;
      } catch (e) {
        pushDiagError('frame: ' + ((e && e.message) || e));
        return video;
      }
    };
  })();

  /* ------------------------------------------------------------------ *
   * 摄像头预热
   *   iOS Safari 的 getUserMedia 需要在用户手势（transient activation）附近调用；
   *   而应用要先把 20MB+ 的 MediaPipe 资源下载完才去取流，那时激活期早已过去，
   *   表现为迟迟不弹权限框、或直接失败。
   *   做法：点开关的同一个手势里先请求一次权限、拿到流立刻释放，再触发应用开关，
   *   应用随后取流时已是"已授权"状态。
   * ------------------------------------------------------------------ */
  var warmTried = false;
  var warmPromise = null;
  var replaying = false;

  function warmUpCamera() {
    if (warmPromise) return warmPromise;
    var md = navigator.mediaDevices;
    if (!md || typeof md.getUserMedia !== 'function') {
      warmPromise = Promise.resolve(false);
      return warmPromise;
    }
    warmPromise = md
      .getUserMedia({ video: { facingMode: 'user' } })
      .then(function (stream) {
        stream.getTracks().forEach(function (track) {
          try {
            track.stop();
          } catch (e) {
            /* noop */
          }
        });
        return true;
      })
      .catch(function (err) {
        pushDiagError('warmup: ' + ((err && err.name) || '') + ' ' + ((err && err.message) || ''));
        return false;
      });
    return warmPromise;
  }

  doc.addEventListener(
    'click',
    function (ev) {
      var target = ev.target;
      var btn = target && target.closest ? target.closest('button[title*="手势控制"]') : null;
      if (!btn || replaying) return;
      state.tappedAt = Date.now();

      // 非 HTTPS：直接说明原因，不进入引擎加载流程
      if (!secureContext) {
        ev.preventDefault();
        ev.stopPropagation();
        if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
        toast(
          '手机浏览器只允许 https 或 localhost 页面调用摄像头。请用 HTTPS 地址打开（例如部署到 GitHub Pages），当前 http 地址下无法使用手势识别。',
          7500
        );
        return;
      }

      if (warmTried) return; // 预热过（或已放弃）就直接放行

      ev.preventDefault();
      ev.stopPropagation();
      if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
      warmTried = true;

      var replay = function () {
        replaying = true;
        setTimeout(function () {
          replaying = false;
          btn.click();
        }, 0);
      };

      // 最多等 5s：权限弹窗一直不处理时，也别让开关像"没反应"
      Promise.race([warmUpCamera(), new Promise(function (r) { setTimeout(r, 5000); })]).then(replay);
    },
    true
  );

  /* ------------------------------------------------------------------ *
   * 7. 诊断面板：iOS 没有控制台，把关键状态直接显示到屏幕上
   *    - 访问 ?debug=1 强制显示
   *    - 检测到“加载失败 / 摄像头不可用”时自动显示
   * ------------------------------------------------------------------ */

  /* wasm 调用探针：把每一次 compile/instantiate 的尺寸、耗时、结果都记下来，
     iOS 上如果卡在 wasm 阶段，这行会直接指出是哪一个调用、多大的模块。 */
  var wasmLog = [];
  (function instrumentWasm() {
    if (!window.WebAssembly) return;
    ['instantiate', 'instantiateStreaming', 'compile', 'compileStreaming'].forEach(function (op) {
      var orig = WebAssembly[op];
      if (typeof orig !== 'function') return;
      var wrapped = function () {
        var size = -1;
        try {
          var first = arguments[0];
          if (first instanceof Uint8Array) size = first.length;
          else if (first instanceof ArrayBuffer) size = first.byteLength;
          else if (first && typeof first.arrayBuffer === 'function') size = -2; // Response
        } catch (e) {
          /* noop */
        }
        var rec = { op: op, size: size, t0: Date.now(), done: false, ok: false, err: '' };
        wasmLog.push(rec);
        if (wasmLog.length > 6) wasmLog.shift();
        var result;
        try {
          result = orig.apply(WebAssembly, arguments);
        } catch (e) {
          rec.done = true;
          rec.err = String((e && e.message) || e).slice(0, 60);
          throw e;
        }
        if (result && typeof result.then === 'function') {
          result.then(
            function () {
              rec.done = true;
              rec.ok = true;
            },
            function (e) {
              rec.done = true;
              rec.err = String((e && e.message) || e).slice(0, 60);
            }
          );
        } else {
          rec.done = true;
          rec.ok = true;
        }
        return result;
      };
      wrapped.__ct = true;
      try {
        WebAssembly[op] = wrapped;
      } catch (e) {
        /* 某些浏览器不允许改写 WebAssembly 命名空间 */
      }
    });
  })();

  /* ------------------------------------------------------------------ *
   * 关掉 WebAssembly.instantiateStreaming
   *   真机实测：iOS Safari 上 MediaPipe 的 instantiateStreaming(stream) 会一直
   *   pending（15s+），wasm 请求甚至没出现在资源时间线里。
   *   关掉它，Emscripten 会退回 fetch → arrayBuffer → instantiate 的普通路径。
   *   ?stream=1 可强制保留流式编译（仅调试用）。
   * ------------------------------------------------------------------ */
  var keepStreaming = /[?&]stream=1/.test(location.search);
  var uaIsIos = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1);
  if (!keepStreaming && (uaIsIos || touchCapable)) {
    try {
      delete WebAssembly.instantiateStreaming;
    } catch (e) {
      /* noop */
    }
    if (typeof WebAssembly.instantiateStreaming === 'function') {
      try {
        WebAssembly.instantiateStreaming = undefined;
      } catch (e2) {
        /* noop */
      }
    }
  }

  /* 网络探针：记录所有 mediapipe 资源请求（fetch / XHR）的状态与耗时，
     用来判断卡住的是不是某个资源下载。 */
  var netLog = [];
  (function instrumentNet() {
    function push(url) {
      var rec = { url: String(url).split('/').pop().split('?')[0], t0: Date.now(), done: false, status: 0, err: '' };
      netLog.push(rec);
      if (netLog.length > 6) netLog.shift();
      return rec;
    }
    var origFetch = window.fetch;
    if (typeof origFetch === 'function') {
      window.fetch = function (input) {
        var url = typeof input === 'string' ? input : (input && input.url) || '';
        if (url.indexOf('mediapipe/') < 0) return origFetch.apply(window, arguments);
        var rec = push(url);
        var p = origFetch.apply(window, arguments);
        if (p && typeof p.then === 'function') {
          p.then(
            function (r) {
              rec.done = true;
              rec.status = r.status;
            },
            function (e) {
              rec.done = true;
              rec.err = String((e && e.message) || e).slice(0, 40);
            }
          );
        }
        return p;
      };
    }
    if (window.XMLHttpRequest && XMLHttpRequest.prototype) {
      var origOpen = XMLHttpRequest.prototype.open;
      var origSend = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.open = function (method, url) {
        this.__ctUrl = String(url);
        return origOpen.apply(this, arguments);
      };
      XMLHttpRequest.prototype.send = function () {
        var url = this.__ctUrl || '';
        if (url.indexOf('mediapipe/') >= 0) {
          var rec = push(url);
          var xhr = this;
          this.addEventListener('load', function () {
            rec.done = true;
            rec.status = xhr.status;
          });
          this.addEventListener('error', function () {
            rec.done = true;
            rec.err = 'error';
          });
          this.addEventListener('abort', function () {
            rec.done = true;
            rec.err = 'abort';
          });
        }
        return origSend.apply(this, arguments);
      };
    }
  })();

  function netOpsText() {
    if (!netLog.length) return '-';
    return netLog
      .slice(-4)
      .map(function (r) {
        if (!r.done) return r.url + '(pending ' + Math.round((Date.now() - r.t0) / 1000) + 's)';
        if (r.err) return r.url + '(:' + r.err + ')';
        return r.url + '(' + r.status + ',' + (Date.now() - r.t0) + 'ms)';
      })
      .join(' ');
  }

  var diagEl = null;
  var diagErrors = [];
  var diagOpen = /[?&]debug=1/.test(location.search);
  var forceNoSimd = /[?&]nosimd=1/.test(location.search);
  var BUILD_TAG = 'mobile-2026-11-28T16:45Z';

  // ?nosimd=1：让 MediaPipe 走非 SIMD 的 wasm 构建（排查 iOS 上 SIMD 构建卡死）
  if (forceNoSimd && window.WebAssembly && typeof WebAssembly.validate === 'function') {
    try {
      var origWasmValidate = WebAssembly.validate;
      WebAssembly.validate = function (bytes) {
        try {
          if (bytes && bytes.length <= 64) {
            for (var bi = 0; bi < bytes.length; bi++) {
              if (bytes[bi] === 0xfd) return false; // 含 SIMD 指令前缀 → 判定不支持
            }
          }
        } catch (e) {
          /* noop */
        }
        return origWasmValidate.apply(WebAssembly, arguments);
      };
      // MediaPipe 实际是用 WebAssembly.instantiate(一个极小的探测模块) 来判断 SIMD 的。
      // 这里把所有「小模块」的实例化直接拒掉（真正的大 wasm 不受影响），
      // 让 SIMD 探测失败 → 走非 SIMD 构建；顺便绕过探测模块本身卡死的情况。
      var origWasmInstantiate = WebAssembly.instantiate;
      if (typeof origWasmInstantiate === 'function') {
        WebAssembly.instantiate = function (buf, imports) {
          try {
            var bytes = null;
            if (buf instanceof Uint8Array) bytes = buf;
            else if (buf instanceof ArrayBuffer) bytes = new Uint8Array(buf);
            if (bytes && bytes.length <= 2048) {
              return Promise.reject(new Error('small wasm blocked by __CT (nosimd)'));
            }
          } catch (e) {
            /* noop */
          }
          return origWasmInstantiate.apply(WebAssembly, arguments);
        };
      }
    } catch (e) {
      /* noop */
    }
  }

  function pushDiagError(msg) {
    var s = String(msg == null ? '' : msg).replace(/\s+/g, ' ').slice(0, 180);
    if (!s) return;
    for (var i = 0; i < diagErrors.length; i++) if (diagErrors[i] === s) return;
    diagErrors.unshift(s);
    if (diagErrors.length > 5) diagErrors.pop();
    if (diagEl) renderDiag();
  }

  window.addEventListener('error', function (ev) {
    pushDiagError((ev && ev.message) || 'script error');
  });
  window.addEventListener('unhandledrejection', function (ev) {
    var r = ev && ev.reason;
    pushDiagError(r && (r.name + ': ' + r.message) ? r.name + ': ' + r.message : String(r));
  });
  var nativeConsoleError = console.error;
  console.error = function () {
    try {
      pushDiagError(
        Array.prototype.map
          .call(arguments, function (a) {
            return a && a.message ? a.name + ': ' + a.message : String(a);
          })
          .join(' ')
      );
    } catch (e) {
      /* noop */
    }
    return nativeConsoleError.apply(console, arguments);
  };

  function hasSimd() {
    try {
      return WebAssembly.validate(
        new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])
      );
    } catch (e) {
      return false;
    }
  }

  function offscreenGl() {
    try {
      return !!(window.OffscreenCanvas && new OffscreenCanvas(1, 1).getContext('webgl2'));
    } catch (e) {
      return false;
    }
  }

  function canvasGl() {
    try {
      return !!(document.createElement('canvas').getContext('webgl2'));
    } catch (e) {
      return false;
    }
  }

  function wasmOpsText() {
    if (!wasmLog.length) return '-';
    return wasmLog
      .map(function (r) {
        var size = r.size >= 0 ? r.size + 'B' : 'stream';
        var state = r.done ? (r.ok ? 'ok' : 'err:' + r.err) : 'pending ' + Math.round((Date.now() - r.t0) / 1000) + 's';
        return r.op + '(' + size + ',' + state + ')';
      })
      .join(' ');
  }

  // 底层能力探测只做一次：每次探测都会新建 WebGL 上下文，反复做可能影响 MediaPipe 自己的上下文
  var featureCache = null;
  function features() {
    if (!featureCache) {
      featureCache = { simd: hasSimd(), webgl2: canvasGl(), offscreenGl: offscreenGl() };
    }
    return featureCache;
  }

  function mpAssetStat() {    var res = [];
    try {
      res = performance.getEntriesByType('resource').filter(function (e) {
        return e.name.indexOf('/mediapipe/') >= 0;
      });
    } catch (e) {
      /* noop */
    }
    var done = 0;
    var bytes = 0;
    var pending = [];
    var flavor = '';
    for (var i = 0; i < res.length; i++) {
      if (res[i].responseEnd > 0) done++;
      else pending.push(res[i].name.split('/').pop());
      bytes += res[i].transferSize || res[i].encodedBodySize || 0;
      if (res[i].name.indexOf('_wasm_bin') >= 0) {
        flavor = res[i].name.indexOf('simd') >= 0 ? 'simd' : 'plain';
      }
    }
    return {
      text: done + '/' + res.length + ' ' + Math.round(bytes / 1024) + 'KB' + (flavor ? ' wasm=' + flavor : ''),
      pending: pending,
    };
  }

  function buildDiagText() {
    var d = window.__gestureDiag || {};
    var camWrap = document.querySelector('[data-ct="camwrap"]');
    var engineText = camWrap ? (camWrap.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 40) : '(未开启)';
    var video = document.querySelector('video');
    var v = video ? video.videoWidth + 'x' + video.videoHeight + ' rs=' + video.readyState + (video.paused ? ' paused' : ' playing') : '(无)';
    var dev = navigator.mediaDevices;
    var sinceTap = state.tappedAt ? Math.round((Date.now() - state.tappedAt) / 1000) + 's' : '-';
    var frameAge = state.frameAt ? Math.round((Date.now() - state.frameAt) / 1000) + 's 前' : '未转换';
    var lines = [
      'build=' + BUILD_TAG,
      'UA ' + navigator.userAgent.replace(/^Mozilla\/5\.0 /, '').slice(0, 90),
      'platform=' + navigator.platform + ' secure=' + (window.isSecureContext ? 'yes' : 'NO') + ' dpr=' + window.devicePixelRatio,
      'viewport=' + window.innerWidth + 'x' + window.innerHeight + ' screen=' + screen.width + 'x' + screen.height,
      'cameraApi=' + (dev && dev.getUserMedia ? (dev.__ctPatched ? 'ok(patched)' : 'ok') : 'MISSING'),
      'video=' + v,
      'engine=' + engineText,
      'frames=' + (d.frames || 0) + ' results=' + (d.results || 0) + ' noHand=' + (d.noHand || 0) + ' sendErr=' + (d.sendErrors || 0),
      'frame=' + (state.frameSize || '(无)') + ' ' + frameAge + ' sinceTap=' + sinceTap,
      'mpAssets=' + mpAssetStat().text,
      'mpPending=' + (mpAssetStat().pending.join(',') || '-'),
      'selfTest=' + (state.selfTest || '未运行'),
      'wasmFetch=' + (state.wasmFetch || '-') + ' wasmCompile=' + (state.wasmCompile || '-'),
      'wasm=' + (typeof WebAssembly === 'object' ? 'yes' : 'NO') + ' simd=' + (features().simd ? 'yes' : 'NO') +
        ' webgl2=' + (features().webgl2 ? 'yes' : 'NO') + ' offscreenGL=' + (features().offscreenGl ? 'yes' : 'NO'),
      'mpScript=' + (window.Hands ? 'loaded' : 'not-loaded') +
        ' scripts=' + document.querySelectorAll('script[src*="mediapipe"]').length,
      'nosimd=' + (forceNoSimd ? 'yes' : 'no'),
      'wasmOps=' + wasmOpsText(),
      'netOps=' + netOpsText(),
      'instStreaming=' + (window.WebAssembly && typeof WebAssembly.instantiateStreaming === 'function' ? 'yes' : 'no') +
        ' wasmHook=' + (window.WebAssembly && WebAssembly.instantiate && WebAssembly.instantiate.__ct ? 'on' : 'off'),
    ];
    // 首帧迟迟不返回：引擎初始化/推理卡住
    if ((d.frames || 0) > 0 && (d.results || 0) === 0 && state.tappedAt && Date.now() - state.tappedAt > 20000) {
      lines.push('! frames>0 但 results=0：首帧推理 20s 未返回（引擎卡住）');
    }
    if (diagErrors.length) {
      lines.push('--- errors ---');
      for (var i = 0; i < diagErrors.length; i++) lines.push(i + 1 + '. ' + diagErrors[i]);
    }
    return lines.join('\n');
  }

  var diagText = null;

  function renderDiag() {
    if (!diagEl) return;
    if (diagText) diagText.textContent = buildDiagText();
  }

  /* 引擎自检：不依赖摄像头，先单独验证 wasm 的下载与编译，再用合成 canvas 跑一次推理。
     用来区分「网络/下载」「wasm 编译」「引擎图初始化」「视频管线」四类问题。 */
  function findWasmUrl() {
    try {
      var res = performance.getEntriesByType('resource');
      for (var i = 0; i < res.length; i++) {
        if (res[i].name.indexOf('_wasm_bin.wasm') >= 0) return res[i].name;
      }
    } catch (e) {
      /* noop */
    }
    return 'mediapipe/hands/hands_solution_' + (features().simd ? 'simd_' : '') + 'wasm_bin.wasm';
  }

  function runEngineSelfTest() {
    if (!window.Hands) {
      state.selfTest = 'skip: Hands 未加载（先点右上角摄像头按钮）';
      renderDiag();
      return;
    }
    state.selfTest = '运行中…';
    state.wasmFetch = '测试中…';
    state.wasmCompile = '';
    renderDiag();

    var t0 = Date.now();
    var settled = false;
    var timer = 0;
    var finish = function (text) {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      state.selfTest = text;
      renderDiag();
    };
    timer = setTimeout(function () {
      if (!state.wasmFetch || state.wasmFetch.indexOf('ok') !== 0) {
        state.wasmFetch = 'timeout 25s';
      }
      finish('timeout 25s（引擎卡死）');
    }, 25000);

    var engineSend = function () {
      try {
        var h = new window.Hands({
          locateFile: function (f) {
            return 'mediapipe/hands/' + f;
          },
        });
        h.setOptions({ maxNumHands: 1, modelComplexity: 1, minDetectionConfidence: 0.5, minTrackingConfidence: 0.5 });
        h.onResults(function () {
          finish('ok ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');
        });
        var c = doc.createElement('canvas');
        c.width = 320;
        c.height = 240;
        var ctx = c.getContext('2d');
        ctx.fillStyle = '#223';
        ctx.fillRect(0, 0, 320, 240);
        ctx.fillStyle = '#e9c46a';
        ctx.fillRect(100, 60, 120, 140);
        h.send({ image: c }).catch(function (e) {
          finish('err ' + ((e && e.message) || e));
        });
      } catch (e) {
        finish('throw ' + ((e && e.message) || e));
      }
    };

    // 1) 单独下载 + 编译 wasm（不经过 MediaPipe 内部流程）
    var url = findWasmUrl();
    var tFetch = Date.now();
    fetch(url)
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.arrayBuffer();
      })
      .then(function (buf) {
        state.wasmFetch = 'ok ' + (buf.byteLength / 1048576).toFixed(1) + 'MB ' + (Date.now() - tFetch) + 'ms';
        renderDiag();
        var tCompile = Date.now();
        return WebAssembly.compile(buf).then(function () {
          state.wasmCompile = 'ok ' + (Date.now() - tCompile) + 'ms';
          renderDiag();
        });
      })
      .catch(function (e) {
        state.wasmFetch = 'err ' + ((e && e.message) || e);
        renderDiag();
      })
      .then(engineSend);
  }

  function openDiag() {
    if (diagEl || !doc.body) return;
    diagEl = doc.createElement('div');
    diagEl.className = 'ct-diag';
    var head = doc.createElement('div');
    head.className = 'ct-diag-head';
    var title = doc.createElement('span');
    title.textContent = '手势识别诊断';
    head.appendChild(title);
    var copy = doc.createElement('button');
    copy.type = 'button';
    copy.className = 'ct-diag-copy';
    copy.textContent = '复制';
    copy.addEventListener('click', function () {
      var text = buildDiagText();
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text);
          copy.textContent = '已复制';
        } else {
          copy.textContent = '请长按文字复制';
        }
      } catch (e) {
        copy.textContent = '请长按文字复制';
      }
      setTimeout(function () {
        copy.textContent = '复制';
      }, 2000);
    });
    var close = doc.createElement('button');
    close.type = 'button';
    close.className = 'ct-diag-copy';
    close.textContent = '关闭';
    close.addEventListener('click', function () {
      diagEl.remove();
      diagEl = null;
    });
    // 重试：把“手势控制”关掉再打开，让 Hz 重新挂载、重新初始化引擎
    var retry = doc.createElement('button');
    retry.type = 'button';
    retry.className = 'ct-diag-copy';
    retry.textContent = '重试';
    retry.addEventListener('click', function () {
      var btn = doc.querySelector('button[title*="手势控制"]');
      if (!btn) return;
      retry.textContent = '重启中';
      diagErrors.length = 0;
      btn.click();
      setTimeout(function () {
        btn.click();
        retry.textContent = '重试';
      }, 700);
    });
    var body = doc.createElement('pre');
    body.className = 'ct-diag-body';
    diagText = body;

    var selfTest = doc.createElement('button');
    selfTest.type = 'button';
    selfTest.className = 'ct-diag-copy';
    selfTest.textContent = '引擎自检';
    selfTest.addEventListener('click', runEngineSelfTest);

    var nosimd = doc.createElement('button');
    nosimd.type = 'button';
    nosimd.className = 'ct-diag-copy';
    nosimd.textContent = forceNoSimd ? '已用非SIMD' : '改用非SIMD';
    nosimd.addEventListener('click', function () {
      location.href = location.pathname + '?debug=1' + (forceNoSimd ? '' : '&nosimd=1');
    });

    var tools = doc.createElement('div');
    tools.className = 'ct-diag-tools';
    tools.appendChild(retry);
    tools.appendChild(selfTest);
    tools.appendChild(nosimd);
    tools.appendChild(copy);
    head.appendChild(close);

    diagEl.appendChild(head);
    diagEl.appendChild(tools);
    diagEl.appendChild(body);
    doc.body.appendChild(diagEl);
    renderDiag();
  }

  if (diagOpen) openDiag();

  // 引擎加载失败 / 摄像头不可用时自动弹出诊断，省得用户不知道去哪看
  var failWatched = false;
  var autoExpanded = false;
  setInterval(function () {
    // iOS 对尺寸为 0 的 video 常常不解码：预览窗默认是收起的(w-0 h-0)，
    // 这里在手机上自动展开一次，让 <video> 有真实尺寸，也方便用户对准手
    if (!autoExpanded) {
      var wrap = document.querySelector('[data-ct="camwrap"]');
      var toggle = wrap ? wrap.querySelector('button') : null;
      if (toggle && /手势画面/.test(toggle.textContent || '')) {
        autoExpanded = true;
        toggle.click();
      }
    }
    // 兜底：被系统打断的 video 重新拉起（muted 视频允许自动播放）
    var v = document.querySelector('video');
    if (v && v.paused && v.srcObject) {
      var p = v.play();
      if (p && p.catch) p.catch(function () {});
    }
    if (failWatched) return;
    var camWrap = document.querySelector('[data-ct="camwrap"]');
    var txt = camWrap ? camWrap.innerText || '' : '';
    if (/加载失败|摄像头不可用/.test(txt)) {
      failWatched = true;
      openDiag();
      toast('手势识别没跑起来，已打开诊断面板，可截图或复制发给开发者', 7000);
    }
  }, 1500);
  setInterval(renderDiag, 1200);

  // ?debug=1 时：开启摄像头 12s 后自动跑一次自检，省得用户还要手动点按钮
  var autoSelfTested = false;
  setInterval(function () {
    if (!diagOpen || autoSelfTested) return;
    if (!state.tappedAt || Date.now() - state.tappedAt < 12000) return;
    if (state.selfTest && state.selfTest !== '未运行') return;
    autoSelfTested = true;
    runEngineSelfTest();
  }, 2000);

  // 自动兼容回退：SIMD 构建卡住 18s 且没有任何结果 → 自动切非 SIMD 再试一次（每个会话只切一次）
  var autoFallbackTried = false;
  try {
    autoFallbackTried = sessionStorage.getItem('ct_nosimd_tried') === '1';
  } catch (e) {
    /* noop */
  }
  setInterval(function () {
    if (autoFallbackTried || forceNoSimd) return;
    var d = window.__gestureDiag;
    if (!d || !d.frames || d.results) return;
    // 引擎要下载+编译 6MB wasm，首次初始化 15s 左右是正常的，卡死判定放宽到 30s
    if (!state.tappedAt || Date.now() - state.tappedAt < 30000) return;
    autoFallbackTried = true;
    try {
      sessionStorage.setItem('ct_nosimd_tried', '1');
    } catch (e) {
      /* noop */
    }
    toast('手势引擎卡住了，正在切换到兼容模式…', 3500);
    setTimeout(function () {
      var q = '?nosimd=1' + (/[?&]debug=1/.test(location.search) ? '&debug=1' : '');
      location.replace(location.pathname + q);
    }, 1500);
  }, 2000);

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
    get secure() {
      return secureContext;
    },
    get cameraPatched() {
      return !!(navigator.mediaDevices && navigator.mediaDevices.__ctPatched);
    },
  };
})();
