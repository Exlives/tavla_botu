# Tavla Botu

Tavla TV (tavlatv.com) ve Backgammon Galaxy (backgammongalaxy.com) siteleri için Chrome eklentisi. Tahtayı okur, GnuBG motoruyla (WASM) en iyi hamleyi analiz eder ve istersen otomatik oynar.

## Özellikler

- **Analiz**: Sıran geldiğinde (veya butona basınca) GnuBG motoru en iyi hamleyi ve kazanma yüzdesini gösterir
- **Otomatik analiz**: Sıra sana gelince otomatik analiz başlatır
- **Oto oynama**: Analiz edilen hamleyi otomatik olarak tahtada/sunucuda oynar
- **Mini mod**: Sadece son hamleyi gösteren küçük pencere
- **Derinlik seçimi**: Hızlı / Dengeli / Derin analiz
- **Oyun gecikmesi**: Oto-oynama öncesi bekleme süresi ayarlanabilir
- **Taşma koruması**: BGG'de sunucunun legal hamle listesiyle doğrulama yapılır, geçersiz hamle gönderilmez

## Kurulum

1. Bu klasörü bilgisayarına indir (veya clone'la)
2. Chrome'da `chrome://extensions` adresine git
3. Sağ üstten **"Geliştirici modu"**nu aç
4. **"Paketlenmemiş öğe yükle"** butonuna tıkla
5. Bu klasörü (`tavla botu`) seç
6. Eklenti kuruldu — tarayıcıda BGG/tavlatv sayfası açıkken eklenti simgesine tıkla, panel açılır

> Not: Klasörün adında boşluk olması sorun çıkarmaz. Yeniden adlandırırsan eklentiyi `chrome://extensions`'tan kaldırıp yeni yoldan tekrar yüklemen gerekir.

## Kullanım

- **tavlatv.com**: Oyun sayfasında eklenti simgesine tıkla → panel açılır. "Otomatik: Açık" ve "Oto Oyna: Açık" yaparsan bot sıra gelince analiz edip hamleyi otomatik oynar.
- **backgammongalaxy.com**: Oyun sayfasında eklenti simgesine tıkla. BGG taraf otomatik algılanır (üst/alt seçici devre dışı kalır). Zarı da otomatik atar.

### Panel butonları

| Buton | İşlev |
|---|---|
| Derinlik seçici | Analiz gücü (Derin = en yavaş ama en iyi) |
| Otomatik | Sıra gelince otomatik analiz |
| Oto Oyna | Analiz edilen hamleyi otomatik uygula |
| Saniye kutusu | Hamle öncesi bekleme süresi |
| Alt/Üst | Hangi taraftasın (sadece tavlatv) |
| ▣ | Mini pencere modu |
| ✕ | Paneli kapat (simgeye tekrar tıklayınca açılır) |

Ayarlar (otomatik, oto-oynama, derinlik, taraf, gecikme) localStorage'da saklanır — sayfa yenilense de korunur.

## Nasıl çalışır

- `content.js`: Siteye enjekte olan panel + tahta okuma + hamle üretimi
- `bgg-sniffer.js`: BGG'nin WebSocket trafiğini dinleyip oyun state'ini `#__bgg_state`'e yazar (sadece BGG)
- `gnubg-core-module.*`: GnuBG analitik motoru (WebAssembly)
- `gnubg.html/js`: Motoru izole iframe'de çalıştıran köprü
- `background.js`: Eklenti simgesi tıklamasını panele bağlar

## Sorun giderme

- **Panel açılmıyor**: Sayfayı yenile (F5), simgeye tekrar tıkla
- **"Sıra sende değil" hatası**: BGG'de state'in yüklenmesi birkaç saniye sürebilir, bekleyip tekrar dene
- **Hamle reddediliyor (`legal mi: HAYIR!`)**: BGG sunucusu bazı pozisyonlarda hamleyi reddedebilir; bot yeni pozisyon için tekrar analiz eder. Sık olursa konsoldaki `[BGG] hamle:` satırlarını paylaş.
