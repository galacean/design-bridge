# Lottie ve SVG içe aktarma

Bu bölüm en yaygın iki animasyon girdisini “girdi → IR → doğrulama → çıktı” ile gösterir. Lottie veya SVG'yi
Galacean Effects (GE) sahnesine dönüştürüp tanıları okuyabileceksiniz.

## Lottie → IR → GE

`@galacean/lottie-ir` Lottie JSON nesnesi veya serileştirilmiş dize alır. Dönüşüm senkrondur; başarısızlıkta `LottieConverterError` fırlatır.

```ts
import { convertLottieToIR, LottieConverterError } from '@galacean/lottie-ir';
import { validateIRScene } from '@galacean/animation-ir/validator';
import { convertIRToGE } from '@galacean/ge-ir';

try {
  const { scene, diagnostics } = convertLottieToIR(lottieJSON, {
    resourceBaseUrl: 'https://cdn.example.com/lottie/',
  });
  const report = validateIRScene(scene);
  const effects = convertIRToGE(scene);

  console.info(report.valid, diagnostics, effects.scene);
} catch (error) {
  if (error instanceof LottieConverterError) {
    console.error(error.message);
  }
  throw error;
}
```

- `resourceBaseUrl` mutlak olmalı, göreli resim ve font yollarını çözer; dönüşüm dış kaynakları indirmez.
- `diagnostics` girdileri `action` (`normalized`, `approximated`, `dropped`, `unsupported`) ve JSON yolunu içerir;
  yaklaşık çevrilen veya atılan özellikleri buldurur.
- `convertIRToGE`; `scene` (GE JSONScene), `diagnostics` ve `itemLayerIds` (GE öğesi–IR katmanı eşlemesi) döndürür.

### Kaynak içeren ZIP

Varlıklar genellikle ZIP gelir. Önce JSON ve kaynakları çıkarın; sonra dönüştürün. ZIP kaynakları Data URL olur.

```ts
import { convertLottieToIR, extractLottieFromZip } from '@galacean/lottie-ir';

const extracted = await extractLottieFromZip(zipArrayBuffer);
const { scene } = convertLottieToIR(extracted.json, { zipResources: extracted });
```

Gömülü `chars` içeren statik dolgulu nokta metin, glif konturları korunarak Shape katmanlarına çevrilebilir; metin düzenlenebilirliği kaybolur.
Eksik veya desteklenmeyen glifler font metnine döner ve `LOTTIE_UNSUPPORTED_TEXT_GLYPHS` bildirilir.
Kaynak maskeler sıralı, kapalı, statik, tam opak add/subtract/intersect yolların alt kümesini destekler; desteklenmeyen girdi tüm maskeyi düşürür,
ve `LOTTIE_UNSUPPORTED_MASK` bildirir. IR, GE'nin dışa aktaramadığı parlaklık maskelerini saklayabilir; içe ve dışa aktarım tanılarını birlikte okuyun.

## SVG → GE

`@galacean/svg2ir` paketindeki [convertSVGToGE](../../api/svg2ir/current/convertSVGToGE/), SVG dizesini GE sahnesine çevirir.

```ts
import { convertSVGToGE, splitSVG } from '@galacean/svg2ir';

const context = splitSVG(svgText, {
  frameRate: 30,
  durationSeconds: 5,
});
const { data, warnings } = convertSVGToGE(context);
```

`data` GE JSONScene'dir; `warnings` atılan veya düşürülen özellikleri listeler. Statik SVG süresini `durationSeconds` belirler;
SMIL SVG kendi etkin aralığını kullanır. `splitSVG` bağlamı SVG'ye özel veriyi ve ayrıştırılmış IR'yi koruyarak kaynağı yeniden ayrıştırmayı önler.

### Yalnızca IR

IR ile düzenlemeye devam etmek için [convertSVGToIR](../../api/svg2ir/current/convertSVGToIR/) çağırın; sonuç:
`{ ir, warnings }`. Ardından `convertIRToGE` veya `convertIRToDSL` kullanabilirsiniz.

### Statik katman çıktısı

Tasarım ve metin/resim ayırmak için Promise döndüren `convertSVGToLayers` kullanın:

```ts
import { convertSVGToLayers } from '@galacean/svg2ir';

const { size, data, warnings } = await convertSVGToLayers(svgText, {
  rasterScale: 2,
  loadImage: async url => {
    const response = await fetch(url, { headers: { Authorization: token } });

    if (!response.ok) {
      throw new Error(`Image load failed: HTTP ${response.status}`);
    }
    return {
      data: new Uint8Array(await response.arrayBuffer()),
      mimeType: response.headers.get('content-type') ?? 'image/png',
    };
  },
});
```

`size` tuval boyutları, `data` resim/metin katmanlarıdır. `loadImage` ham bayt ve MIME döndürür (Base64 değil), kimlik doğrulamalı resimlere uygundur. Yoksa `fetch` kullanılır; Data URL okunmaz.
Geri çağrı imzası: [SVGImageResourceLoader](../../api/svg2ir/current/SVGImageResourceLoader/).

- Çizim sırası için `data` sırasıyla katman oluşturun. SVG metni düzenlenebilir kalır; resimdeki metin tanınmaz. Sınırlar tuval pikselleridir.
- Tarayıcı bağımsız statik grafikleri saydam PNG'ye pişirir; desteklenen gradyan, filtre, desen, kırpma ve maskeleri kapsar.
  Grup efektleri alt grafikleri birleştirebilir; yerel metin ve resimler ayrı kalır.
- Pişirme SVG, Canvas ve resim desteği ister; Node, pişirilemeyen grafikleri bildirir. Yerel metin/resim karışık grupları ve dış çizim kaynakları her zaman pişirilemez.
- `rasterScale` varsayılanı `2`; yalnız raster çözünürlüğü değişir, görüntü boyutu değil. Çalışma rasteri en çok 16 milyon pikseldir.
  Pişen vektör geometrisi düzenlenemez; normal dışı karışım kipleri düşürülüp uyarılır.
- Statik çıktı SMIL öğelerini kaldırır, animasyon karelerini örneklemez; `strict: true` desteklenmeyen özellik ve stil düşürmelerini reddeder; başarılı pişirme yalnız bilgi verir.

Bu pişirme yetenekleri statik katman çıktısına aittir; SVG → IR → GE için yeni filtre veya desen desteği değildir.

## Tanıları okuma

| Alan | Anlam | Öneri |
| --- | --- | --- |
| `info` + `normalized` | Kaynak anlamı normalize edildi | Genellikle işlem gerekmez |
| `warning` + `approximated` | Yaklaşık efekt | Hedef oynatıcıda gözle doğrulayın |
| `warning` + `dropped` | Özellik atıldı | Görsel etkiyi ölçün, gerekirse kaynağı değiştirin |
| `warning` + `unsupported` | Kaynak özelliği desteklenmiyor | Tasarımda değiştirin veya başka yol seçin |

Tanılar biçim farklarının doğrudan kanıtıdır. Kaydetmeden veya yayınlamadan önce günlüğe yazın ve temsilî kareleri denetleyin.
Diğer altı paket için [dönüşüm yollarına](../conversion/) veya [en iyi uygulamalara](../best-practices/) devam edin.
