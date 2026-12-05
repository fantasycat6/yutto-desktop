# yutto desktop 文档

给原版 [yutto](https://github.com/yutto-dev/yutto) 套一个桌面可视化界面，下载核心零重写。

## 文档索引

- [安装与运行](installation.md)：下载安装包、源码运行、环境要求、首次配置。
- [使用指南](usage.md)：主界面、解析与下载、多 P、选集范围、保存子目录。
- [功能说明](features.md)：主题、日志、托盘与后台续传、ASS 弹幕归档。
- [架构设计](architecture.md)：Electron 主进程 / 渲染进程 / yutto serve 的通信边界。
- [打包指南](build.md)：runtime 生成、electron-builder 配置、生成 exe。
- [常见问题](faq.md)：环境报错、登录、路径、续传。

## 一句话原理

Electron 主进程在本机启动原版 `yutto serve`（JSON-RPC 2.0 over WebSocket，只监听 127.0.0.1），前端通过本地 RPC 调用 `resolve.start` / `download.start` / `task.*`，实时事件按 `seq` 去重展示。所有下载、混流、弹幕转换仍由原版 yutto 完成。
