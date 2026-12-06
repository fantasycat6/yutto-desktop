# 架构设计

## 总览

```
┌──────────────────────────────────────────────────────────┐
│ Electron 主进程 (main.js)                                │
│  - 启动/停止 yutto serve（spawn，随机 token）            │
│  - JSON-RPC 客户端 (rpc.js) + 任务事件 → 渲染进程        │
│  - 单实例锁、系统托盘、运行锁、ASS 归档                  │
└───────────────┬──────────────────────┬───────────────────┘
                │ IPC                  │ JSON-RPC 2.0 / WS
┌───────────────▼──────────┐  ┌────────▼───────────────────┐
│ 渲染进程 (renderer/)     │  │ yutto serve (原版 yutto)   │
│  - 原生 HTML/CSS/JS      │  │  - 127.0.0.1:11223         │
│  - 浅色/深色主题         │  │  - 解析/下载/取消/进度     │
│  - 主界面 + 右侧抽屉     │  │  - 下载核心、混流、弹幕    │
└──────────────────────────┘  └────────────────────────────┘
```

## 为什么这样设计

原版 yutto 依赖 Rust 原生扩展（`yutto._core`、`biliass`）、多连接分块下载与 FFmpeg 子进程，无法在 Cloudflare Workers / D1 的沙箱里运行（无本地持久文件系统、无子进程、内存与 CPU 受限）。因此选择**原封调用**：保留 yutto 作为下载引擎，桌面壳只负责界面与进程管理。

官方 `yutto serve` 已提供完整的 JSON-RPC 2.0 WebSocket 接口（`src/yutto/server/`），包含 `server.authenticate`、`server.info`、`resolve.start`、`download.start`、`task.get/list/cancel/subscribe/unsubscribe`，以及带全局 `seq` 的实时事件回放。缺的只是前端。

## 关键文件

| 文件 | 职责 |
| --- | --- |
| `main.js` | 应用生命周期、托盘、单实例、进程管理、IPC、RPC 桥接、ASS 归档 |
| `preload.js` | 通过 `contextBridge` 暴露受限 API 给渲染进程 |
| `rpc.js` | JSON-RPC 客户端：请求/响应匹配、通知分发、断线回调 |
| `settings.js` | 配置读写（保存在 `userData/settings.json`）、默认路径解析（打包版走 `process.resourcesPath`） |
| `updater.js` | yutto 版本检查（PyPI）、一键更新（安装到 userData overlay）、回滚、PYTHONPATH 注入 |
| `renderer/index.html` | 界面结构：主区 + 设置/日志/帮助抽屉 |
| `renderer/app.js` | 界面逻辑：解析、目录识别、下载提交、任务渲染、事件处理 |
| `renderer/styles.css` | 主题变量与布局 |
| `scripts/test-rpc.js` | 不启动界面的 RPC 冒烟测试 |

## 通信与状态

- 渲染进程所有后端调用都经 `api.call(method, params)` → 主进程 `rpc:call` handler → `RpcClient.call()`。
- `rpc:call` 返回 `{ ok, result, error }`，不在 handler 里抛未捕获异常。
- WebSocket 断开时立即把状态同步为「未运行」；服务进程仍活着时 `rpc:call` 自动重连，不重复 spawn 抢端口。
- `child.on('exit')` 用闭包捕获子进程对象，旧进程延迟退出不会误关新连接（已修复的状态竞态）。
- 任务事件按全局 `seq` 去重，避免重订阅后重复渲染。

## 路径边界

- 打包后 `process.resourcesPath` 指向 `resources/`，内置 runtime 位于 `resources/runtime/`。
- 子进程 `cwd` 指向 runtime 目录而非 `__dirname`（避免 asar 内部路径）。
- 运行锁 `.running.pid` 写在 `app.getPath('userData')`，不写安装目录。
- 认证文件、下载目录、临时目录都由用户在设置里指定，默认落用户目录。
