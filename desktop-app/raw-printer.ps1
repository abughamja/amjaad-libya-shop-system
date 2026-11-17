param (
    [string]$PrinterName = "",
    [string]$Base64Data = "",
    [string]$Base64File = "",
    [string]$DocName = "Amjaad Raw Print",
    [switch]$CheckOnly
)

$code = @"
using System;
using System.Runtime.InteropServices;

public class RawPrinterManager {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
    public class DOCINFOA {
        [MarshalAs(UnmanagedType.LPStr)] public string pDocName;
        [MarshalAs(UnmanagedType.LPStr)] public string pOutputFile;
        [MarshalAs(UnmanagedType.LPStr)] public string pDataType;
    }

    [DllImport("winspool.Drv", EntryPoint = "OpenPrinterA", SetLastError = true, CharSet = CharSet.Ansi, ExactSpelling = true)]
    public static extern bool OpenPrinter([MarshalAs(UnmanagedType.LPStr)] string szPrinter, out IntPtr hPrinter, IntPtr pd);

    [DllImport("winspool.Drv", EntryPoint = "ClosePrinter", SetLastError = true, ExactSpelling = true)]
    public static extern bool ClosePrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "StartDocPrinterA", SetLastError = true, CharSet = CharSet.Ansi, ExactSpelling = true)]
    public static extern bool StartDocPrinter(IntPtr hPrinter, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFOA di);

    [DllImport("winspool.Drv", EntryPoint = "EndDocPrinter", SetLastError = true, ExactSpelling = true)]
    public static extern bool EndDocPrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "StartPagePrinter", SetLastError = true, ExactSpelling = true)]
    public static extern bool StartPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "EndPagePrinter", SetLastError = true, ExactSpelling = true)]
    public static extern bool EndPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "WritePrinter", SetLastError = true, ExactSpelling = true)]
    public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);

    public static bool CheckPrinter(string printerName) {
        IntPtr hPrinter = IntPtr.Zero;
        if (OpenPrinter(printerName, out hPrinter, IntPtr.Zero)) {
            ClosePrinter(hPrinter);
            return true;
        }
        return false;
    }

    public static bool SendBytes(string printerName, byte[] bytes, string docName) {
        if (string.IsNullOrEmpty(printerName) || bytes == null || bytes.Length == 0) return false;
        IntPtr hPrinter = IntPtr.Zero;
        DOCINFOA di = new DOCINFOA { pDocName = docName ?? "Amjaad Raw Print", pDataType = "RAW" };
        if (OpenPrinter(printerName, out hPrinter, IntPtr.Zero)) {
            try {
                if (StartDocPrinter(hPrinter, 1, di)) {
                    try {
                        if (StartPagePrinter(hPrinter)) {
                            IntPtr pUnmanagedBytes = Marshal.AllocCoTaskMem(bytes.Length);
                            try {
                                Marshal.Copy(bytes, 0, pUnmanagedBytes, bytes.Length);
                                int dwWritten = 0;
                                WritePrinter(hPrinter, pUnmanagedBytes, bytes.Length, out dwWritten);
                                return dwWritten == bytes.Length;
                            } finally {
                                Marshal.FreeCoTaskMem(pUnmanagedBytes);
                                EndPagePrinter(hPrinter);
                            }
                        }
                    } finally {
                        EndDocPrinter(hPrinter);
                    }
                }
            } finally {
                ClosePrinter(hPrinter);
            }
        }
        return false;
    }
}
"@

Add-Type -TypeDefinition $code -ErrorAction SilentlyContinue

if ($CheckOnly) {
    $ok = [RawPrinterManager]::CheckPrinter($PrinterName)
    Write-Output (ConvertTo-Json @{ success = $ok; printer = $PrinterName })
    exit 0
}

if ($Base64File -and (Test-Path $Base64File)) {
    try {
        $Base64Data = [System.IO.File]::ReadAllText($Base64File).Trim()
    } catch {
        Write-Output (ConvertTo-Json @{ success = $false; error = "Failed to read Base64File: $($_.Exception.Message)" })
        exit 1
    }
}

if (-not $PrinterName -or -not $Base64Data) {
    Write-Output (ConvertTo-Json @{ success = $false; error = "PrinterName and Base64Data are required" })
    exit 1
}

try {
    $bytes = [System.Convert]::FromBase64String($Base64Data)
    $success = [RawPrinterManager]::SendBytes($PrinterName, $bytes, $DocName)
    Write-Output (ConvertTo-Json @{ success = $success; printer = $PrinterName; bytesCount = $bytes.Length })
} catch {
    Write-Output (ConvertTo-Json @{ success = $false; error = $_.Exception.Message })
    exit 1
}
