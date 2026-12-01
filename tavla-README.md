# Tavla Botu

Tavla TV (tavlatv.com) ve Backgammon Galaxy (backgammongalaxy.com) için bir Chrome eklentisi. Sayfadaki tahtayı okur, GnuBG motoruyla en iyi hamleyi bulur ve istenirse hamleyi otomatik oynar.

> **Önemli:** Bu eklenti yardımcı bir araçtır. Dereceli veya resmi turnuva oyunlarında kullanmadan önce sitenin kullanım koşullarını kontrol et.

---

## İçindekiler

- [Özellikler](#özellikler)
- [Kurulum](#kurulum)
- [Kullanım](#kullanım)
- [Panel düğmeleri](#panel-düğmeleri)
- [Analiz sonucu](#analiz-sonucu)
- [Ayarların saklanması](#ayarların-saklanması)
- [Nasıl çalışır](#nasıl-çalışır)
- [Sorun giderme](#sorun-giderme)
- [Bilinen sınırlamalar](#bilinen-sınırlamalar)

---

## Özellikler

- **En iyi hamle analizi:** GnuBG motoru (WebAssembly) en iyi hamleyi, değerini ve kazanma yüzdesini gösterir.
- **Küp kararı:** Küp (double/take/drop) durumunda ilgili öneriyi gösterir.
- **Otomatik analiz:** Sıra sana geldiğinde analizi kendisi başlatır.
- **Oto oyna:** Bulunan hamleyi tahtada otomatik uygular. Hamleden önce bir bekleme süresi uygulanabilir.
- **Derinlik seçimi:** Hızlı, Dengeli ve Derin analiz.
- **Mini mod:** Panelin küçük halini açar.
- **Arka plana alma:** Paneli kapatmadan gizler, simgeye tekrar tıklayınca geri gelir.
- **Hamle doğrulama (BGG):** Backgammon Galaxy'de sunucunun yasal hamle listesiyle kontrol yapılır. Yasal olmayan hamle gönderilmez.
- **Kalıcı ayarlar:** Derinlik, otomatik analiz, oto oyna, bekleme süresi ve taraf tarayıcıda saklanır.

---

## Kurulum

1. Bu klasörü bilgisayarına indir ya da klonla.
2. Chrome'da `chrome://extensions` adresine git.
3. Sağ üstte **Geliştirici modu** anahtarını aç.
4. **Paketlenmemiş öğe yükle** düğmesine tıkla.
5. Eklenti dosyalarının bulunduğu klasörü (içinde `manifest.json` olan) seç.
6. Tavla TV veya Backgammon Galaxy oyun sayfasını aç, araç çubuğundaki eklenti simgesine tıkla. Panel açılır.

### Güncelleme

Dosyalarda değişiklik yaptıysan:

1. `chrome://extensions` sayfasında eklenti kartındaki **Yenile** simgesine bas.
2. Oyun sayfasını F5 ile yenile.
3. Açık paneli kapatıp eklenti simgesiyle yeniden aç.

> Klasör adındaki boşluk sorun çıkarmaz. Klasörün adını ya da yerini değiştirirsen eklentiyi `chrome://extensions` sayfasından kaldırıp yeni konumdan yeniden yüklemen gerekir.

---

## Kullanım

### Tavla TV (tavlatv.com)

1. Oyun sayfasında eklenti simgesine tıkla.
2. **Alt/Üst** seçiciyle hangi taraftan oynadığını seç. Bu seçici sadece Tavla TV'de görünür.
3. Otomatik analiz istiyorsan **Otomatik analiz** düğmesini aç. Sıra sana gelince analiz kendiliğinden başlar.
4. Hamleyi kendin oynamak istiyorsan **Oto oyna** kapalı kalsın. Hamleyi panelde görür, tahtada kendin oynarsın.
5. Otomatik oynatmak istiyorsan **Oto oyna** düğmesini aç. Bulunan hamle bekleme süresinden sonra tahtada uygulanır.

### Backgammon Galaxy (backgammongalaxy.com)

1. Oyun sayfasında eklenti simgesine tıkla.
2. Taraf otomatik algılanır, Alt/Üst seçici bu sitede gösterilmez.
3. Otomatik analiz ve oto oyna düğmelerini kullanabilirsin. Eklenti zar atmayı da gerektiğinde yapar.

---

## Panel düğmeleri

| Düğme | İşlev |
|---|---|
| **Derinlik** | Analiz gücü. Hızlı en kısa, Derin en güçlü ama en yavaş sonucu verir. |
| **Otomatik analiz** | Sıra sana geldiğinde analizi otomatik başlatır. |
| **Oto oyna** | Analiz edilen hamleyi otomatik uygular. |
| **Saniye kutusu** | Oto oynamadan önce beklenecek süre. |
| **Alt / Üst** | Hangi taraftan oynadığın (sadece Tavla TV). |
| **En İyi Hamleyi Analiz Et** | Sıra sende olmasa bile o anki konum için analiz başlatır. |
| **Mini mod** | Paneli küçük görünüme geçirir. |
| **Küçült** | Paneli arka plana alır. Eklenti simgesine tekrar tıklayınca geri gelir. |
| **Büyüt** | Paneli büyütür ya da eski boyutuna döndürür. |
| **Kapat** | Paneli tamamen kapatır. Simgeye tıklayınca yeniden açılır. |

---

## Analiz sonucu

Analiz bittiğinde sonuç kartında şunlar görünür:

- **En iyi hamle:** Sıra numarasıyla birlikte, en iyi hamle vurgulu gösterilir.
- **İkinci hamle:** Karşılaştırma için ikinci aday.
- **Değer:** Hamlenin motor değeri.
- **Kazanma:** Kazanma yüzdesi.
- **Küpsüz:** Küp kullanılmadan hesaplanan değer.
- **XGID:** Konumun standart kodu. Başka bir programda aynı konumu doğrulamak için kullanabilirsin.

Küp kararı gerektiğinde kart, double, take veya drop önerisini gösterir.

---

## Ayarların saklanması

Derinlik, otomatik analiz, oto oyna, bekleme süresi ve taraf tercihleri tarayıcının `localStorage` alanında tutulur. Sayfayı yenilesen de bu ayarlar korunur. Panelin konumu ve boyutu da hatırlanır.

---

## Nasıl çalışır

| Dosya | Görevi |
|---|---|
| `content.js` | Panelin oluşturulması, tahtanın okunması, analizin başlatılması ve hamlenin uygulanması |
| `bgg-sniffer.js` | Backgammon Galaxy'nin WebSocket trafiğini dinler ve oyun durumunu sayfada yayınlar (sadece BGG) |
| `gnubg-core-module.js`, `gnubg-core-module.wasm`, `gnubg-core-module.data` | GnuBG analiz motoru (WebAssembly) |
| `gnubg.html`, `gnubg.js`, `gnubg-core.js` | Motoru ayrı bir iframe içinde çalıştıran köprü |
| `background.js` | Eklenti simgesine tıklanınca paneli açıp kapatır |
| `manifest.json` | Eklentinin izinlerini ve yüklenecek dosyaları tanımlar |

Analiz iki aşamalıdır: Önce tahta okunur ve konum hazırlanır, ardından motor seçilen derinlikte aramayı yapar. Oto oyna açıksa bulunan hamle sıra doğrulandıktan sonra uygulanır.

---

## Sorun giderme

**Panel açılmıyor**
Sayfayı F5 ile yenile ve eklenti simgesine tekrar tıkla. Tavla TV veya Backgammon Galaxy'nin oyun sayfasında olduğundan emin ol.

**"Sıra sende değil" uyarısı**
Backgammon Galaxy'de oyun durumunun yüklenmesi birkaç saniye sürebilir. Biraz bekleyip tekrar dene.

**Hamle reddediliyor (`legal mi: HAYIR!`)**
Backgammon Galaxy sunucusu bazı konumlarda hamleyi reddedebilir. Bot konumu yeniden analiz eder. Sık oluyorsa tarayıcı konsolundaki `[BGG] hamle:` satırlarını not al.

**Analiz çok uzun sürüyor**
Derinlik seçimini Dengeli ya da Hızlı'ya çek. Derin en yavaş modudur.

**Değişiklik görünmüyor**
Eklentiyi `chrome://extensions` sayfasından yenile, sayfayı F5 ile yenile ve paneli kapatıp yeniden aç.

---

## Bilinen sınırlamalar

- **Site değişiklikleri:** Tavla TV ve Backgammon Galaxy tahta yapısını değiştirirse okuma çalışmayabilir. Bu durumda eklentinin güncellenmesi gerekir.
- **Oto oynama garanti değildir:** Hamle, sitenin oyun durumuna bağlı olarak reddedilebilir veya tekrar denenmesi gerekebilir.
- **Kullanım koşulları:** Eklenti, sitelerin kullanım şartlarına tabidir. Dereceli oyunlarda kullanmak sana ceza getirebilir.
- **Motor dosyaları:** GnuBG dosyaları eklentinin boyutunu artırır.
