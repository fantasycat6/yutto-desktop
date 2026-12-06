# 安装与运行

## 方式一：Windows 安装包（推荐）

从仓库 [Releases](https://github.com/fantasycat6/yutto-desktop/releases) 下载最新版安装包（如 `yutto.Desktop.Setup.0.1.1.exe`），双击安装。

- NSIS 安装程序，可选安装目录、桌面与开始菜单快捷方式。
- **内置 Python 3.13 + yutto 2.3.1 + FFmpeg**，目标机器无需安装 Python、Node 或 FFmpeg。
- 首次运行 Windows 可能提示「未知发布者」（未做代码签名）：点「更多信息」→「仍要运行」。要消除提示需购买 EV 证书签名。

## 方式二：免安装版

下载 Release 里的 `yutto-Desktop-0.1.1-win-x64.zip`，解压后进入 `yutto Desktop` 目录，运行 `yutto Desktop.exe`。内容与安装包一致，解压即用。

## 方式三：源码运行

要求 Node.js 22+、npm。

```bash
npm install
npm start
```

Windows 下可直接双击 `start.cmd`：它会自动切到脚本目录、清除 `ELECTRON_RUN_AS_NODE`、缺依赖时执行 `npm install`。

> 若环境变量 `ELECTRON_RUN_AS_NODE=1` 存在，`electron .` 会被当成 Node 运行而打不开窗口。`start.cmd` 已处理；手动启动时用 `env -u ELECTRON_RUN_AS_NODE npm start`（Git Bash）或在 PowerShell 里先 `Remove-Item Env:ELECTRON_RUN_AS_NODE`。

源码运行默认使用工作目录 `.venv` 里的 yutto 2.3.1。若没有 `.venv`，会回退到 `runtime/`（打包用运行时）或系统 `python -m yutto`。

## 首次配置

1. 点顶栏 ⚙ 打开设置抽屉。
2. 确认「下载根目录」（默认 `D:/Media/Download/yutto`，不存在时回退到用户下载目录）。
3. 配置认证文件：推荐终端执行 `yutto auth login` 扫码登录，生成 `~/.config/yutto/auth.toml`（Windows 为 `%APPDATA%\yutto\auth.toml`），然后在设置里指向它。
   - **不要**在配置里存明文 SESSDATA / bili_jct Cookie。
4. 打包版已内置 Python 与 FFmpeg，「Python 可执行文件」「FFmpeg 路径」通常无需改动。

## 卸载与升级

- 安装包版：通过「设置 → 应用」卸载；升级直接装新版即可，用户配置保存在 `%APPDATA%\yutto-desktop`（`settings.json` 与运行锁）不会丢。
- 免安装版：删除解压目录即可；升级解压到新目录。
