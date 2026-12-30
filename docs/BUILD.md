# 开发与发布

运行 `npm ci` 安装依赖，运行 `npm run dev` 启动开发服务器。发布前运行 `npm run typecheck`、`npm test` 和 `npm run build`。

## 第三视图与工作台回归

运行 `npm run preview` 后，在另一个终端用本机 Edge 验证。桌面测试使用免安装版首次启动时解压出的 `electron.exe`，会创建临时用户目录和本机模拟 API。

```powershell
node scripts/verify-review.mjs http://127.0.0.1:4173
node scripts/verify-review.mjs desktop 'C:\path\to\runtime\electron.exe'
```

## Windows 构建

准备解压后的 Electron 45.0.0 Windows x64 运行时，以及 PowerShell、Node.js、Python 和 .NET Framework 编译器。从仓库根目录运行：

```powershell
pwsh -File scripts/build-windows.ps1 -ElectronRuntime 'C:\path\to\electron'
```

构建结果位于 `releases/`。将版本变更提交到 `main` 后，使用发布脚本创建同版本 Git 标签及 Release，并上传 EXE：

```powershell
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
pwsh -File scripts/publish-windows.ps1 -Executable "releases/GraphMind-AI-v$version-win-x64.exe" -Latest
```

Git 推送使用本机凭据，Release 上传可使用 Git Credential Manager 或当前进程的 `GH_TOKEN`。

## Windows AI 设置

从应用顶部打开 API 设置，填写兼容 `/chat/completions` 的服务地址、密钥及所需模型。文本模型用于教学助手、求解解释与纠错，视觉模型用于用户主动发起的图纸分析。服务默认关闭，正式求解和评分由本地引擎完成。

## 历史版本

v1.0.0 保留原始源码历史，v1.0.5 保留完整的桌面源码快照。v1.0.1 至 v1.0.4 的标签指向归档说明，发布页保留原版 EXE。早期标为 v1.1.0 的 EXE 保存为历史预览。

[历史桌面运行代码](../archive/windows-shell/README.md) · [GitHub Releases](https://github.com/cr7cccc/graphmind-ai/releases)
