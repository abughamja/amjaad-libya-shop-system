param (
    [string]$PrinterName = "",
    [string]$Base64Data = "",
    [string]$Base64File = "",
    [string]$DocName = "Amjaad Raw Print",
    [switch]$CheckOnly,
    [switch]$ListBluetooth
)

# A label printer paired over Bluetooth gets a serial port in Windows, but no printer. These are the
# paired devices with such a port, by name, read from where Windows keeps them. "BT:<name>" as the
# printer name then writes straight to that port, whatever its number is today.
function Get-BluetoothPort {
    $devices = 'HKLM:\SYSTEM\CurrentControlSet\Services\BTHPORT\Parameters\Devices'
    Get-ChildItem 'HKLM:\SYSTEM\CurrentControlSet\Enum\BTHENUM' -ErrorAction SilentlyContinue |
        Where-Object { $_.PSChildName -like '{00001101-*' } |
        ForEach-Object { Get-ChildItem $_.PSPath -ErrorAction SilentlyContinue } |
        ForEach-Object {
            if ($_.PSChildName -notmatch '&([0-9A-Fa-f]{12})_C' -or $Matches[1] -eq '000000000000') { return }
            $address = $Matches[1]
            $port = (Get-ItemProperty "$($_.PSPath)\Device Parameters" -ErrorAction SilentlyContinue).PortName
            $name = (Get-ItemProperty "$devices\$address" -ErrorAction SilentlyContinue).Name
            if ($port -and $name) { [pscustomobject]@{ name = [Text.Encoding]::UTF8.GetString($name).Trim([char]0); port = $port } }
        }
}

if ($ListBluetooth) {
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
    Write-Output (ConvertTo-Json -InputObject @(Get-BluetoothPort) -Compress)
    exit 0
}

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

if ($PrinterName -like 'BT:*') {
    # The error is a code; the screens turn it into a sentence
    $port = (Get-BluetoothPort | Where-Object { $_.name -eq $PrinterName.Substring(3) } | Select-Object -First 1).port
    if (-not $port) {
        Write-Output (ConvertTo-Json @{ success = $false; error = 'BT_NOT_PAIRED' })
        exit 0
    }
    $serial = New-Object System.IO.Ports.SerialPort $port, 115200, 'None', 8, 'One'
    try {
        $bytes = [System.Convert]::FromBase64String($Base64Data)
        $serial.WriteTimeout = 15000
        $serial.Open()
        $serial.Write($bytes, 0, $bytes.Length)
        # Closing drops what is still waiting to be sent, which would cut the label off
        for ($i = 0; $serial.BytesToWrite -gt 0 -and $i -lt 100; $i++) { Start-Sleep -Milliseconds 100 }
        Start-Sleep -Milliseconds 800
        Write-Output (ConvertTo-Json @{ success = $true; printer = $PrinterName; port = $port; bytesCount = $bytes.Length })
    } catch {
        Write-Output (ConvertTo-Json @{ success = $false; error = 'BT_NO_ANSWER'; port = $port; details = $_.Exception.Message })
    } finally {
        $serial.Dispose()
    }
    exit 0
}

try {
    $bytes = [System.Convert]::FromBase64String($Base64Data)
    $success = [RawPrinterManager]::SendBytes($PrinterName, $bytes, $DocName)
    Write-Output (ConvertTo-Json @{ success = $success; printer = $PrinterName; bytesCount = $bytes.Length })
} catch {
    Write-Output (ConvertTo-Json @{ success = $false; error = $_.Exception.Message })
    exit 1
}
