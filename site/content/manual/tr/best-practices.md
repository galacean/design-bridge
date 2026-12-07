# En iyi uygulamalar

Senaryoya göre öneriler. Kod statiktir ve sayfada çalışmaz; canlı sonuçlar için [yerel çalışma tezgâhına](../playground/) bakın.

## Senaryo 1: Lottie varlıklarını GE ile yayınlama

1. Dönüşümden hemen sonra `validateIRScene` ile doğrulayın, sonra GE üretin.
2. `diagnostics` listesini gezin; `dropped` ve `unsupported` girdilerini derleme günlüğüne, `approximated` girdilerini tasarım incelemesine gönderin.
3. Göreli kaynakları mutlak `resourceBaseUrl` üzerinden çözün; `extractLottieFromZip` desteklenen paket içi kaynakları Data URL'ye dönüştürür;
   ZIP'te bulunmayan dış kaynaklara çalışma anında hâlâ erişilmelidir.
4. Tezgâhın kare karşılaştırmasında temsilî kareleri doğrulayın, sonra toplu regresyon çalıştırın.

```ts
import { validateIRScene } from '@galacean/animation-ir/validator';
import { convertLottieToIR } from '@galacean/lottie-ir';

const { scene, diagnostics } = convertLottieToIR(lottieJSON, { resourceBaseUrl });
const report = validateIRScene(scene);

if (!report.valid) {
  throw new Error('Invalid IR scene');
}
const blocking = diagnostics.filter(item => item.action === 'unsupported');

if (blocking.length > 0) {
  console.warn('Unsupported Lottie features', blocking);
}
```

## Senaryo 2: mevcut GE'yi kontrollü düzenleme (AI dahil)

Yol `GE → IR → DSL → düzenleme → IR → GE` şeklindedir. İki eşleşmiş veriyi saklamak ve DSL değişikliklerini en azda tutmak esastır.

```ts
import { convertGEToIR, convertIRToGE, updateGEToIRPreservedData } from '@galacean/ge-ir';
import { convertDSLToIR, convertIRToDSL, validateDSL } from '@galacean/dsl-ir';

const imported = convertGEToIR(geScene, { frameRate: 30 });
const editable = convertIRToDSL(imported.scene);

const nextDSL = await editDSL(editable.dsl); // Elle veya modelle düzenleme

if (validateDSL(nextDSL).result === 'fail') {
  throw new Error('Invalid DSL');
}
const restored = convertDSLToIR(nextDSL, { preservedData: editable.preservedData });
const gePreserved = updateGEToIRPreservedData(imported.scene, restored.scene, imported.preservedData);
const output = convertIRToGE(restored.scene, { preservedData: gePreserved });
```

- `imported.preservedData` (GE koruma verisi) ve `editable.preservedData` (DSL koruma verisi), onları üreten sahneyle birlikte saklanmalıdır;
  sahneler arasında yeniden kullanmayın.
- DSL geri yazımı yeni IR ürettiğinde, GE dışa aktarımından önce `updateGEToIRPreservedData` ile GE koruma verisini uzlaştırın.
- Model çıktısında önce `validateDSL` çalıştırın; yalnızca geçerse dönüştürün. Hataları modele düzeltmesi için iletin, sessiz geri dönüş yapmayın.
- Yalnızca gerekli alanları değiştirin; dokunulmayan katmanları koruma verisinden geri yüklemek özgün GE anlamını en iyi korur.
- `convertDSLToIR` içindeki `onChange` / `onWarning` geri çağrıları, düzenlemenin gerçekte neleri uyguladığını denetler.
- GE ve DSL paketleri birbirine bağımlı değildir; uygulama bunları birleştirir. Koruma verilerini ayrı alanlarda saklayıp yalnızca ait oldukları bağdaştırıcıya verin.

## Senaryo 3: SVG vektör animasyonu ve katman çıktısı

- Oynatma: `convertSVGToGE` GE üretir; `warnings` kontrolünden sonra oynatıcıya verin.
- Düzenleme: `convertSVGToIR`, ardından DSL düzenleme yolu.
- Katman teslimi: `convertSVGToLayers`; görüntüleri `loadImage` ile okuyarak kimlik doğrulama ve önbelleği merkezileştirin.
- Tarayıcı statik çıktısı desteklenen grafikleri PNG'ye pişirebilir; dizi sırasını koruyun, uyarıları okuyun ve `rasterScale` ile çözünürlüğü seçin.
  Bu tarayıcı rasterleştirme yolu Node'da yoktur.
- Dinamik SVG süresi SMIL etkin aralığından gelir; statik SVG için `durationSeconds` değerini açıkça verin.
- GE sahnesinin yazı tipleri çalışma ortamında bulunmalı; `fonts` seçeneğiyle ekleyin.

## Senaryo 4: web sayfasını Figma'ya aktarma

- `viewport` değerini sabitleyin, gereksiz betikleri kapatın, kaynakları ZIP veya sanal projede tutun; Node ayrıca `networkPolicy: 'offline'` destekler;
  tarayıcı API'sinde eşdeğer çevrimdışı anahtarı yoktur.
- Tarayıcı çıktısında yazı tipi baytlarını sağlayın veya Local Font Access izni alın; tarayıcı `.fig` üretimi görünür glif eksikliğini varsayılan olarak reddeder.
  Ölçülen konumları korumak için anlık görüntü düzenini, yeniden akış gerektiğinde Auto Layout kullanın.
- Dosya üretildikten sonra `result.validation` kontrol edin, ardından `result.bytes` yazın.
- Etkileşimler ve CSS animasyonları geri yüklenmez; çıktıyı tasarım anlık görüntüsü olarak kullanın.
- Node.js'te kök girişi, tarayıcıda `@galacean/html2figma/browser` kullanın; tarayıcıya Playwright yolunu taşımayın.

## Senaryo 5: Figma tasarımından GE'ye

```ts
const { message, images } = decodeFigFile(figBytes);
const result = convertFigmaToEffects(message, {}, images);

if (result.issues.length > 0) {
  console.warn(result.issues);
}
```

Paket geliştirme aşamasındadır. Her yükseltmede aynı temsilî `.fig` dosyalarıyla regresyon yapın; düzen, metin ve efekt yaklaşımlarını izleyin.
Tam web-çalışma zamanı yolu için uygulamada `html2figma` ile `figma2ge` paketlerini açıkça birleştirin; tek adımda kayıpsızlık beklemeyin.

## Senaryo 6: prosedürel arka plan olarak gölgelendirici

- Tek geçişli parça gölgelendiricisi ve WebGL 1.0 sözdizimi kullanın; önce hedef GE Runtime'da derlendiğini doğrulayın.
- `uniformOverrides` ayarları sunar, `channelTextures` resim dokularını bağlar; `result.uniforms` parametre paneli oluşturabilir.
- `duration`, `previewSize` ve `endBehavior` değerlerini açıkça ayarlayın; 5 saniye ve 512×512 varsayılanlarına dayanmayın.

```ts
const result = convertShaderToGE(fragmentSource, {
  duration: 8,
  previewSize: [1080, 1080],
  uniformOverrides: { uSpeed: 1.5 },
});
```

## Genel mühendislik alışkanlıkları

| Alışkanlık | Neden |
| --- | --- |
| Tanı, uyarı veya issues okuyun | Başarı, anlamsal kayıpsızlık değildir |
| Düzenleme temelini ayrı saklayın | GE/IR/DSL girdiyi korur; Node HTML çıktısı sahne düğümlerinin yazı tipi kaynaklarını günceller |
| Koruma verisini çıktısıyla saklayın | Koruma verisi bir sahneyle eşleşir |
| Küçük, kararlı örneklerle regresyon yapın | Toplu kontroller yükseltme farklarını gösterir |
| Yalnızca açık paket girişlerini kullanın | İç yollar kararlı sözleşme değildir |
| Hedef oynatıcıda pikselleri doğrulayın | Doğrulama aynı çizim demek değildir |

Ayrıntılar: [DSL düzenleme](../dsl-editing/), [Gölgelendiriciden GE'ye](../shader-to-ge/), [Tasarım dosyaları ve web sayfaları](../design-to-ge/).

Sırada: [Sorun giderme](../troubleshooting/), sonra [yerel çalışma tezgâhı](../playground/).
