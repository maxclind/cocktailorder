# Schaltet im Fenster der Cocktailbestellung die Schnellbearbeitung ("Markieren") ab.
# Sonst hält ein versehentlicher Klick ins Fenster den Server an, bis jemand Esc drückt.
# Gilt nur für dieses eine Fenster, ändert keine Windows-Einstellung. start.bat ruft das auf.
$sig = @'
[DllImport("kernel32.dll")] public static extern IntPtr GetStdHandle(int h);
[DllImport("kernel32.dll")] public static extern bool GetConsoleMode(IntPtr h, out uint m);
[DllImport("kernel32.dll")] public static extern bool SetConsoleMode(IntPtr h, uint m);
'@
try {
  $k = Add-Type -MemberDefinition $sig -Name Konsole -Namespace Cocktailbestellung -PassThru
  $h = $k::GetStdHandle(-10)
  $m = [uint32]0
  if ($k::GetConsoleMode($h, [ref]$m)) {
    # ENABLE_QUICK_EDIT_MODE (0x40) aus, ENABLE_EXTENDED_FLAGS (0x80) an
    [void]$k::SetConsoleMode($h, (($m -band (-bnot 0x40)) -bor 0x80))
  }
} catch { }
