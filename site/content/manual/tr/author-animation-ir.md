# Animation IR yazımı

Çoğu IR sahnesini dönüştürücüler üretir; elle oluşturmak modeli anlamayı kolaylaştırır ve test verileri ile özel kaynak bağdaştırıcıları için yararlıdır.
Bu bölüm en küçük sahneyle başlayıp katman, anahtar kare ve varlık ekler. Alan tanımları için [animation-ir README](https://github.com/galacean/design-bridge/blob/main/packages/animation-ir/README-zh_CN.md)
ve [API başvurusuna](../../api/?package=animation-ir) bakın.

## En küçük sahne

`IRScene`; giriş kompozisyonu, kompozisyon listesi ve varlık kayıt defterinden oluşur. `format` ile `schemaVersion` sabittir.

```ts
import { IREndBehavior, IRLayerType, type IRScene } from '@galacean/animation-ir';
import { validateIRScene } from '@galacean/animation-ir/validator';

const scene: IRScene = {
  format: 'animation-ir',
  schemaVersion: '1.1.0',
  entryCompositionId: 'main',
  compositions: [{
    id: 'main',
    name: 'Main',
    width: 750,
    height: 400,
    frameRate: 30,
    inPoint: 0,
    outPoint: 60,
    endBehavior: IREndBehavior.Loop,
    layers: [],
  }],
  assets: [],
};

console.info(validateIRScene(scene).valid);
```

## Zaman ve koordinatlar

- Zaman **kare** cinsindedir; her kompozisyonun kendi `frameRate` değeri vardır. `60` kare, 30 fps'de 2 saniyedir.
- Katman, yarı açık `[inFrame, outFrame)` aralığında etkindir.
- Başlangıç sol üsttedir; X sağa, Y aşağı büyür. Birim pikseldir; dönüş derece, ölçek katsayı, renkler `0..1` aralığında RGBA'dır.
- `position`, bağlantı noktasının üst koordinat sistemindeki konumudur; `anchor`, katmanın yerel dönüş ve ölçek merkezidir.
- `layers` dizisi alttan üste çizim sırasındadır; `parentId` yalnızca dönüşümleri devralır, çizim sırasını değiştirmez.

![Başlangıç noktası sol üsttedir; X sağa, Y aşağı yönelir. Katmanın etkin aralığı başlangıçta kapalı, bitişte açıktır; 30fps’de 60 kare 2 saniyedir. position, anchor noktasının üst koordinat sistemindeki konumudur.](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/0msfRqiaRD0AAAAAQHAAAAgADuimAQFr/original)

## Katman ekleme

Katman türü zorunlu içeriği belirler:

| Tür | Zorunlu içerik |
| --- | --- |
| `solid` | `content.color`, `localBounds` |
| `image` | `content.assetId`, `localBounds` |
| `text` | `content` (`fontAssetId` dahil) |
| `shape` | `content.shapes` |
| `precomp` | `content.compositionId`, `content.clipToBounds` |
| `particle` | `content.maxParticles`, `content.startLifetime` (kompozisyon karesi), `content.emission`, `localBounds` |
| `null` | Yok; genellikle dönüşüm üst öğesi |

Aşağıda düz renk arka plan ve aşağı hareket eden metin eklenir; metin için sistem yazı tipi kaydedilir:

```ts
const [composition] = scene.compositions;

composition.layers.push(
  {
    id: 'bg',
    type: IRLayerType.Solid,
    time: { inFrame: 0, outFrame: 60 },
    visible: true,
    content: { color: [0.1, 0.1, 0.2, 1] },
    localBounds: { x: 0, y: 0, width: 750, height: 400 },
  },
  {
    id: 'title',
    type: IRLayerType.Text,
    time: { inFrame: 0, outFrame: 60 },
    visible: true,
    content: {
      text: 'Hello',
      color: [1, 1, 1, 1],
      fontAssetId: 'font',
      fontSize: 48,
      letterSpacing: 0,
      lineHeight: 56,
      textAlign: 'center',
    },
    transform: {
      position: {
        type: 'keyframed',
        keyframes: [
          { frame: 0, value: [375, 120, 0], outTangent: { x: 0.33, y: 0 } },
          { frame: 30, value: [375, 200, 0], inTangent: { x: 0.67, y: 1 } },
        ],
      },
    },
  },
);
scene.assets.push({
  id: 'font',
  type: 'font',
  family: 'sans-serif',
  style: 'normal',
  weight: 400,
  source: { kind: 'system' },
});
```

## Animasyon özellikleri

Animasyon özellikleri (`position`, `scale`, `rotation`, `opacity`), `type` ile ayrılır:

- `{ type: 'static', value }`: sabit değer.
- `{ type: 'keyframed', keyframes }`: anahtar kare dizisi. `frame`, katman başlangıcına göre değil **kompozisyonun kare alanında** tanımlanır.
  İki kare arası yumuşatma başlangıcın `outTangent` ve bitişin `inTangent` değerlerinden gelir; `hold` sonraki kareye kadar değeri korur.

`anchor` sabittir; metin, şekil geometrisi, dolgu ve konturlar da sabittir. Bunları ait oldukları katmanın dönüşümüyle hareketlendirin.

## Varlıklar

Resimler ve yazı tipleri `scene.assets` içinde kaydedilir; katmanlar `assetId` / `fontAssetId` ile başvurur. Kaynaklar:

```ts
import { createIRResourceSource, resolveIRResourceUrl } from '@galacean/animation-ir/adapter';

const imageURL = resolveIRResourceUrl('./a.png', 'https://cdn.example.com/scenes/intro.json');
const externalSource = createIRResourceSource(imageURL);
// { kind: 'url', url: 'https://cdn.example.com/scenes/a.png' }
const embeddedSource = createIRResourceSource('data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22/%3E');
// Gömülü kaynaklar mimeType ve data: öneki olmadan Base64 verisini saklar.
```

Bağdaştırıcı, yazmadan önce göreli URL'leri kaynak adresine göre çözmelidir. Sistem yazı tipleri ortama bağlıdır; doğrulama taşınabilirlik uyarısı verir.

## Doğrulama ve hata yönetimi

```ts
import { assertIRScene, validateIRScene } from '@galacean/animation-ir/validator';

const result = validateIRScene(scene);

for (const issue of [...result.errors, ...result.warnings]) {
  console.info(issue.code, issue.path, issue.message);
}
const input: unknown = JSON.parse(serialized);

assertIRScene(input); // Başarısızlıkta IRValidationError fırlatır; başarıda input türünü IRScene olarak daraltır
```

Yaygın sorunlar: yinelenen kimlikler, kopuk varlık/ön kompozisyon başvuruları, üst katman döngüleri, eksik `localBounds` ve geçersiz zaman aralıkları.
`validateIRScene` tüm sorunları birlikte döndürür, editörlerde uygundur; `assertIRScene` hizmet sınırlarında erken hata vermek içindir.
Doğrulama yalnızca yapının geçerli olduğunu gösterir; kaynak yüklenmesini veya aynı pikselleri garanti etmez.

## Çıktı

Geçerli IR doğrudan dönüştürücülere verilebilir:

```ts
import { convertIRToGE } from '@galacean/ge-ir';
import { convertIRToDSL } from '@galacean/dsl-ir';

const ge = convertIRToGE(scene);
const editable = convertIRToDSL(scene);
```

Dönüştürücülerle IR üretmek için [Lottie ve SVG içe aktarma](../import-animation/) bölümüne geçin.
