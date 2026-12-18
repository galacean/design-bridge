# DSL düzenleme kılavuzu

DSL, insanlar ve modeller için düzenlenebilir JSON'dur. Zaman **saniye**, renkler dize, animasyon parçalı eğrilerdir; Animation IR'den kolay okunur ve yazılır.
`@galacean/dsl-ir` doğrulama ve çift yönlü IR dönüşümü sunar. Alanlar için [Composition](../../api/dsl-ir/current/Composition/) gibi türlere,
yetkili tanımlar için [schema.ts](https://github.com/galacean/design-bridge/blob/main/packages/dsl-ir/src/dsl/schema.ts) dosyasına bakın.

## Belge yapısı

DSL belgesi `meta` ve `layers` içerir:

```ts
import { validateDSL, convertDSLToIR, type Composition } from '@galacean/dsl-ir';

const dsl: Composition = {
  meta: {
    name: 'demo',
    duration: 2, // Saniye
    fps: 30,
    width: 750,
    height: 400,
    loop: true,
    background_color: '#101020',
  },
  layers: [{
    id: 'title',
    name: 'title',
    type: 'text',
    width: 400,
    height: 60,
    description: { self: 'Title text', composite: 'Title text' },
    position: {
      a: true,
      animation: [{
        t: [0, 1], // Parçanın başlangıç ve bitiş zamanı (saniye)
        start: [375, 120, 0],
        end: [375, 200, 0],
        easing: [0.33, 0, 0.67, 1], // Kübik Bézier
      }],
    },
    opacity: { a: false, value: 1 },
    text: { content: 'Hello', size: 48, color: '#ffffff', align: 'center' },
  }],
};
```

- Türler: `null` (dönüşüm), `layer` (resim; `asset` gerekir), `text` (`text` gerekir), `particle` (`particle` gerekir).
- `{ a: false, value }` statik değer, `{ a: true, animation: [...] }` parçalı animasyondur. Komşu parçaların bitiş ve başlangıç değerleri farklı olabilir;
  bu, anlık sıfırlamayı ifade eder.
- `position.z` **başlangıç değeri** kardeşlerin örtüşme sırasını belirler; büyük değer üsttedir. Dizi sırası belirleyici değildir.
- `time_range`, `rotation`, `scale`, `anchor`, `opacity` atlanabilir. Korumalı geri yazım kaynak değerleri, yeni dönüşüm varsayılanları kullanır.
- Metnin yerel başlangıcı yatay hizalama noktası ile ilk satır taban çizgisinin kesişimidir; boyutlar ek kaydırma yapmaz. Dönüşüm IR metin sınırı kaymasıyla yapılır, üst dönüşümler korunur;
  metin bağlantı noktası yalnızca bir kez uygulanır.

## Önce doğrula, sonra dönüştür

`validateDSL` her girdiyi kabul eder, asla hata fırlatmaz; `result` (`'pass'` veya `'fail'`), `errors` ve `warnings` döndürür:

```ts
const report = validateDSL(dsl);

if (report.result === 'fail') {
  for (const issue of report.errors) {
    console.error(issue.code, issue.path, issue.message);
  }
}
```

Her sorun kararlı `code`, JSON `path` ve isteğe bağlı `layerId` içerir. Elle düzenleme ve model çıktısında önce bu adımı çalıştırın;
modelin kendini düzeltmesi için `errors` listesini olduğu gibi geri verin.

## Sıfırdan oluşturma

Yeni DSL için koruma verisi gerekmez:

```ts
const { scene, diagnostics } = convertDSLToIR(dsl);
```

Dönüşen `scene`, Animation IR sözleşmesini karşılar; `convertIRToGE` ile devam edin.

Metinden veya görselden bir DSL taslağı üretmek için [KiwiBeat örneğine](../kiwi-beat/) bakın.

## Mevcut sahneyi düzenleme

IR'den DSL üretip `preservedData` ile DSL'yi birlikte saklayın:

```ts
import { convertIRToDSL } from '@galacean/dsl-ir';

const { dsl, preservedData } = convertIRToDSL(scene);
const edited = structuredClone(dsl);

edited.layers[0].opacity = { a: false, value: 0.5 };

const result = convertDSLToIR(edited, {
  preservedData,
  onChange: change => console.info(change.kind, change.op, change.field),
  onWarning: warning => console.warn(warning.code, warning.message),
});
```

- `onChange` uygulanan değişiklikleri, `onWarning` güvenle atlananları (yeni katman, tür değişimi) bildirir. Uyarılar dönüşümü durdurmaz.
- `preservedData`, `JSON.stringify` ile saklanabilir; iç yapısını değiştirmeyin veya ona dayanmayın.
- Korumalı geri yazım mevcut katman alanı düzenleme, silme ve aynı üstte yeniden sıralamayı destekler.
- Ön kompozisyonlar DSL'de açılır; ortak örnekler aynı kaynak katmanı düzenler. Aynı alanın çakışan düzenlemesinde kaynak korunur ve uyarı verilir.
- Geçersiz DSL, eşleşmeyen koruma verisi veya kaynak derinliğini koruyamayan konum düzenlemesi hata fırlatır. Hatada son geçerli sahneyi koruyun, yalnızca başarıda değiştirin.

## GE ile birleştirme

GE düzenlerken GE ve DSL koruma verileri **bağımsızdır**. DSL'den yeni IR geldikten sonra GE verisini uzlaştırıp dışa aktarın:

```ts
import { convertGEToIR, convertIRToGE, updateGEToIRPreservedData } from '@galacean/ge-ir';

const imported = convertGEToIR(geScene, { frameRate: 30 });
const editable = convertIRToDSL(imported.scene);
const edited = structuredClone(editable.dsl);

edited.meta.duration = 4;

const updated = convertDSLToIR(edited, { preservedData: editable.preservedData });
const gePreserved = updateGEToIRPreservedData(imported.scene, updated.scene, imported.preservedData);
const output = convertIRToGE(updated.scene, { preservedData: gePreserved });
```

`updateGEToIRPreservedData` atlanırsa GE koruma verisi, düzenlenmiş IR ile tutarsız olur.

## Parçacık katmanları

Parçacıklar normal `type: 'particle'` katmanlarıdır; `options` (`maxCount`, `startLifetime`) ve `emission` düzenlenebilir
(`rateOverTime`, `bursts`).

- Sayılar GE `NumberExpression` alt kümesidir: sabit veya rastgele aralık. IR eğrileri tanıyla yansıtılır; değişmeyen alanları koruma verisi korur.
- `startLifetime`, ani salım (burst) zamanları ve aralıkları saniye; `rateOverTime` saniyedeki parçacık sayısıdır. Ön kompozisyonlar dahil, bağdaştırıcı parçacığın IR kompozisyonunun kare hızını kullanır.
- `burst.cycles` atlanırsa veya `0` olursa salımlar sürekli tekrarlanır; tek salım için `cycles: 1` verin. Tekrarda `interval` (saniye) sıfırdan büyük olmalıdır.
- `shape` kaynak bağdaştırıcının sağladığı salt okunur yayıcı geometrisidir; modelin anlaması içindir, elle geri yazmayın.
- İşleyici, doku ve GE'ye özgü alanlar GE koruma verisinde tutulur; parçacık ihracı özgün sahnenin veya aşağıdaki yerleştirme kaynaklarının güvenilir GE koruma verisini ister.

## Parçacık kaynaklarını birleştirme

`particleSources` ile mevcut parçacık sistemlerini ve normal katmanları tek hedef DSL'ye yerleştirin.
Örnekte `fullDSL` doğrulanmış hedeftir; kökte `target-particle` kimlikli parçacık yaprakları içerir;
`particleGE` güvenilir GE 3.6 kaynağıdır; parçacık kompozisyonu bağımsız olmalıdır:

```ts
import { convertDSLToIR, convertIRToDSL } from '@galacean/dsl-ir';
import { convertGEToIR, convertIRToGE } from '@galacean/ge-ir';

const particle = convertGEToIR(particleGE, { frameRate: 30 });
const source = convertIRToDSL(particle.scene);
const sourceLayer = source.dsl.layers.find(layer => layer.type === 'particle' && layer.parent == null);

if (sourceLayer === undefined) {
  throw new Error('The source needs a root particle layer');
}
const converted = convertDSLToIR(fullDSL, {
  particleSources: [{
    preservedData: source.preservedData,
    layers: { 'target-particle': sourceLayer.id },
  }],
});
const exported = convertIRToGE(converted.scene, {
  sources: converted.sourceInstances?.map(({ idMap }) => ({ ...particle, idMap })),
});
```

- `layers` hedef DSL kimliklerini kaynak kimliklerine eşler. Her girdi tek sistemi veya tüm kaynak grubunu bağımsız IR ön kompozisyonuna koyar;
  bağlı sistemler birlikte kalmalı; tekrar yerleştirmek için ayrı girdiler kullanın.
- Hedef, kök parçacık yaprağı olmalı; konum statik, dönüş yalnız Z'de, XY ölçek eşit ve `scale.z = 1` olmalıdır.
  Aynı girdinin sistemleri eşit hedef boyut ve yerleştirme dönüşümüne sahip olmalıdır.
- Hedef boyut ve konum, kaynak alanını oranlı ve kırpmadan sığdırır; `position.z` normal katmanlarla örtüşmeyi belirler.
  İsteğe bağlı `authoringBounds` kaynak bölgesini seçer; varsayılan, tüm kaynak tuvalidir.
- Dönüş ve ölçek sarmalayıcıya uygulanır, kaynak yayıcıya değil; yeni düzen için kaynak katmanı klonlarken bu iki alanı sıfırlayın.
  Ad, opaklık, zaman ve düzenlenebilir parçacık parametreleri kaynak IR'yi günceller.
- `time_range` atlanırsa parçacık ve ataları ana süreye uzatılır; açık zamanlar korunur. `meta.duration` ana oynatma aralığını belirler.
- Birden çok kaynakta dönen `sourceIndex` / `idMap` değerlerini aynı dizindeki özgün GE içe aktarımıyla eşleyin.
  GE ihracı `sources` üzerinden kaynak yükünü geri yükler ve uzlaştırır; DSL paketi GE koruma verisini okumaz.

GE kaynak yerleştirmesi dünya uzayı hareketini uyarlar ve varsayılan olarak sprite boyut telafisini açar. `GE_PARTICLE_SIZE_COMPENSATION`,
`GE_PARTICLE_TEXTURE_FILL_MISSING`, `GE_PARTICLE_DEPTH_CLIPPED` gibi tanıları kontrol edin.
Her kaynakta `sizeCompensation`, `false` veya sabit pozitif katsayı olabilir; `particleTextureFills` özgün ParticleSystem bileşen kimliğiyle
önceden hesaplanan ortalama opaklık değerlerini sağlar. Ayrıntılar:
[GE parçacık kılavuzu](https://github.com/galacean/design-bridge/blob/main/packages/ge-ir/README-zh_CN.md#粒子空间适配).

## Yaygın hatalar

| Belirti | Neden | Çözüm |
| --- | --- | --- |
| Sıra değişmedi | DSL diziyle değil `position.z` ile sıralar | İlk `position.z` değerini değiştirin |
| Yeni katman görünmedi | Korumalı geri yazım katman eklemez | `onWarning` okuyun, IR'de ekleyin |
| Koruma verisi eşleşmiyor | Başka sahnenin `preservedData` verisi | Eşleşen DSL ile saklayın |
| Font boyutu geçersiz | `size` ve `line_height` sıfırdan büyük olmalı | Değerleri düzeltin |

[Koruyarak düzenleme](../fidelity-editing/) ile devam edin veya [en iyi uygulamalara](../best-practices/) dönün.
