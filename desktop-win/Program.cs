using System.Diagnostics;
using System.Drawing;
using System.Net.Http;
using System.Runtime.InteropServices;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace PixzaBot.Desktop;

internal static class Program
{
    private const string MutexName = @"Global\PixzaBotDesktopSingleInstance_v1";
    private const string WakeEventName = @"Local\PixzaBotDesktopWakeEvent_v1";

    [DllImport("user32.dll")]
    private static extern bool SetProcessDPIAware();

    [STAThread]
    private static void Main(string[] args)
    {
        try { SetProcessDPIAware(); } catch { }

        using var mutex = new Mutex(true, MutexName, out var isFirstInstance);
        if (!isFirstInstance)
        {
            try
            {
                using var wake = EventWaitHandle.OpenExisting(WakeEventName);
                wake.Set();
            }
            catch { }
            return;
        }

        ApplicationConfiguration.Initialize();
        var startMinimized = args.Any(a => a.Equals("--background", StringComparison.OrdinalIgnoreCase) || a.Equals("--minimized", StringComparison.OrdinalIgnoreCase));
        Application.Run(new MainWindow(startMinimized, WakeEventName));
    }
}

internal sealed class MainWindow : Form
{
    private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
    private const string DefaultGatewayUrl = "http://127.0.0.1:3780";

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    private readonly string _gatewayUrl;
    private readonly string _appRoot;
    private readonly WebView2 _webView = new();
    private readonly Label _splash = new();
    private readonly NotifyIcon _tray;
    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromMilliseconds(1500) };
    private readonly EventWaitHandle _wakeEvent;
    private Process? _gatewayProcess;
    private bool _reallyExiting;

    public MainWindow(bool startMinimized, string wakeEventName)
    {
        _gatewayUrl = (Environment.GetEnvironmentVariable("PIXZA_GATEWAY_URL") ?? DefaultGatewayUrl).TrimEnd('/');
        _appRoot = ResolveWorkspaceRoot();
        _wakeEvent = new EventWaitHandle(false, EventResetMode.AutoReset, wakeEventName);

        Text = "Pixza Bot";
        BackColor = Color.FromArgb(10, 10, 12);
        ForeColor = Color.White;
        Width = 1360;
        Height = 860;
        MinimumSize = new Size(920, 620);
        StartPosition = FormStartPosition.CenterScreen;

        var icoPath = Path.Combine(AppContext.BaseDirectory, "pixza.ico");
        if (File.Exists(icoPath))
        {
            Icon = new Icon(icoPath);
        }

        _splash.Text = "Starting Pixza Bot & Pixza Engine…";
        _splash.Dock = DockStyle.Fill;
        _splash.TextAlign = ContentAlignment.MiddleCenter;
        _splash.Font = new Font("Segoe UI", 12f, FontStyle.Regular);
        _splash.ForeColor = Color.FromArgb(180, 184, 194);
        _splash.BackColor = BackColor;

        _webView.Dock = DockStyle.Fill;
        _webView.DefaultBackgroundColor = BackColor;
        _webView.Visible = false;

        Controls.Add(_webView);
        Controls.Add(_splash);

        var menu = new ContextMenuStrip();
        menu.Items.Add("Open Pixza Bot", null, (_, _) => ShowWindow());
        menu.Items.Add("Open in Browser", null, (_, _) => OpenExternal(_gatewayUrl));
        menu.Items.Add("Restart Gateway & Engine", null, async (_, _) => await RestartGatewayAsync());
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Quit Pixza Bot", null, (_, _) => QuitApplication());

        _tray = new NotifyIcon
        {
            Text = "Pixza Bot",
            Icon = Icon ?? SystemIcons.Application,
            ContextMenuStrip = menu,
            Visible = true,
        };
        _tray.DoubleClick += (_, _) => ShowWindow();

        if (startMinimized)
        {
            WindowState = FormWindowState.Minimized;
            ShowInTaskbar = false;
        }

        Shown += async (_, _) => await BootAsync(startMinimized);
        FormClosing += OnClosing;
        StartWakeListener();
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        try
        {
            var dark = 1;
            _ = DwmSetWindowAttribute(Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref dark, sizeof(int));
        }
        catch { }
    }

    private void StartWakeListener()
    {
        var thread = new Thread(() =>
        {
            while (!_reallyExiting)
            {
                try
                {
                    if (_wakeEvent.WaitOne(500) && !IsDisposed)
                    {
                        BeginInvoke(ShowWindow);
                    }
                }
                catch { break; }
            }
        })
        {
            IsBackground = true,
        };
        thread.Start();
    }

    private async Task BootAsync(bool startMinimized)
    {
        if (startMinimized)
        {
            Hide();
        }
        await EnsureGatewayRunningAsync();
        await InitWebViewAsync();
    }

    private async Task EnsureGatewayRunningAsync()
    {
        if (await IsHealthyAsync())
        {
            return;
        }

        var gatewayScript = Path.Combine(_appRoot, "server", "gateway.mjs");
        if (!File.Exists(gatewayScript))
        {
            SetSplashText($"Could not locate server\\gateway.mjs under:\n{_appRoot}");
            return;
        }

        var nodeExe = ResolveNodeExe();
        var psi = new ProcessStartInfo
        {
            FileName = nodeExe,
            Arguments = "--env-file-if-exists=.env server/gateway.mjs",
            WorkingDirectory = _appRoot,
            UseShellExecute = false,
            CreateNoWindow = true,
            WindowStyle = ProcessWindowStyle.Hidden,
        };

        try
        {
            _gatewayProcess = Process.Start(psi);
        }
        catch (Exception ex)
        {
            SetSplashText($"Failed to launch Pixza Bot gateway:\n{ex.Message}");
            return;
        }

        var deadline = DateTime.UtcNow.AddSeconds(35);
        while (DateTime.UtcNow < deadline && !_reallyExiting)
        {
            if (await IsHealthyAsync())
            {
                return;
            }
            await Task.Delay(350);
        }

        SetSplashText("Pixza Bot is still starting… Retrying connection.");
    }

    private async Task InitWebViewAsync()
    {
        try
        {
            var userData = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "PixzaBot",
                "WebView2"
            );
            Directory.CreateDirectory(userData);
            var env = await CoreWebView2Environment.CreateAsync(null, userData);
            await _webView.EnsureCoreWebView2Async(env);

            _webView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = true;
            _webView.CoreWebView2.Settings.AreDevToolsEnabled = true;
            _webView.CoreWebView2.Settings.IsStatusBarEnabled = false;
            _webView.CoreWebView2.NewWindowRequested += (_, e) =>
            {
                if (!e.Uri.StartsWith(_gatewayUrl, StringComparison.OrdinalIgnoreCase))
                {
                    e.Handled = true;
                    OpenExternal(e.Uri);
                }
            };
            _webView.CoreWebView2.NavigationCompleted += (_, e) =>
            {
                if (e.IsSuccess)
                {
                    _splash.Visible = false;
                    _webView.Visible = true;
                }
            };
            _webView.CoreWebView2.Navigate(_gatewayUrl);
        }
        catch (Exception ex)
        {
            SetSplashText($"WebView2 initialization failed ({ex.Message}).\nOpening Pixza Bot in browser…");
            OpenExternal(_gatewayUrl);
        }
    }

    private async Task RestartGatewayAsync()
    {
        SetSplashText("Restarting Pixza Bot & Pixza Engine…");
        _webView.Visible = false;
        _splash.Visible = true;
        StopManagedGateway();
        await Task.Delay(600);
        await EnsureGatewayRunningAsync();
        _webView.CoreWebView2?.Navigate(_gatewayUrl);
    }

    private async Task<bool> IsHealthyAsync()
    {
        try
        {
            using var res = await _http.GetAsync($"{_gatewayUrl}/api/health");
            return res.IsSuccessStatusCode;
        }
        catch
        {
            return false;
        }
    }

    private void SetSplashText(string text)
    {
        if (InvokeRequired)
        {
            BeginInvoke(() => _splash.Text = text);
            return;
        }
        _splash.Text = text;
    }

    private void ShowWindow()
    {
        ShowInTaskbar = true;
        if (!Visible) Show();
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate();
    }

    private void OnClosing(object? sender, FormClosingEventArgs e)
    {
        if (!_reallyExiting && e.CloseReason == CloseReason.UserClosing)
        {
            e.Cancel = true;
            Hide();
            _tray.ShowBalloonTip(2000, "Pixza Bot", "Running in the background. Double-click tray icon to reopen.", ToolTipIcon.Info);
            return;
        }
        StopManagedGateway();
    }

    private void QuitApplication()
    {
        _reallyExiting = true;
        _tray.Visible = false;
        _tray.Dispose();
        StopManagedGateway();
        Close();
        Application.Exit();
    }

    private void StopManagedGateway()
    {
        try
        {
            if (_gatewayProcess is { HasExited: false })
            {
                _gatewayProcess.Kill(entireProcessTree: true);
                _gatewayProcess.Dispose();
            }
        }
        catch { }
        finally
        {
            _gatewayProcess = null;
        }
    }

    private static void OpenExternal(string url)
    {
        try
        {
            Process.Start(new ProcessStartInfo { FileName = url, UseShellExecute = true });
        }
        catch { }
    }

    private static string ResolveNodeExe()
    {
        var candidates = new[]
        {
            Path.Combine(AppContext.BaseDirectory, "runtime", "node.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"),
            "node.exe",
        };
        return candidates.FirstOrDefault(File.Exists) ?? "node.exe";
    }

    private static string ResolveWorkspaceRoot()
    {
        var envRoot = Environment.GetEnvironmentVariable("PIXZA_ROOT");
        if (!string.IsNullOrWhiteSpace(envRoot) && Directory.Exists(envRoot)) return envRoot;

        var current = AppContext.BaseDirectory;
        for (var i = 0; i < 6 && !string.IsNullOrEmpty(current); i++)
        {
            if (File.Exists(Path.Combine(current, "server", "gateway.mjs"))) return current;
            if (Directory.Exists(Path.Combine(current, "app", "server"))) return Path.Combine(current, "app");
            current = Path.GetDirectoryName(current) ?? string.Empty;
        }
        return Directory.GetCurrentDirectory();
    }
}
