/* ============================================================================
 * 桌面端鼠标跟随旋转（水平 + 垂直）
 * ----------------------------------------------------------------------------
 * 需求：移动鼠标就能旋转场景（上下左右都跟随），不需要按住左键；
 *       按住左键让星光绽放的设定保持不变。
 *
 * 做法：把鼠标的横向/纵向位置换算成目标角度写入
 *         window.__CT_LOOK_YAW    水平（左右）
 *         window.__CT_LOOK_PITCH  垂直（上下）
 *       产物里的每帧旋转逻辑（index-*.js 中已打补丁）读取两者并平滑追赶，
 *       所以鼠标停在哪儿，场景就转到哪儿；鼠标不动就不再转。
 *
 * 约束：
 *   - 只在「精确指针 + 可悬停」设备启用（触屏设备由 mobile.js 接管）
 *   - 按住任何鼠标键（拖动旋转、按住绽放）时不参与，避免与 OrbitControls/绽放打架
 *   - 鼠标移出窗口时停在当前角度，回来时不会突然跳转
 * ========================================================================== */
(function () {
  'use strict';

  var finePointer =
    window.matchMedia &&
    window.matchMedia('(hover: hover) and (pointer: fine)').matches &&
    (navigator.maxTouchPoints || 0) === 0;

  if (!finePointer) return;

  var RANGE_YAW = 0.7; // 左右到屏幕边缘的旋转量（弧度），约 ±40°
  var RANGE_PITCH = 0.32; // 上下到屏幕边缘的旋转量（弧度），约 ±18°
  var rafId = 0;
  var ratioX = 0.5;
  var ratioY = 0.5;

  function apply() {
    rafId = 0;
    window.__CT_LOOK_YAW = (ratioX - 0.5) * 2 * RANGE_YAW;
    // 鼠标向上 → 场景上仰（负号让手感与直觉一致）
    window.__CT_LOOK_PITCH = -(ratioY - 0.5) * 2 * RANGE_PITCH;
  }

  function onMouseMove(ev) {
    // 按住鼠标时（拖动旋转 / 按住绽放）不参与鼠标跟随
    if (ev.buttons) return;
    ratioX = ev.clientX / Math.max(1, window.innerWidth);
    ratioY = ev.clientY / Math.max(1, window.innerHeight);
    if (rafId) return;
    rafId = requestAnimationFrame(apply);
  }

  window.addEventListener('mousemove', onMouseMove, { passive: true });

  window.addEventListener('mouseleave', function () {
    // 停在当前已应用的角度，避免鼠标从侧边回来时突然转一大截
    window.__CT_LOOK_YAW = window.__CT_LOOK_YAW_APPLIED || 0;
    window.__CT_LOOK_PITCH = window.__CT_LOOK_PITCH_APPLIED || 0;
  });

  // 触屏设备误入时的兜底：切换到粗指针就停用
  if (window.matchMedia) {
    var mq = window.matchMedia('(pointer: coarse)');
    var onChange = function () {
      if (!mq.matches) return;
      window.__CT_LOOK_YAW = window.__CT_LOOK_YAW_APPLIED || 0;
      window.__CT_LOOK_PITCH = window.__CT_LOOK_PITCH_APPLIED || 0;
    };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }
})();
