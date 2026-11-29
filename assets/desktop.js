/* ============================================================================
 * 桌面端鼠标跟随旋转
 * ----------------------------------------------------------------------------
 * 需求：移动鼠标就能旋转场景，不需要按住左键；按住左键让星光绽放的设定保持不变。
 *
 * 做法：把鼠标横向位置换算成目标偏航角写入 window.__CT_LOOK_YAW，
 *       产物里的每帧旋转逻辑（index-*.js 中已打补丁）读取它并平滑追赶，
 *       所以鼠标停在哪儿，场景就转到哪儿，松手/停手不会继续转。
 *
 * 约束：
 *   - 只在「精确指针 + 可悬停」设备启用（触屏设备由 mobile.js 接管，不进这里）
 *   - 按住任何鼠标键（拖动旋转、按住绽放）时不参与，避免和 OrbitControls/绽放打架
 *   - 鼠标移出窗口时停在当前角度，回来时不会突然跳转
 * ========================================================================== */
(function () {
  'use strict';

  var finePointer =
    window.matchMedia &&
    window.matchMedia('(hover: hover) and (pointer: fine)').matches &&
    (navigator.maxTouchPoints || 0) === 0;

  if (!finePointer) return;

  var RANGE = 0.7; // 屏幕左右边缘对应的旋转量（弧度），约 ±40°
  var rafId = 0;
  var lastRatio = 0.5;

  function apply() {
    rafId = 0;
    window.__CT_LOOK_YAW = (lastRatio - 0.5) * 2 * RANGE;
  }

  function onMouseMove(ev) {
    // 按住鼠标时（拖动旋转 / 按住绽放）不参与鼠标跟随
    if (ev.buttons) return;
    lastRatio = ev.clientX / Math.max(1, window.innerWidth);
    if (rafId) return;
    rafId = requestAnimationFrame(apply);
  }

  window.addEventListener('mousemove', onMouseMove, { passive: true });

  window.addEventListener('mouseleave', function () {
    // 停在当前已应用的角度，避免鼠标从侧边回来时突然转一大截
    window.__CT_LOOK_YAW = window.__CT_LOOK_APPLIED || 0;
  });

  // 触屏设备误入时的兜底：切换到粗指针就停用
  if (window.matchMedia) {
    var mq = window.matchMedia('(pointer: coarse)');
    var onChange = function () {
      if (mq.matches) window.__CT_LOOK_YAW = window.__CT_LOOK_APPLIED || 0;
    };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }
})();
