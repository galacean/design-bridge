# Yerel çalışma tezgâhını deneyin

Site belge ve statik kod örnekleri sunar. Dönüşümleri canlı çalıştırmak, ayar yapmak ve çizimi görmek için depodaki
`web-packages` tezgâhını kullanın. Vite + React yerel hata ayıklama uygulamasıdır, npm kütüphanesi değildir.

## Başlatma

Node.js 24+ ve pnpm 10+ gerekir.

```bash
git clone https://github.com/galacean/design-bridge.git
cd design-bridge
pnpm install
pnpm dev
```

`http://localhost:8080` açın. Tezgâhta üretim derlemesi yoktur; yalnızca geliştirme sunucusuyla çalışır.

Node/Playwright HTML çıkarma için Chromium'u bir kez ayrıca kurun:

```bash
pnpm --filter @galacean/html2figma exec playwright install chromium
```

## Hedefe göre sayfa seçimi

| Amacım… | Aç | Açıklama |
| --- | --- | --- |
| Lottie → GE, önizleme ve video ihracı | `/lottie2ge` | İlk önerilen sayfa |
| DSL düzenle, GE önizle | `/dsl2ge` | Canlı önizleme ve JSON ihracı |
| GLSL Gölgelendirici hata ayıklama | `/shader2ge` | Düzenle, ayarla, GE önizle |
| Web'den Figma verisi | `/html2figma` | ZIP / HTML → Figma Scene, pano ve `.fig` |
| `.fig` içe aktarma | `/figma2ge` | Çözme, dönüştürme, sahne önizleme |
| GE'yi DSL veya IR ile düzenleme | `/ge2dsl-bundle`, `/ir-editing` | Ayır, düzenle, koruyarak birleştir |
| Gidiş dönüş koruması | `/ge2ir`, `/ge2dsl` | GE gidiş dönüş karşılaştırması |
| Çizim farklarını karşılaştırma | `/frame-test` | Lottie ve GE kare kare |
| SVG çizimini karşılaştırma | `/svg-frame-test` | SVG/GE karşılaştırma, önizleme, ihracat |
| Toplu kare regresyonu | `/auto-frame-test`, `/ge-auto-frame-test`, `/svg-auto-frame-test` | Lottie, GE gidiş dönüşü veya SVG |
| DSL doğrulama | `/dsl-validator` | Biçim ve anlam kontrolü |

## Önerilen öğrenme sırası

1. `/lottie2ge`: Lottie yükleyin, sonuç ve tanıları inceleyin; [Lottie ve SVG](../import-animation/) ile karşılaştırın.
2. `/ir-editing` veya `/ge2dsl-bundle`: GE'yi düzenlenebilir veriye ayırıp birleştirin; [korumayı](../fidelity-editing/) anlayın.
3. `/frame-test`: aynı varlığın kaynak ve GE çizimini karşılaştırıp yaklaşık ve atılmış özellikleri değerlendirin.
4. `/shader2ge`, `/html2figma`, `/figma2ge`: diğer yolları ihtiyaca göre deneyin.

## Yerel girdi ve çıktı

Yollar `web-packages/` dizinine göredir. GE, DSL ve Lottie seçicileri HTTP(S) JSON URL'lerini listeden okur; yerel dizin taramaz:

| Yol | Amaç |
| --- | --- |
| `tests/fixtures/lottie/urls.txt` | Lottie dönüşümü, kare karşılaştırma, toplu regresyon |
| `tests/fixtures/ge/urls.txt` | GE gidiş dönüşü, DSL / IR düzenleme |
| `tests/fixtures/dsl/urls.txt` | DSL → GE ve biçim doğrulama |
| `tmp/dsl-input` | GE → DSL toplu çıktısı; DSL seçicisine eklenmez |
| `tmp/output` | Dönüşümden kaydedilen sahne ve resimler |
| `tmp/html-input` | Geçici HTML/ZIP; API temizler |

Satır başına bir URL girin; boşlar ve tekrarlar atlanır. Boş liste girdi seçmez; eksik liste veya geçersiz URL hata verir.
Tarayıcı okumaları CORS ister; desteklenen tek seferlik yerel içe aktarım dosya seçici kullanabilir.
SVG karşılaştırması `tmp/svg_input` ve `tmp/svg_dynamic_tests/` yerel örneklerini kullanır; Git `tmp/` çıktısını yok sayar.

Yukarıdaki kurulum Node HTML için Chromium hazırlar; kare regresyon CLI'si yerel Chrome, Chromium veya Edge kullanır;
otomatik keşif başarısızsa `CHROME_EXECUTABLE` ayarlayın. Tezgâh ve yerel dosya API'lerini yalnız geliştirme makinesinde kullanın.

## Kendi dönüşümünüzü ayıklama

- `packages/*/src` değişince sunucu çalışma alanı kaynaklarını kullanır; önceden derleme gerekmez.
- Sorunu sayfada üretin, en küçük girdiyi ilgili pakete test verisi olarak kaydedin.
- Tek paket testi: `pnpm --filter @galacean/lottie2ir test`.
- Sayfa, toplu API ve dizin ayrıntıları depodaki şu belgede:
  [web-packages README](https://github.com/galacean/design-bridge/blob/main/web-packages/README-zh_CN.md).

Fark varsa önce [ortamlar ve sınırları](../runtime-and-limits/), sonra [API sözleşmesini](../../api/) inceleyin.
