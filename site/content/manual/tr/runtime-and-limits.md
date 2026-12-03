# Çalışma ortamları ve sınırlar

Dönüştürücü kurarken belgelenmiş açık girişe uygun ortamı seçin.

## Tarayıcı ve Node.js

Depo geliştirmesi ve belgelenmiş Node.js kullanımı Node.js 24+, depo pnpm 10+ gerektirir.
Tarayıcı uygulamaları uyumlu açık girişleri seçmelidir:

| Paket | Giriş ve ortam |
| --- | --- |
| `animation-ir` | ESM kökü türler; `/validator`, `/adapter` doğrulama ve ortak bağdaştırıcı araçları |
| `ge-ir`, `dsl-ir`, `lottie-ir`, `shader2ge`, `figma2ge` | Açık kök giriş, ESM ve CommonJS |
| `svg2ir` | Koşullu kök Node `svgdom` başlatmasını veya tarayıcı girişini seçer; `/node` alt yolu yok |
| `html2figma` | Kök ve `/node` Playwright Chromium; `/browser` ile `/zip`, `/file`, `/clipboard` tarayıcı API'leri |

Node HTML çıkarma için Playwright Chromium kurun; tarayıcı DOM ve iframe kullanır, Playwright gerekmez.
SVG pişirme tarayıcı SVG, Canvas ve resim desteği ister. Node statik çıktı yerel resim/metinleri korur ve pişiremediği grafikleri uyarır.

## Kaynaklar ve oynatıcılar

IR, GE, DSL, Lottie ve SVG IR/GE dönüşümü kaynak başvurularını çözer veya korur; kaynakları indirmez.
SVG statik katmanları resim okur ve gömer; HTML çıkarma/ihracı font ve başka kaynaklar okuyabilir. Tarayıcı okumaları gerektiğinde CORS ister;
yolları ayrı yapılandırın; tüm dönüşümlerin çevrimdışı olduğunu varsaymayın.

GE oynatıcısı WebGL ve sahne eklentileri ister; `figma2ge` şu anda eşleşen `@galacean/effects@2.11.0-alpha.1` peer ister.
Gölgelendirici oynatma WebGL 1.0 içindir; dönüştürmede GPU derlemesi yapılmaz. Sahne değişiminde veya sayfadan ayrılınca oynatıcıyı yok edin; font, kaynak erişimi ve işleyici sürümü pikselleri etkiler.

## Destek kapsamı

Doğrulama veri sözleşmesini kontrol eder; aynı pikseli veya kaynak güvenliğini kanıtlamaz. Dönüşüm tanılarını da okuyun:

- Lottie efekt, ifade, 3B ve desteklenmeyen maske yığınları atılır veya yaklaşık çevrilir; gömülü glifler şekil olup metin düzenlenebilirliğini kaybedebilir.
- GE Runtime grafikleri, parçacık çizim verisi ve GE'ye özgü alanlar eşleşmiş koruma verisi ve çalışma eklentilerine bağlıdır.
- SVG IR/GE ile statik katman desteği farklıdır; pişmiş grafikler vektör düzenlenebilirliğini ve animasyonu korumaz.
- HTML, çizim anlık görüntüsüdür; `.fig` varsayılanı anlık görüntü düzeni, çıkarımsal Auto Layout isteğe bağlıdır.
- Figma içe aktarımı geliştirme aşamasındadır; `.fig` çıktısını gerçek Figma'da, GE'yi hedef oynatıcıda kontrol edin.

Güvenilmeyen girdinin bayt, açılmış arşiv boyutu, ölçü ve süre sınırlarını koyun. HTML betik yalıtımı ağ veya yerel dosya yalıtılmış alanı değildir;
bkz. [tasarım dosyaları ve web sayfaları](../design-to-ge/).

## Belge sürümü

API'de seçilen paket/sürümü kurulu sürümle eşleştirin. `current` paketin seçili anlık görüntüsüdür; paket sürümleri bağımsız yayınlanır.
Eksik yorum çevirileri kaynak dile dönebilir; yorumsuz simgeler imzalarını gösterebilir. Giriş ve sınırlar ilgili README'de tanımlıdır.

Sorun için [sorun giderme](../troubleshooting/), başlangıç için [başlarken](../getting-started/) veya [API](../../api/).
