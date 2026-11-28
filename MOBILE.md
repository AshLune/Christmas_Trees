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

| 手势识别（摄像头预览） | http 下的 HTTPS 提示 |
| --- | --- |
| ![手势识别](docs/mobile-gesture.jpg) | ![HTTPS 提示](docs/mobile-gesture-http.jpg) |

## 一、交互映射

| 桌面端 | 手机端 | 实现方式 |
| --- | --- | --- |
| 滚轮缩放（OrbitControls 推拉相机） | **双指张开 = 拉近，双指收拢 = 拉远** | 沿用 OrbitControls 自带的 `touches.TWO = DOLLY_PAN`，本次只确保它不被新加的手势层干扰 |
| 按住鼠标（`onMouseDown` → `gesture = PINCH`）让星光绽放 | **单指长按 → 星光绽放**，松手结束 | `assets/mobile.js` 判定长按后，向应用根节点派发合成的 `mousedown` / `mouseup`，复用应用自身的绽放逻辑 |
| 鼠标拖动旋转 | 单指拖动旋转 | OrbitControls 自带，未改动 |
| `:hover` 显示相册缩略图删除按钮 | 缩略图右上角常驻小圆钮 | `assets/mobile.css` 覆盖 |

长按判定参数（`assets/mobile.js` 顶部常量）：

- `HOLD_MS = 320`：按住 320ms 触发绽放
- `MOVE_TOL = 14`：长按判定期间手指位移超过 14px 即判定为「拖动旋转」，不触发绽放
- 第二根手指按下时立即取消长按计时，保证双指缩放不受影响
- 轻点不会绽放：触屏浏览器在 `touchend` 后补发的合成 `mousedown/mouseup/mousemove` 会被拦截

## 二、手势识别（摄像头）在手机端

桌面端的摄像头手势识别用的是 MediaPipe Hands（`mediapipe/hands/*`，本地资源约 24MB），
手机端与桌面端功能一致：点顶栏摄像头按钮 → 授权摄像头 → 手在画面里移动 / 张手 / 捏合。
针对手机补了以下四点：

| 手机端问题 | 处理方式 |
| --- | --- |
| 手机浏览器**只允许 https / localhost** 调用摄像头 | 非安全上下文下点击开关直接弹中文提示（说明需要 HTTPS），且**不再加载 24MB 引擎资源**；同时补齐 `navigator.mediaDevices` 桩，避免个别浏览器缺 API 时抛错 |
| 手机默认 `{video:true}` 可能给**后置相机 / 1080p**，推理明显变慢 | 适配层给 `getUserMedia` 补 `facingMode: 'user'` 与 `width/height` 的 `ideal 640×480`；机型拒绝 ideal 尺寸时自动退回 `{facingMode:'user'}` 重试 |
| 预览窗固定在右下角，与底部提示条 / home 指示条**重叠** | 上移到提示条之上（`bottom: safe-area + 52px`），画面由 192×144 缩到 **160×120**，按钮最小 40px |
| 授权被拒 / 摄像头被占用时只有一句"摄像头不可用" | 分别提示去站点设置开权限 / 关掉占用摄像头的 App |

桌面端不受影响：`assets/mobile.js` 在非触屏设备上直接 `return`，摄像头约束与预览布局都不改动。

### 手机上出问题怎么查

访问 `https://<站点>/?debug=1`，再点顶栏摄像头按钮，界面中间会弹出诊断面板（引擎加载失败/摄像头不可用时也会自动弹出），不会挡住右上角的摄像头/设置按钮。面板里能直接看到：

- `cameraApi`：摄像头 API 是否可用、是否被适配层接管
- `video=640x480 rs=4 playing`：视频流是否真的出帧（`w=0` 表示没拿到流）
- `engine=手势识别中 / 摄像头不可用`：应用侧的引擎状态
- `frames / results / noHand`：推理帧数、出结果数、没检测到手的手帧数
- `wasm / simd / webgl2 / offscreenGL`：底层能力
- `mpScript`：MediaPipe 脚本是否加载
- `errors`：捕获到的报错（脚本加载、getUserMedia、MediaPipe 初始化等）

面板带「复制」按钮，可以把文本贴给开发者。`noHand` 接近 `frames` 说明引擎在跑但没识别到手（光照、距离、手不在画面里）；`frames=0` 则是摄像头或引擎没起来。

> 手机上要用这个功能，页面必须是 **https**（GitHub Pages、任意 HTTPS 静态托管，或本机 `localhost`）。
> 局域网 `http://192.168.x.x` 下浏览器不会给摄像头权限，这是浏览器的安全策略，不是页面 bug。

## 三、改动清单

### 新增

- `assets/mobile.css`：手机端样式层，所有规则都限定在 `.ct-touch` 或窄屏媒体查询下
- `assets/mobile.js`：触屏适配层
  - 长按绽放、合成鼠标事件拦截、HUD 打标、视口变化重算
  - 摄像头取流约束（前置 + 640×480）、非 HTTPS 的 HTTPS 提示、权限/占用提示、轻提示组件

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

自动化验收（Edge headless + CDP 真实触摸事件 + 页面内合成 TouchEvent，共 **32 + 22** 项）覆盖：

**触控与布局（32 项）**

- 触屏识别、文案替换、`data-ct` 打标、安全区、字号、触控目标尺寸
- 竖屏相机机位、`dpr` 上限 1.5、无横向溢出（390px / 320px / 横屏 844×390）
- 长按 → 绽放（画面差异 36%~64%）、松手退出、只触发一次
- 轻点不绽放、触屏补发的合成鼠标事件被拦截
- 双指张开画面亮部增大（拉近）、双指收拢亮部变小（拉远）、双指不误触发绽放
- 设置抽屉贴底不溢出、相册面板不溢出、删除按钮常驻可见 22×22px
- 桌面端：不启用触屏层、文案不变、机位不变、`dpr` 不压低、滚轮缩放仍然有效、无 JS 报错

**手势识别（22 项）**

- 安全上下文 + 假摄像头：引擎逐帧推理（`__gestureDiag.frames`）、无 send 错误、视频流播放
- 取流约束确实被改写成 `facingMode: user` + `640×480`
- MediaPipe 资源全部来自本站 `/mediapipe/`
- 预览控件上移不压提示条、展开后 160×120 且不出屏
- 非 HTTPS：点击后弹 HTTPS 提示、**0 个 MediaPipe 请求**、页面不崩、不挂残缺预览框
- 桌面端回归：触屏层不启用、手势识别正常、预览仍在右下角 16px、无 JS 报错

手动验证建议（Chrome DevTools）：

1. 打开设备工具栏，选 iPhone 14 Pro 等机型（开启 Touch 模拟）
2. 双指缩放：DevTools 里按住 `Shift` 拖动可模拟双指捏合
3. 长按绽放：鼠标按住画面 0.4s 后保持
4. 横竖屏切换、滚动设置抽屉，确认无横向滚动条
5. 手势识别：`http://localhost:8317/`（localhost 属于安全上下文）点顶栏摄像头按钮即可

本地预览（ES module 不能用 `file://` 直接打开，需要起个静态服务）：

```bash
# 在仓库根目录执行任选其一
python -m http.server 8317
# 或
npx serve .
```

电脑访问 `http://127.0.0.1:8317/`；手机想连电脑调试时：

- **手势识别必须用 https**，局域网 http 地址会被浏览器禁用摄像头；
  可用 GitHub Pages 部署，或用隧道工具（cloudflared / ngrok）拿到一个 https 地址
- 若只想验证其它交互，手机直接访问 `http://<电脑 IP>:8317/` 即可
- 桌面 Chrome 临时豁免（仅调试用）：
  `chrome.exe --unsafely-treat-insecure-origin-as-secure=http://<电脑 IP>:8317`

> 低端机可追加 `?lite` 参数（应用原有能力）：粒子 6000→1500、雪花 4000→1500、关闭泛光后处理。
