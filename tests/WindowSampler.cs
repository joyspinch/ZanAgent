// In-memory helper for editor.project.ps1. Probe only the fixture process's own top-level window.
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public sealed class WindowSampler : IDisposable {
    delegate bool Visitor(IntPtr window, IntPtr arg);
    [DllImport("user32.dll")] static extern bool EnumWindows(Visitor callback, IntPtr arg);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int owner);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int length);
    [DllImport("user32.dll")] static extern IntPtr SendMessageTimeoutW(IntPtr window, uint message, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);
    readonly Thread thread;
    readonly int processId;
    volatile bool stopped;
    public int Samples, Timeouts, SlowReplies, LongestRun;
    public long MaxReplyMs, FirstReplyMs = -1, MaxAfterStartupMs, PeakElapsedMs;
    public int TimeoutsAfterStartup;
    public int PeakAt, FirstTimeoutAt;
    public WindowSampler(int pid) {
        processId = pid;
        thread = new Thread(Sample) { IsBackground = true };
        thread.Start();
    }
    void Sample() {
        IntPtr target = IntPtr.Zero;
        int consecutive = 0;
        var clock = new Stopwatch();
        var sinceWindow = new Stopwatch();
        while (!stopped) {
            Thread.Sleep(40);
            if (target == IntPtr.Zero) {
                EnumWindows((window, arg) => {
                    GetWindowThreadProcessId(window, out int owner);
                    if (owner != processId) return true;
                    var title = new StringBuilder(256);
                    GetWindowText(window, title, title.Capacity);
                    if (!title.ToString().Contains("Zan Workbench")) return true;
                    target = window;
                    return false;
                }, IntPtr.Zero);
                if (target == IntPtr.Zero) continue;
                sinceWindow.Start();
            }
            GetWindowThreadProcessId(target, out int pid);
            if (pid != processId) break;
            clock.Restart();
            // A successful call can exceed the API timeout in wall time, e.g. if
            // the sampler is descheduled. Keep these separate from failed calls.
            const uint budgetMs = 200;
            bool answered = SendMessageTimeoutW(target, 0, IntPtr.Zero, IntPtr.Zero, 3, budgetMs, out _) != IntPtr.Zero;
            clock.Stop();
            Samples++;
            if (answered) {
                if (FirstReplyMs < 0) FirstReplyMs = sinceWindow.ElapsedMilliseconds;
                else MaxAfterStartupMs = Math.Max(MaxAfterStartupMs, clock.ElapsedMilliseconds);
                if (clock.ElapsedMilliseconds > MaxReplyMs) {
                    MaxReplyMs = clock.ElapsedMilliseconds;
                    PeakAt = Samples;
                    PeakElapsedMs = sinceWindow.ElapsedMilliseconds;
                }
                if (clock.ElapsedMilliseconds < budgetMs) { consecutive = 0; continue; }
                SlowReplies++;
            } else {
                if (Timeouts == 0) FirstTimeoutAt = Samples;
                if (FirstReplyMs >= 0) TimeoutsAfterStartup++;
                Timeouts++;
            }
            LongestRun = Math.Max(LongestRun, ++consecutive);
        }
    }
    public void Dispose() { stopped = true; thread.Join(); }
}
