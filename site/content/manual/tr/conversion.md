# Dönüşüm yolları

Design Bridge, animasyon modelleri, tasarım dosyaları ve gölgelendirici için sekiz bağımsız paket sunar. Girdi ve hedefe göre yol seçin;
her varlığı önce Animation IR'ye dönüştürmek gerekmez.

## Yetenek haritası

| Paket | Yön | Amaç |
| --- | --- | --- |
| `@galacean/animation-ir` | Kaynaktan bağımsız 2B animasyon modeli | Türler, anahtar kareler ve doğrulama; IR'nin tek kaynağı |
| `@galacean/lottie-ir` | JSON / ZIP → IR → JSON | Desteklenen katman ve animasyonları içe ve dışa aktarma |
| `@galacean/svg2ir` | SVG → IR / GE / statik katmanlar | Vektör, sahne ve metin/resim katmanları |
| `@galacean/ge-ir` | GE ↔ IR | Galacean Effects JSONScene ayrıştırma ve üretme |
| `@galacean/dsl-ir` | DSL ↔ IR | Düzenlenebilir ifade, doğrulama, koruyarak birleştirme |
| `@galacean/html2figma` | HTML / CSS → Figma | Figma Scene, pano ve `.fig` dosyaları |
| `@galacean/figma2ge` | Figma `.fig` → GE | Tasarım çözme ve GE sahnesi; geliştirme aşamasında |
| `@galacean/shader2ge` | GLSL parça gölgelendiricisi → GE | Tam ekran materyal, doku ve zaman çizelgesi |

Oklar mevcut yönleri gösterir, kayıpsızlığı garanti etmez. Sonuç tanılar, koruma verisi ve hedef ortama bağlıdır.

## Girdiden IR'ye

Lottie için [convertLottieToIR](../../api/lottie-ir/current/convertLottieToIR/), SVG için [convertSVGToIR](../../api/svg2ir/current/convertSVGToIR/), GE için [convertGEToIR](../../api/ge-ir/current/convertGEToIR/) kullanın. Tanılar normalize edilen, atılan veya desteklenmeyen anlamları bildirir.

## GE, IR ve DSL ile çift yönlü düzenleme

`GE ↔ IR ↔ DSL` yolunun her adımı bağımsız API'ye sahiptir:

- GE → IR: [convertGEToIR](../../api/ge-ir/current/convertGEToIR/).
- IR → GE: [convertIRToGE](../../api/ge-ir/current/convertIRToGE/).
- IR → DSL: [convertIRToDSL](../../api/dsl-ir/current/convertIRToDSL/).
- DSL → IR: [convertDSLToIR](../../api/dsl-ir/current/convertDSLToIR/).

GE ve DSL dönüştürücüleri bağımsızdır; uygulama IR üzerinden açıkça birleştirir. Düzenlerken DSL ile `IRToDSLPreservedData`
eşleşmiş saklanır; GE'ye özgü anlamlar `GEToIRPreservedData` tarafından yönetilir. Çift yönlülük, her düzenlemenin tam geri dönebileceği anlamına gelmez.

Mevcut parçacık sistemini yeni kompozisyona yerleştirirken `convertDSLToIR`, `particleSources` alır ve `sourceInstances` döndürür;
özgün GE içe aktarımını ve kimlik eşlemesini `sources` üzerinden `convertIRToGE` işlevine verin.
Yerleştirme koşulları ve tam örnek: [DSL düzenleme](../dsl-editing/).

```ts
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertIRToGE(scene);
console.info(result.scene, result.diagnostics);
```

GE çıktısı, uyumlu Galacean Effects oynatıcısına verilebilen JSONScene'dir. Tam düzenleme için [korumalı düzenleme](../fidelity-editing/).

[KiwiBeat hediye kutusu örneği](../kiwi-beat/) aynı DSL’nin Lottie ve GE biçimlerine nasıl aktarıldığını gösterir.

## HTML / CSS'ten Figma'ya

Web sayfasından tasarım verisi çıkarmak için `@galacean/html2figma` kullanın; Animation IR gerekmez.
İşlenmiş düzen, metin, görüntü ve desteklenen stilleri çıkarır; Figma Scene, pano içeriği veya `.fig` üretir.

```ts
import { createFigmaFile, extractScene } from '@galacean/html2figma';

const sceneData = await extractScene('/absolute/path/to/page.html', false, {
  viewport: { width: 390, height: 844 },
  scriptPolicy: 'disabled',
  networkPolicy: 'offline',
});
const result = await createFigmaFile(
  [{ name: 'Imported page', sceneData }],
  { documentName: 'Imported page' },
);
```

Önce `result.validation` kontrol edin, ardından `result.bytes` kullanın. Kök giriş Node.js içindir ve Playwright Chromium kullanır;
tarayıcı `@galacean/html2figma/browser` ile çıkarır, `/browser/file` veya `/browser/clipboard` ile çıktı üretir.
HTML dizeleri, Document ve kaynaklı sanal proje/ZIP farklı girişler kullanır; ayrıntılar:
[html2figma API](../../api/?package=html2figma).

`.fig` çıktısı varsayılan olarak anlık görüntü düzenindedir. Tarayıcı gerçek glif yollarını kodlar ve varsayılan olarak görünür metnin tüm gliflerini ister;
yazı tipi baytlarını veya Local Font Access iznini sağlayın. Varsayılanlar, fontlar ve pano için [Tasarım dosyaları ve web sayfaları](../design-to-ge/).

Bu bir sayfa anlık görüntüsüdür; JavaScript etkileşimleri, CSS zaman çizelgeleri ve uygulama mantığı Figma davranışına dönüştürülmez.
Metin düzenlenebilir; sonuç fontlara, kaynaklara ve CSS desteğine bağlıdır. Girdi betikleri, ağ ve dosya izinlerini çağıran yönetir;
betikleri kapatmak veya çevrimdışı ağ, yerel dosyaları tamamen yalıtmaz.

## Figma tasarım dosyasından GE'ye

`.fig` dosyasını animasyon ortamına almak için bağımsız `@galacean/figma2ge` kullanın:

```ts
import { convertFigmaToEffects, decodeFigFile } from '@galacean/figma2ge';

const { message, images } = decodeFigFile(figBytes);
const result = convertFigmaToEffects(message, {}, images);
```

`figBytes`, çağıranın sağladığı `.fig` dosya baytlarıdır. `result.issues` kontrolünden sonra `result.scene` uyumlu oynatıcıya verilir.
Paket geliştirme aşamasında; bazı düzen, efekt, metin ve bileşenler yaklaşık çevrilir veya atılır. Figma URL / API indirmesi yoktur.
Paketin kendi Figma IR'sini kullanır, Animation IR'yi değil.

`HTML / CSS → Figma → GE`, uygulamanın iki paketi açıkça birleştirmesini gerektirir; web'den çalışma zamanına tek adımda kayıpsız dönüşüm değildir.
Bkz. [figma2ge README](https://github.com/galacean/design-bridge/blob/main/packages/figma2ge/README-zh_CN.md).

## GLSL Gölgelendiriciden GE'ye

Prosedürel efektler için `@galacean/shader2ge` ile doğrudan GE JSONScene üretin; önce IR gerekmez.
GE biçimi `main()` ve `mainImage` parça gölgelendiricisi kabul eder; tam ekran Quad, Gölgelendirici, materyal ve zaman çizelgesi üretir.

```ts
import { convertShaderToGE } from '@galacean/shader2ge';

const result = convertShaderToGE(`
  precision highp float;
  varying vec2 vUV;
  varying float vTime;

  void main() {
    vec3 color = 0.5 + 0.5 * cos(vTime + vUV.xyx + vec3(0.0, 2.0, 4.0));
    gl_FragColor = vec4(color, 1.0);
  }
`, { duration: 5, previewSize: [1280, 720] });
```

`result.scene` kullanmadan önce `result.diagnostics` kontrol edin. Dönüşüm oynatıcı istemez; oynatma uyumlu GE Runtime
ve WebGL 1.0 gerektirir. Desteklenen resim dokuları ve bazı uniform değişkenleri ayarlanabilir; diğerleri uyarı veya geri dönüş üretir.

Bu, sabit tam ekran geometride tek geçişli parça gölgelendiricisi içindir; GLSL ES 3.0, özel köşe gölgelendiricisi,
geri besleme tamponu ve çoklu geçiş yoktur; GPU derlemesinin ve çalışma anı doğrulamasının yerini almaz.
Bkz. [shader2ge API](../../api/?package=shader2ge).

## Birleştirme ve doğrulama

Önce girdi ve hedefi seçip gereken paketleri kurun. Tanıları ve eşleşmiş koruma verilerini koruyun; hedefin font, kaynak ve
çalışma ortamını kontrol edin. Geçerli yapı aynı piksel demek değildir. Bkz. [Çalışma ortamları ve sınırlar](../runtime-and-limits/).
