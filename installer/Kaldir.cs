// Hızlı İndir kaldırma programı. Seçenekler: /silent  /keepdata
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Win32;

static class Kaldir
{
    [DllImport("user32.dll")]
    static extern bool SetProcessDPIAware();

    [STAThread]
    static int Main(string[] args)
    {
        bool sessiz = false, veriKalsin = false;
        foreach (string a in args)
        {
            if (a.Equals("/silent", StringComparison.OrdinalIgnoreCase)) sessiz = true;
            if (a.Equals("/keepdata", StringComparison.OrdinalIgnoreCase)) veriKalsin = true;
        }
        try { SetProcessDPIAware(); } catch { }
        Application.EnableVisualStyles();

        if (!sessiz)
        {
            if (MessageBox.Show(Ortak.Ad + " bilgisayarınızdan kaldırılsın mı?", Ortak.Ad + " - Kaldır",
                    MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return 1;
            veriKalsin = MessageBox.Show("Ayarlar ve indirme listesi de silinsin mi?\n\nİndirdiğiniz dosyalara dokunulmaz.",
                    Ortak.Ad + " - Kaldır", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes;
        }

        string klasor = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
        Ortak.UygulamayiKapat();

        try { using (RegistryKey k = Registry.CurrentUser.OpenSubKey(Ortak.RunKey, true)) { if (k != null) k.DeleteValue(Ortak.Anahtar, false); } } catch { }
        try { Registry.CurrentUser.DeleteSubKeyTree(Ortak.UninstallKey, false); } catch { }
        Ortak.KisayollariSil(Ortak.BaslatMenusu);
        Ortak.KisayollariSil(Ortak.Masaustu);

        // Yalnızca kendi dosyalarımızı sil; klasörde başka şey varsa klasöre dokunma.
        try { File.Delete(Path.Combine(klasor, Ortak.ExeAdi)); } catch { }
        try { File.Delete(Path.Combine(klasor, Ortak.IkonAdi)); } catch { }
        if (!veriKalsin)
        {
            try { Directory.Delete(Ortak.VeriKlasoru, true); } catch { }
        }

        // Çalışan program kendini silemez: kapanınca kalan dosyayı ve (boşsa) klasörü sil.
        try
        {
            string kendisi = Path.Combine(klasor, Ortak.KaldirAdi);
            ProcessStartInfo psi = new ProcessStartInfo("cmd.exe",
                "/c ping 127.0.0.1 -n 3 >nul & del /f /q \"" + kendisi + "\" & rmdir \"" + klasor + "\"");
            psi.CreateNoWindow = true;
            psi.UseShellExecute = false;
            psi.WorkingDirectory = Path.GetTempPath();
            Process.Start(psi);
        }
        catch { }

        if (!sessiz) MessageBox.Show(Ortak.Ad + " kaldırıldı.", Ortak.Ad, MessageBoxButtons.OK, MessageBoxIcon.Information);
        return 0;
    }
}
