using System;
using System.Drawing;
using System.IO;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Web.WebView2.Core;

[assembly: System.Reflection.AssemblyFileVersion("1.6.1.0")]
[assembly: System.Reflection.AssemblyProduct("На бис")]

class NaBis : Form {
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    readonly Process host = new Process();
    readonly WebView2 web = new WebView2();
    readonly bool test;
    bool closing;
    string root = AppDomain.CurrentDomain.BaseDirectory;
    FormWindowState previous;
    string origin = "http://127.0.0.1:8765/";
    // The form paints the title area itself. Windows still handles dragging,
    // double click, resizing, the system menu and keyboard shortcuts.
    bool full;
    int barHeight, edge, buttonWidth;
    string caption = "";
    readonly CaptionButton[] buttons = new CaptionButton[3];
    readonly ToolTip hint = new ToolTip();
    sealed class CaptionButton : Button {
        readonly int kind;
        bool hot, pressed;
        public CaptionButton(int index) {
            kind=index;
            DoubleBuffered=true;
            FlatStyle=FlatStyle.Flat;
            TabStop=false;
            AccessibleRole=AccessibleRole.PushButton;
            Cursor=Cursors.Default;
        }
        protected override void OnMouseEnter(EventArgs e) { hot=true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hot=pressed=false; Invalidate(); base.OnMouseLeave(e); }
        protected override void OnMouseDown(MouseEventArgs e) { pressed=true; Invalidate(); base.OnMouseDown(e); }
        protected override void OnMouseUp(MouseEventArgs e) { pressed=false; Invalidate(); base.OnMouseUp(e); }
        protected override void OnPaint(PaintEventArgs e) {
            var g=e.Graphics;
            g.Clear(Color.FromArgb(22,22,27));
            float k=Width/46f;
            g.TranslateTransform(Width/2f,Height/2f);
            g.ScaleTransform(k,k);
            bool highlight=hot || (Focused && ShowFocusCues);
            if(highlight) {
                g.SmoothingMode=System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
                var shade=kind==2 ? Color.FromArgb(231,71,91) :
                    (pressed ? Color.FromArgb(160,200,76) : Color.FromArgb(211,252,106));
                using (var b=new SolidBrush(shade)) g.FillEllipse(b,-13,-13,26,26);
            }
            using(var pen=new Pen(highlight && kind!=2 ? Color.FromArgb(17,17,20) : Color.FromArgb(232,232,240),1.25f)){
                g.SmoothingMode=System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
                if(kind==0) g.DrawLine(pen,-5,2,5,2);
                else if(kind==1) {
                    if(FindForm()!=null && FindForm().WindowState==FormWindowState.Maximized) {
                        g.DrawRectangle(pen,-5,-3,8,8);
                        g.DrawLines(pen,new Point[]{new Point(-3,-4),new Point(-3,-5),new Point(5,-5),new Point(5,3),new Point(4,3)});
                    } else g.DrawRectangle(pen,-4.5f,-4.5f,9f,9f);
                } else { g.DrawLine(pen,-4.5f,-4.5f,4.5f,4.5f); g.DrawLine(pen,-4.5f,4.5f,4.5f,-4.5f); }
            }
        }
    }
    void InitBar() {
        DoubleBuffered=true;
        float dpi;
        using (Graphics g=CreateGraphics()) dpi=g.DpiX/96f;
        barHeight=(int)Math.Round(38*dpi);
        edge=(int)Math.Round(5*dpi);
        buttonWidth=(int)Math.Round(46*dpi);
        string[] labels={"Свернуть","Развернуть","Закрыть"};
        for(int i=0;i<3;i++){
            int action=i;
            var b=buttons[i]=new CaptionButton(i);
            hint.SetToolTip(b,b.AccessibleName=labels[i]);
            b.Click+=delegate {
                if(action==2) { Close(); return; }
                WindowState=action==0 ? FormWindowState.Minimized :
                    (WindowState==FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized);
                if(web.CanFocus) web.Focus();
            };
            Controls.Add(b);
        }
        ArrangeBar();
    }
    void ArrangeBar() {
        if(buttons==null || buttons[2]==null || WindowState==FormWindowState.Minimized) return;
        bool zoom=WindowState==FormWindowState.Maximized;
        int side=zoom ? 0 : edge;
        Padding=full ? Padding.Empty : new Padding(side,barHeight,side,side);
        for(int i=0;i<3;i++) {
            var b=buttons[i];
            b.Visible=!full;
            b.SetBounds(ClientSize.Width-side-(3-i)*buttonWidth,zoom?0:edge,buttonWidth,barHeight-(zoom?1:edge+1));
            b.Invalidate();
        }
        string label=zoom ? "Восстановить" : "Развернуть";
        if(buttons[1].AccessibleName!=label) hint.SetToolTip(buttons[1],buttons[1].AccessibleName=label);
        Invalidate();
    }
    protected override void OnResize(EventArgs e) { base.OnResize(e); ArrangeBar(); }
    protected override void OnPaint(PaintEventArgs e) {
        base.OnPaint(e);
        if(full || barHeight<2) return;
        Graphics g=e.Graphics;
        int width=ClientSize.Width;
        var stripe=new Rectangle(0,0,Math.Max(width,1),barHeight);
        using(var fill=new System.Drawing.Drawing2D.LinearGradientBrush(stripe,Color.FromArgb(35,31,46),Color.FromArgb(22,22,27),0f)) {
            fill.Blend=new System.Drawing.Drawing2D.Blend { Factors=new float[]{0,1,1},Positions=new float[]{0,.73f,1} };
            g.FillRectangle(fill,stripe);
        }
        using(var pen=new Pen(Color.FromArgb(51,48,61))) g.DrawLine(pen,0,barHeight-1,width,barHeight-1);
        float k=barHeight/38f;
        g.SmoothingMode=System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
        using(var pen=new Pen(Color.FromArgb(211,252,106),2.5f*k)) {
            pen.StartCap=pen.EndCap=System.Drawing.Drawing2D.LineCap.Round;
            int[] heights={3,7,10,6,3};
            for(int i=0;i<5;i++){
                float len=heights[i], x=18+4.5f*i;
                g.DrawLine(pen,(x+len*.17f)*k,(19-len)*k,(x-len*.17f)*k,(19+len)*k);
            }
        }
        using(var f=new Font("Segoe UI",13*k,FontStyle.Bold,GraphicsUnit.Pixel))
            TextRenderer.DrawText(g,"На бис",f,new Rectangle((int)(45*k),0,(int)(80*k),barHeight),
                Color.FromArgb(243,242,248),TextFormatFlags.VerticalCenter|TextFormatFlags.SingleLine);
        if(caption.Length>0) {
            int margin=buttonWidth*3+edge*3;
            using(var f=new Font("Segoe UI",12*k,FontStyle.Regular,GraphicsUnit.Pixel))
                TextRenderer.DrawText(g,caption,f,new Rectangle(margin,0,Math.Max(1,width-2*margin),barHeight),
                    Color.FromArgb(198,190,218),TextFormatFlags.HorizontalCenter|TextFormatFlags.VerticalCenter|
                    TextFormatFlags.SingleLine|TextFormatFlags.EndEllipsis|TextFormatFlags.NoPrefix);
        }
    }
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr window);
    [StructLayout(LayoutKind.Sequential)] struct WinRect { public int left,top,right,bottom; }
    protected override void WndProc(ref Message m) {
        if(!full && m.Msg==0x83 && m.LParam!=IntPtr.Zero) { // WM_NCCALCSIZE
            if(IsZoomed(m.HWnd)) {
                var rect=(WinRect)Marshal.PtrToStructure(m.LParam,typeof(WinRect));
                var area=Screen.FromRectangle(Rectangle.FromLTRB(rect.left,rect.top,rect.right,rect.bottom)).WorkingArea;
                rect.left=area.Left; rect.top=area.Top; rect.right=area.Right; rect.bottom=area.Bottom;
                Marshal.StructureToPtr(rect,m.LParam,false);
            }
            m.Result=IntPtr.Zero;
            return;
        }
        if(!full && m.Msg==0x84 && barHeight>0) { // WM_NCHITTEST
            long xy=m.LParam.ToInt64();
            Point p=PointToClient(new Point(unchecked((short)xy),unchecked((short)(xy>>16))));
            int hit=p.Y<barHeight ? 2 : 1;
            if(!IsZoomed(m.HWnd)) {
                bool left=p.X<edge,right=p.X>=ClientSize.Width-edge;
                if(p.Y<edge) hit=left?13:right?14:12;
                else if(p.Y>=ClientSize.Height-edge) hit=left?16:right?17:15;
                else if(left || right) hit=left?10:11;
            }
            m.Result=(IntPtr)hit;
            return;
        }
        base.WndProc(ref m);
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
        Text = "На бис";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.Dpi;
        AutoScaleDimensions = new SizeF(96,96);
        var screen = Screen.PrimaryScreen.WorkingArea;
        ClientSize = new Size(Math.Min(1300, screen.Width-60), Math.Min(830,screen.Height-90));
        MinimumSize = new Size(620,450);
        BackColor = Color.FromArgb(17,17,20);
        Controls.Add(new Label { Text="на бис", ForeColor=Color.FromArgb(211,252,106),
            Font=new Font("Segoe UI", 30, FontStyle.Bold), Dock=DockStyle.Fill, TextAlign=ContentAlignment.MiddleCenter });
        InitBar();
        if (test) { Opacity=0; ShowInTaskbar=false; }
        Shown += StartServer;
        FormClosing += StopServer;
    }
    void Fail(string message) {
        if (closing) return;
        if (!test) MessageBox.Show(this,message,"На бис");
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
            view.Settings.IsWebMessageEnabled=false;
            view.Settings.AreHostObjectsAllowed=false;
            view.NavigationStarting += delegate(object s, CoreWebView2NavigationStartingEventArgs e) {
                if (!e.Uri.StartsWith(origin, StringComparison.Ordinal)) e.Cancel=true;
            };
            view.DocumentTitleChanged += delegate {
                var name=view.DocumentTitle;
                caption=(name=="На бис" || name=="На бис · Караоке" || name.StartsWith(origin)) ? "" : name;
                Invalidate(new Rectangle(0,0,ClientSize.Width,barHeight));
            };
            view.NewWindowRequested += delegate(object s, CoreWebView2NewWindowRequestedEventArgs e) {
                e.Handled=true;
                Uri uri;
                if (e.IsUserInitiated && Uri.TryCreate(e.Uri,UriKind.Absolute,out uri) && uri.Scheme=="https")
                    Process.Start(uri.AbsoluteUri);
            };
            view.ContainsFullScreenElementChanged += delegate {
                full=view.ContainsFullScreenElement;
                if(view.ContainsFullScreenElement) {
                    previous=WindowState;
                    WindowState=FormWindowState.Normal;
                    FormBorderStyle=FormBorderStyle.None;
                    WindowState=FormWindowState.Maximized;
                } else {
                    FormBorderStyle=FormBorderStyle.Sizable;
                    WindowState=previous;
                }
                ArrangeBar();
            };
            view.NavigationCompleted += async delegate(object s, CoreWebView2NavigationCompletedEventArgs e) {
                if (!e.IsSuccess) { Fail("Не удалось открыть окно караоке."); return; }
                if (!test) return;
                for(int i=0;i<80;i++) {
                    if (await view.ExecuteScriptAsync("!!(window.NaBisWindows && document.querySelector('#source option') && document.querySelector('#countArc') && document.querySelector('#songProgress') && !document.querySelector('#wordLine') && typeof drawCue === 'function')")=="true") {
                        await view.ExecuteScriptAsync(@"(() => {
                          $('upload').click();
                          if (!$('quickPick') || !$('manualFiles') || !$('files').elements.audio) return;
                          dismiss();
                          const testSong = {title:'Test',artist:'Test',duration:20,video:[],
                            lines:[[['First',8,9]],[['Second',9,10]],[['Third',10,11]]]};
                          song=testSong;
                          player.hidden=false; $('cue').hidden=false;
                          drawCue(1);
                          if ($('current').textContent || $('countText').textContent) return;
                          drawCue(3);
                          if ($('countText').textContent!=='5') return;
                          const bottom=$('upcoming').firstChild;
                          drawCue(9.4);
                          if (!bottom || bottom!==$('upcoming').firstChild || $('current').textContent!=='Third') return;
                          if (getComputedStyle($('current')).fontSize!==getComputedStyle($('upcoming')).fontSize) return;
                          settings();
                          if (!$('wordsShift')) return;
                          dismiss();
                          const ctx=new AudioContext();
                          ctx.audioWorklet.addModule('/bass.js').then(()=>{
                            new AudioWorkletNode(ctx,'bass-contour',{outputChannelCount:[2]});
                            window.checkOK=true; ctx.close();
                          });
                        })()");
                        for(int j=0;j<40;j++) {
                            if(await view.ExecuteScriptAsync("window.checkOK===true")=="true"){Environment.ExitCode=0;break;}
                            await System.Threading.Tasks.Task.Delay(100);
                        }
                        break;
                    }
                    await System.Threading.Tasks.Task.Delay(100);
                }
                Close();
            };
            view.Navigate(origin);
            web.Focus();
        } catch (Exception ex) { Fail("Не удалось открыть интерфейс. Проверь установку Microsoft Edge WebView2 Runtime.\n"+ex.Message); }
    }
    void StartServer(object sender, EventArgs e) {
        var info = new ProcessStartInfo(Path.Combine(root, @"runtime\python.exe"),
            "-E -s -B -X utf8 server.py --desktop --no-browser");
        info.WorkingDirectory = Path.Combine(root, "app");
        info.CreateNoWindow = true;
        info.UseShellExecute = false;
        info.RedirectStandardInput = true;
        info.RedirectStandardOutput = true;
        info.EnvironmentVariables["NABIS_WINDOWS_PLAYER"]="1";
        if(test) {
            var listener=new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback,0);
            listener.Start();
            int port=((System.Net.IPEndPoint)listener.LocalEndpoint).Port;
            listener.Stop();
            origin="http://127.0.0.1:"+port+"/";
            info.Arguments+=" --port "+port;
        }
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
                    Fail("Не удалось запустить караоке. Закрой предыдущую копию программы и запусти «На бис» снова.");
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
