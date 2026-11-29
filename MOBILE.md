# 手机端适配说明

本仓库是 Vite 打包后的产物（`index.html` + `assets/` + `mediapipe/` + `audio/`），没有源码工程，
因此手机端适配全部落在产物上：**新增 2 个文件 + 修改 index.html + 对 bundle 做 4 处最小化字符串补丁**。
所有改动都以「触屏设备」为开关（`<html class="ct-touch">`），**桌面端行为与原来完全一致**。

## 效果预览（390×844，真实渲染）

| 主页 | 设置（底部抽屉） |
| --- | --- |
| ![主页](docs/mobile-home.jpg) | ![设置抽屉](docs/mobile-settings.jpg) |

| 回忆相册（删除按钮常驻右上角） | 单指长按 → 星光绽放 |
| --- | --- |
| ![回忆相册](docs/mobile-album.jpg) | ![长按绽放](docs/mobile-bloom.jpg) |

## 一、交互映射

| 桌面端 | 手机端 | 实现方式 |
| --- | --- | --- |
| 滚轮缩放（OrbitControls 推拉相机） | **双指张开 = 拉近，双指收拢 = 拉远** | 沿用 OrbitControls 自带的 `touches.TWO = DOLLY_PAN`，本次只确保它不被新加的手势层干扰 |
| 按住鼠标（`onMouseDown` → `gesture = PINCH`）让星光绽放 | **单指长按 → 星光绽放**，松手结束 | `assets/mobile.js` 判定长按后，向应用根节点派发合成的 `mousedown` / `mouseup`，复用应用自身的绽放逻辑 |
| 鼠标拖动旋转 | 单指拖动旋转 | OrbitControls 自带，未改动 |
| 鼠标悬停相框 + 按住 → 相框飞到镜头前放大 2.5 倍 | **单指长按相框 → 同样放大**，同时粒子继续绽放 | 长按时把触点坐标持续写入应用的 `handData.x/y`（派发合成 `mousemove`，`buttons=1`），复用它原有的射线检测与放大逻辑；松手回到原位 |
| `:hover` 显示相册缩略图删除按钮 | 缩略图右上角常驻小圆钮 | `assets/mobile.css` 覆盖 |
| 摄像头手势识别（MediaPipe Hands） | **不可用 → 明确降级提示** | 见下一节 |

长按判定参数（`assets/mobile.js` 顶部常量）：

- `HOLD_MS = 180`：按住 180ms 就触发绽放（原实现 320ms，响应快 40%+）
  - 手指按下的**瞬间**就会出现一个半透明圆环（`is-charging`），并在 160ms 内收拢，
    所以即使判定只有 180ms，手感也不会觉得"没反应"
  - 可用地址栏参数临时调节：`?hold=150`（允许 80~800ms），方便按机型手感微调
- `MOVE_TOL = 14`：长按判定期间手指位移超过 14px 即判定为「拖动旋转」，不触发绽放，同时圆环消失
- 第二根手指按下时立即取消长按计时，保证双指缩放不受影响
- 轻点不会绽放：触屏浏览器在 `touchend` 后补发的合成 `mousedown/mouseup/mousemove` 会被拦截
- **相框放大**：长按时除了派发 `mousedown`，还会以 50ms 节流派发带 `buttons=1` 的 `mousemove`，
  把触点坐标写进 `handData.x/y`。桌面端相框放大就是「`handData.x/y` 射线命中 + `gesture=PINCH`」，
  所以手机端长按在相框上会走完全相同的逻辑：相框飞到镜头前并放大，
  同时 `gesture` 保持 `PINCH`，粒子绽放照常进行；松手（`mouseup`）后相框回到原位。
- **放大倍率按屏幕自适应**：桌面默认「距离 5、放大 2.5 倍」，这个倍率在 16:10 屏上刚好，
  但在竖屏手机上相框宽度会到屏宽的 157%（只能看到一部分）。因此手机端改成
  「距离 7 + 按宽高比反推倍率」，保证相框投影宽度约占屏宽 **78%**、四周留边完整显示：
  - 390×844 → 倍率 1.74
  - 320×568 → 倍率 2.12
  - 横屏 / 平板 → 倍率封顶 2.5（与桌面一致）
  - 桌面端不注入 `window.__CT_FRAME_*`，行为保持原样

## 二、摄像头手势：桌面端保留，手机端统一降级

摄像头手势识别依赖 MediaPipe Hands（`mediapipe/hands/*`，本地资源 20MB+）。
在真实 iPhone（iOS 18.7 / Safari，已开启 https）上实测：摄像头取流正常、引擎脚本已加载、
但 MediaPipe 的 wasm 初始化无法完成（`instantiateStreaming` 永久 pending，改用 arrayBuffer、
非 SIMD 构建、canvas 帧输入等方式均无效），因此手机端不做该功能。

- **手机端（iOS 与安卓一致）**：点击顶栏「手势控制（需要摄像头）」按钮时，弹出提示
  **「当前设备不支持摄像头手势，请使用触摸操作」**，不会加载 20MB 手势引擎
- **桌面端**：完全不受影响，摄像头手势识别仍按原逻辑工作（真机验证过 Chromium 与 WebKit 均可）
- 判断依据是「触屏设备」，因此手机、平板上的行为一致；带触屏的笔记本走桌面逻辑

> 之所以直接拦下而不是"试了再报错"：手机上引擎初始化会白等几十秒并占用内存，
> 给出明确提示对用户体验更友好。

## 三、改动清单

### 新增

- `assets/mobile.css`：手机端样式层，所有规则都限定在 `.ct-touch` 或窄屏媒体查询下
- `assets/mobile.js`：触屏适配层（长按绽放、合成鼠标事件拦截、HUD 打标、视口变化重算、
  手机端手势降级提示、轻提示组件）

### 修改

- `index.html`
  - `viewport` 增加 `viewport-fit=cover`、`maximum-scale=1`、`user-scalable=no`
  - 增加 `theme-color`、`apple-mobile-web-app-*`、内联 SVG favicon、`format-detection`
  - 增加早期内联脚本：探测触屏、写入 `__CT_TOUCH` / `__CT_DPR_CAP` / `__CT_CAM_Y` / `__CT_CAM_Z` / `__CT_HINT` / `__CT_DELETE_HINT`
  - 引入 `assets/mobile.css` 与 `assets/mobile.js`
  - 基础样式补充：`html,body{height:100%;overscroll-behavior:none}`、`#root{height:100%}`

### 打包产物 `assets/index-CZPyPNXc.js` 的 4 处补丁

补丁全部是「把写死的常量改成可被 `window.__CT_*` 覆盖」，桌面端不设置这些全局变量时行为不变：

| # | 原代码 | 补丁后 | 作用 |
| --- | --- | --- | --- |
| 1 | `children:"拖动旋转 · 滚轮缩放 · 按住鼠标让星光绽放"` | `children:window.__CT_HINT\|\|"…"` | 手机端提示文案换成「单指旋转 · 双指缩放 · 长按绽放」 |
| 2 | `dpr:[1,2]` | `dpr:[1,window.__CT_DPR_CAP\|\|2]` | 手机渲染像素比上限 1.5，减轻 GPU 压力 |
| 3 | `children:"支持 JPG / PNG / WEBP，…悬停可删除"` | `children:window.__CT_DELETE_HINT\|\|"…"` | 手机端文案改成「点右上角图标删除」 |
| 4 | `camera:{position:[0,1.5,22],fov:45}` | `camera:{position:[0,window.__CT_CAM_Y\|\|1.5,window.__CT_CAM_Z\|\|22],fov:45}` | 竖屏按屏幕比例把初始机位拉远/抬高，避免树顶被标题压住、底座出画 |

> 想回退：把表格右侧替换回左侧即可（4 处字符串都是唯一的）。
> 手势识别相关补丁（帧输入、摄像头等待次数）已全部回退，产物中不再残留。

## 四、手机端布局适配点

- **视口高度**：`h-screen` 在触屏下改用 `100dvh`，避免地址栏收起/展开导致的跳动
- **安全区**：HUD 容器 padding 叠加 `env(safe-area-inset-*)`，适配刘海/灵动岛/home 指示条
- **设置面板**：窄屏（≤640px）由右上角浮层改为**底部抽屉**（左右贴边、`max-height:56dvh`、内部滚动），
  入场动画从「右侧滑入」改为「下方滑入」，避免横向出界
- **回忆相册**：`w-72` 固定宽改为 `min(100vw - 24px, 18rem)`，320px 机型不再溢出
- **触控目标**：HUD 内按钮最小 40×40px；颜色选择器 40px 高；滑杆 34px 高
- **文案与字号**：标题窄屏降到 28px、提示条 10px、倒计时在 ≤380px 机型压缩内边距
- **横屏**：矮屏（≤520px 高）抽屉改贴底、隐藏底部提示条
- **长按系统行为**：`user-select:none`、`-webkit-touch-callout:none`、`-webkit-tap-highlight-color:transparent`，
  并拦截 `contextmenu`，避免长按选中文字/弹出系统菜单
- **转屏/地址栏变化**：监听 `orientationchange`、`visualViewport.resize`，节流后派发 `resize` 让 three.js 重新测量画布

## 五、验证方式

自动化验收（Edge headless + CDP 真实触摸事件 + 页面内合成 TouchEvent，共 **32 项**）覆盖：

- 触屏识别、文案替换、`data-ct` 打标、安全区、字号、触控目标尺寸
- 竖屏相机机位、`dpr` 上限 1.5、无横向溢出（390px / 320px / 横屏 844×390）
- 长按 → 绽放（画面差异 36%~64%）、松手退出、只触发一次
- 轻点不绽放、触屏补发的合成鼠标事件被拦截
- 双指张开画面亮部增大（拉近）、双指收拢画面亮部变小（拉远）、双指不误触发绽放
- 设置抽屉贴底不溢出、相册面板不溢出、删除按钮常驻可见 22×22px
- 桌面端：不启用触屏层、文案不变、机位不变、`dpr` 不压低、滚轮缩放仍然有效、无 JS 报错

手机端降级验收（iPhone / Android 两种 UA）：点「手势控制」→ 出现「当前设备不支持摄像头手势，请使用触摸操作」提示、
不加载任何 `mediapipe/` 资源、不出现摄像头预览、页面不崩；桌面端点同一按钮仍能正常开启手势识别。

手动验证建议（Chrome DevTools）：

1. 打开设备工具栏，选 iPhone 14 Pro 等机型（开启 Touch 模拟）
2. 双指缩放：DevTools 里按住 `Shift` 拖动可模拟双指捏合
3. 长按绽放：鼠标按住画面 0.4s 后保持
4. 横竖屏切换、滚动设置抽屉，确认无横向滚动条
5. 手势降级：设备模拟为 iPhone 后点顶栏摄像头按钮，应看到降级提示

本地预览（ES module 不能用 `file://` 直接打开，需要起个静态服务）：

```bash
# 在仓库根目录执行任选其一
python -m http.server 8317
# 或
npx serve .
```

电脑访问 `http://127.0.0.1:8317/`；手机与电脑同一局域网时可直接访问 `http://<电脑 IP>:8317/` 验证触摸交互。

> 低端机可追加 `?lite` 参数（应用原有能力）：粒子 6000→1500、雪花 4000→1500、关闭泛光后处理。
