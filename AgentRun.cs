using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

// The broker owns this process. No shell, elevated token, persistent policy or PID search.
// The job handle is deliberately non-inheritable. Windows closes it on broker cancellation
// or normal wrapper exit, including when the client left a detached process running.
internal static class AgentRun
{
    [StructLayout(LayoutKind.Sequential)]
    private struct BasicLimits
    {
        public long ProcessTime, JobTime;
        public uint Flags;
        public UIntPtr Minimum, Maximum;
        public uint Active;
        public UIntPtr Affinity;
        public uint Priority, Scheduling;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Limits
    {
        public BasicLimits Basic;
        public ulong Reads, Writes, Other, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemory, JobMemory, PeakProcess, PeakJob;
    }

    [DllImport("kernel32.dll", EntryPoint="CreateJobObjectW", SetLastError=true)]
    private static extern IntPtr CreateJobObject(IntPtr attributes, IntPtr name);

    [DllImport("kernel32.dll", SetLastError=true)]
    private static extern bool SetInformationJobObject(IntPtr job, int type, ref Limits info, uint length);

    [DllImport("kernel32.dll", SetLastError=true)]
    private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    private static void BindLifetime()
    {
        const int ExtendedLimitInformation = 9;
        const uint KillOnJobClose = 0x2000;
        var job = CreateJobObject(IntPtr.Zero, IntPtr.Zero);
        if (job == IntPtr.Zero) throw new Win32Exception();
        var info = new Limits();
        info.Basic.Flags = KillOnJobClose;
        if (!SetInformationJobObject(job, ExtendedLimitInformation, ref info, (uint)Marshal.SizeOf(typeof(Limits))))
            throw new Win32Exception();
        // Joining before any child is started also covers termination during startup.
        using (var self = Process.GetCurrentProcess())
            if (!AssignProcessToJobObject(job, self.Handle)) throw new Win32Exception();
        // Process lifetime owns the only job handle. Don't close it while this process is in the job.
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Startup
    {
        public uint Size;
        public IntPtr Reserved, Desktop, Title;
        public uint X, Y, Width, Height, Cols, Rows, Fill, Flags;
        public ushort Show, ReservedSize;
        public IntPtr ReservedData, Input, Output, Error;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct Handles
    {
        public IntPtr Process, Thread;
        public uint Pid, Tid;
    }

    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern bool CreateProcess(string file, StringBuilder args, IntPtr pa, IntPtr ta,
        bool inherit, uint flags, IntPtr env, string dir, ref Startup startup, out Handles handles);
    [DllImport("kernel32.dll", SetLastError=true)]
    private static extern IntPtr GetStdHandle(int type);
    [DllImport("kernel32.dll", SetLastError=true)]
    private static extern bool SetHandleInformation(IntPtr handle, uint mask, uint flags);
    [DllImport("kernel32.dll", SetLastError=true)]
    private static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32.dll", SetLastError=true)]
    private static extern bool GetExitCodeProcess(IntPtr process, out int code);
    [DllImport("kernel32.dll", SetLastError=true)]
    private static extern bool CloseHandle(IntPtr handle);
    private static IntPtr Pipe(int type)
    {
        IntPtr pipe = GetStdHandle(type);
        if (pipe == IntPtr.Zero || pipe == new IntPtr(-1) || !SetHandleInformation(pipe, 1, 1))
            throw new Win32Exception();
        return pipe;
    }

    // Preserve Node's original Windows quoting, removing only the wrapper path.
    private static StringBuilder ClientCommand()
    {
        string s = Environment.CommandLine.TrimStart(' ', '\t');
        int end = s.StartsWith("\"", StringComparison.Ordinal) ? s.IndexOf('"', 1) : s.IndexOf(' ');
        if (end < 1) throw new ArgumentException();
        return new StringBuilder(s.Substring(end + 1).TrimStart(' ', '\t'));
    }

    private static int Main(string[] args)
    {
        try
        {
            if (args.Length < 1 || !Path.IsPathRooted(args[0]) ||
                !String.Equals(Path.GetExtension(args[0]), ".exe", StringComparison.OrdinalIgnoreCase))
                throw new ArgumentException();
            BindLifetime();
            var start = new Startup();
            start.Size = (uint)Marshal.SizeOf(typeof(Startup));
            start.Flags = 0x100; // STARTF_USESTDHANDLES, including duplex ACP pipes
            start.Input = Pipe(-10);
            start.Output = Pipe(-11);
            start.Error = Pipe(-12);
            Handles child;
            if (!CreateProcess(args[0], ClientCommand(), IntPtr.Zero, IntPtr.Zero, true, 0x08000000,
                IntPtr.Zero, null, ref start, out child)) throw new Win32Exception();
            CloseHandle(child.Thread);
            try
            {
                if (WaitForSingleObject(child.Process, UInt32.MaxValue) != 0) throw new Win32Exception();
                int code;
                if (!GetExitCodeProcess(child.Process, out code)) throw new Win32Exception();
                return code;
            }
            finally { CloseHandle(child.Process); }
        }
        catch (Exception error)
        {
            var system = error as Win32Exception;
            Console.Error.WriteLine("AgentRun: {0} ({1})", error.GetType().Name,
                system == null ? error.HResult : system.NativeErrorCode);
            return 125;
        }
    }
}
