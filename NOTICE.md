# 第三方素材说明

本仓库的**适配层代码与文档**以 [MIT](LICENSE) 许可发布，覆盖范围：

- `index.html`
- `assets/mobile.js`、`assets/mobile.css`
- `README.md`、`MOBILE.md`、`NOTICE.md`
- `gallery/*.jpg`（演示用示例照片，可自由替换）

以下内容**不在** MIT 许可范围内，版权归各自作者所有：

| 内容 | 来源 | 授权 |
| --- | --- | --- |
| `assets/index-*.js`、`assets/index-*.css` | 由上游项目构建生成的产物 | 归上游作者 |
| `mediapipe/` | [MediaPipe](https://github.com/google-ai-edge/mediapipe)（Google） | Apache-2.0 |
| `audio/christmas-by-ikson.mp3` | Ikson - Christmas | 归原作者，仅作演示用途 |

## 使用建议

- 将本仓库用于公开项目时，建议替换为自己的音乐与素材，或保留上方署名
- 商用前请自行确认上述第三方素材的授权条款
- 若删除了 `mediapipe/`，桌面端手势识别将不可用，其余功能不受影响
