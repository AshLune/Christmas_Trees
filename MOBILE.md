# 手机端适配与部署说明

原始项目是桌面版 Vite 构建产物（`index.html` + `assets/` 打包文件），本项目在其上做了手机端适配，
并保持桌面端体验不变。所有改动都落在 `assets/mobile.js`、`assets/mobile.css`、`index.html`
以及对打包产物的少量字符串补丁上。

## 一、交互映射

| 桌面端 | 手机端 | 实现 |
| --- | --- | --- |
| 按住鼠标 → 星光绽放 | 单指长按 180ms → 绽放 | `mobile.js` 向 `#root > div` 派发合成 `mousedown`/`mousemove`/`mouseup`，复用应用原有逻辑 |
| 悬停相框 + 按住 → 相框放大 | 单指长按相框 → 放大 | 长按时把触点坐标写入 `handData.x/y`（`buttons=1` 保持 `gesture=PINCH`），沿用其射线检测 |
| 滚轮缩放 | 双指缩放 | OrbitControls 自带 `touches.TWO = DOLLY_PAN` |
| 鼠标拖动旋转 | 单指拖动旋转 | OrbitControls 自带 |
| 摄像头手势识别（张开绽放 / 握拢收紧 / 捏住看相框） | **不可用**，点击时提示「当前设备不支持摄像头手势，请使用触摸操作」 | 手机端不加载 MediaPipe，点击直接 toast |
| 进入后自动播放音乐 | 同左（受浏览器自动播放策略限制，需首次点击） | `mobile.js` 在首次触摸里对 `window.__christmasAudio` 取消静音并 `play()` |

长按参数：`HOLD_MS = 180`（`?hold=150` 可临时调整，80~800ms）、`MOVE_TOL = 14px`；
按下瞬间出现蓄力圆环，判定到点转绽放环；轻点不触发、拖动取消；触屏补发的合成 `mouse*` 被拦截。

## 二、手机端渲染与桌面完全一致

| 项 | 桌面 | 手机 |
| --- | --- | --- |
| 场景内容 | 6000 粒子 / 220 礼盒 / 220 铃铛 / 1400 星点 / 4000 雪 | 同左 |
| 后处理 | RenderPass + EffectPass（泛光 + 暗角） | 同左 |
| 泛光参数 | levels 8 / resolutionScale 0.5 / intensity 0.85 | 同左 |
| 渲染像素比 | `min(devicePixelRatio, 2)` | 同左（3x 屏也是 2.0） |

唯一性能措施是渲染上限 **60fps**（产物补丁 `__CT_FPS_CAP`）：只避免 120Hz 机型重复渲染同一帧，
不改变任何像素。手机端 `powerPreference: "high-performance"`。

> 原版没有任何自动手机降级：`lite` 相关判断只读 URL 上的 `?lite`，不是设备检测。
> 本项目不做自动 lite——需要轻量档时手动加 `?lite=1`。

## 三、文件结构

```
index.html              入口（触屏探测内联脚本 + 少量全局样式）
assets/index-*.js       打包产物（内容哈希命名；含 16 处字符串补丁）
assets/index-*.css      Tailwind 产物（未改动）
assets/mobile.js        触屏层：长按绽放 / 事件守卫 / HUD 打标 / 视口重算 / 降级提示
assets/mobile.css       手机端样式：安全区、抽屉、相册、蓄力环、toast
gallery/                回忆相册的示例照片（通过 window.__CT_GALLERY 指定）
audio/                  背景音乐
mediapipe/              摄像头手势引擎（仅桌面端按需加载）
```

打包产物的 16 处补丁，全部是「写死常量 → `window.__CT_*` 可配」，不设变量时保持原行为：

1. 底部提示文案（手机端注入 / 桌面端兜底） 2. 渲染像素比上限 3. 相册删除提示文案
4. 初始机位（竖屏拉远抬高） 5. 相框放大距离 6. 相框放大倍率 7. 暴露 R3F store
8. GPU 档位 9. 渲染循环 60fps 上限 10. 暴露后处理 composer 11. 摄像头按钮移入相册容器
12. 五角星改为单尖端朝上 13. 相册卡片圆角与相机卡统一 14. 移除指针处的 3D 圆环
15. 光标层 z-index 提到 HUD 之上 16. 默认相册图 `XP` 可被 `window.__CT_GALLERY` 覆盖

UI 层面的两处调整用 CSS 完成，不改产物：隐藏右上角模式卡片（`display:none`）、
摄像头按钮绝对定位到相册按钮右侧 14px。

## 四、验证与调试

页面内只读调试接口（控制台）：

```js
__CT.isTouch    // 是否启用触屏层
__CT.blooms     // 绽放触发次数
__CT.suppressed // 被拦截的合成鼠标事件数
__CT.dpr        // 当前渲染像素比
__CT.fpsCap     // 渲染上限
```

验收结论：手机端与桌面端各 33 项回归（触屏识别、布局、长按、双指缩放、桌面滚轮、无报错）
全部通过；渲染一致性逐项比对通过（泛光参数、后处理、像素比与桌面相同）。

## 五、本地预览

ES module 不能用 `file://` 直接打开，需要一个静态服务：

```bash
python -m http.server 8317
# 或 npx serve .
```

电脑访问 `http://127.0.0.1:8317/`；手机与电脑同一局域网时可访问 `http://<电脑IP>:8317/`。

## 六、已知限制

- 手机端不支持摄像头手势：iOS Safari 上 MediaPipe wasm 初始化无法完成（`instantiateStreaming`
  永久 pending），安卓端不做单独实现，两端统一降级提示。
- 手势引擎资源（`mediapipe/`，约 24MB）仅为桌面端保留，手机端不会加载。
