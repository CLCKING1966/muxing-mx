# 幕星 MX

NAS（飞牛OS / fnOS）与 Windows 上的**聚合影视搜索 + 音乐搜索**平台。接入苹果CMS采集接口、Kazumi 规则、茶杯狐等影视源，以及 lx-music 风格音乐源脚本；支持在线播放、弹幕、高速下载。

## 界面预览

| 设置 · 主题外观 | 影视首页 · 聚合搜索 |
|:---:|:---:|
| <img src="docs/screenshots/01-settings-theme.jpg" width="420" alt="设置-主题外观"> | <img src="docs/screenshots/02-video-home.jpg" width="420" alt="影视首页"> |

| 音乐 · 唱片页歌词 | 网盘搜索 |
|:---:|:---:|
| <img src="docs/screenshots/03-music-disc.jpg" width="420" alt="音乐唱片页"> | <img src="docs/screenshots/04-pan-search.png" width="420" alt="网盘搜索"> |

| 检测更新 · GitHub | 关于 · 联系方式 |
|:---:|:---:|
| <img src="docs/screenshots/05-update-check.jpg" width="420" alt="检测更新"> | <img src="docs/screenshots/06-about.jpg" width="420" alt="关于页"> |

## 主要能力

- **影视聚合**：45 个默认片源并发搜索（CMS 采集接口 / Kazumi 番剧规则 / 茶杯狐）
- **智能合并**：同名作品（忽略标点、空格、大小写，年份兼容）合并为一条结果；详情可切换播放源与线路，当前源无地址时自动尝试下一个源
- **速度**：单次搜索 5 秒硬超时；慢源/坏源自动降权（连续失败静默 30 分钟，可单独点选强制搜索）；搜索/详情/音乐地址均有缓存
- **播放**：HLS 代理播放（自动重写 m3u8 与密钥，绕开跨域与 Referer）；支持断点续播、记忆音量、自动播放开关
- **弹幕**：Canvas 弹幕层（滚动/顶部/底部、字号、速度、透明度、显示区域、屏蔽词），兼容 danmu_api / dandanplay / FongMi 接口
- **下载**：HLS 多线程并发分片下载（8 并发）+ AES-128 解密；有 ffmpeg 时无损转封装 MP4，无 ffmpeg 也可用（输出 .ts）；音频下载保留 mp3/flac 等格式
- **音乐**：酷我搜索 + lx-music 自定义源脚本解析播放地址（内置星海 v3.2.12 主、野花 v1 备），128k/320k/FLAC 等音质，在线播放与下载；支持从外部 URL 安装更多脚本
- **主题**：深色 / 白色 / EVA 初号机（人物大图 + 机甲大图）/ 自定义（自己上传背景图与主视觉图、自己调色、深浅底、5 套预设配色）
- **液态玻璃特效**：毛玻璃 + 流动光斑 + 高光描边，设置 → 外观 可开关（默认开启）
- **设置**：外观 / 播放 / 弹幕 / 搜索与历史 / 片源管理 / 音乐源 / 下载设置 / 网络 / 关于

## 部署

### 飞牛OS（Docker Compose）

```bash
# 把项目放到 NAS，例如 /vol1/1000/docker/muxing
cd /vol1/1000/docker/muxing
docker compose up -d --build
# 访问 http://<NAS IP>:8787
```

也可以在飞牛OS 的 Docker → Compose → 新增项目 选择项目目录，使用目录里的 `docker-compose.yml`。
国内拉取慢时把 compose 的 `NODE_IMAGE` 改成 `docker.m.daocloud.io/library/node:22-alpine`。

### Windows 便携版（Win10 / Win11 64 位）

解压 `幕星MX-Windows-便携版.zip`，双击 `幕星MX/启动幕星MX.bat`，约 2 秒后自动以独立窗口打开 `http://localhost:8787`。详情见包内 `使用说明.txt`。

### 直接运行

需要 Node.js ≥ 18：

```bash
cd video-search
npm install
PORT=8787 node server/index.js
```

## 默认片源（45 个）

- **CMS 采集接口**：非凡资源、U酷资源、光速资源、无尽资源、360资源、金鹰资源、最大资源、量子资源、非凡资源(二)、樱花资源、极速资源、百度资源、茅台资源
- **Kazumi 规则**：Fantuan、7sefun、AGE、dalvdm、DM84、giriGiriLove、LMM、mgnacg
- **综合影视（备用）**：茶杯狐（cupfox.in）

在「设置 → 片源管理」可启停/增删/测试任意 CMS 接口，或导入 KazumiRules 官方规则（规则名 / JSON）。

## 音乐源

- 目录 `music-sources/`：`xinghai-music-source.js`（星海 v3.2.12，主）、`yehua-v1.js`（野花 v1，备）
- 在音乐页面点「音乐源管理」可查看状态、删除，或从外部 URL 安装新脚本
- 音乐搜索走酷我公开接口；播放地址由脚本解析（星海会返回中转地址）

## 弹幕

在「设置 → 弹幕」填入一个兼容 danmu_api 的地址即可（推荐 NAS 上用 Docker 部署开源项目 huangxd-/danmu_api），支持 `/api/v2/fongmi/danmaku` 与 dandanplay 风格 `/api/v2/search/episodes`。未填写时不加载弹幕。

## 目录结构

```
video-search/
├── server/          index.js 入口 + API；sources.js 聚合/缓存/健康降权；cupfox.js；kazumi.js；
│                    downloader.js 下载队列；music.js 音乐引擎；store.js 持久化；setup-proxy.js
├── public/          index.html / styles.css / app.js / theme/eva/（EVA 主题图）
├── music-sources/   音乐源脚本（星海、野花）
├── config/          sources.json 片源配置
├── data/            tasks.json 下载任务、source-health.json 源健康度、settings.json
├── downloads/       默认下载目录（Docker 中为 /downloads）
├── Dockerfile / docker-compose.yml / README.md
└── Windows 便携版见单独的 zip（内置 Node 运行时）
```

## 开源与许可

本项目免费、非商用开源，仅供个人学习与技术交流。请勿用于任何商业用途或违法场景。
大文件（exe / fpk）通过 GitHub Release 发布，详见 。

## 说明与致谢

- 参考/借鉴的开源项目：Predidit/Kazumi · Predidit/KazumiRules · 7788dev/PandaTv（片源清单）· cdyUuu/lx-music-xinghai-source · 野花音乐源 · huangxd-/danmu_api（弹幕接口规范）· HRuiCcc/RuiC-MusicDock（MIT，WebGL 液态球着色器与动态点阵，移植至 `public/webgl-ambient.js`）
- 视觉设计参考（未使用代码）：SorenNing/LVGlassEngine（玻璃质感参数思路）、iOS 27 设置页风格
- EVA 主题配图来自网络公开壁纸，仅用于个人学习与自用，版权归原作者所有
- 本项目不提供任何内容资源，片源由使用者自行配置；请遵守所在地区法律法规，仅用于合法用途

## 新功能

- **沉浸光景**：WebGL 液态球 + 动态点阵 + 折射光斑，随音乐律动；首页气泡与唱片页气泡可分别开关
- **液态玻璃 UI**：全套控件圆润玻璃质感，iOS 27 风格分组设置页、胶囊滑动切换、透明选中态
- **多端同步**：手机 / 电脑 / NAS 互为服务器，填地址 + 邀请码 + 一次性验证码（10 分钟有效）即可同步收藏、歌单、历史、设置、听歌与观影时间；自动显示本机 IP
- **听歌与观影计时**：毫秒级精准累计，只读不可改；每满 1 小时升 1 级，Lv.10 后逐级递增、无最高等级；支持导入其他软件的听歌时间，并随私人档案导出
- **音乐体验**：搜索自动补全、歌词中文翻译、光谱渐变歌词、黑胶 / 方图 / 旋转唱片 / 液态球四种封面、全音质档位（含 192kHz/24bit Hi-Res）
- **更新与安全**：首次启动签署免责声明、更新提示弹窗、电脑端后台热更新；NAS 端通过应用商店 FPK 更新

## 安卓 IOS推出决定

- **安卓**：安卓将在一个月之内推出（当前12/20）
- **IOS**：IPA自签版本  关于这个作者也不保证将在多久推出 作者将尽力制作


## 作者的话

这个软件是我的心血  我花费了很多时间和力气在这里  最近苦恼我的不止是IOS和安卓端的制作  还有软件的宣传  究竟该怎么样宣传才能获得很好的效果的确是一个很大的问题  我想让幕星活下来  有更好的路可以走  也有更多人可以看见他  这个软件  本身无广告  我也不打算拿他接广告  是我的唯一之作  是无法创建第二个的作品

—— 我真卜是萝莉控 · 2026-12-22 23:07

> 逐字歌词仍为行级时间戳近似算法，非字级精准同步；版本更新消息只在 GitHub Release 发布，大文件（exe/fpk）见 GitHub Release。
