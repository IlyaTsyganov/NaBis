using System;
using System.Drawing;
using System.IO;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Web.WebView2.Core;

class NaBis : Form {
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool ReleaseCapture();
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr hwnd, int message, IntPtr wp, IntPtr lp);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);
    [StructLayout(LayoutKind.Sequential)] struct MinMaxInfo {
        public Point reserved, maxSize, maxPosition, minTrackSize, maxTrackSize;
    }
    readonly Process host = new Process();
    readonly WebView2 web = new WebView2();
    readonly bool test;
    bool closing;
    bool english;
    readonly string languageFile = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "NaBis", "language");
    string Localized(string ru, string en) { return english ? en : ru; }
    void SetLanguage(bool useEnglish) {
        if (english == useEnglish || test) return;
        english = useEnglish;
        Text = Localized("На бис", "NaBis");
        try {
            Directory.CreateDirectory(Path.GetDirectoryName(languageFile));
            File.WriteAllText(languageFile, english ? "en" : "ru");
        } catch (IOException) {} catch (UnauthorizedAccessException) {}
    }

    string root = AppDomain.CurrentDomain.BaseDirectory;
    FormWindowState previous;
    Rectangle previousBounds;
    bool fullScreen;
    protected override CreateParams CreateParams {
        get {
            var cp=base.CreateParams;
            // Retain native sizing, taskbar controls and Windows snapping.
            cp.Style=(cp.Style & ~0x00C00000) | 0x00040000 | 0x00080000 | 0x00020000 | 0x00010000;
            return cp;
        }
    }
    protected override void OnHandleCreated(EventArgs e) {
        base.OnHandleCreated(e);
        int round=2, noBorder=-2;
        DwmSetWindowAttribute(Handle,33,ref round,4);
        DwmSetWindowAttribute(Handle,34,ref noBorder,4);
    }
    protected override void WndProc(ref Message m) {
        if(m.Msg==0x0083) { m.Result=IntPtr.Zero; return; } // Full client area, no system caption.
        if(m.Msg==0x0024) {
            base.WndProc(ref m);
            var limits=(MinMaxInfo)Marshal.PtrToStructure(m.LParam,typeof(MinMaxInfo));
            var screen=Screen.FromHandle(Handle);
            var area=fullScreen?screen.Bounds:screen.WorkingArea;
            limits.maxPosition=new Point(area.Left-screen.Bounds.Left,area.Top-screen.Bounds.Top);
            limits.maxSize=new Point(area.Width,area.Height);
            limits.minTrackSize=new Point(MinimumSize.Width,MinimumSize.Height);
            Marshal.StructureToPtr(limits,m.LParam,false);
            return;
        }
        base.WndProc(ref m);
    }
    protected override void OnResize(EventArgs e) {
        base.OnResize(e);
        if(web!=null && web.CoreWebView2!=null && !closing)
            web.CoreWebView2.PostWebMessageAsJson("{\"type\":\"window-state\",\"maximized\":"+
                (WindowState==FormWindowState.Maximized?"true":"false")+"}");
    }
    void WindowCommand(object sender, CoreWebView2WebMessageReceivedEventArgs e) {
        // Only the local top-level app can operate the native window.
        if(e.Source!="http://127.0.0.1:8765/") return;
        string command;
        try { command=e.TryGetWebMessageAsString(); } catch(ArgumentException) { return; }
        if(command=="window:language:en" || command=="window:language:ru")
            SetLanguage(command=="window:language:en");
        else if(command=="window:minimize") WindowState=FormWindowState.Minimized;
        else if(command=="window:maximize" && !fullScreen)
            WindowState=WindowState==FormWindowState.Maximized?FormWindowState.Normal:FormWindowState.Maximized;
        else if(command=="window:close") Close();
        else if(command=="window:state") OnResize(EventArgs.Empty);
        else if(command=="window:theme:light" || command=="window:theme:dark") {
            BackColor=command=="window:theme:light" ? Color.FromArgb(249,246,240) : Color.FromArgb(17,17,21);
            web.DefaultBackgroundColor=BackColor;
        }
        else if(command.StartsWith("window:resize:",StringComparison.Ordinal) && WindowState==FormWindowState.Normal) {
            int hit=0;
            switch(command.Substring(14)) {
                case "w": hit=10; break; case "e": hit=11; break;
                case "n": hit=12; break; case "nw": hit=13; break; case "ne": hit=14; break;
                case "s": hit=15; break; case "sw": hit=16; break; case "se": hit=17; break;
            }
            if(hit!=0) BeginInvoke(new Action(delegate {
                var cursor=Cursor.Position;
                var point=(IntPtr)((cursor.Y<<16)|(cursor.X & 0xFFFF));
                ReleaseCapture(); SendMessage(Handle,0x00A1,(IntPtr)hit,point);
            }));
        }
    }
    [STAThread] static int Main(string[] args) {
        SetProcessDPIAware();
        Application.EnableVisualStyles();
        bool check = Array.IndexOf(args, "--self-test") >= 0;
        if (check) Environment.ExitCode = 1;
        Application.Run(new NaBis(check));
        return Environment.ExitCode;
    }
    NaBis(bool check) {
        test=check;
        try { english = File.Exists(languageFile) && File.ReadAllText(languageFile) == "en"; }
        catch (IOException) {} catch (UnauthorizedAccessException) {}
        Text = Localized("На бис", "NaBis");
        FormBorderStyle=FormBorderStyle.None;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.Dpi;
        AutoScaleDimensions = new SizeF(96,96);
        var screen = Screen.PrimaryScreen.WorkingArea;
        ClientSize = new Size(Math.Min(1300, screen.Width-60), Math.Min(830,screen.Height-90));
        MinimumSize = new Size(680,540);
        BackColor = Color.FromArgb(17,17,21);
        Controls.Add(new Label { Text=Localized("на бис", "NaBis"), ForeColor=Color.FromArgb(255,172,145),
            Font=new Font("Segoe UI", 30, FontStyle.Bold), Dock=DockStyle.Fill, TextAlign=ContentAlignment.MiddleCenter });
        if (test) { Opacity=0; ShowInTaskbar=false; }
        Shown += StartServer;
        FormClosing += StopServer;
    }
    void Fail(string message) {
        if (closing) return;
        if (!test) MessageBox.Show(this,message,Text);
        else Console.Error.WriteLine(message);
        Close();
    }
    async void Connect() {
        try {
            string profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"NaBis","WebView");
            if (test) profile=Path.Combine(Environment.GetEnvironmentVariable("NABIS_HOME"),"test-view");
            web.Dock=DockStyle.Fill;
            web.DefaultBackgroundColor=BackColor;
            Controls.Add(web);
            web.BringToFront();
            var options = new CoreWebView2EnvironmentOptions("--autoplay-policy=no-user-gesture-required");
            var env = await CoreWebView2Environment.CreateAsync(null,profile,options);
            if (closing) return;
            await web.EnsureCoreWebView2Async(env);
            var view=web.CoreWebView2;
            view.Settings.AreDevToolsEnabled=false;
            view.Settings.IsStatusBarEnabled=false;
            view.Settings.IsWebMessageEnabled=true;
            view.Settings.AreHostObjectsAllowed=false;
            view.Settings.IsNonClientRegionSupportEnabled=true;
            view.WebMessageReceived+=WindowCommand;
            await view.AddScriptToExecuteOnDocumentCreatedAsync("window.NaBisNative=true;");
            view.NavigationStarting += delegate(object s, CoreWebView2NavigationStartingEventArgs e) {
                if (!e.Uri.StartsWith("http://127.0.0.1:8765/", StringComparison.Ordinal)) e.Cancel=true;
            };
            view.NewWindowRequested += delegate(object s, CoreWebView2NewWindowRequestedEventArgs e) {
                e.Handled=true;
                Uri uri;
                if (e.IsUserInitiated && Uri.TryCreate(e.Uri,UriKind.Absolute,out uri) && uri.Scheme=="https")
                    Process.Start(uri.AbsoluteUri);
            };
            view.ContainsFullScreenElementChanged += delegate {
                if(view.ContainsFullScreenElement) {
                    previous=WindowState;
                    previousBounds=WindowState==FormWindowState.Normal?Bounds:RestoreBounds;
                    fullScreen=true;
                    WindowState=FormWindowState.Normal;
                    WindowState=FormWindowState.Maximized;
                } else {
                    fullScreen=false;
                    WindowState=FormWindowState.Normal;
                    Bounds=previousBounds;
                    WindowState=previous;
                }
            };
            view.NavigationCompleted += async delegate(object s, CoreWebView2NavigationCompletedEventArgs e) {
                if (!e.IsSuccess) { Fail(Localized("Не удалось открыть окно караоке.", "Couldn’t open the karaoke window.")); return; }
                if (!test) return;
                for(int i=0;i<250;i++) {
                    if (await view.ExecuteScriptAsync("!!(window.NaBisDesktop && window.NaBisNative && document.documentElement.classList.contains('motion-ready') && !document.querySelector('#startupCover') && window.Encore && (Encore.warmup.prepared===10 || Encore.warmup.reduced || Encore.warmup.fallback) && document.querySelector('#windowBar') && document.scrollingElement.scrollHeight<=innerHeight+1 && getComputedStyle(document.querySelector('#library')).overflowY==='auto' && getComputedStyle(document.querySelector('#query')).userSelect==='text' && getComputedStyle(document.body).userSelect==='none' && document.querySelector('#source option') && document.querySelector('#countArc') && document.querySelector('#songProgress') && !document.querySelector('#wordLine'))")=="true") {
                        Console.WriteLine("NABIS_STARTUP " + await view.ExecuteScriptAsync("JSON.stringify(Encore.warmup)"));
                        Environment.ExitCode=0; break;
                    }
                    await System.Threading.Tasks.Task.Delay(100);
                }
                Close();
            };
            view.Navigate("http://127.0.0.1:8765/");
            web.Focus();
        } catch (Exception ex) { Fail(Localized("Не удалось открыть интерфейс. Проверь установку Microsoft Edge WebView2 Runtime.\n", "Couldn’t open the interface. Check your Microsoft Edge WebView2 Runtime installation.\n")+ex.Message); }
    }
    void StartServer(object sender, EventArgs e) {
        var info = new ProcessStartInfo(Path.Combine(root, @"runtime\python.exe"),
            "-E -s -B -X utf8 server.py --desktop --no-browser");
        info.WorkingDirectory = Path.Combine(root, "app");
        info.CreateNoWindow = true;
        info.UseShellExecute = false;
        info.RedirectStandardInput = true;
        info.RedirectStandardOutput = true;
        if (Directory.Exists(Path.Combine(root, "models")) && String.IsNullOrEmpty(info.EnvironmentVariables["NABIS_MODELS"]))
            info.EnvironmentVariables["NABIS_MODELS"] = Path.Combine(root, "models");
        host.StartInfo=info;
        try {
            host.OutputDataReceived += delegate(object s, DataReceivedEventArgs line) {
                if (!closing && line.Data=="NABIS_READY") BeginInvoke(new Action(Connect));
            };
            host.Start();
            host.BeginOutputReadLine();
            host.Exited += delegate {
                if (!closing && !IsDisposed) BeginInvoke(new Action(delegate {
                    Fail(Localized("Не удалось запустить караоке. Закрой предыдущую копию программы и запусти «На бис» снова.", "Couldn’t start karaoke. Quit the previous instance and open NaBis again."));
                }));
            };
            host.EnableRaisingEvents=true;
        } catch (Exception ex) { Fail(ex.Message); }
    }
    void StopServer(object sender, FormClosingEventArgs e) {
        closing=true;
        web.Dispose();
        try {
            if (!host.HasExited) { host.StandardInput.Close(); host.WaitForExit(7000); }
        } catch (InvalidOperationException) {}
    }
}
