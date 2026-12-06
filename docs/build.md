# 打包指南

## 产物

| 产物 | 路径 | 说明 |
| --- | --- | --- |
| NSIS 安装包 | `release/yutto Desktop Setup 0.1.1.exe` | 约 167 MB，可选安装目录 / 桌面 / 开始菜单快捷方式；发布到 GitHub 后文件名中的空格被规范化为点 |
| 免安装目录 | `release/win-unpacked/yutto Desktop.exe` | 约 240 MB，打包为 `yutto-Desktop-0.1.1-win-x64.zip`（约 216 MB）发布 |

> 版本历史：v0.1.0 为首个发布；v0.1.1 新增 yutto 版本检查与一键更新（overlay 机制，不改动内置运行时）。

两者都内置 Python 3.13 + yutto 2.3.1 + FFmpeg，目标机器不需要安装任何运行环境。

## 从源码打包

```bash
npm install
npm run build:dir    # 免安装目录
npm run build:win    # NSIS 安装包
```

`build.files` 只包含 `main.js` / `preload.js` / `rpc.js` / `settings.js` / `renderer/**/*` / `package.json`。`assets/` 与 `runtime/` 通过 `extraResources` 复制到 `resources/`。

## 准备 runtime（首次或升级 yutto 时）

`runtime/` 约 181 MB，**不入库**（见 `.gitignore`）。它是可重定位的 Python runtime：

```
runtime/
├── python/                 # Python 3.13 根目录（含 DLLs、Lib、python.exe）
│   └── Lib/site-packages/  # yutto 2.3.1 及其依赖（含 Rust 原生扩展 .pyd）
└── bin/
    └── ffmpeg.exe          # FFmpeg
```

生成步骤（Windows）：

1. 取一份 Python 3.13 的完整安装目录，复制到 `runtime/python/`（需包含 `python.exe`、`DLLs/`、`Lib/`）。
2. 在该 Python 中安装 yutto 2.3.1：
   ```bash
   runtime/python/python.exe -m pip install yutto==2.3.1
   ```
   依赖会装到 `runtime/python/Lib/site-packages/`（biliass、pydantic-core 等原生扩展一并安装）。
3. 把 `ffmpeg.exe` 复制到 `runtime/bin/ffmpeg.exe`。
4. 验证可重定位（从任意目录执行）：
   ```bash
   runtime/python/python.exe -m yutto serve -h
   runtime/bin/ffmpeg.exe -version
   ```

注意：不要直接用 `.venv` 打包。venv 的 `pyvenv.cfg` 写死了基础 Python 的绝对路径，搬到目标机就失效。

## 图标

`npm run runtime:icon` 运行 `scripts/make_icon.py`，纯标准库生成：

- `assets/tray.ico`：16/32/48/64 多尺寸，Windows 托盘显示稳定。
- `assets/app.ico`：最大 256 px，满足安装包图标要求。
- `assets/tray.png`：ICO 加载失败时的兜底。

安装包图标要求 ≥256 px，因此与托盘图标分开生成。

## 已处理的打包要点

1. `assets/` 与可重定位 `runtime/` 都通过 `extraResources` 随包分发。
2. 托盘图标用多尺寸 ICO，避免 Windows 托盘显示异常。
3. 运行锁写在 `userData`，安装在 `Program Files` 也能写。
4. 子进程 cwd 指向 runtime 目录，避免指向 asar 内部导致 Python 起不来。
5. 安装包图标与托盘图标分开（256 px vs 64 px）。
6. 若 electron-builder 因旧目录清理失败，可把 `build.directories.output` 换到新目录（如 `release`）后重跑。

## 验证打包结果

```bash
# 内置运行时
release/win-unpacked/resources/runtime/python/python.exe -m yutto serve -h
release/win-unpacked/resources/runtime/bin/ffmpeg.exe -version

# 资源
ls release/win-unpacked/resources/assets/

# 启动冒烟（无 GUI 环境可加 --disable-gpu --no-sandbox）
"release/win-unpacked/yutto Desktop.exe"
```

## 代码签名

当前产物未做代码签名，Windows 首次运行会提示「未知发布者」。消除提示需购买 EV 证书并用 electron-builder 配置签名。
