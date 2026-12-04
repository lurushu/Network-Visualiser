# Network & Packet Visualizer

İnteraktif ağ ve paket simülatörü: paketlerin düğümler arasında akışını, switch/router tablolarını ve TCP davranışını (el sıkışma, kayan pencere, yeniden gönderim, tıkanıklık kontrolü) adım adım izleyip inceleyebilirsiniz. Arayüz TR/EN destekli, koyu temalı bir geliştirici aracı görünümündedir.

Vite + React 19 + TypeScript (strict) + Tailwind CSS v4. Çalışma zamanında başka bağımlılık yoktur.

## Çalıştırma

```bash
npm install
npm run dev      # geliştirme sunucusu
npm test         # vitest, motorun birim testleri
npm run build    # tsc -b && vite build  ->  dist/
npm run e2e      # Playwright uçtan uca testleri (üretim paketini bir tarayıcıda açar)
```

İlk `npm run e2e` öncesinde bir kez `npx playwright install chromium` gerekir. Testler `e2e/` altındadır: temel akışlar (oynat/duraklat/adım, kısayollar, dil geçişi, paket inceleme) ve sonradan eklenen özellikler (modüller, topoloji editörü, uyarı penceresi, JSON, akışlar, traceroute) için duman testleri ile, gerçek tarayıcıda yakalanmış hatalar için regresyon testleri içerir. Her test, konsolda hata veya yakalanmamış istisna çıkarsa başarısız olur.

## Arayüz

| Bölüm | İçerik |
|---|---|
| Sol | Modül menüsü (Genel Bakış, TCP ve Taşıma, DNS ve ARP, Yönlendirme ve ICMP: her biri senaryo kütüphanesinin tematik bir dilimi), TR/EN geçişi, klavye kısayolları |
| Orta | SVG ağ haritası: yakınlaştırma/kaydırma, "Sığdır", düğüm sürükleme, olay günlüğü, switch MAC ve router yönlendirme tabloları, cwnd grafiği, darboğaz bağlantılarda canlı kuyruk göstergesi |
| Sağ | Oynat/Duraklat, adım, sıfırla, hız (0.25x–4x), zaman kaydırıcısı, senaryolar, akış istatistikleri (alınan/giden/kayıp/tekrar/bitiş), paket/akış oluşturucu, JSON içe/dışa aktarma, paket ve olay günlüğü CSV dışa aktarma, Paket İnceleyici |

**Duyarlı düzen:** ≥1024px üç sütun; 768–1023px üstte menü çubuğu, altında sahne ve sağ panel; daha dar ekranda her şey alt alta dizilir ve sayfa kaydırılır. Sahnedeki tablolar/cwnd grafiği "Bilgi" düğmesiyle açılıp kapanır (geniş ekranda varsayılan açık). Erişilebilirlik: axe-core denetimi dört genişlikte sıfır ihlal verir (e2e testinde korunur); paketler ve (düzenleme modunda) düğümler klavyeyle odaklanıp `Enter` ile seçilir; odaktaki düğme/bağlantıda `Space` oynatmayı değil o öğeyi tetikler.

**Klavye:** `Space` oynat/duraklat · `R` sıfırla · `←` `→` adım geri/ileri. Topoloji düzenleme modunda `Delete` seçileni siler, `Esc` seçimi temizler.

**Paket İnceleyici:** bir pakete (veya olay günlüğündeki satıra) tıklayın; seçim yoksa son paket gösterilir. L2/L3/L4 başlıkları, hop başına TTL (paketin şu an ulaştığı düğüm işaretli), payload özeti ve sadeleştirilmiş bir hex görünümü içerir.

**Ping / traceroute:** sağ paneldeki "Ping / traceroute" bölümünden iki IP'li düğüm arasında echo isteği + yanıtı veya TTL sondaları başlatılır. Düzenleyicide eklenen router'lar IP alır, dolayısıyla traceroute'ta cevap verirler; switch'ler L2 olduğu için görünmez.

**Topoloji düzenleme:** sahnede "Topolojiyi düzenle" ile düğüm (host, switch, router, sunucu) ekleyin, bağlayın, silin. Seçili düğümün adı ile seçili bağlantının gecikme, kayıp yüzdesi, hizmet süresi ve kuyruk sınırı özellik panelinden değiştirilir. Düğüm konumları senaryo başına `localStorage`'a kaydedilir; topoloji değişiklikleri kaydedilmez, kalıcı olması için JSON'a aktarın.

## Hazır senaryolar

Sol menüdeki modül, sağ paneldeki senaryo listesini süzer ve seçilince o modülün ilk senaryosunu yükler (mevcut senaryo zaten oradaysa değişmez; içe aktarılan senaryolar her modülde görünür). Seçili modül `localStorage`'da hatırlanır. Senaryoda düğüm/bağlantı/paket/akış/özellik düzenlemesi yapıldıysa, başka bir senaryoya geçmeden veya JSON içe aktarmadan önce onay istenir; "JSON dışa aktar" düzenlemeyi kaydedilmiş sayar. Modül tanımları `src/modules.ts` içindedir.

Temel LAN → Web · ARP çözümleme · DHCP kiralama (Discover, Offer, Request, Ack) · NAT/PAT (iki istemci tek genel IP, canlı NAT tablosu, eşleşmesiz gelen paket düşer) · DNS sorgusu · Web sayfası yükleme (DNS, TCP, TLS, HTTP art arda) · Paket kaybıyla TCP · Tam TCP oturumu (FIN ile kapanış) · TLS 1.3 el sıkışması (TCP, tek TLS turu, şifreli veri) · Yavaş WAN bağlantıları · Kayıplı bağlantı + yeniden gönderim · Kayan pencereli aktarım · Tıkanıklık kontrolü · Darboğaz bağlantı · İki akış, tek darboğaz · UDP ve TCP · Traceroute · Yönlendirme döngüsü · RIP yönlendirme (dört router, uzaklık-vektör yakınsaması, bir bağlantının kopması ve yeniden yakınsama)

## Simülasyon modeli

Her şey **tek bir ortak zaman çizelgesinden** (tick) türetilir. Senaryo, hangi paketin ne zaman hangi yoldan gittiğini tanımlar; paket konumu, olay günlüğü, tablolar ve TCP durumu `time` değerinin saf fonksiyonlarıdır. Bu yüzden geri sarma, kaydırıcıyla atlama ve adım adım ilerleme tutarlıdır.

```
yazılmış senaryo ──► resolveLoss (tohumlu bağlantı kaybı + TCP yeniden gönderim)
                 └─► expandFlows (olay güdümlü TCP akışları: pencere, ACK, RTO, cwnd, kuyruk)
                          │
                          ▼
                 simüle edilen senaryo ──► arayüz (zamana göre saf türetmeler)
```

- **Bağlantı özellikleri:** `latency` (tick), `loss` (olasılık), `serviceTicks` + `queueLimit` (darboğaz: paketler kuyrukta bekler, kuyruk dolunca atılır).
- **Rastgelelik tohumludur:** aynı tohum aynı kayıpları verir; "Yeni seed" yalnızca kayıplı bağlantısı olan senaryolarda görünür.
- **TCP akışı (`flow.ts`):** tüm akışlar tek bir olay döngüsünde birlikte simüle edilir (paylaşılan darboğaz kuyruğu); kayıpsız el sıkışma, kümülatif ACK, 3 yinelenen ACK'te hızlı yeniden gönderim, RTO, segment başına en fazla 4 gönderim. `congestion: true` ile Reno benzeri slow start / tıkanıklıktan kaçınma; kayıp döneminde cwnd bir kez düşer. `kind: "udp"` ile sabit hızlı (`interval` tick arayla) datagram akışı: ACK, pencere ve yeniden gönderim yoktur, kayıpta geri çekilmez, ama TCP ile aynı kuyruğa girer.
- **ICMP ve TTL (`icmp.ts`):** traceroute TTL 1, 2, 3… sondaları gönderir; yalnızca router'lar TTL'i düşürür (switch şeffaftır). TTL'i biten paket `dropReason: "ttl"` ile yok olur ve router ICMP Time Exceeded döndürür. IP'si olmayan router sessiz kalır (`* * *`). Yönlendirme döngüsü senaryosunda paket yanlış yapılandırılmış iki router arasında TTL bitene kadar döner.
- **RIP (`rip.ts`):** her router kendi ağını metrik 1 ile bilir; periyodik güncellemeler komşulara gider (split horizon: bir komşudan öğrenilen rota ona geri duyurulmaz), alınan her metrik 1 artar, daha iyi rota veya mevcut sonraki-sıçrama komşusundan gelen haber tabloya girer, 16 ulaşılamaz sayılır. Tablo, varmış güncelleme paketlerinden zamana göre yeniden hesaplanır (geri sarma tutarlıdır). Senaryoda R1–R3 kısayolu 20. tick'te kopar (`downAt`, sahnede kırmızı kesikli); üzerinden güncelleme gitmez, komşular 12 tick (RIP_TIMEOUT) sonra o yönden öğrendikleri rotaları siler ve ağ daha uzun yoldan yeniden yakınsar. `downAt` yalnızca RIP'i etkiler (ping/traceroute ve akışlar kopmuş bağlantıyı hâlâ kullanabilir). Sayıp sonsuza gitme ve tetiklenmiş güncelleme modellenmedi.
- **Tablolar:** switch MAC öğrenmesi, router için en uzun önek eşleşmesi ve rota başına paket sayacı.

### Bilinen sınırlar

- Hızlı kurtarma (fast recovery) sadeleştirilmiştir; SACK, gecikmeli ACK ve eşzamanlı kapanış yoktur.
- Kuyruklanma yalnızca akış paketlerine uygulanır (el yazısı paketler ve el sıkışma kuyruğa girmez). Akışlar paylaşılan kuyrukta birbirini etkiler ("İki akış, tek darboğaz" senaryosunda akış a tek başına 365. tick'te biterken rakiple 578'de biter), ama paylaşım adil olmak zorunda değildir: akışların kayıp sayıları ve bitiş süreleri farklı çıkar.
- Başlık alanındaki TTL paketin çıkış değeridir; hop başına değer (yalnızca router'lar düşürür) inceleyicideki "Hop başına TTL" satırında ayrıca hesaplanıp gösterilir.
- Hex görünümü örnekleyicidir: IP checksum 0'dır, ARP yalnızca Ethernet başlığı + payload içerir.
- FIN ile kapanış akışlarda isteğe bağlıdır ("Bitince FIN ile kapat", JSON'da `close: true`): tüm veri onaylanınca dört yönlü FIN-ACK-FIN-ACK yapılır. Kapanış paketleri bağlantı kaybına tabidir: kaybolan FIN veya ACK için istek tarafı RTO sonrası yeniden gönderir (en fazla 4 deneme, sonra yarım açık kalır; son ACK kaybolursa alıcı kendi FIN'ini yeniden yollar). İlk kapatan taraf `TIME_WAIT`'e girer ve 20 tick (`TIME_WAIT_TICKS`) sonra `CLOSED` olur; zaman çizelgesi bu süreyi gösterecek kadar uzar. TCP durumu bağlantı başına (IP:port çifti) tutulur; bir düğüm birden çok bağlantıdaysa açık olanı (en son değişeni) gösterir, hiçbiri açık değilse en son kapananı. RST ve eşzamanlı kapanış yoktur.

**CSV dışa aktarma:** "Paketler CSV" simüle edilen tüm paketleri (yeniden gönderimler ve akış paketleri dahil) başlıklarıyla, durumuyla (iletildi / nerede düştü) ve yük metniyle; "Olay günlüğü CSV" her sıçrama ve düşüşü zaman sırasıyla yazar. Dosyalar UTF-8 BOM'ludur (Excel'de Türkçe karakterler bozulmaz). İçe aktarılan JSON güvenilmez sayıldığından, `=`, `+`, `@` ile başlayan ya da eksi + metin biçimindeki hücrelerin başına `'` konur (elektronik tablo formülü çalışmasın diye).

## Senaryo JSON biçimi

"JSON dışa aktar" yazılmış senaryoyu (düğüm konumları, eklenen paketler ve akışlar dahil) indirir; üretilen yeniden gönderimler ve cwnd izi dosyaya girmez. "JSON içe aktar" dosyayı doğrular ve alanı belirten bir hata mesajı verir (bilinmeyen düğüm, bağlantısız hop, aralık dışı değer, yinelenen kimlik vb.).

```jsonc
{
  "format": "network-visualiser/scenario",
  "version": 1,
  "scenario": {
    "id": "my-lab",
    "name": "My lab",
    "nodes": [{ "id": "a", "label": "A", "kind": "host", "x": 100, "y": 100, "ip": "10.0.0.1" }],
    "links": [{ "id": "k1", "a": "a", "b": "b", "latency": 4, "loss": 0.1, "serviceTicks": 3, "queueLimit": 5 }],
    "packets": [],
    "flows": [
      { "id": "f", "src": "a", "dst": "b", "segments": 20, "window": 8, "start": 0, "congestion": true },
      { "id": "u", "src": "a", "dst": "b", "segments": 50, "window": 1, "start": 0, "kind": "udp", "interval": 4 }
    ]
  }
}
```

## Kod yapısı

```
src/engine/      simülasyon motoru (React'ten bağımsız, vitest ile test edilir)
  simulation.ts  ortak zaman çizelgesi, oynatma, olaylar, düzenleme işlemleri
  scenarios.ts   hazır senaryolar (ARP, DHCP, NAT, DNS, TCP, TLS, RIP, traceroute...)
  flow.ts        olay güdümlü TCP/UDP akışı (pencere, ACK, cwnd, kuyruk, FIN kapanışı)
  flowstats.ts   akış başına sayaçlar (gönderilen/alınan/kayıp/tekrar/bitiş)
  queue.ts       darboğaz bağlantı kuyruğu (canlı doluluk)
  loss.ts        tohumlu kayıp + yeniden gönderim
  tcp.ts         TCP durum makinesi
  tables.ts      MAC öğrenme, en uzun önek eşleşmesi, NAT ve RIP tabloları (zamana göre türetilir)
  rip.ts         RIP güncellemelerinin üretimi (saf; simulation.ts'i içe aktarmaz)
  icmp.ts        ping, traceroute, yönlendirme döngüsü (aynı nedenle saf)
  ttl.ts         hop başına TTL
  topology.ts    düğüm/bağlantı ekleme, silme, özellik düzenleme, boş yer bulma
  builder.ts     özel paket ve akış oluşturma, en kısa yol
  serialize.ts   senaryo JSON dışa/içe aktarma ve doğrulama
  layout.ts      düğüm konumlarının kalıcılığı
  hex.ts         sadeleştirilmiş hex görünümü
src/components/  sahne, kontrol paneli, inceleyici ve diğer arayüz parçaları
src/modules.ts   sol menüdeki modüller ve senaryo dilimleri
src/shortcuts.ts klavye kısayollarının saf eşlemesi
src/i18n/        TR/EN sözlüğü (tüm arayüz metinleri buradan gelir)
e2e/             Playwright testleri (duman, özellik, erişilebilirlik)
```

## Dağıtım

`.github/workflows/ci.yml` her push ve pull request'te test + build çalıştırır. `.github/workflows/pages.yml` `main` push'unda GitHub Pages'e yayın yapar; bunun çalışması için depoda **Settings → Pages → Source: GitHub Actions** seçilmelidir.

## Son eklenenler

Güvenlik duvarı (kural tablosu, ALLOW/DROP/REJECT), DNS çözümleme (root/TLD/yetkili sunucu, önbellek ve TTL, NXDOMAIN), TLS 1.3 (CA düğümü, şifreli tünel, süresi dolmuş sertifika ve ortadaki adam senaryoları), TCP ve UDP bölünmüş görünümü ve "Bağlantıyı kopyala" ile paylaşım. Ayrıntılar için İngilizce [README.md](./README.md) dosyasına bakın.
