// Kurulum ve kaldırma programlarının ortak kullandığı sabitler ve yardımcılar.
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;

static class Ortak
{
    public const string Ad = "Hızlı İndir";
    public const string Anahtar = "HizliIndir";
    public const string ExeAdi = "HizliIndir.exe";
    public const string KaldirAdi = "Kaldir.exe";
    public const string IkonAdi = "HizliIndir.ico";
    public const string Surum = "1.0.0";
    public const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    public const string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\HizliIndir";
    static readonly string[] KisayolAdlari = { "Hızlı İndir.lnk", "Hizli Indir.lnk" };

    public static string VarsayilanKlasor
    {
        get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", Anahtar); }
    }

    // Uygulamanın ayarlarını, indirme listesini ve eklenti dosyalarını tuttuğu klasör.
    public static string VeriKlasoru
    {
        get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), Anahtar); }
    }

    public static string BaslatMenusu { get { return Environment.GetFolderPath(Environment.SpecialFolder.Programs); } }
    public static string Masaustu { get { return Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory); } }

    public static void UygulamayiKapat()
    {
        foreach (Process p in Process.GetProcessesByName(Anahtar))
        {
            try { p.Kill(); p.WaitForExit(5000); } catch { }
        }
    }

    public static void KisayolOlustur(string klasor, string hedef, string ikon)
    {
        KisayollariSil(klasor);
        Type t = Type.GetTypeFromProgID("WScript.Shell");
        object kabuk = Activator.CreateInstance(t);
        foreach (string ad in KisayolAdlari)
        {
            try
            {
                object k = t.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, kabuk, new object[] { Path.Combine(klasor, ad) });
                Type kt = k.GetType();
                kt.InvokeMember("TargetPath", BindingFlags.SetProperty, null, k, new object[] { hedef });
                kt.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, k, new object[] { Path.GetDirectoryName(hedef) });
                kt.InvokeMember("IconLocation", BindingFlags.SetProperty, null, k, new object[] { ikon });
                kt.InvokeMember("Description", BindingFlags.SetProperty, null, k, new object[] { "Hizli Indir" });
                kt.InvokeMember("Save", BindingFlags.InvokeMethod, null, k, null);
                return; // Türkçe adla olmadıysa sade adla denenir
            }
            catch { }
        }
    }

    public static void KisayollariSil(string klasor)
    {
        foreach (string ad in KisayolAdlari)
        {
            try { File.Delete(Path.Combine(klasor, ad)); } catch { }
        }
    }
}
