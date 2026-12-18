## Design Bridge neyi çözer

Animasyon ve tasarım varlıkları Lottie, SVG, Figma, HTML, Gölgelendirici ve Galacean Effects (GE) biçimlerine dağılır;
her birinin veri modeli farklıdır; çoğu dönüşümü çiftler halinde elle yazmak gerekir. Design Bridge,
kaynaktan bağımsız **Animation IR** ara biçimi ve insan/AI düzenlemesine uygun **DSL** sunar:

![Lottie ve SVG, Animation IR’ye aktarılır; IR, GE ve DSL ile çift yönlü dönüştürülür. SVG statik katmanları, GLSL ve HTML/Figma kendi doğrudan yollarını kullanır.](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/9lk-SZWe1hcAAAAAQIAAAAgADuimAQFr/original)

Her paket tek adımı üstlenir; uygulama gerektiğinde birleştirir. Yeni animasyon bağdaştırıcıları IR'yi, gölgelendirici ve tasarım dosyaları doğrudan yollarını kullanır.

## Kullanım senaryoları

| Amaç | Önerilen yol | Okuma |
| --- | --- | --- |
| Lottie'yi Galacean Effects'te oynatma | `lottie-ir` → `ge-ir` | [Lottie ve SVG](./import-animation/) |
| SVG'den sahne veya statik katmanlar | `svg2ir` | [Lottie ve SVG](./import-animation/) |
| Kodla animasyon üretme/düzenleme | `animation-ir` | [Animation IR yazımı](./author-animation-ir/) |
| Metinden veya görselden animasyon oluşturma | KiwiBeat → DSL → IR | [KiwiBeat ile animasyon oluşturma](./kiwi-beat/) |
| Kullanıcı/AI ile mevcut GE'yi DSL'den düzenleme | `ge-ir` + `dsl-ir` | [DSL düzenleme](./dsl-editing/), [Koruma](./fidelity-editing/) |
| GLSL efektinden GE materyali | `shader2ge` | [Gölgelendiriciden GE'ye](./shader-to-ge/) |
| Web'den düzenlenebilir tasarım | `html2figma` | [Tasarım dosyaları ve web](./design-to-ge/) |
| Figma tasarımını animasyon ortamına alma | `figma2ge` | [Tasarım dosyaları ve web](./design-to-ge/) |
| Sonuç beklentiden farklı | — | [Sorun giderme](./troubleshooting/) |

## Beş dakikada başlangıç

Kurulumdan sonra iki çağrı Lottie'yi GE'ye dönüştürür:

```ts
import { convertLottieToIR } from '@galacean/lottie-ir';
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertLottieToIR(lottieJSON);
const effects = convertIRToGE(result.scene);

console.info(result.diagnostics, effects.scene);
```

`convertLottieToIR` senkrondur; her iki sonuç `diagnostics` ile korunan,
normalize edilen, atılan veya desteklenmeyen anlamları bildirir. **Kaydetmeden veya oynatmadan önce tanıları okuyun**; tüm dönüştürücüler için temel alışkanlıktır.
Kurulum ve paket seçimi için [Başlarken](./getting-started/).

## Başlamadan önce ilkeler

- **Dönüşüm kayıpsızlık garantisi vermez**: oklar sunulan yönleri gösterir, her varlığın tam geri döneceğini değil. Girdi, tanılar ve hedef ortam sonucu belirler.
- **IR merkezdir, zorunlu durak değildir**: HTML → Figma, Figma → GE ve Gölgelendirici → GE, Animation IR'den geçmez. En kısa uygun yolu seçin.
- **Korumalı yolda düzenleyin**: DSL'yi DSL koruma verisi ile, GE koruma verisini ayrıca saklayın; IR düzenlendikten sonra GE ihracından önce GE koruma verisini uzlaştırın.
- **Tarayıcı ve Node.js farklıdır**: çekirdek dönüştürücüler tarayıcıda çalışır; `html2figma` kökü gibi girişler Node.js ve Playwright ister. Bkz. [ortamlar ve sınırlar](./runtime-and-limits/).

## Öğrenme yolu seçin

1. **Hızlı entegrasyon**: [Başlarken](./getting-started/) → [Lottie ve SVG](./import-animation/) → [En iyi uygulamalar](./best-practices/). Mevcut varlığı hızla GE'ye dönüştürün.
2. **Modeli anlama**: [Dönüşüm yolları](./conversion/) → [Animation IR modeli](./animation-ir/) → [Animation IR yazımı](./author-animation-ir/). Genişletme ve programatik üretim için.
3. **Düzenleme ve geri yazım**: [DSL düzenleme](./dsl-editing/) → [Koruma](./fidelity-editing/) → [En iyi uygulamalar](./best-practices/). Editör veya AI yeniden yazımı için.
4. **Tasarım ve Gölgelendirici**: [Tasarım dosyaları ve web](./design-to-ge/), [Gölgelendiriciden GE'ye](./shader-to-ge/).

Yan gezinme tüm sayfaları öğrenme sırasıyla listeler; tam işlev imzaları için [API başvurusu](../api/).

## Yerelde canlı deneyin

Kılavuz kodu statiktir. Gerçek varlık yüklemek, sonucu incelemek ve hata ayıklamak için depoyu klonlayın,
`pnpm install && pnpm dev` çalıştırarak `web-packages` tezgâhını başlatın (varsayılan `http://localhost:8080`).
Sayfalar, girdi listeleri ve ipuçları: [Yerel çalışma tezgâhı](./playground/).
