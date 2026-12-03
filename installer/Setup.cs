// Hızlı İndir kurulum sihirbazı.
// Sessiz kurulum: /silent [/dir=KLASOR] [/nodesktop] [/noautostart] [/nostart]
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

static class Kur
{
    static Stream Kaynak(string ad)
    {
        Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream(ad);
        if (s == null) throw new Exception("Kurulum dosyası bozuk: " + ad + " bulunamadı.");
        return s;
    }

    public static Icon Ikon() { using (Stream s = Kaynak("icon")) return new Icon(s); }

    static void Cikar(string ad, string hedef)
    {
        using (Stream s = Kaynak(ad))
        using (FileStream f = File.Create(hedef)) s.CopyTo(f);
    }

    public static string OncekiKlasor()
    {
        try
        {
            using (RegistryKey k = Registry.CurrentUser.OpenSubKey(Ortak.UninstallKey))
            {
                string v = k == null ? null : k.GetValue("InstallLocation") as string;
                if (!string.IsNullOrEmpty(v)) return v;
            }
        }
        catch { }
        return Ortak.VarsayilanKlasor;
    }

    public static string Calistir(string klasor, bool masaustu, bool otomatik, Action<int> ilerleme)
    {
        klasor = Path.GetFullPath(klasor);
        Ortak.UygulamayiKapat();
        Directory.CreateDirectory(klasor);
        string exe = Path.Combine(klasor, Ortak.ExeAdi);
        string ikon = Path.Combine(klasor, Ortak.IkonAdi);
        string kaldir = Path.Combine(klasor, Ortak.KaldirAdi);

        // Uygulama, kurulum dosyasının içinde sıkıştırılmış olarak durur.
        using (Stream s = Kaynak("payload"))
        using (GZipStream gz = new GZipStream(s, CompressionMode.Decompress))
        using (FileStream f = File.Create(exe))
        {
            byte[] buf = new byte[1 << 16];
            int n, son = -1;
            while ((n = gz.Read(buf, 0, buf.Length)) > 0)
            {
                f.Write(buf, 0, n);
                int yuzde = (int)(s.Position * 95 / s.Length);
                if (yuzde != son && ilerleme != null) { son = yuzde; ilerleme(yuzde); }
            }
        }
        Cikar("icon", ikon);
        Cikar("uninstaller", kaldir);

        Ortak.KisayolOlustur(Ortak.BaslatMenusu, exe, ikon);
        if (masaustu) Ortak.KisayolOlustur(Ortak.Masaustu, exe, ikon);
        else Ortak.KisayollariSil(Ortak.Masaustu);

        using (RegistryKey k = Registry.CurrentUser.CreateSubKey(Ortak.RunKey))
        {
            if (otomatik) k.SetValue(Ortak.Anahtar, "\"" + exe + "\" --autostart");
            else k.DeleteValue(Ortak.Anahtar, false);
        }
        using (RegistryKey k = Registry.CurrentUser.CreateSubKey(Ortak.UninstallKey))
        {
            k.SetValue("DisplayName", Ortak.Ad);
            k.SetValue("DisplayVersion", Ortak.Surum);
            k.SetValue("Publisher", "bugrahantasgoz");
            k.SetValue("InstallLocation", klasor);
            k.SetValue("DisplayIcon", ikon);
            k.SetValue("UninstallString", "\"" + kaldir + "\"");
            k.SetValue("QuietUninstallString", "\"" + kaldir + "\" /silent");
            k.SetValue("NoModify", 1, RegistryValueKind.DWord);
            k.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            k.SetValue("EstimatedSize", (int)(new FileInfo(exe).Length / 1024), RegistryValueKind.DWord);
        }
        if (ilerleme != null) ilerleme(100);
        return exe;
    }
}

class Sihirbaz : Form
{
    readonly Panel[] sayfalar = new Panel[4];
    readonly Label baslik = new Label(), altBaslik = new Label(), durum = new Label();
    readonly Button geri = new Button(), ileri = new Button(), iptal = new Button();
    readonly TextBox klasor = new TextBox();
    readonly CheckBox masaustu = new CheckBox(), otomatik = new CheckBox(), baslat = new CheckBox();
    readonly ProgressBar ilerleme = new ProgressBar();
    int sayfa;
    bool kuruluyor;
    string kurulanExe;

    static readonly string[] Basliklar = { "Hızlı İndir kurulumuna hoş geldiniz", "Kurulum seçenekleri", "Kuruluyor", "Kurulum tamamlandı" };
    static readonly string[] AltBasliklar = {
        "Bu sihirbaz Hızlı İndir'i bilgisayarınıza kurar.",
        "Nereye kurulacağını ve nasıl başlayacağını seçin.",
        "Dosyalar kopyalanırken lütfen bekleyin.",
        "Hızlı İndir kullanıma hazır."
    };

    public Sihirbaz()
    {
        Text = "Hızlı İndir Kurulumu";
        Font = SystemFonts.MessageBoxFont;
        AutoScaleDimensions = new SizeF(96F, 96F);
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(500, 360);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        try { Icon = Kur.Ikon(); } catch { }

        Panel ust = new Panel();
        ust.SetBounds(0, 0, 500, 62);
        ust.BackColor = Color.White;
        baslik.SetBounds(18, 10, 460, 24);
        baslik.Font = new Font(Font.FontFamily, 11F, FontStyle.Bold);
        altBaslik.SetBounds(18, 36, 460, 20);
        ust.Controls.Add(baslik);
        ust.Controls.Add(altBaslik);
        Controls.Add(ust);

        Label cizgi1 = new Label(), cizgi2 = new Label();
        cizgi1.SetBounds(0, 62, 500, 2); cizgi1.BorderStyle = BorderStyle.Fixed3D;
        cizgi2.SetBounds(0, 312, 500, 2); cizgi2.BorderStyle = BorderStyle.Fixed3D;
        Controls.Add(cizgi1);
        Controls.Add(cizgi2);

        for (int i = 0; i < 4; i++)
        {
            sayfalar[i] = new Panel();
            sayfalar[i].SetBounds(0, 64, 500, 248);
            sayfalar[i].Visible = false;
            Controls.Add(sayfalar[i]);
        }

        // 0 - Hoş geldiniz
        Ekle(0, Metin("Hızlı İndir, Chrome indirmelerini devralıp dosyaları aynı anda birden çok bağlantıyla indirir ve kopan indirmeleri kaldığı yerden sürdürür.\n\n" +
            "Uygulama arka planda çalışır; saat yanındaki bildirim alanında bir simgesi olur.\n\n" +
            "Kurulum yönetici izni gerektirmez ve yalnızca sizin kullanıcı hesabınıza yapılır.\n\nDevam etmek için İleri'ye basın.", 20, 18, 460, 210));

        // 1 - Seçenekler
        Ekle(1, Metin("Kurulum klasörü:", 20, 18, 460, 18));
        klasor.SetBounds(20, 40, 370, 23);
        klasor.Text = Kur.OncekiKlasor();
        Ekle(1, klasor);
        Button gozat = new Button();
        gozat.Text = "Gözat...";
        gozat.SetBounds(398, 39, 82, 25);
        gozat.Click += delegate
        {
            using (FolderBrowserDialog d = new FolderBrowserDialog())
            {
                d.Description = "Hızlı İndir'in kurulacağı klasörü seçin";
                if (d.ShowDialog(this) != DialogResult.OK) return;
                string p = d.SelectedPath;
                if (!Path.GetFileName(p.TrimEnd('\\')).Equals(Ortak.Anahtar, StringComparison.OrdinalIgnoreCase)) p = Path.Combine(p, Ortak.Anahtar);
                klasor.Text = p;
            }
        };
        Ekle(1, gozat);
        Ekle(1, Metin("Gereken disk alanı: yaklaşık 105 MB", 20, 70, 460, 18));
        otomatik.Text = "Windows açılışında kendiliğinden başlat (önerilir)";
        otomatik.Checked = true;
        otomatik.SetBounds(20, 108, 460, 22);
        Ekle(1, otomatik);
        masaustu.Text = "Masaüstüne kısayol koy";
        masaustu.Checked = true;
        masaustu.SetBounds(20, 134, 460, 22);
        Ekle(1, masaustu);
        Ekle(1, Metin("Başlat menüsüne kısayol her zaman eklenir. Uygulamayı sonradan Ayarlar > Uygulamalar bölümünden kaldırabilirsiniz.", 20, 170, 460, 40));

        // 2 - İlerleme
        durum.SetBounds(20, 60, 460, 20);
        durum.Text = "Dosyalar çıkarılıyor...";
        Ekle(2, durum);
        ilerleme.SetBounds(20, 86, 460, 22);
        Ekle(2, ilerleme);

        // 3 - Bitti
        Ekle(3, Metin("Hızlı İndir kuruldu.\n\nSon bir adım kaldı: Chrome eklentisi. Uygulama ilk açıldığında tarayıcıda açılan panel, eklentiyi nasıl ekleyeceğinizi adım adım gösterir. Eklenti bir kez eklenince Chrome'daki indirmeler kendiliğinden Hızlı İndir'e gelir.", 20, 18, 460, 150));
        baslat.Text = "Hızlı İndir'i şimdi başlat";
        baslat.Checked = true;
        baslat.SetBounds(20, 180, 460, 22);
        Ekle(3, baslat);

        geri.SetBounds(228, 324, 82, 26);
        ileri.SetBounds(314, 324, 82, 26);
        iptal.SetBounds(404, 324, 82, 26);
        geri.Text = "< Geri";
        iptal.Text = "İptal";
        geri.Click += delegate { Goster(sayfa - 1); };
        ileri.Click += delegate { Ileri(); };
        iptal.Click += delegate { Close(); };
        Controls.Add(geri);
        Controls.Add(ileri);
        Controls.Add(iptal);
        AcceptButton = ileri;
        CancelButton = iptal;
        Goster(0);
    }

    Label Metin(string yazi, int x, int y, int w, int h)
    {
        Label l = new Label();
        l.Text = yazi;
        l.SetBounds(x, y, w, h);
        return l;
    }

    void Ekle(int i, Control c) { sayfalar[i].Controls.Add(c); }

    public void Goster(int i)
    {
        sayfa = i;
        for (int k = 0; k < 4; k++) sayfalar[k].Visible = k == i;
        baslik.Text = Basliklar[i];
        altBaslik.Text = AltBasliklar[i];
        geri.Visible = i == 1;
        iptal.Visible = i < 3;
        ileri.Enabled = iptal.Enabled = i != 2;
        ileri.Text = i == 1 ? "Kur" : i == 3 ? "Bitir" : "İleri >";
    }

    void Ileri()
    {
        if (sayfa == 0) { Goster(1); return; }
        if (sayfa == 3)
        {
            if (baslat.Checked && kurulanExe != null)
            {
                try { Process.Start(kurulanExe); } catch { }
            }
            Close();
            return;
        }
        string hedef = klasor.Text.Trim();
        if (hedef.Length == 0 || !Path.IsPathRooted(hedef))
        {
            MessageBox.Show(this, "Lütfen geçerli bir kurulum klasörü seçin.", Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }
        bool ms = masaustu.Checked, ot = otomatik.Checked;
        kuruluyor = true;
        Goster(2);
        Thread t = new Thread(delegate ()
        {
            try
            {
                string exe = Kur.Calistir(hedef, ms, ot, delegate (int p) { BeginInvoke((MethodInvoker)delegate { ilerleme.Value = p; }); });
                BeginInvoke((MethodInvoker)delegate { kuruluyor = false; kurulanExe = exe; Goster(3); });
            }
            catch (Exception ex)
            {
                BeginInvoke((MethodInvoker)delegate
                {
                    kuruluyor = false;
                    MessageBox.Show(this, "Kurulum tamamlanamadı:\n\n" + ex.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
                    Goster(1);
                });
            }
        });
        t.IsBackground = true;
        t.Start();
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (kuruluyor) e.Cancel = true; // dosyalar yazılırken kapatma
        base.OnFormClosing(e);
    }

    // Geliştirme yardımı: her sayfanın görüntüsünü PNG olarak kaydeder.
    public void Onizleme(string dizin)
    {
        Directory.CreateDirectory(dizin);
        Show();
        for (int i = 0; i < 4; i++)
        {
            Goster(i);
            if (i == 2) ilerleme.Value = 60;
            Application.DoEvents();
            using (Bitmap b = new Bitmap(Width, Height))
            {
                DrawToBitmap(b, new Rectangle(0, 0, Width, Height));
                b.Save(Path.Combine(dizin, "sayfa" + i + ".png"), ImageFormat.Png);
            }
        }
        Close();
    }
}

static class Program
{
    [DllImport("user32.dll")]
    static extern bool SetProcessDPIAware();

    [STAThread]
    static int Main(string[] args)
    {
        bool sessiz = false, masaustu = true, otomatik = true, baslat = true;
        string klasor = null, onizleme = null;
        foreach (string a in args)
        {
            string k = a.ToLowerInvariant();
            if (k == "/silent") sessiz = true;
            else if (k == "/nodesktop") masaustu = false;
            else if (k == "/noautostart") otomatik = false;
            else if (k == "/nostart") baslat = false;
            else if (k.StartsWith("/dir=")) klasor = a.Substring(5).Trim('"');
            else if (k.StartsWith("/onizleme=")) onizleme = a.Substring(10).Trim('"');
        }
        if (sessiz)
        {
            try
            {
                string exe = Kur.Calistir(klasor ?? Kur.OncekiKlasor(), masaustu, otomatik, null);
                if (baslat) Process.Start(exe);
                return 0;
            }
            catch { return 1; }
        }
        try { SetProcessDPIAware(); } catch { }
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Sihirbaz f = new Sihirbaz();
        if (onizleme != null) { f.Onizleme(onizleme); return 0; }
        Application.Run(f);
        return 0;
    }
}
