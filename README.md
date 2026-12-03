# Hızlı İndir

Chrome indirmelerini devralıp dosyayı aynı anda birden çok bağlantıyla indiren, kopan bağlantıda kaldığı yerden süren indirme yöneticisi. Windows + Node.js ile çalışır, ek paket gerektirmez.

## İndir ve kur

**[HizliIndir-Kurulum.exe](https://github.com/bugrahantasgoz/Advanced-Download-Manager/releases/latest/download/HizliIndir-Kurulum.exe)** dosyasını indirip çalıştırın (39 MB, Windows 10/11, başka bir şey kurmak gerekmez).

- Kurulum sihirbazı klasörü, masaüstü kısayolunu ve Windows açılışında başlatmayı sorar. Yönetici izni gerekmez.
- Dosya imzalı değildir; Windows "bilinmeyen yayımcı" uyarısı gösterirse **Ek bilgi > Yine de çalıştır** deyin.
- Kaldırmak için: Ayarlar > Uygulamalar > Hızlı İndir > Kaldır.
- Sessiz kurulum: `HizliIndir-Kurulum.exe /silent [/dir=KLASOR] [/nodesktop] [/noautostart] [/nostart]`

## Uygulama nasıl çalışır

`node build.js` komutu `dist/HizliIndir.exe` dosyasını ve kurulum dosyasını üretir (kurulum için Windows'la gelen C# derleyicisi kullanılır).

- Kendi penceresinde açılır (tarayıcı sekmesi değil). Pencereyi kapatınca arka planda çalışmayı sürdürür; saat yanındaki bildirim alanında simgesi durur.
- Pencereyi Windows'la gelen Edge'in uygulama modu çizer; Edge yoksa Chrome kullanılır.
- Simgeye tıklayınca pencere açılır; sağ tık: **Hızlı İndir'i aç**, **Windows açılışında başlat**, **Çıkış**.
- İlk açılışta panelde eklenti kurulum kutusu çıkar; eklenti dosyaları `%LOCALAPPDATA%\HizliIndir\extension` klasörüne çıkarılır.
- Ayarlar ve indirme listesi `%LOCALAPPDATA%\HizliIndir\data` içinde tutulur.

## Kaynaktan çalıştırma

1. [Node.js](https://nodejs.org) kurulu olmalı.
2. `baslat.bat` dosyasına çift tıklayın. Panel tarayıcıda açılır: http://127.0.0.1:17890
   - Konsol penceresi olmadan arka planda çalıştırmak için `gizli-baslat.vbs`.
3. Chrome eklentisi: `chrome://extensions` sayfasını açın, sağ üstten **Geliştirici modu**nu açın, **Paketlenmemiş öğe yükle** ile `extension` klasörünü seçin.

## Nasıl çalışır

- Chrome'da bir indirme başladığında eklenti bunu uygulamaya aktarır. Uygulama kapalıysa, dosya küçükse ya da sunucu parçalı indirmeyi desteklemiyorsa indirme Chrome'da normal şekilde sürer.
- Dosya parçalara bölünür, her parça ayrı bağlantıyla iner (varsayılan 8). Biten bağlantı, en çok işi kalan parçayı ikiye bölüp yardıma gider.
- Bağlantı koparsa parça kaldığı bayttan yeniden denenir. Uygulama kapanırsa yarım kalanlar sonraki açılışta kendiliğinden sürer.
- Bağlantılara sağ tıklayıp **Hızlı İndir ile indir** de seçilebilir; panele bağlantı yapıştırmak da olur.

## Sınırlar

- Hız, internet hattınızın hızını geçemez. Kazanç, sunucunun bağlantı başına hız sınırladığı durumlarda olur.
- Parçalı indirmeyi (HTTP Range) desteklemeyen sunucularda tek bağlantı kullanılır ve kopunca baştan başlar.
- `blob:` bağlantıları ve form gönderimiyle (POST) başlayan indirmeler Chrome'da kalır.
- Yarım kalan indirmelerin çerezleri, sürdürülebilmeleri için `data/state.json` içinde tutulur; indirme bitince silinir.

## Dosyalar

- `server.js` — yerel sunucu ve API (yalnızca 127.0.0.1)
- `downloader.js` — indirme motoru
- `ui/index.html` — panel
- `extension/` — Chrome eklentisi
- `build.js` — exe'yi ve kurulum dosyasını üretir
- `installer/` — kurulum sihirbazı ve kaldırma programı (C#)
- Hazır kurulum dosyası [Releases](https://github.com/bugrahantasgoz/Advanced-Download-Manager/releases) sayfasındadır
