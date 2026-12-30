# Agent 协作台

Windows 上的多助手工作台。把一项任务分给 Codex、Antigravity 和 WorkBuddy，在同一张蓝图里查看每个助手的分工、提交的文件和仍待核对的需求。

![校园场地预约示例中，三个助手分别负责规则、交互、数据和文档，合并后有六个文件等待验收。](docs/overview.png)

## 一次协作怎样交付

以校园场地预约页为例。Codex 处理预约冲突和候补规则，Antigravity 开发页面交互，WorkBuddy 负责本地数据和文档。三方合并了 6 个文件，仍要逐项验收。

| 在协作蓝图中 | 可以核对什么 |
| --- | --- |
| 进展 | 点开成员卡，把分工与实际提交的文件对应起来。 |
| 回放 | 拖动四条时间轨道，点红色标记回看工具失败。在时间滑杆上用方向键逐毫秒定位。 |
| 成果对比 | 对照计划文件、留存版本和失败记录。后续有了新回复，早先的失败记录仍会保留。 |
| 需求核对 | 关联需求、负责人、文件和验证证据。对有明确归属的文件可单独发起修改。 |
| 交接稿 | 从本机记录生成草稿，编辑确认后再复制。确认文稿与验收任务分开记录。 |

![协作蓝图回放界面的三条成员轨道和检查合并轨道](docs/replay.png)

这两张图来自一次脱敏实测的回放，画面已裁去侧栏。最后一份提交和本机合并相隔 44 毫秒，回放可以分别查看这两个时刻。该时间差只描述这一轮操作。

## 从源码运行

适用于 Windows x64、PowerShell 7 和 Node.js 24。验证使用 Node.js 24.22.3。进入仓库根目录，使用 npm 安装扫描版 PDF 预览所需的本机依赖。

```powershell
npm install --prefix ./vendor --omit=dev --ignore-scripts --no-audit --no-fund
./Open-AgentDesk.ps1
```

脚本在本机启动服务并打开浏览器。默认端口为 `127.0.0.1:47339`。同机已有正式版在运行时，请勿同时启动另一个副本。关闭网页后，后台服务可能仍在运行。

需要调用助手时，请先安装并登录相应的官方客户端或 CLI。可在启动前设置以下环境变量，值为本机可执行文件路径。

| 助手 | 环境变量 |
| --- | --- |
| Codex | `AGENT_DESK_CODEX` |
| Antigravity | `AGENT_DESK_AGY` |
| WorkBuddy | `AGENT_DESK_WORKBUDDY` |

只回看蓝图或在本机整理交接稿不会发起新任务。派发任务或确认单模块追改可能消耗所用服务的额度。提交前请核对工作目录、文件权限和发送给服务商的内容。

### 可选的桌面程序

准备 WebView2 Runtime、.NET Framework 4.x 的 64 位 C# 编译器，以及 [Microsoft.Web.WebView2 1.0.3912.50](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3912.50) 的 NuGet 包。把下载的包放在 `tools/microsoft.web.webview2.1.0.3912.50.nupkg`，或用 `-WebViewPackage` 指向它。完成上面的 npm 依赖安装后执行以下命令。

```powershell
./Build-Desktop.ps1
./AgentDesk.exe
```

构建会在本地生成桌面程序和工作进程，复制 Node 运行时与 WebView2 文件。基础运行无需执行 `Install-Desktop.ps1`。该脚本用于创建桌面快捷方式，附加 `-ConnectClients` 会修改本机客户端的 MCP 配置。

## 验证与开发

以下命令使用测试夹具验证蓝图、回放和交接稿。界面用例另需 Microsoft Edge 和 Playwright，可用 `AGENT_DESK_PLAYWRIGHT` 指定已安装的 Playwright 模块路径。

```powershell
node --test --test-concurrency=3 --test-timeout=45000 blueprint-facts-test.mjs blueprint-review-test.mjs blueprint-review-boundary-test.mjs blueprint-notes-api-test.mjs blueprint-tracks-test.mjs
node --test --test-timeout=45000 studio-ui-test.mjs
```

- `server.mjs`、`broker.mjs`、`providers.mjs` 负责本机服务、任务调度和助手调用。
- `blueprint*.js`、`blueprint*.mjs`、`blueprint*.css` 负责进展、回放、核对界面和本地记录。
- `Desktop.cs` 与 `AgentRun.cs` 分别实现桌面窗口和进程管理。

## 数据与依赖

本地数据放在 `.local/` 下。请勿分享这个目录、带访问标识的本机地址、账号配置、会话数据库、工作区文件或私人附件。用量分析可读取本机已有的用量记录。实际派发给助手的任务由相应客户端处理。只在可信目录中运行代码，对自动执行和自我更新保持人工复核。

仓库保留 [Marked](vendor/marked-LICENSE.txt)、[DOMPurify](vendor/purify-LICENSE.txt)、[highlight.js](vendor/highlight-LICENSE.txt)、[PDF.js](vendor/pdfjs-LICENSE.txt)、[CMap](vendor/cmaps/LICENSE) 和 [WebView2](vendor/WebView2-LICENSE.txt) 的许可及声明。扫描页预览使用 [@napi-rs/canvas](https://github.com/Brooooooklyn/canvas)。第三方标志用于识别对应的客户端。客户端、账号、运行数据库和已编译的桌面安装文件均需在本机准备或生成。
