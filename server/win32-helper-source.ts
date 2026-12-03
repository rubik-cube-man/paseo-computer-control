/**
 * Embedded C# (.NET Framework 4.x) Win32 desktop automation worker.
 *
 * Compiled once on demand with Windows' built-in csc.exe into a cached executable
 * in the OS temp directory and kept running as a persistent newline-delimited JSON
 * stdin/stdout worker for low-latency screenshots, mouse/keyboard input, window
 * management, and clipboard access.
 */
export const WIN32_HELPER_CS = String.raw`using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace PaseoComputerControlHelper
{
    internal static class NativeMethods
    {
        public static readonly IntPtr DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = new IntPtr(-4);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);

        [DllImport("shcore.dll")]
        public static extern int SetProcessDpiAwareness(int awareness);

        [DllImport("user32.dll")]
        public static extern bool SetProcessDPIAware();

        [DllImport("shcore.dll")]
        public static extern int GetDpiForMonitor(IntPtr hmonitor, int dpiType, out uint dpiX, out uint dpiY);

        [DllImport("user32.dll")]
        public static extern IntPtr MonitorFromPoint(POINT pt, uint dwFlags);

        [DllImport("user32.dll")]
        public static extern int GetSystemMetrics(int nIndex);

        public const int SM_XVIRTUALSCREEN = 76;
        public const int SM_YVIRTUALSCREEN = 77;
        public const int SM_CXVIRTUALSCREEN = 78;
        public const int SM_CYVIRTUALSCREEN = 79;

        [StructLayout(LayoutKind.Sequential)]
        public struct POINT
        {
            public int X;
            public int Y;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        [DllImport("user32.dll")]
        public static extern bool GetCursorPos(out POINT lpPoint);

        [DllImport("user32.dll")]
        public static extern bool SetCursorPos(int x, int y);

        [StructLayout(LayoutKind.Sequential)]
        public struct CURSORINFO
        {
            public int cbSize;
            public int flags;
            public IntPtr hCursor;
            public POINT ptScreenPos;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct ICONINFO
        {
            public bool fIcon;
            public int xHotspot;
            public int yHotspot;
            public IntPtr hbmMask;
            public IntPtr hbmColor;
        }

        public const int CURSOR_SHOWING = 0x00000001;
        public const int DI_NORMAL = 0x0003;

        [DllImport("user32.dll")]
        public static extern bool GetCursorInfo(out CURSORINFO pci);

        [DllImport("user32.dll")]
        public static extern bool GetIconInfo(IntPtr hIcon, out ICONINFO piconinfo);

        [DllImport("user32.dll")]
        public static extern bool DrawIconEx(
            IntPtr hdc,
            int xLeft,
            int yTop,
            IntPtr hIcon,
            int cxWidth,
            int cyWidth,
            int istepIfAniCur,
            IntPtr hbrFlickerFreeDraw,
            int diFlags);

        [DllImport("gdi32.dll")]
        public static extern bool DeleteObject(IntPtr hObject);

        public const uint INPUT_MOUSE = 0;
        public const uint INPUT_KEYBOARD = 1;

        public const uint MOUSEEVENTF_MOVE = 0x0001;
        public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
        public const uint MOUSEEVENTF_LEFTUP = 0x0004;
        public const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
        public const uint MOUSEEVENTF_RIGHTUP = 0x0010;
        public const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
        public const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
        public const uint MOUSEEVENTF_WHEEL = 0x0800;
        public const uint MOUSEEVENTF_HWHEEL = 0x1000;
        public const uint MOUSEEVENTF_VIRTUALDESK = 0x4000;
        public const uint MOUSEEVENTF_ABSOLUTE = 0x8000;

        public const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
        public const uint KEYEVENTF_KEYUP = 0x0002;
        public const uint KEYEVENTF_UNICODE = 0x0004;

        [StructLayout(LayoutKind.Sequential)]
        public struct INPUT
        {
            public uint type;
            public InputUnion U;
        }

        [StructLayout(LayoutKind.Explicit)]
        public struct InputUnion
        {
            [FieldOffset(0)]
            public MOUSEINPUT mi;
            [FieldOffset(0)]
            public KEYBDINPUT ki;
            [FieldOffset(0)]
            public HARDWAREINPUT hi;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct MOUSEINPUT
        {
            public int dx;
            public int dy;
            public uint mouseData;
            public uint dwFlags;
            public uint time;
            public UIntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct KEYBDINPUT
        {
            public ushort wVk;
            public ushort wScan;
            public uint dwFlags;
            public uint time;
            public UIntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct HARDWAREINPUT
        {
            public uint uMsg;
            public ushort wParamL;
            public ushort wParamH;
        }

        [DllImport("user32.dll", SetLastError = true)]
        public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

        [DllImport("user32.dll")]
        public static extern uint MapVirtualKey(uint uCode, uint uMapType);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern short VkKeyScanEx(char ch, IntPtr dwhkl);

        [DllImport("user32.dll")]
        public static extern IntPtr GetKeyboardLayout(uint idThread);

        public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool IsZoomed(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int GetWindowTextLength(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll")]
        public static extern int GetWindowLong(IntPtr hWnd, int nIndex);

        public const int GWL_EXSTYLE = -20;
        public const int WS_EX_TRANSPARENT = 0x00000020;
        public const int WS_EX_TOOLWINDOW = 0x00000080;
        public const int WS_EX_LAYERED = 0x00080000;
        public const int WS_EX_NOACTIVATE = 0x08000000;
        public const int WM_MOUSEACTIVATE = 0x0021;
        public const int MA_NOACTIVATE = 3;

        [DllImport("user32.dll")]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);

        [DllImport("user32.dll")]
        public static extern bool BringWindowToTop(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        public static extern bool SetWindowPos(
            IntPtr hWnd,
            IntPtr hWndInsertAfter,
            int X,
            int Y,
            int cx,
            int cy,
            uint uFlags);

        [DllImport("user32.dll")]
        public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

        [DllImport("kernel32.dll")]
        public static extern uint GetCurrentThreadId();

        [DllImport("user32.dll")]
        public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

        [DllImport("dwmapi.dll")]
        public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);

        public const int DWMWA_CLOAKED = 14;
        public const int SW_RESTORE = 9;
        public const int SW_SHOW = 5;
        public const int SW_MINIMIZE = 6;
        public const int SW_MAXIMIZE = 3;
        public const uint SWP_NOZORDER = 0x0004;
        public const uint SWP_NOACTIVATE = 0x0010;
        public const uint WM_CLOSE = 0x0010;
    }

    internal sealed class BorderForm : Form
    {
        private static readonly Color ChromaKey = Color.FromArgb(255, 1, 255);
        private static readonly Color OuterBorder = Color.FromArgb(234, 88, 12);
        private static readonly Color InnerBorder = Color.FromArgb(251, 146, 60);

        public BorderForm(Rectangle bounds)
        {
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            Bounds = bounds;
            TopMost = true;
            ShowInTaskbar = false;
            BackColor = ChromaKey;
            TransparencyKey = ChromaKey;
            DoubleBuffered = true;
        }

        protected override bool ShowWithoutActivation
        {
            get { return true; }
        }

        protected override CreateParams CreateParams
        {
            get
            {
                var cp = base.CreateParams;
                cp.ExStyle |= NativeMethods.WS_EX_LAYERED
                    | NativeMethods.WS_EX_TRANSPARENT
                    | NativeMethods.WS_EX_TOOLWINDOW
                    | NativeMethods.WS_EX_NOACTIVATE;
                return cp;
            }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            using (var outerPen = new Pen(OuterBorder, 6))
            {
                outerPen.Alignment = PenAlignment.Inset;
                e.Graphics.DrawRectangle(outerPen, 0, 0, Width, Height);
            }
            using (var innerPen = new Pen(InnerBorder, 2))
            {
                innerPen.Alignment = PenAlignment.Inset;
                e.Graphics.DrawRectangle(innerPen, 4, 4, Math.Max(1, Width - 8), Math.Max(1, Height - 8));
            }
        }
    }

    internal sealed class ControlBarForm : Form
    {
        private readonly Label statusLabel;
        private readonly Button stopButton;
        private readonly Action onStop;

        public ControlBarForm(Action onStopCallback)
        {
            onStop = onStopCallback;
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            TopMost = true;
            ShowInTaskbar = false;
            DoubleBuffered = true;
            BackColor = Color.FromArgb(24, 24, 27);
            Size = new Size(376, 40);

            statusLabel = new Label
            {
                Text = "Paseo is controlling this computer",
                ForeColor = Color.FromArgb(244, 244, 245),
                BackColor = Color.Transparent,
                Font = new Font("Segoe UI Semibold", 9.5f, FontStyle.Regular),
                AutoSize = false,
                AutoEllipsis = true,
                TextAlign = ContentAlignment.MiddleLeft,
                Bounds = new Rectangle(30, 0, 232, 40)
            };

            stopButton = new Button
            {
                Text = "Stop Control",
                ForeColor = Color.White,
                BackColor = Color.FromArgb(220, 38, 38),
                FlatStyle = FlatStyle.Flat,
                Font = new Font("Segoe UI", 9f, FontStyle.Bold),
                Cursor = Cursors.Hand,
                TabStop = false,
                Bounds = new Rectangle(266, 6, 98, 28)
            };
            stopButton.FlatAppearance.BorderSize = 0;
            stopButton.FlatAppearance.MouseOverBackColor = Color.FromArgb(239, 68, 68);
            stopButton.FlatAppearance.MouseDownBackColor = Color.FromArgb(185, 28, 28);
            stopButton.Click += (sender, args) => onStop();

            Controls.Add(statusLabel);
            Controls.Add(stopButton);
            ApplyRoundedRegion();
            PositionTopCenter();
        }

        public void SetLabel(string text)
        {
            statusLabel.Text = string.IsNullOrWhiteSpace(text)
                ? "Paseo is controlling this computer"
                : text;
        }

        public void PositionTopCenter()
        {
            var primary = Screen.PrimaryScreen != null ? Screen.PrimaryScreen.Bounds : new Rectangle(0, 0, 1920, 1080);
            Location = new Point(primary.X + (primary.Width - Width) / 2, primary.Y + 6);
        }

        private void ApplyRoundedRegion()
        {
            int r = 18;
            using (var path = new GraphicsPath())
            {
                path.AddArc(0, 0, r, r, 180, 90);
                path.AddArc(Width - r, 0, r, r, 270, 90);
                path.AddArc(Width - r, Height - r, r, r, 0, 90);
                path.AddArc(0, Height - r, r, r, 90, 90);
                path.CloseFigure();
                var previousRegion = Region;
                Region = new Region(path);
                if (previousRegion != null)
                {
                    previousRegion.Dispose();
                }
            }
        }

        protected override bool ShowWithoutActivation
        {
            get { return true; }
        }

        protected override CreateParams CreateParams
        {
            get
            {
                var cp = base.CreateParams;
                cp.ExStyle |= NativeMethods.WS_EX_TOOLWINDOW | NativeMethods.WS_EX_NOACTIVATE;
                return cp;
            }
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == NativeMethods.WM_MOUSEACTIVATE)
            {
                m.Result = new IntPtr(NativeMethods.MA_NOACTIVATE);
                return;
            }
            base.WndProc(ref m);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;

            using (var pen = new Pen(Color.FromArgb(249, 115, 22), 2))
            {
                e.Graphics.DrawRectangle(pen, 1, 1, Width - 3, Height - 3);
            }

            using (var brush = new SolidBrush(Color.FromArgb(249, 115, 22)))
            {
                e.Graphics.FillEllipse(brush, 12, 14, 11, 11);
            }
        }
    }

    internal static class ControlOverlay
    {
        private static readonly object Sync = new object();
        private static Thread uiThread;
        private static Form marshalForm;
        private static readonly ManualResetEventSlim Ready = new ManualResetEventSlim(false);
        private static readonly List<BorderForm> Borders = new List<BorderForm>();
        private static ControlBarForm barForm;
        private static bool visible;
        private static Action onCancel;

        public static void EnsureStarted(Action cancelCallback)
        {
            lock (Sync)
            {
                onCancel = cancelCallback;
                if (uiThread != null && uiThread.IsAlive)
                {
                    return;
                }
                Ready.Reset();
                uiThread = new Thread(() =>
                {
                    Application.EnableVisualStyles();
                    marshalForm = new Form
                    {
                        ShowInTaskbar = false,
                        FormBorderStyle = FormBorderStyle.None,
                        Size = new Size(0, 0),
                        Opacity = 0
                    };
                    var _handle = marshalForm.Handle;
                    Ready.Set();
                    Application.Run();
                });
                uiThread.IsBackground = true;
                uiThread.SetApartmentState(ApartmentState.STA);
                uiThread.Start();
            }
            Ready.Wait(3000);
        }

        public static void Show(string label, Action cancelCallback)
        {
            EnsureStarted(cancelCallback);
            if (marshalForm == null || marshalForm.IsDisposed) return;

            marshalForm.BeginInvoke(new Action(() =>
            {
                try
                {
                    RebuildBorders();
                    if (barForm == null || barForm.IsDisposed)
                    {
                        barForm = new ControlBarForm(() =>
                        {
                            HideOnUiThread();
                            Action cb = onCancel;
                            if (cb != null) cb();
                        });
                    }
                    barForm.SetLabel(label);
                    barForm.PositionTopCenter();
                    foreach (var b in Borders)
                    {
                        if (!b.Visible) b.Show();
                    }
                    if (!barForm.Visible) barForm.Show();
                    visible = true;
                }
                catch { }
            }));
        }

        public static void Hide()
        {
            if (marshalForm == null || marshalForm.IsDisposed) return;
            try
            {
                marshalForm.BeginInvoke(new Action(HideOnUiThread));
            }
            catch { }
        }

        public static void Shutdown()
        {
            if (marshalForm == null || marshalForm.IsDisposed) return;
            try
            {
                marshalForm.BeginInvoke(new Action(() =>
                {
                    HideOnUiThread();
                    foreach (var b in Borders)
                    {
                        try { b.Dispose(); } catch { }
                    }
                    Borders.Clear();
                    if (barForm != null && !barForm.IsDisposed)
                    {
                        try { barForm.Dispose(); } catch { }
                        barForm = null;
                    }
                    Application.ExitThread();
                }));
            }
            catch { }
        }

        private static void RebuildBorders()
        {
            var screens = Screen.AllScreens;
            bool same = Borders.Count == screens.Length;
            if (same)
            {
                for (int i = 0; i < screens.Length; i++)
                {
                    if (Borders[i].IsDisposed || Borders[i].Bounds != screens[i].Bounds)
                    {
                        same = false;
                        break;
                    }
                }
            }
            if (same) return;

            foreach (var old in Borders)
            {
                try { old.Hide(); old.Dispose(); } catch { }
            }
            Borders.Clear();

            foreach (var s in screens)
            {
                Borders.Add(new BorderForm(s.Bounds));
            }
        }

        private static void HideOnUiThread()
        {
            visible = false;
            foreach (var b in Borders)
            {
                try { if (!b.IsDisposed && b.Visible) b.Hide(); } catch { }
            }
            if (barForm != null && !barForm.IsDisposed && barForm.Visible)
            {
                try { barForm.Hide(); } catch { }
            }
        }

        public static bool IsVisible
        {
            get { return visible; }
        }
    }

    internal static class Program
    {
        private static readonly object StdoutLock = new object();
        private static readonly int CurrentPid = Process.GetCurrentProcess().Id;
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer
        {
            MaxJsonLength = int.MaxValue,
            RecursionLimit = 64
        };

        private static readonly Dictionary<string, ushort> KeyMap = BuildKeyMap();
        private static readonly HashSet<ushort> ExtendedKeys = new HashSet<ushort>
        {
            0x21, 0x22, 0x23, 0x24, // PgUp, PgDn, End, Home
            0x25, 0x26, 0x27, 0x28, // Arrows
            0x2C, 0x2D, 0x2E,       // PrintScreen, Insert, Delete
            0x5B, 0x5C, 0x5D,       // LWin, RWin, Apps
            0xA3, 0xA5,             // RControl, RMenu
            0x6F                    // Numpad Divide
        };

        [STAThread]
        public static void Main(string[] args)
        {
            EnableDpiAwareness();

            Console.InputEncoding = new UTF8Encoding(false);
            Console.OutputEncoding = new UTF8Encoding(false);

            string line;
            while ((line = Console.ReadLine()) != null)
            {
                if (string.IsNullOrWhiteSpace(line))
                {
                    continue;
                }

                long id = 0;
                try
                {
                    var req = Json.Deserialize<Dictionary<string, object>>(line);
                    id = GetLong(req, "id", 0);
                    string op = GetString(req, "op", "");
                    var p = GetDict(req, "params");

                    if (op == "exit")
                    {
                        ControlOverlay.Shutdown();
                        WriteOk(id, new Dictionary<string, object> { { "ok", true } });
                        break;
                    }

                    object result = Dispatch(op, p);
                    WriteOk(id, result);
                }
                catch (Exception ex)
                {
                    WriteError(id, ex.Message);
                }
            }
        }

        private static void EnableDpiAwareness()
        {
            try
            {
                if (NativeMethods.SetProcessDpiAwarenessContext(NativeMethods.DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2))
                {
                    return;
                }
            }
            catch { }

            try
            {
                NativeMethods.SetProcessDpiAwareness(2);
                return;
            }
            catch { }

            try
            {
                NativeMethods.SetProcessDPIAware();
            }
            catch { }
        }

        private static object Dispatch(string op, Dictionary<string, object> p)
        {
            switch (op)
            {
                case "ping":
                    return new Dictionary<string, object> { { "ok", true } };
                case "state":
                    return GetState();
                case "capture":
                    return CaptureScreen(p);
                case "mouse":
                    return HandleMouse(p);
                case "keyboard_type":
                    return HandleKeyboardType(p);
                case "keyboard_press":
                    return HandleKeyboardPress(p);
                case "windows_list":
                    return ListWindows(GetBool(p, "includeMinimized", true));
                case "window_action":
                    return HandleWindowAction(p);
                case "clipboard_get":
                    return GetClipboard();
                case "clipboard_set":
                    return SetClipboard(GetString(p, "text", ""));
                case "overlay_show":
                    ControlOverlay.Show(
                        GetString(p, "label", "Paseo is controlling this computer"),
                        () => WriteEvent("cancel_requested", new Dictionary<string, object> { { "reason", "user_stop_button" } }));
                    return new Dictionary<string, object> { { "ok", true }, { "visible", true } };
                case "overlay_hide":
                    ControlOverlay.Hide();
                    return new Dictionary<string, object> { { "ok", true }, { "visible", false } };
                default:
                    throw new InvalidOperationException("Unknown operation: " + op);
            }
        }

        private static Dictionary<string, object> RectToDict(Rectangle r)
        {
            return new Dictionary<string, object>
            {
                { "x", r.X },
                { "y", r.Y },
                { "width", r.Width },
                { "height", r.Height }
            };
        }

        private static Dictionary<string, object> GetCursorDict()
        {
            NativeMethods.POINT pt;
            NativeMethods.GetCursorPos(out pt);
            return new Dictionary<string, object>
            {
                { "x", pt.X },
                { "y", pt.Y }
            };
        }

        private static Rectangle GetVirtualBounds()
        {
            int x = NativeMethods.GetSystemMetrics(NativeMethods.SM_XVIRTUALSCREEN);
            int y = NativeMethods.GetSystemMetrics(NativeMethods.SM_YVIRTUALSCREEN);
            int w = NativeMethods.GetSystemMetrics(NativeMethods.SM_CXVIRTUALSCREEN);
            int h = NativeMethods.GetSystemMetrics(NativeMethods.SM_CYVIRTUALSCREEN);
            if (w <= 0 || h <= 0)
            {
                var primary = Screen.PrimaryScreen.Bounds;
                return primary;
            }
            return new Rectangle(x, y, w, h);
        }

        private static double GetMonitorScale(Rectangle bounds)
        {
            try
            {
                var pt = new NativeMethods.POINT
                {
                    X = bounds.X + bounds.Width / 2,
                    Y = bounds.Y + bounds.Height / 2
                };
                IntPtr hMon = NativeMethods.MonitorFromPoint(pt, 2);
                if (hMon != IntPtr.Zero)
                {
                    uint dpiX, dpiY;
                    if (NativeMethods.GetDpiForMonitor(hMon, 0, out dpiX, out dpiY) == 0 && dpiX > 0)
                    {
                        return Math.Round(dpiX / 96.0, 2);
                    }
                }
            }
            catch { }
            return 1.0;
        }

        private static List<Dictionary<string, object>> GetDisplaysList()
        {
            var screens = Screen.AllScreens;
            var list = new List<Dictionary<string, object>>(screens.Length);
            for (int i = 0; i < screens.Length; i++)
            {
                var s = screens[i];
                list.Add(new Dictionary<string, object>
                {
                    { "id", i.ToString(CultureInfo.InvariantCulture) },
                    { "index", i },
                    { "deviceName", s.DeviceName ?? ("DISPLAY" + (i + 1)) },
                    { "primary", s.Primary },
                    { "bounds", RectToDict(s.Bounds) },
                    { "workArea", RectToDict(s.WorkingArea) },
                    { "scaleFactor", GetMonitorScale(s.Bounds) }
                });
            }
            return list;
        }

        private static Dictionary<string, object> GetState()
        {
            var virtualBounds = GetVirtualBounds();
            var displays = GetDisplaysList();
            IntPtr fg = NativeMethods.GetForegroundWindow();
            Dictionary<string, object> activeWindow = null;
            if (fg != IntPtr.Zero)
            {
                activeWindow = BuildWindowInfo(fg, fg);
            }
            return new Dictionary<string, object>
            {
                { "virtualBounds", RectToDict(virtualBounds) },
                { "cursor", GetCursorDict() },
                { "displays", displays },
                { "activeWindow", activeWindow }
            };
        }

        private static Rectangle ResolveCaptureBounds(Dictionary<string, object> p)
        {
            var region = GetDict(p, "region");
            if (region != null && region.Count > 0)
            {
                int rx = GetInt(region, "x", 0);
                int ry = GetInt(region, "y", 0);
                int rw = Math.Max(1, GetInt(region, "width", 1));
                int rh = Math.Max(1, GetInt(region, "height", 1));
                return new Rectangle(rx, ry, rw, rh);
            }

            string displayId = GetString(p, "displayId", "primary");
            if (string.Equals(displayId, "all", StringComparison.OrdinalIgnoreCase))
            {
                return GetVirtualBounds();
            }

            var screens = Screen.AllScreens;
            if (string.Equals(displayId, "primary", StringComparison.OrdinalIgnoreCase))
            {
                var primary = Screen.PrimaryScreen;
                return primary != null ? primary.Bounds : GetVirtualBounds();
            }

            int idx;
            if (int.TryParse(displayId, NumberStyles.Integer, CultureInfo.InvariantCulture, out idx) &&
                idx >= 0 && idx < screens.Length)
            {
                return screens[idx].Bounds;
            }

            foreach (var s in screens)
            {
                if (string.Equals(s.DeviceName, displayId, StringComparison.OrdinalIgnoreCase))
                {
                    return s.Bounds;
                }
            }

            return Screen.PrimaryScreen != null ? Screen.PrimaryScreen.Bounds : GetVirtualBounds();
        }

        private static Dictionary<string, object> CaptureScreen(Dictionary<string, object> p)
        {
            Rectangle bounds = ResolveCaptureBounds(p);
            string format = GetString(p, "format", "jpeg").ToLowerInvariant();
            int quality = Clamp(GetInt(p, "quality", 70), 10, 100);
            int maxWidth = Clamp(GetInt(p, "maxWidth", 1280), 320, 4096);
            bool includeCursor = GetBool(p, "includeCursor", true);
            string outputPath = GetString(p, "outputPath", "");
            bool includeBase64 = GetBool(p, "includeBase64", true);

            using (var rawBmp = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format32bppArgb))
            {
                try
                {
                    using (var g = Graphics.FromImage(rawBmp))
                    {
                        g.CopyFromScreen(bounds.X, bounds.Y, 0, 0, new Size(bounds.Width, bounds.Height), CopyPixelOperation.SourceCopy);

                        if (includeCursor)
                        {
                            DrawCursorOnto(g, bounds.X, bounds.Y);
                        }
                    }
                }
                catch (System.ComponentModel.Win32Exception ex)
                {
                    throw new InvalidOperationException(
                        "Cannot capture desktop screen (the Windows session may be locked or running on a non-interactive desktop): " + ex.Message);
                }

                Bitmap finalBmp = rawBmp;
                bool ownsFinal = false;
                if (bounds.Width > maxWidth)
                {
                    int targetW = maxWidth;
                    int targetH = Math.Max(1, (int)Math.Round(bounds.Height * ((double)targetW / bounds.Width)));
                    finalBmp = new Bitmap(targetW, targetH, PixelFormat.Format32bppArgb);
                    ownsFinal = true;
                    using (var g2 = Graphics.FromImage(finalBmp))
                    {
                        g2.InterpolationMode = InterpolationMode.HighQualityBilinear;
                        g2.CompositingQuality = CompositingQuality.HighSpeed;
                        g2.PixelOffsetMode = PixelOffsetMode.HighSpeed;
                        g2.DrawImage(rawBmp, 0, 0, targetW, targetH);
                    }
                }

                try
                {
                    byte[] bytes = EncodeBitmap(finalBmp, format, quality);
                    if (!string.IsNullOrEmpty(outputPath))
                    {
                        string dir = Path.GetDirectoryName(outputPath);
                        if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
                        {
                            Directory.CreateDirectory(dir);
                        }
                        File.WriteAllBytes(outputPath, bytes);
                    }

                    long ts = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
                    var result = new Dictionary<string, object>
                    {
                        { "mimeType", format == "png" ? "image/png" : "image/jpeg" },
                        { "width", finalBmp.Width },
                        { "height", finalBmp.Height },
                        { "sourceBounds", RectToDict(bounds) },
                        { "cursor", GetCursorDict() },
                        { "timestamp", ts },
                        { "byteLength", bytes.Length }
                    };
                    if (includeBase64)
                    {
                        result["base64"] = Convert.ToBase64String(bytes);
                    }
                    if (!string.IsNullOrEmpty(outputPath))
                    {
                        result["path"] = outputPath;
                    }
                    return result;
                }
                finally
                {
                    if (ownsFinal)
                    {
                        finalBmp.Dispose();
                    }
                }
            }
        }

        private static void DrawCursorOnto(Graphics g, int originX, int originY)
        {
            try
            {
                var ci = new NativeMethods.CURSORINFO();
                ci.cbSize = Marshal.SizeOf(typeof(NativeMethods.CURSORINFO));
                if (!NativeMethods.GetCursorInfo(out ci) || (ci.flags & NativeMethods.CURSOR_SHOWING) == 0 || ci.hCursor == IntPtr.Zero)
                {
                    return;
                }

                int hotX = 0;
                int hotY = 0;
                NativeMethods.ICONINFO ii;
                if (NativeMethods.GetIconInfo(ci.hCursor, out ii))
                {
                    hotX = ii.xHotspot;
                    hotY = ii.yHotspot;
                    if (ii.hbmMask != IntPtr.Zero) NativeMethods.DeleteObject(ii.hbmMask);
                    if (ii.hbmColor != IntPtr.Zero) NativeMethods.DeleteObject(ii.hbmColor);
                }

                int x = ci.ptScreenPos.X - originX - hotX;
                int y = ci.ptScreenPos.Y - originY - hotY;

                IntPtr hdc = g.GetHdc();
                try
                {
                    NativeMethods.DrawIconEx(hdc, x, y, ci.hCursor, 0, 0, 0, IntPtr.Zero, NativeMethods.DI_NORMAL);
                }
                finally
                {
                    g.ReleaseHdc(hdc);
                }
            }
            catch
            {
                // Ignore cursor overlay errors so screenshots still succeed.
            }
        }

        private static byte[] EncodeBitmap(Bitmap bmp, string format, int quality)
        {
            using (var ms = new MemoryStream())
            {
                if (format == "png")
                {
                    bmp.Save(ms, ImageFormat.Png);
                }
                else
                {
                    ImageCodecInfo jpegCodec = GetEncoder(ImageFormat.Jpeg);
                    if (jpegCodec != null)
                    {
                        using (var encParams = new EncoderParameters(1))
                        using (var qualityParam = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)quality))
                        {
                            encParams.Param[0] = qualityParam;
                            bmp.Save(ms, jpegCodec, encParams);
                        }
                    }
                    else
                    {
                        bmp.Save(ms, ImageFormat.Jpeg);
                    }
                }
                return ms.ToArray();
            }
        }

        private static ImageCodecInfo GetEncoder(ImageFormat format)
        {
            foreach (var codec in ImageCodecInfo.GetImageEncoders())
            {
                if (codec.FormatID == format.Guid)
                {
                    return codec;
                }
            }
            return null;
        }

        private static void MovePointer(int x, int y)
        {
            Rectangle vb = GetVirtualBounds();
            int dx = Clamp((int)Math.Round(((x - vb.X) * 65535.0) / Math.Max(1, vb.Width - 1)), 0, 65535);
            int dy = Clamp((int)Math.Round(((y - vb.Y) * 65535.0) / Math.Max(1, vb.Height - 1)), 0, 65535);

            NativeMethods.SetCursorPos(x, y);

            var inputs = new NativeMethods.INPUT[1];
            inputs[0].type = NativeMethods.INPUT_MOUSE;
            inputs[0].U.mi.dx = dx;
            inputs[0].U.mi.dy = dy;
            inputs[0].U.mi.dwFlags = NativeMethods.MOUSEEVENTF_MOVE | NativeMethods.MOUSEEVENTF_ABSOLUTE | NativeMethods.MOUSEEVENTF_VIRTUALDESK;
            NativeMethods.SendInput(1, inputs, Marshal.SizeOf(typeof(NativeMethods.INPUT)));
        }

        private static void SendMouseButton(string button, bool down)
        {
            uint flag;
            switch (button)
            {
                case "right":
                    flag = down ? NativeMethods.MOUSEEVENTF_RIGHTDOWN : NativeMethods.MOUSEEVENTF_RIGHTUP;
                    break;
                case "middle":
                    flag = down ? NativeMethods.MOUSEEVENTF_MIDDLEDOWN : NativeMethods.MOUSEEVENTF_MIDDLEUP;
                    break;
                default:
                    flag = down ? NativeMethods.MOUSEEVENTF_LEFTDOWN : NativeMethods.MOUSEEVENTF_LEFTUP;
                    break;
            }

            var inputs = new NativeMethods.INPUT[1];
            inputs[0].type = NativeMethods.INPUT_MOUSE;
            inputs[0].U.mi.dwFlags = flag;
            NativeMethods.SendInput(1, inputs, Marshal.SizeOf(typeof(NativeMethods.INPUT)));
        }

        private static Dictionary<string, object> HandleMouse(Dictionary<string, object> p)
        {
            string action = GetString(p, "action", "click").ToLowerInvariant();
            string button = GetString(p, "button", "left").ToLowerInvariant();

            switch (action)
            {
                case "move":
                {
                    MovePointer(GetInt(p, "x", 0), GetInt(p, "y", 0));
                    break;
                }
                case "click":
                {
                    int x = GetInt(p, "x", 0);
                    int y = GetInt(p, "y", 0);
                    int count = Clamp(GetInt(p, "count", 1), 1, 3);
                    MovePointer(x, y);
                    Thread.Sleep(10);
                    for (int i = 0; i < count; i++)
                    {
                        SendMouseButton(button, true);
                        Thread.Sleep(20);
                        SendMouseButton(button, false);
                        if (i + 1 < count)
                        {
                            Thread.Sleep(45);
                        }
                    }
                    break;
                }
                case "down":
                {
                    MovePointer(GetInt(p, "x", 0), GetInt(p, "y", 0));
                    Thread.Sleep(10);
                    SendMouseButton(button, true);
                    break;
                }
                case "up":
                {
                    MovePointer(GetInt(p, "x", 0), GetInt(p, "y", 0));
                    Thread.Sleep(10);
                    SendMouseButton(button, false);
                    break;
                }
                case "drag":
                {
                    int fromX = GetInt(p, "fromX", 0);
                    int fromY = GetInt(p, "fromY", 0);
                    int toX = GetInt(p, "toX", 0);
                    int toY = GetInt(p, "toY", 0);
                    int steps = Clamp(GetInt(p, "steps", 12), 2, 60);
                    int durationMs = Clamp(GetInt(p, "durationMs", 180), 0, 5000);
                    int stepDelay = durationMs > 0 ? Math.Max(1, durationMs / steps) : 0;

                    MovePointer(fromX, fromY);
                    Thread.Sleep(20);
                    SendMouseButton(button, true);
                    Thread.Sleep(25);
                    for (int i = 1; i <= steps; i++)
                    {
                        double t = (double)i / steps;
                        int nx = (int)Math.Round(fromX + (toX - fromX) * t);
                        int ny = (int)Math.Round(fromY + (toY - fromY) * t);
                        MovePointer(nx, ny);
                        if (stepDelay > 0)
                        {
                            Thread.Sleep(stepDelay);
                        }
                    }
                    Thread.Sleep(20);
                    SendMouseButton(button, false);
                    break;
                }
                case "scroll":
                {
                    if (p.ContainsKey("x") && p.ContainsKey("y") && p["x"] != null && p["y"] != null)
                    {
                        MovePointer(GetInt(p, "x", 0), GetInt(p, "y", 0));
                        Thread.Sleep(10);
                    }
                    int deltaY = GetInt(p, "deltaY", 0);
                    int deltaX = GetInt(p, "deltaX", 0);
                    if (deltaY != 0)
                    {
                        var inputs = new NativeMethods.INPUT[1];
                        inputs[0].type = NativeMethods.INPUT_MOUSE;
                        inputs[0].U.mi.dwFlags = NativeMethods.MOUSEEVENTF_WHEEL;
                        inputs[0].U.mi.mouseData = unchecked((uint)(deltaY * 120));
                        NativeMethods.SendInput(1, inputs, Marshal.SizeOf(typeof(NativeMethods.INPUT)));
                    }
                    if (deltaX != 0)
                    {
                        var inputs = new NativeMethods.INPUT[1];
                        inputs[0].type = NativeMethods.INPUT_MOUSE;
                        inputs[0].U.mi.dwFlags = NativeMethods.MOUSEEVENTF_HWHEEL;
                        inputs[0].U.mi.mouseData = unchecked((uint)(deltaX * 120));
                        NativeMethods.SendInput(1, inputs, Marshal.SizeOf(typeof(NativeMethods.INPUT)));
                    }
                    break;
                }
                default:
                    throw new InvalidOperationException("Unsupported mouse action: " + action);
            }

            return new Dictionary<string, object>
            {
                { "ok", true },
                { "cursor", GetCursorDict() }
            };
        }

        private static void SendVirtualKey(ushort vk, bool keyUp)
        {
            uint flags = keyUp ? NativeMethods.KEYEVENTF_KEYUP : 0;
            if (ExtendedKeys.Contains(vk))
            {
                flags |= NativeMethods.KEYEVENTF_EXTENDEDKEY;
            }
            ushort scan = (ushort)(NativeMethods.MapVirtualKey(vk, 0) & 0xFFFF);

            var inputs = new NativeMethods.INPUT[1];
            inputs[0].type = NativeMethods.INPUT_KEYBOARD;
            inputs[0].U.ki.wVk = vk;
            inputs[0].U.ki.wScan = scan;
            inputs[0].U.ki.dwFlags = flags;
            NativeMethods.SendInput(1, inputs, Marshal.SizeOf(typeof(NativeMethods.INPUT)));
        }

        private static void SendUnicodeChar(char ch)
        {
            var down = new NativeMethods.INPUT[1];
            down[0].type = NativeMethods.INPUT_KEYBOARD;
            down[0].U.ki.wVk = 0;
            down[0].U.ki.wScan = ch;
            down[0].U.ki.dwFlags = NativeMethods.KEYEVENTF_UNICODE;
            NativeMethods.SendInput(1, down, Marshal.SizeOf(typeof(NativeMethods.INPUT)));

            var up = new NativeMethods.INPUT[1];
            up[0].type = NativeMethods.INPUT_KEYBOARD;
            up[0].U.ki.wVk = 0;
            up[0].U.ki.wScan = ch;
            up[0].U.ki.dwFlags = NativeMethods.KEYEVENTF_UNICODE | NativeMethods.KEYEVENTF_KEYUP;
            NativeMethods.SendInput(1, up, Marshal.SizeOf(typeof(NativeMethods.INPUT)));
        }

        private static Dictionary<string, object> HandleKeyboardType(Dictionary<string, object> p)
        {
            string text = GetString(p, "text", "");
            int delayMs = Clamp(GetInt(p, "delayMs", 0), 0, 200);

            IntPtr fg = NativeMethods.GetForegroundWindow();
            uint fgPid;
            uint fgThread = fg != IntPtr.Zero ? NativeMethods.GetWindowThreadProcessId(fg, out fgPid) : 0;
            IntPtr hkl = NativeMethods.GetKeyboardLayout(fgThread);

            for (int i = 0; i < text.Length; i++)
            {
                char ch = text[i];
                if (ch == '\r')
                {
                    if (i + 1 < text.Length && text[i + 1] == '\n')
                    {
                        i++;
                    }
                    SendVirtualKey(0x0D, false);
                    SendVirtualKey(0x0D, true);
                }
                else if (ch == '\n')
                {
                    SendVirtualKey(0x0D, false);
                    SendVirtualKey(0x0D, true);
                }
                else if (ch == '\t')
                {
                    SendVirtualKey(0x09, false);
                    SendVirtualKey(0x09, true);
                }
                else
                {
                    short vkState = (ch >= 0x20 && ch <= 0x7E) ? NativeMethods.VkKeyScanEx(ch, hkl) : (short)-1;
                    if (vkState != -1)
                    {
                        ushort vk = (ushort)(vkState & 0xFF);
                        int shiftState = (vkState >> 8) & 0xFF;
                        bool needShift = (shiftState & 1) != 0;
                        bool needCtrl = (shiftState & 2) != 0;
                        bool needAlt = (shiftState & 4) != 0;

                        if (needCtrl) SendVirtualKey(0x11, false);
                        if (needAlt) SendVirtualKey(0x12, false);
                        if (needShift) SendVirtualKey(0x10, false);

                        SendVirtualKey(vk, false);
                        SendVirtualKey(vk, true);

                        if (needShift) SendVirtualKey(0x10, true);
                        if (needAlt) SendVirtualKey(0x12, true);
                        if (needCtrl) SendVirtualKey(0x11, true);
                    }
                    else
                    {
                        SendUnicodeChar(ch);
                    }
                }

                if (delayMs > 0)
                {
                    Thread.Sleep(delayMs);
                }
            }

            return new Dictionary<string, object>
            {
                { "ok", true },
                { "length", text.Length }
            };
        }

        private static ushort ResolveKeyCode(string raw)
        {
            string normalized = (raw ?? "").Trim().ToLowerInvariant();
            ushort vk;
            if (KeyMap.TryGetValue(normalized, out vk))
            {
                return vk;
            }
            if (normalized.Length == 1)
            {
                char c = normalized[0];
                if (c >= 'a' && c <= 'z') return (ushort)(0x41 + (c - 'a'));
                if (c >= '0' && c <= '9') return (ushort)(0x30 + (c - '0'));
            }
            throw new ArgumentException("Unknown key name: " + raw);
        }

        private static Dictionary<string, object> HandleKeyboardPress(Dictionary<string, object> p)
        {
            var rawKeys = GetStringList(p, "keys");
            if (rawKeys.Count == 0)
            {
                throw new ArgumentException("At least one key is required.");
            }
            string action = GetString(p, "action", "tap").ToLowerInvariant();

            var codes = new List<ushort>(rawKeys.Count);
            foreach (string key in rawKeys)
            {
                codes.Add(ResolveKeyCode(key));
            }

            if (action == "down")
            {
                foreach (ushort vk in codes) SendVirtualKey(vk, false);
            }
            else if (action == "up")
            {
                for (int i = codes.Count - 1; i >= 0; i--) SendVirtualKey(codes[i], true);
            }
            else
            {
                for (int i = 0; i < codes.Count; i++)
                {
                    SendVirtualKey(codes[i], false);
                    if (codes.Count > 1 && i < codes.Count - 1) Thread.Sleep(12);
                }
                Thread.Sleep(25);
                for (int i = codes.Count - 1; i >= 0; i--)
                {
                    SendVirtualKey(codes[i], true);
                    if (codes.Count > 1 && i > 0) Thread.Sleep(10);
                }
            }

            return new Dictionary<string, object> { { "ok", true } };
        }

        private static Dictionary<string, object> BuildWindowInfo(IntPtr hwnd, IntPtr fgHwnd)
        {
            int len = NativeMethods.GetWindowTextLength(hwnd);
            var sb = new StringBuilder(len + 1);
            if (len > 0)
            {
                NativeMethods.GetWindowText(hwnd, sb, sb.Capacity);
            }
            string title = sb.ToString();

            NativeMethods.RECT rect;
            NativeMethods.GetWindowRect(hwnd, out rect);

            uint pid;
            NativeMethods.GetWindowThreadProcessId(hwnd, out pid);
            string procName = "";
            try
            {
                using (var proc = Process.GetProcessById((int)pid))
                {
                    procName = proc.ProcessName;
                }
            }
            catch { }

            return new Dictionary<string, object>
            {
                { "hwnd", hwnd.ToInt64().ToString(CultureInfo.InvariantCulture) },
                { "title", title },
                { "processName", procName },
                { "pid", (int)pid },
                { "bounds", new Dictionary<string, object>
                    {
                        { "x", rect.Left },
                        { "y", rect.Top },
                        { "width", Math.Max(0, rect.Right - rect.Left) },
                        { "height", Math.Max(0, rect.Bottom - rect.Top) }
                    }
                },
                { "isMinimized", NativeMethods.IsIconic(hwnd) },
                { "isMaximized", NativeMethods.IsZoomed(hwnd) },
                { "isFocused", hwnd == fgHwnd }
            };
        }

        private static Dictionary<string, object> ListWindows(bool includeMinimized)
        {
            var results = new List<Dictionary<string, object>>();
            IntPtr fg = NativeMethods.GetForegroundWindow();

            NativeMethods.EnumWindows((hwnd, lParam) =>
            {
                if (!NativeMethods.IsWindowVisible(hwnd)) return true;

                uint wPid;
                NativeMethods.GetWindowThreadProcessId(hwnd, out wPid);
                if ((int)wPid == CurrentPid) return true;

                int exStyle = NativeMethods.GetWindowLong(hwnd, NativeMethods.GWL_EXSTYLE);
                if ((exStyle & NativeMethods.WS_EX_TOOLWINDOW) != 0) return true;

                int cloaked = 0;
                if (NativeMethods.DwmGetWindowAttribute(hwnd, NativeMethods.DWMWA_CLOAKED, out cloaked, sizeof(int)) == 0 && cloaked != 0)
                {
                    return true;
                }

                if (!includeMinimized && NativeMethods.IsIconic(hwnd)) return true;

                int len = NativeMethods.GetWindowTextLength(hwnd);
                if (len <= 0) return true;

                var info = BuildWindowInfo(hwnd, fg);
                string title = (string)info["title"];
                if (string.IsNullOrWhiteSpace(title)) return true;

                var b = (Dictionary<string, object>)info["bounds"];
                bool isMin = (bool)info["isMinimized"];
                if (!isMin && ((int)b["width"] <= 0 || (int)b["height"] <= 0)) return true;

                results.Add(info);
                return true;
            }, IntPtr.Zero);

            return new Dictionary<string, object> { { "windows", results } };
        }

        private static IntPtr ResolveWindowHandle(Dictionary<string, object> p)
        {
            string hwndStr = GetString(p, "hwnd", "");
            if (!string.IsNullOrEmpty(hwndStr))
            {
                long raw;
                if (!long.TryParse(hwndStr, NumberStyles.Integer, CultureInfo.InvariantCulture, out raw))
                {
                    throw new ArgumentException("Invalid hwnd value: " + hwndStr);
                }
                IntPtr h = new IntPtr(raw);
                if (!NativeMethods.IsWindow(h))
                {
                    throw new InvalidOperationException("Window handle no longer exists: " + hwndStr);
                }
                return h;
            }

            string titleContains = GetString(p, "titleContains", "");
            if (!string.IsNullOrEmpty(titleContains))
            {
                var listed = (List<Dictionary<string, object>>)ListWindows(true)["windows"];
                foreach (var win in listed)
                {
                    string title = (string)win["title"];
                    if (title.IndexOf(titleContains, StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        return new IntPtr(long.Parse((string)win["hwnd"], CultureInfo.InvariantCulture));
                    }
                }
                throw new InvalidOperationException("No visible window matched title: " + titleContains);
            }

            throw new ArgumentException("Either hwnd or titleContains must be provided.");
        }

        private static void FocusWindow(IntPtr hwnd)
        {
            if (NativeMethods.IsIconic(hwnd))
            {
                NativeMethods.ShowWindow(hwnd, NativeMethods.SW_RESTORE);
            }
            else
            {
                NativeMethods.ShowWindow(hwnd, NativeMethods.SW_SHOW);
            }

            IntPtr fg = NativeMethods.GetForegroundWindow();
            uint currentThread = NativeMethods.GetCurrentThreadId();
            uint fgPid;
            uint fgThread = fg != IntPtr.Zero ? NativeMethods.GetWindowThreadProcessId(fg, out fgPid) : 0;
            uint targetPid;
            uint targetThread = NativeMethods.GetWindowThreadProcessId(hwnd, out targetPid);

            bool attachedFg = false;
            bool attachedTarget = false;
            try
            {
                if (fgThread != 0 && fgThread != currentThread)
                {
                    attachedFg = NativeMethods.AttachThreadInput(currentThread, fgThread, true);
                }
                if (targetThread != 0 && targetThread != currentThread)
                {
                    attachedTarget = NativeMethods.AttachThreadInput(currentThread, targetThread, true);
                }

                NativeMethods.BringWindowToTop(hwnd);
                NativeMethods.SetForegroundWindow(hwnd);
                NativeMethods.SwitchToThisWindow(hwnd, true);
            }
            finally
            {
                if (attachedTarget) NativeMethods.AttachThreadInput(currentThread, targetThread, false);
                if (attachedFg) NativeMethods.AttachThreadInput(currentThread, fgThread, false);
            }
        }

        private static Dictionary<string, object> HandleWindowAction(Dictionary<string, object> p)
        {
            string action = GetString(p, "action", "focus").ToLowerInvariant();
            IntPtr hwnd = ResolveWindowHandle(p);

            switch (action)
            {
                case "focus":
                    FocusWindow(hwnd);
                    break;
                case "minimize":
                    NativeMethods.ShowWindow(hwnd, NativeMethods.SW_MINIMIZE);
                    break;
                case "maximize":
                    NativeMethods.ShowWindow(hwnd, NativeMethods.SW_MAXIMIZE);
                    break;
                case "restore":
                    NativeMethods.ShowWindow(hwnd, NativeMethods.SW_RESTORE);
                    break;
                case "close":
                    NativeMethods.PostMessage(hwnd, NativeMethods.WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
                    break;
                case "move":
                {
                    if (NativeMethods.IsIconic(hwnd) || NativeMethods.IsZoomed(hwnd))
                    {
                        NativeMethods.ShowWindow(hwnd, NativeMethods.SW_RESTORE);
                    }
                    NativeMethods.RECT cur;
                    NativeMethods.GetWindowRect(hwnd, out cur);
                    int x = p.ContainsKey("x") && p["x"] != null ? GetInt(p, "x", cur.Left) : cur.Left;
                    int y = p.ContainsKey("y") && p["y"] != null ? GetInt(p, "y", cur.Top) : cur.Top;
                    int w = p.ContainsKey("width") && p["width"] != null ? GetInt(p, "width", cur.Right - cur.Left) : (cur.Right - cur.Left);
                    int h = p.ContainsKey("height") && p["height"] != null ? GetInt(p, "height", cur.Bottom - cur.Top) : (cur.Bottom - cur.Top);
                    NativeMethods.SetWindowPos(hwnd, IntPtr.Zero, x, y, Math.Max(50, w), Math.Max(50, h), NativeMethods.SWP_NOZORDER | NativeMethods.SWP_NOACTIVATE);
                    break;
                }
                default:
                    throw new InvalidOperationException("Unsupported window action: " + action);
            }

            Thread.Sleep(30);
            IntPtr fg = NativeMethods.GetForegroundWindow();
            return new Dictionary<string, object>
            {
                { "ok", true },
                { "window", BuildWindowInfo(hwnd, fg) }
            };
        }

        private static Dictionary<string, object> GetClipboard()
        {
            string text = "";
            Exception err = null;
            var t = new Thread(() =>
            {
                for (int attempt = 0; attempt < 5; attempt++)
                {
                    try
                    {
                        text = Clipboard.ContainsText() ? Clipboard.GetText() : "";
                        err = null;
                        return;
                    }
                    catch (Exception ex)
                    {
                        err = ex;
                        Thread.Sleep(25);
                    }
                }
            });
            t.SetApartmentState(ApartmentState.STA);
            t.Start();
            t.Join(2000);
            if (err != null) throw err;
            return new Dictionary<string, object> { { "text", text ?? "" } };
        }

        private static Dictionary<string, object> SetClipboard(string text)
        {
            Exception err = null;
            var t = new Thread(() =>
            {
                for (int attempt = 0; attempt < 5; attempt++)
                {
                    try
                    {
                        if (string.IsNullOrEmpty(text))
                        {
                            Clipboard.Clear();
                        }
                        else
                        {
                            Clipboard.SetText(text);
                        }
                        err = null;
                        return;
                    }
                    catch (Exception ex)
                    {
                        err = ex;
                        Thread.Sleep(25);
                    }
                }
            });
            t.SetApartmentState(ApartmentState.STA);
            t.Start();
            t.Join(2000);
            if (err != null) throw err;
            return new Dictionary<string, object> { { "ok", true } };
        }

        private static Dictionary<string, ushort> BuildKeyMap()
        {
            var m = new Dictionary<string, ushort>(StringComparer.OrdinalIgnoreCase)
            {
                { "backspace", 0x08 }, { "bs", 0x08 }, { "back", 0x08 },
                { "tab", 0x09 },
                { "enter", 0x0D }, { "return", 0x0D },
                { "shift", 0x10 }, { "lshift", 0xA0 }, { "rshift", 0xA1 },
                { "ctrl", 0x11 }, { "control", 0x11 }, { "lctrl", 0xA2 }, { "rctrl", 0xA3 },
                { "alt", 0x12 }, { "menu", 0x12 }, { "option", 0x12 }, { "lalt", 0xA4 }, { "ralt", 0xA5 },
                { "pause", 0x13 },
                { "capslock", 0x14 }, { "caps", 0x14 },
                { "esc", 0x1B }, { "escape", 0x1B },
                { "space", 0x20 }, { "spacebar", 0x20 },
                { "pageup", 0x21 }, { "pgup", 0x21 },
                { "pagedown", 0x22 }, { "pgdn", 0x22 },
                { "end", 0x23 },
                { "home", 0x24 },
                { "left", 0x25 }, { "arrowleft", 0x25 },
                { "up", 0x26 }, { "arrowup", 0x26 },
                { "right", 0x27 }, { "arrowright", 0x27 },
                { "down", 0x28 }, { "arrowdown", 0x28 },
                { "printscreen", 0x2C }, { "prtsc", 0x2C },
                { "insert", 0x2D }, { "ins", 0x2D },
                { "delete", 0x2E }, { "del", 0x2E },
                { "win", 0x5B }, { "lwin", 0x5B }, { "meta", 0x5B }, { "super", 0x5B }, { "cmd", 0x5B },
                { "rwin", 0x5C },
                { "apps", 0x5D }, { "contextmenu", 0x5D },
                { "numlock", 0x90 },
                { "scrolllock", 0x91 },
                { "volumemute", 0xAD }, { "mute", 0xAD },
                { "volumedown", 0xAE },
                { "volumeup", 0xAF },
                { "medianext", 0xB0 },
                { "mediaprev", 0xB1 },
                { "mediastop", 0xB2 },
                { "mediaplaypause", 0xB3 },
                { ";", 0xBA }, { "semicolon", 0xBA },
                { "=", 0xBB }, { "equal", 0xBB }, { "equals", 0xBB }, { "plus", 0xBB },
                { ",", 0xBC }, { "comma", 0xBC },
                { "-", 0xBD }, { "minus", 0xBD },
                { ".", 0xBE }, { "period", 0xBE },
                { "/", 0xBF }, { "slash", 0xBF },
                { "\x60", 0xC0 }, { "backquote", 0xC0 }, { "grave", 0xC0 },
                { "[", 0xDB }, { "bracketleft", 0xDB },
                { "\\", 0xDC }, { "backslash", 0xDC },
                { "]", 0xDD }, { "bracketright", 0xDD },
                { "'", 0xDE }, { "quote", 0xDE }
            };

            for (int f = 1; f <= 24; f++)
            {
                m["f" + f] = (ushort)(0x6F + f);
            }
            return m;
        }

        private static void WriteOk(long id, object data)
        {
            var resp = new Dictionary<string, object>
            {
                { "id", id },
                { "ok", true },
                { "data", data }
            };
            lock (StdoutLock)
            {
                Console.WriteLine(Json.Serialize(resp));
                Console.Out.Flush();
            }
        }

        private static void WriteError(long id, string message)
        {
            var resp = new Dictionary<string, object>
            {
                { "id", id },
                { "ok", false },
                { "error", message ?? "Unknown error" }
            };
            lock (StdoutLock)
            {
                Console.WriteLine(Json.Serialize(resp));
                Console.Out.Flush();
            }
        }

        private static void WriteEvent(string eventName, Dictionary<string, object> data)
        {
            var evt = new Dictionary<string, object>
            {
                { "event", eventName },
                { "data", data }
            };
            lock (StdoutLock)
            {
                Console.WriteLine(Json.Serialize(evt));
                Console.Out.Flush();
            }
        }

        private static Dictionary<string, object> GetDict(Dictionary<string, object> d, string key)
        {
            object val;
            if (d != null && d.TryGetValue(key, out val) && val is Dictionary<string, object>)
            {
                return (Dictionary<string, object>)val;
            }
            return new Dictionary<string, object>();
        }

        private static string GetString(Dictionary<string, object> d, string key, string fallback)
        {
            object val;
            if (d != null && d.TryGetValue(key, out val) && val != null)
            {
                return Convert.ToString(val, CultureInfo.InvariantCulture);
            }
            return fallback;
        }

        private static int GetInt(Dictionary<string, object> d, string key, int fallback)
        {
            object val;
            if (d != null && d.TryGetValue(key, out val) && val != null)
            {
                return Convert.ToInt32(val, CultureInfo.InvariantCulture);
            }
            return fallback;
        }

        private static long GetLong(Dictionary<string, object> d, string key, long fallback)
        {
            object val;
            if (d != null && d.TryGetValue(key, out val) && val != null)
            {
                return Convert.ToInt64(val, CultureInfo.InvariantCulture);
            }
            return fallback;
        }

        private static bool GetBool(Dictionary<string, object> d, string key, bool fallback)
        {
            object val;
            if (d != null && d.TryGetValue(key, out val) && val != null)
            {
                return Convert.ToBoolean(val, CultureInfo.InvariantCulture);
            }
            return fallback;
        }

        private static List<string> GetStringList(Dictionary<string, object> d, string key)
        {
            var list = new List<string>();
            object val;
            if (d != null && d.TryGetValue(key, out val) && val != null)
            {
                var arr = val as object[];
                if (arr != null)
                {
                    foreach (var item in arr)
                    {
                        if (item != null) list.Add(Convert.ToString(item, CultureInfo.InvariantCulture));
                    }
                }
                else
                {
                    var listObj = val as System.Collections.IList;
                    if (listObj != null)
                    {
                        foreach (var item in listObj)
                        {
                            if (item != null) list.Add(Convert.ToString(item, CultureInfo.InvariantCulture));
                        }
                    }
                }
            }
            return list;
        }

        private static int Clamp(int value, int min, int max)
        {
            if (value < min) return min;
            if (value > max) return max;
            return value;
        }
    }
}
`;
