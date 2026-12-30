using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: System.Reflection.AssemblyVersion("2.1.0.0")]
[assembly: System.Reflection.AssemblyFileVersion("2.1.0.0")]
[assembly: System.Reflection.AssemblyProduct("Agent 协作台")]

internal sealed class Desktop : Form
{
    private static bool isolatedSmoke;
    private const string WindowName = "Agent 协作台";
    private static readonly Color DeskBackColor = Color.FromArgb(245, 246, 241);
    private static readonly Color HudBackColor = Color.FromArgb(11, 12, 16);
    private const int WmNcLButtonDown = 0xA1;
    private static readonly IntPtr HtCaption = new IntPtr(2);
    private const int WsMinimizeBox = 0x00020000;
    private const int DwmwaWindowCornerPreference = 33;
    private const int DwmwcpRound = 2;
    private static readonly string Folder = AppDomain.CurrentDomain.BaseDirectory;
    private static readonly string State = Path.Combine(Folder, ".local");
    private static readonly IntPtr PerMonitorV2 = new IntPtr(-4);
    private static readonly HttpClient LocalClient = new HttpClient(new HttpClientHandler { UseProxy = false, AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(1) };
    private readonly Label status = new Label { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter };
    private readonly bool smokeTest;
    private WebView2 view;
    private Rectangle previousBounds;
    private FormWindowState previousWindowState;
    private bool hudDrawerOpen;

    [DllImport("user32.dll")] private static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] private static extern IntPtr GetWindowDpiAwarenessContext(IntPtr window);
    [DllImport("user32.dll")] private static extern bool AreDpiAwarenessContextsEqual(IntPtr first, IntPtr second);
    [DllImport("user32.dll")] private static extern uint GetDpiForWindow(IntPtr window);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr FindWindow(string className, string name);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] private static extern bool ReleaseCapture();
    [DllImport("user32.dll")] private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);
    [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    protected override CreateParams CreateParams
    {
        get
        {
            var cp = base.CreateParams;
            cp.Style |= WsMinimizeBox;
            return cp;
        }
    }

    private void ApplyRoundedCorners()
    {
        try
        {
            int pref = DwmwcpRound;
            DwmSetWindowAttribute(Handle, DwmwaWindowCornerPreference, ref pref, sizeof(int));
        }
        catch (Exception error) { Trace.TraceWarning(error.Message); }
    }

    [STAThread]
    private static void Main(string[] args)
    {
        try { SetProcessDpiAwarenessContext(PerMonitorV2); } catch (EntryPointNotFoundException error) { Trace.TraceWarning(error.Message); }
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        isolatedSmoke = Array.IndexOf(args, "--isolated-smoke") >= 0;
        bool first;
        using (var instance = new Mutex(true, @"Local\AgentDeskDesktop" + (isolatedSmoke ? "Test" : ""), out first))
        {
            if (!first)
            {
                IntPtr window = FindWindow(null, WindowName);
                if (window != IntPtr.Zero) { ShowWindow(window, 9); SetForegroundWindow(window); }
                return;
            }
            Application.Run(new Desktop(isolatedSmoke || Array.IndexOf(args, "--smoke-test") >= 0));
        }
    }

    private Desktop(bool smokeTest)
    {
        this.smokeTest = smokeTest;
        Text = WindowName;
        Icon = System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        AutoScaleDimensions = new SizeF(96, 96);
        AutoScaleMode = AutoScaleMode.Dpi;
        StartPosition = FormStartPosition.CenterScreen;
        MinimumSize = new Size(560, 420);
        ClientSize = new Size(1160, 790);
        BackColor = DeskBackColor;
        status.ForeColor = Color.FromArgb(26, 43, 37);
        status.Font = new Font("Microsoft YaHei UI", 12);
        status.Text = "正在打开协作台…";
        Controls.Add(status);
        Shown += OpenRoom;
    }

    private async void OpenRoom(object sender, EventArgs e)
    {
        try
        {
            string url = await OpenService();
            if (IsDisposed) return;
            view = new WebView2 { Dock = DockStyle.Fill, Visible = false, AllowExternalDrop = true, DefaultBackgroundColor = BackColor };
            Controls.Add(view);
            var environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(State, "WebView2"), null);
            if (IsDisposed) return;
            await view.EnsureCoreWebView2Async(environment);
            if (IsDisposed) return;
            var browser = view.CoreWebView2;
            browser.Settings.AreDefaultContextMenusEnabled = false;
            browser.Settings.AreDevToolsEnabled = false;
            browser.Settings.AreHostObjectsAllowed = false;
            browser.Settings.IsGeneralAutofillEnabled = false;
            browser.Settings.IsPasswordAutosaveEnabled = false;
            browser.NavigationStarting += (source, args) => { args.Cancel = !args.Uri.StartsWith(url, StringComparison.Ordinal); };
            browser.NewWindowRequested += (source, args) => {
                args.Handled = true;
                Uri target;
                if (args.IsUserInitiated && Uri.TryCreate(args.Uri, UriKind.Absolute, out target) && (target.Scheme == Uri.UriSchemeHttps || target.Scheme == Uri.UriSchemeHttp) && !target.IsLoopback && String.IsNullOrEmpty(target.UserInfo))
                    Process.Start(new ProcessStartInfo(args.Uri) { UseShellExecute = true });
            };
            browser.PermissionRequested += (source, args) => { args.State = CoreWebView2PermissionState.Deny; };
            browser.WebMessageReceived += async (source, args) => {
                if (!args.Source.StartsWith(url, StringComparison.Ordinal)) return;
                if (args.WebMessageAsJson == "\"monitor\"") await ToggleMonitor();
                if (args.WebMessageAsJson == "\"hud-drawer-open\"") SetHudDrawer(true);
                if (args.WebMessageAsJson == "\"hud-drawer-close\"") SetHudDrawer(false);
                if (args.WebMessageAsJson == "\"drag\"" && TopMost)
                {
                    ReleaseCapture();
                    SendMessage(Handle, WmNcLButtonDown, HtCaption, IntPtr.Zero);
                }
                if (args.WebMessageAsJson == "\"workbuddy-login\"") OpenWorkBuddyLogin();
                if (args.WebMessageAsJson == "\"open-comparison\"") OpenComparison();
                if (args.WebMessageAsJson == "\"pick-workspace\"") await ChooseTaskWorkspace(browser);
                Match open = Regex.Match(args.WebMessageAsJson, "\\A\"open-project:([a-f0-9-]{36})\"\\z", RegexOptions.IgnoreCase);
                if (open.Success) await ShowProject(url, open.Groups[1].Value);
            };
            browser.NavigationCompleted += async (source, args) => {
                if (IsDisposed) return;
                if (!args.IsSuccess)
                {
                    if (view.Visible && args.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled)
                    {
                        Trace.TraceInformation("Navigation canceled while the room remains open.");
                        return;
                    }
                    status.Text = "本机界面加载失败，请重新打开协作台。\n" + args.WebErrorStatus;
                    status.Visible = true;
                    status.BringToFront();
                    if (smokeTest) RecordSmokeFailure("navigation:" + args.WebErrorStatus);
                    return;
                }
                view.Visible = true;
                view.BringToFront();
                status.Visible = false;
                if (smokeTest)
                {
                    try { await VerifyRoom(browser); }
                    catch (Exception error)
                    {
                        Trace.TraceError(error.ToString());
                        if (!IsDisposed) RecordSmokeFailure("checks:" + error.GetType().Name);
                    }
                }
            };
            browser.Navigate(url);
        }
        catch (Exception error)
        {
            if (!IsDisposed) status.Text = "协作台无法启动，请确认运行文件和 WebView2 Runtime 齐全。\n" + error.Message;
            if (smokeTest && !IsDisposed) RecordSmokeFailure("startup:" + error.GetType().Name);
        }
    }

    private static string ReportPath()
    {
        string parent = Path.GetFullPath(Path.Combine(Folder, ".."));
        foreach (string part in new[] { "docs", "AgentDesk-2.1", "实测对照.html" })
        {
            parent = Path.Combine(parent, part);
            if ((File.GetAttributes(parent) & FileAttributes.ReparsePoint) != 0)
                throw new IOException("报告位置包含链接，请核对安装目录。");
        }
        return parent;
    }

    private void OpenComparison()
    {
        try
        {
            Process.Start(new ProcessStartInfo(ReportPath()) { UseShellExecute = true });
        }
        catch (Exception error)
        {
            MessageBox.Show(this, "无法打开本机实测报告，请检查同级 docs 目录与网页默认打开方式。\n" + error.Message, WindowName, MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }

    private void OpenWorkBuddyLogin()
    {
        string executable = Path.Combine(Folder, "tools", "codebuddy.exe");
        if (!File.Exists(executable)) { MessageBox.Show(this, "缺少腾讯官方 WorkBuddy Code CLI。", WindowName); return; }
        try { Process.Start(new ProcessStartInfo(executable) { WorkingDirectory = Path.Combine(State, "workspace"), UseShellExecute = true }); }
        catch (Exception error) { MessageBox.Show(this, error.Message, WindowName); }
    }

    private async Task ChooseTaskWorkspace(CoreWebView2 browser)
    {
        using (var picker = new FolderBrowserDialog())
        {
            picker.Description = "选择允许协作助手在任务中编辑的项目文件夹";
            picker.ShowNewFolderButton = false;
            picker.SelectedPath = Path.GetDirectoryName(Folder.TrimEnd(Path.DirectorySeparatorChar));
            if (picker.ShowDialog(this) != DialogResult.OK) return;
            string encoded = Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(picker.SelectedPath));
            await browser.ExecuteScriptAsync("window.setAgentDeskWorkspace(new TextDecoder().decode(Uint8Array.from(atob('" + encoded + "'), c => c.charCodeAt(0))))");
        }
    }

    private void SetHudDrawer(bool open)
    {
        if (!TopMost || hudDrawerOpen == open) return;
        hudDrawerOpen = open;
        var screen = Screen.FromControl(this).WorkingArea;
        int rightEdge = Right;
        int targetW = Logical(open ? 376 : 96);
        int targetH = Logical(open ? 416 : 332);
        int targetX = Math.Max(screen.Left + Logical(8), Math.Min(rightEdge - targetW, screen.Right - targetW - Logical(8)));
        int targetY = Math.Max(screen.Top + Logical(8), Math.Min(Top, screen.Bottom - targetH - Logical(8)));
        MinimumSize = new Size(Logical(84), Logical(240));
        SetBounds(targetX, targetY, targetW, targetH);
        ApplyRoundedCorners();
    }

    private async Task ToggleMonitor()
    {
        if (view == null || view.CoreWebView2 == null) return;
        if (!TopMost)
        {
            previousWindowState = WindowState;
            previousBounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            WindowState = FormWindowState.Normal;
            hudDrawerOpen = false;
            var screen = Screen.FromControl(this).WorkingArea;
            ShowInTaskbar = true;
            FormBorderStyle = FormBorderStyle.None;
            TransparencyKey = Color.Empty;
            BackColor = HudBackColor;
            view.DefaultBackgroundColor = HudBackColor;
            MinimumSize = new Size(Logical(84), Logical(240));
            Size = new Size(Logical(96), Logical(332));
            Location = new Point(screen.Right - Width - Logical(14), screen.Top + (screen.Height - Height) / 2);
            TopMost = true;
            ApplyRoundedCorners();
            Activate();
        }
        else
        {
            TopMost = false;
            hudDrawerOpen = false;
            TransparencyKey = Color.Empty;
            BackColor = DeskBackColor;
            view.DefaultBackgroundColor = DeskBackColor;
            FormBorderStyle = FormBorderStyle.Sizable;
            ShowInTaskbar = true;
            MinimumSize = new Size(Logical(560), Logical(420));
            Bounds = previousBounds;
            WindowState = previousWindowState;
            Activate();
        }
        await view.CoreWebView2.ExecuteScriptAsync("window.setAgentDeskMonitor(" + (TopMost ? "true" : "false") + ")");
    }

    private int Logical(int value) { return (int)Math.Round(value * GetDpiForWindow(Handle) / 96.0); }

    private async Task ShowProject(string url, string id)
    {
        try
        {
            using (var request = new HttpRequestMessage(HttpMethod.Get, url + "api/project-path/" + id))
            {
                request.Headers.Add("X-Agent-Desk", "local");
                using (var response = await LocalClient.SendAsync(request))
                {
                    response.EnsureSuccessStatusCode();
                    string path = await response.Content.ReadAsStringAsync();
                    if (!Regex.IsMatch(path, @"\A[a-zA-Z]:\\") || path.IndexOf('"') >= 0 || !Directory.Exists(path))
                        throw new IOException("本地目录不可用。");
                    var start = new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe"),
                        "\"" + path + "\"") { UseShellExecute = false };
                    Process.Start(start);
                }
            }
        }
        catch (Exception error)
        {
            MessageBox.Show(this, "打开项目目录失败，可复制路径后手动打开。\n" + error.Message, WindowName, MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }

    private static void RecordSmokeFailure(string code)
    {
        File.WriteAllText(Path.Combine(State, "desktop-smoke-error.txt"), code);
    }

    private async Task VerifyRoom(CoreWebView2 browser)
    {
        for (int attempt = 0; attempt < 100 && !IsDisposed; attempt++)
        {
            string ready = await browser.ExecuteScriptAsync("document.querySelectorAll('#connections [data-agent]').length === 3 && !!window.setAgentDeskMonitor && !!document.getElementById('task-progress') && !!document.getElementById('team-mode') && document.documentElement.dataset.deskVersion === '2.1.0' && !!document.getElementById('parallel-starter') && !!document.getElementById('chat-menu') && !!document.getElementById('module-scope') && !!document.getElementById('open-delivery') && !!window.DOMPurify && !!window.marked && !!window.hljs && document.getElementById('attachment-picker').multiple && document.getElementById('folder-picker').webkitdirectory");
            if (ready == "true")
            {
                await ToggleMonitor();
                bool monitorReady = TopMost && await browser.ExecuteScriptAsync("document.body.classList.contains('compact')") == "true";
                string drawerReady = await browser.ExecuteScriptAsync("(() => { document.querySelector('#connections [data-agent=\"workbuddy\"]').click(); return !document.getElementById('hud-drawer').hidden; })()");
                for (int tick = 0; tick < 12 && !hudDrawerOpen; tick++) await Task.Delay(50);
                monitorReady = monitorReady && drawerReady == "true" && hudDrawerOpen && Width >= Logical(350);
                await browser.ExecuteScriptAsync("document.getElementById('hud-drawer-close').click()");
                for (int tick = 0; tick < 12 && hudDrawerOpen; tick++) await Task.Delay(50);
                monitorReady = monitorReady && !hudDrawerOpen && Width <= Logical(112);
                await ToggleMonitor();
                string commandsReady = await browser.ExecuteScriptAsync("(() => { const dialog = document.getElementById('commands'); document.getElementById('open-commands').click(); const ready = dialog.open && document.activeElement.id === 'command-search'; const report = [...document.querySelectorAll('#command-results button')].some(b => b.textContent.includes('并行实测')); dialog.close(); return ready && report && !!document.getElementById('team-insights') && typeof measureTeam === 'function'; })()");
                if (!File.Exists(ReportPath())) throw new IOException("缺少离线实测报告。");
                if (!monitorReady || commandsReady != "true")
                {
                    RecordSmokeFailure(monitorReady ? "commands" : "monitor");
                    return;
                }
                File.WriteAllText(Path.Combine(State, "desktop-controls-ready.txt"), "room-monitor-commands");
                await browser.ExecuteScriptAsync("document.querySelector('[data-page=\"usage\"]').click()");
                // A new profile indexes all local sessions before a chart is available.
                var meterWait = Stopwatch.StartNew();
                while (meterWait.Elapsed < TimeSpan.FromSeconds(150) && !IsDisposed)
                {
                    string usageReady = await browser.ExecuteScriptAsync("!document.getElementById('usage-workspace').hidden && !!document.querySelector('#usage-workspace canvas') && document.getElementById('usage-workspace').dataset.meterReady === 'true'");
                    if (monitorReady && commandsReady == "true" && usageReady == "true")
                    {
                        string report = await browser.ExecuteScriptAsync("({ratio:devicePixelRatio,width:screen.width,height:screen.height})");
                        string prefix = AreDpiAwarenessContextsEqual(GetWindowDpiAwarenessContext(Handle), PerMonitorV2) ? "PerMonitorV2" : "UnexpectedDpiMode";
                        File.WriteAllText(Path.Combine(State, "desktop-smoke.txt"), prefix + " " + GetDpiForWindow(Handle) + " " + report);
                        return;
                    }
                    await Task.Delay(250);
                }
                if (!IsDisposed) RecordSmokeFailure("meter-timeout");
                return;
            }
            await Task.Delay(200);
        }
        if (!IsDisposed) RecordSmokeFailure("room-timeout");
    }

    private static async Task<string> OpenService()
    {
        string address = Path.Combine(State, "address");
        string existing = await ReadService(address);
        if (existing != null) return existing;
        string node = Path.Combine(Folder, "runtime", "node.exe");
        string entry = Path.Combine(Folder, "server.mjs");
        if (!File.Exists(node) || !File.Exists(entry)) throw new FileNotFoundException("缺少随程序提供的运行文件。");
        var options = new ProcessStartInfo(node, "\"" + entry + "\"" + (isolatedSmoke ? " --isolated-smoke" : "")) { WorkingDirectory = Folder, UseShellExecute = false, CreateNoWindow = true };
        string codexHint = Path.Combine(State, "codex-path.txt");
        if (File.Exists(codexHint))
        {
            string codex = File.ReadAllText(codexHint).Trim();
            if (Path.IsPathRooted(codex) && File.Exists(codex)) options.EnvironmentVariables["AGENT_DESK_CODEX"] = codex;
        }
        using (Process service = Process.Start(options))
        {
            for (int attempt = 0; attempt < 35; attempt++)
            {
                string url = await ReadService(address);
                if (url != null) return url;
                if (service.HasExited && attempt >= 4) break;
                await Task.Delay(200);
            }
        }
        throw new InvalidOperationException("本机服务未能启动，请确认 47339 端口可以使用。");
    }

    private static async Task<string> ReadService(string address)
    {
        if (!File.Exists(address)) return null;
        try
        {
            string candidate = File.ReadAllText(address).Trim();
            if (!Regex.IsMatch(candidate, @"\Ahttp://127\.0\.0\.1:" + (isolatedSmoke ? "47340" : "47339") + @"/[a-f0-9]{48}/\z")) return null;
            using (var check = new HttpRequestMessage(HttpMethod.Get, candidate + "api/health"))
            {
                check.Headers.Add("X-Agent-Desk", "local");
                using (var response = await LocalClient.SendAsync(check)) return response.IsSuccessStatusCode && (await response.Content.ReadAsStringAsync()).Contains("\"version\":\"2.1.0\"") ? candidate : null;
            }
        }
        catch (IOException) { return null; }
        catch (HttpRequestException) { return null; }
        catch (TaskCanceledException) { return null; }
    }
}
