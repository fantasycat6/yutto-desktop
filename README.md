# yutto desktop

[![Release](https://img.shields.io/github/v/release/fantasycat6/yutto-desktop)](https://github.com/fantasycat6/yutto-desktop/releases)
[![Platform](https://img.shields.io/badge/platform-Windows-blue)](https://github.com/fantasycat6/yutto-desktop/releases)

给原版 [yutto](https://github.com/yutto-dev/yutto) 套一个桌面可视化界面。**下载核心零重写**：Electron 主进程在本机启动 `yutto serve`，前端通过本地 JSON-RPC WebSocket 调用解析、下载、取消、进度与产物接口。

> 本仓库是 yutto 的**非官方桌面封装**（独立仓库），下载核心来自 [yutto-dev/yutto](https://github.com/yutto-dev/yutto)，版权归其作者所有。

## 下载

从 [Releases](https://github.com/fantasycat6/yutto-desktop/releases) 获取：

- **安装包**：`yutto.Desktop.Setup.0.1.1.exe` — 双击安装，约 167 MB。
- **免安装版**：`yutto-Desktop-0.1.1-win-x64.zip` — 解压即用，约 216 MB。

两者都**内置 Python 3.13 + yutto 2.3.1 + FFmpeg**，目标机器无需安装任何运行环境。

## 亮点

- 主界面只保留下载流程；设置 / 日志 / 帮助收进右侧抽屉，清爽整洁。
- 浅色 / 深色主题，默认浅色，可保存。
- 系统托盘常驻，关窗不中断下载；左键切换窗口，右键「打开应用 / 退出」。
- 多 P 视频自动识别批量、选集范围可填。
- 保存子目录自动识别 + 可逐条 / 批量修改。
- 断点续传（沿用 yutto 原生能力）、实时进度（MB/s）、ASS 弹幕可选归档。
- **yutto 版本检查与一键更新**：设置页顶部检查 PyPI 新版，一键更新装到用户目录的 overlay（不改内置运行时、无需管理员权限），可随时恢复内置版本。

## 快速开始

1. 安装并打开程序，点顶栏 ⚙ 确认下载根目录与认证文件。
2. 推荐终端执行 `yutto auth login` 扫码登录，在设置里指向生成的 auth.toml。**不要**在配置里放明文 Cookie。
3. 点顶栏「启动服务」，状态变「运行中」。
4. 粘贴 B 站链接 → 解析 → 勾选分集 → 下载选中。

详细步骤见 [安装与运行](docs/installation.md) 和 [使用指南](docs/usage.md)。

## 文档

| 文档 | 内容 |
| --- | --- |
| [文档索引](docs/README.md) | 全部文档导航 |
| [安装与运行](docs/installation.md) | 安装包、源码运行、首次配置 |
| [使用指南](docs/usage.md) | 主界面、多 P、选集范围、保存子目录 |
| [功能说明](docs/features.md) | 主题、日志、托盘续传、ASS 归档、安全 |
| [架构设计](docs/architecture.md) | 进程边界、RPC 通信、关键文件 |
| [打包指南](docs/build.md) | runtime 生成、electron-builder、exe 产物 |
| [常见问题](docs/faq.md) | 启动、解析、下载、打包排障 |

## 源码运行

要求 Node.js 22+。Windows 可直接双击 `start.cmd`。

```bash
npm install
npm start
```

源码运行默认使用 `.venv` 里的 yutto 2.3.1；打包版使用内置 runtime。详见 [安装与运行](docs/installation.md)。

## 验证

```bash
npm run test:rpc    # 临时启动 yutto serve，验证 server.info / task.list
npm run build:dir   # 生成免安装目录并检查资源
```

## 许可与致谢

本项目是 yutto 的非官方桌面封装。下载核心、解析器与弹幕转换均来自 [yutto-dev/yutto](https://github.com/yutto-dev/yutto)，版权归其作者所有。本仓库仅包含桌面壳代码与文档。
