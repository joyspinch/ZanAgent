// In-memory helper for editor.project.ps1. Probe only the fixture process's own top-level window.
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public sealed class WindowSampler : IDisposable {
    delegate bool Visitor(IntPtr window, IntPtr arg);
    [DllImport("user32.dll")] static extern bool EnumWindows(Visitor callback, IntPtr arg);
    [DllImport("user32.dll", SetLastError=true)] static extern uint GetWindowThreadProcessId(IntPtr window, out int owner);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr window);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int length);
    [DllImport("user32.dll", SetLastError=true)] static extern IntPtr SendMessageTimeoutW(IntPtr window, uint message, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);
    const uint budgetMs = 200;
    const int InvalidWindowHandle = 1400, ErrorTimeout = 1460;
    enum Target { Live, Gone, Reassigned, Unknown }
    readonly Stopwatch elapsed = Stopwatch.StartNew();
    readonly Thread thread;
    readonly int processId;
    volatile bool stopped;
    public int Samples, Timeouts, SlowReplies, LongestRun;
    public long MaxReplyMs, FirstReplyMs = -1, MaxAfterStartupMs, PeakElapsedMs;
    public int TimeoutsAfterStartup;
    public int PeakAt, FirstTimeoutAt;
    // Timeouts retains its historical meaning (all failed probes). These
    // counters and observations separate API timeouts from other failures.
    public int ApiTimeouts, LiveFailures, InvalidSamples;
    public volatile string FirstFailure, LastFailure, TargetEnd;
    public WindowSampler(int pid) {
        processId = pid;
        thread = new Thread(Sample) { IsBackground = true };
        thread.Start();
    }
    Target CheckTarget(IntPtr window, uint originalThread, out int error) {
        uint current = GetWindowThreadProcessId(window, out int owner);
        error = current == 0 ? Marshal.GetLastWin32Error() : 0;
        // On failure the PID output can still hold the previous value.
        if (current == 0) return IsWindow(window) ? Target.Unknown : Target.Gone;
        if (owner == 0) return Target.Unknown;
        return owner == processId && current == originalThread ? Target.Live : Target.Reassigned;
    }
    void Sample() {
        IntPtr target = IntPtr.Zero;
        uint targetThread = 0;
        int consecutive = 0;
        var clock = new Stopwatch();
        var sinceWindow = new Stopwatch();
        while (!stopped) {
            Thread.Sleep(40);
            if (target == IntPtr.Zero) {
                EnumWindows((window, arg) => {
                    uint tid = GetWindowThreadProcessId(window, out int owner);
                    if (tid == 0 || owner != processId) return true;
                    var title = new StringBuilder(256);
                    GetWindowText(window, title, title.Capacity);
                    if (!title.ToString().Contains("Zan Workbench")) return true;
                    target = window;
                    targetThread = tid;
                    return false;
                }, IntPtr.Zero);
                if (target == IntPtr.Zero) continue;
                sinceWindow.Start();
            }
            Target state = CheckTarget(target, targetThread, out int error);
            if (state == Target.Gone || state == Target.Reassigned) {
                TargetEnd = $"atMs={elapsed.ElapsedMilliseconds} stage=before-send state={state} checkError={error}";
                InvalidSamples++;
                break;
            }
            bool sent = state == Target.Live;
            bool answered = false;
            clock.Reset();
            if (sent) {
                clock.Start();
                answered = SendMessageTimeoutW(target, 0, IntPtr.Zero, IntPtr.Zero, 3, budgetMs, out _) != IntPtr.Zero;
                // PowerShell 7 runs on .NET which clears last error on entry
                // to SetLastError imports. Zero on failure remains unknown.
                error = answered ? 0 : Marshal.GetLastWin32Error();
                clock.Stop();
            }
            bool ended = false;
            if (!answered) {
                int checkError = 0;
                if (sent) state = CheckTarget(target, targetThread, out checkError);
                ended = state == Target.Gone || state == Target.Reassigned;
                string detail = $"atMs={elapsed.ElapsedMilliseconds} stage={(sent ? "send" : "check")} state={state} error={error} durationUs={clock.Elapsed.Ticks / 10} checkError={checkError}";
                if (ended) TargetEnd = detail;
                // Losing the HWND after a slow or ambiguous failure does not
                // excuse it. Only exclude a confirmed, fast invalid-handle race.
                if (sent && state == Target.Gone && error == InvalidWindowHandle && clock.ElapsedMilliseconds < budgetMs) {
                    InvalidSamples++;
                    break;
                }
                if (sent && error == ErrorTimeout) ApiTimeouts++;
                if (state == Target.Live) LiveFailures++;
                if (Timeouts == 0) FirstFailure = detail;
                LastFailure = detail;
            }
            // A successful call can exceed the API timeout in wall time, e.g. if
            // the sampler is descheduled. Keep these separate from failed calls.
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
            if (ended) break;
        }
    }
    public void Dispose() { stopped = true; thread.Join(); }
}
