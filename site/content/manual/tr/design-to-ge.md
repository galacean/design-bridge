# Tasarım dosyaları ve web sayfaları

Bu bölüm, Animation IR'den bağımsız iki yönü kapsar: HTML/CSS → Figma (`@galacean/html2figma`) ve Figma `.fig` → GE (`@galacean/figma2ge`).
Bunları açıkça birleştirmeniz gerekir; tek adımda kayıpsız yol yoktur.

## HTML / CSS → Figma

### Giriş seçimi

| Ortam | İçe aktarma yolu | Açıklama |
| --- | --- | --- |
| Node.js | `@galacean/html2figma` veya `/node` | Playwright Chromium; yerel dosya okuyabilir |
| Tarayıcı | `@galacean/html2figma/browser` | iframe ve `Document`; Node.js gerekmez |
| Tarayıcı ZIP | `@galacean/html2figma/browser/zip` | ZIP → `VirtualProject` |
| Tarayıcı çıktısı | `@galacean/html2figma/browser/clipboard`, `/browser/file` | Pano, `.fig` indirme |

### Node.js: HTML dosyası → `.fig`

```ts
import { writeFile } from 'node:fs/promises';
import { createFigmaFile, extractSceneDocument } from '@galacean/html2figma';

const extracted = await extractSceneDocument('/absolute/path/to/page.html', false, {
  viewport: { width: 390, height: 844 },
  scriptPolicy: 'disabled',
  networkPolicy: 'offline',
  timeoutMs: 30_000,
});
const { bytes, validation } = await createFigmaFile(
  [{ name: 'Imported page', sceneData: extracted.root }],
  { documentName: 'Imported page' },
);

console.info(extracted.diagnostics, validation.warnings);
await writeFile('imported-page.fig', bytes);
```

Önce projenizde `pnpm exec playwright install chromium` çalıştırın. `extractSceneDocument` çıkarma tanılarını korur;
`extractScene` yalnızca sahne kökünü döndürür; ikinci parametre `true` ise ikisi de HTML dizesi kabul eder.
Yapı doğrulaması başarısızsa dosya üretimi hata fırlatır; başarılı olsa da uyarıları okuyun.

### Tarayıcı: HTML dizesi veya ZIP

```ts
import { extractSceneDocumentFromHTML } from '@galacean/html2figma/browser';
import { createFigmaFileFromSceneDocuments, downloadFigmaFile } from '@galacean/html2figma/browser/file';

const html = '<div style="width:320px;height:180px;background:#2563eb"></div>';
const extracted = await extractSceneDocumentFromHTML(html, {
  viewport: { width: 390, height: 844 },
  scriptPolicy: 'disabled',
});
const result = await createFigmaFileFromSceneDocuments(extracted, { documentName: 'Imported page' });

downloadFigmaFile(result.bytes, 'imported-page.fig');
```

Bu yalnızca şekil içeren örnekte font gerekmez. Dosya seçiciden alınan ZIP `file` yerel CSS, resim ve fontları sağlayabilir:

```ts
import { extractSceneDocumentFromProject } from '@galacean/html2figma/browser';
import { createVirtualProjectFromZip } from '@galacean/html2figma/browser/zip';

const project = await createVirtualProjectFromZip(file, { entryPath: 'index.html' });
const projectDocument = await extractSceneDocumentFromProject(project, { scriptPolicy: 'disabled' });
```

Eksik proje kaynakları `diagnostics` içinde `RESOURCE_NOT_FOUND` olarak bildirilir; aynı `createFigmaFileFromSceneDocuments` ile
`projectDocument` dışa aktarın. Node kök girişi kendi `extractSceneDocumentFromProject` işlevini sunar.

### Düzen, yazı tipleri ve pano

`.fig` varsayılan olarak `layoutMode: 'snapshot'` ile ölçülen konum ve boyutları korur; `layoutMode: 'auto-layout'` yeniden akışlı düzen çıkarır,
görünümü değiştirebilir. Pano üretimi Auto Layout çıkarımı yapar.

Tarayıcı gerçek glif yollarını kodlar. Sayfanın CSS'iyle eşleşen font baytlarını sağlayın veya desteklenen Chromium'da
kullanıcı izni ve HTTPS / localhost ile Local Font Access kullanın. `localFontAccess`: `auto` (varsayılan), `disabled`, `required`.
Fontu `fontBytes` olarak okuduysanız:

```ts
const result = await createFigmaFileFromSceneDocuments(extracted, {
  fonts: [{ family: 'Brand Sans', bytes: fontBytes, weight: 400 }],
  localFontAccess: 'disabled',
  requireTextGlyphs: true,
});
```

Belge aynı font ailesi, ağırlık ve stilini kullanmalı; CSS fontlarını çıkarmadan önce yükleyin.

| `.fig` çıktısı | Görünür glifler eksikse varsayılan | Seçenek |
| --- | --- | --- |
| Node.js | Uyarı, yer tutucu glif kullanabilir | `requireTextGlyphs: true` eksik glifleri reddeder |
| Tarayıcı | Gerekli glif eksikliğini reddeder | `requireTextGlyphs: false` düzenlenebilir metin geri dönüşüne izin verir |

Geri dönüş, Figma'da görünürlük veya aynı düzeni garanti etmez. Yatay soldan sağa metindeki renkli emoji resim olarak yakalanabilir;
çıkarma sırasında `rasterizeSyntheticText: true` ayarı da desteklenen sentetik font stillerini resim yapar ve `TEXT_RASTERIZED` bildirir;
bu metin parçaları artık düzenlenemez.

Pano verisini önce hazırlayın, sonra düğme tıklama geri çağrısında yazın:

```ts
import {
  createFigmaClipboardFromSceneDocuments, writeFigmaClipboardHTML,
} from '@galacean/html2figma/browser/clipboard';

const clipboard = await createFigmaClipboardFromSceneDocuments(extracted);

copyButton.addEventListener('click', () => {
  void writeFigmaClipboardHTML(clipboard.html).catch(error => console.error(error));
});
```

`copyButton` uygulamanın düğmesidir; yazma işlemi pano izinleri ve güvenli bağlam gereksinimlerine tabidir.
Node `createCurrentFigmaClipboard` veriyi eşzamansız hazırlar; panoya gerçek yazmayı ana uygulama yapar.

### Güvenlik politikaları

HTML çıkarma güvenilmeyen veya kısmen güvenilen içerik çalıştırır:

| Politika | Değer | Anlam |
| --- | --- | --- |
| Tarayıcı `scriptPolicy` | `disabled` / `sandboxed` (varsayılan) / `trusted` | Çalıştırma yok / yalıtılmış iframe / çağıran izinleriyle |
| Node `scriptPolicy` | `trusted` (varsayılan) / `disabled` | Girdi betiklerinin çalışması |
| Node `networkPolicy` | `allow` (varsayılan) / `offline` | HTTP(S) isteklerinin engellenmesi |
| Node `maxInputBytes`, `timeoutMs` | Varsayılan 10 MiB, 30 saniye | Giriş HTML boyutu ve çıkarma süresi |
| Tarayıcı `timeoutMs`, `signal` | Varsayılan 60 saniye, isteğe bağlı `AbortSignal` | Süre ve iptal; `maxInputBytes` yok |

Node çevrimdışı modu yerel dosyaları **yalıtmaz**, sonraki dosya/pano üretimini de kontrol etmez.
Tarayıcı `disabled` yalnızca betikleri kapatır, resim/font isteklerini engellemez; yalıtılmış betikler de dış kaynak isteyebilir.
Güvenilmeyen sayfaları işletim sistemi dosya/ağ kısıtları ve kaynak sınırları olan yalıtılmış süreçte işleyin; sayfaya sır veya iç hizmet adresi koymayın.

### Doğrulama ve beklentiler

- Üretim, ZIP girdilerini, düğüm başvurularını, blob dizinlerini ve resim karmalarını doğrular; `validation` kontrolü şarttır.
- Mevcut `.fig` dosyalarını depo kökünde `make verify-fig FILE="/absolute/path/design.fig"` ile yapısal kontrol edin.
- Sonuç **sayfa anlık görüntüsüdür**: desteklenen metin düzenlenir; JS, CSS animasyonu ve uygulama mantığı geri gelmez. Flex/Grid, gradyan, gölge, bulanıklık ve tablo kenarlarının bir alt kümesi eşlenir.
- Satır içi SVG, okunabilir Canvas pikselleri ve sabit video poster'ları resim yakalanabilir; oynayan video kareleri yakalanmaz.
  `IMAGE_CAPTURE_MISSING` ve `BACKGROUND_IMAGE_CAPTURE_MISSING` eksik pikselleri buldurur.
- Tarayıcı ve Node glif üretir; font çözümleme, şekillendirme, geri dönüş ve izinler farklı olabilir. Karmaşık, karışık fontlu, sağdan sola veya dikey metin farklı görünebilir.
- Node dosya çıktısı, verilen sahne düğümlerinin font kaynaklarını günceller; sabit temel gerekirse sahneyi kopyalayın.
- Geçerli yapı, aynı piksel değildir; yayınlamadan önce gerçek Figma'da hızlı kontrol yapın.

## Figma `.fig` → GE

```ts
import { convertFigmaToEffects, decodeFigFile } from '@galacean/figma2ge';

const response = await fetch('/scene.fig');
const { message, images } = decodeFigFile(new Uint8Array(await response.arrayBuffer()));
const result = convertFigmaToEffects(message, { compositionName: 'Design', compositionDuration: 5 }, images);

for (const issue of result.issues) {
  console.warn(issue.type, issue.message);
}
```

- `decodeFigFile`, ZIP stored / deflate ve `canvas.fig` içindeki deflate / zstd verisini destekler; tarayıcıda çalışır.
- `ConvertOptions`; `compositionName`, `compositionDuration` ve `includeInvisibleNodes` destekler.
- `result.scene` sadeleştirilmiş GE JSONScene'dir; `result.debugMap`, sorun bulmak için Figma düğümlerini GE öğelerine eşler.
- `result.issues` warning ve error içerir; dönüştürücü sorun varken de sahne döndürebilir. Boş issues tam koruma **demek değildir**.
- Prototip etkileşimi veya Figma URL / API okuması yoktur; `.fig` baytlarını çağıran sağlar.
- Paket geliştirme aşamasındadır: Auto Layout, efekt, metin ve bileşenler yaklaşık çevrilir veya atılır. Açık testten önce `.fig` dosyalarının izinlerini doğrulayın.

## Birleştirme: web → Figma → GE

Tek adımlı yol yoktur: önce `html2figma` ile `.fig` baytlarını alın, sonra önceki bölümdeki gibi çözün ve dönüştürün. Her adımın ayrı tanı ve sınırları vardır;
hatalar birikir. Kritik sayfalarda `validation` ve `issues` kontrol edin, GE Runtime'da gözle karşılaştırın. Birleştirmeden önce temsilî sayfalarla
`.fig` çıktısının `decodeFigFile` tarafından okunabildiğini doğrulayın.

Canlı denemek için tezgâhtaki `/html2figma` ve `/figma2ge` sayfalarını kullanın; bkz. [yerel çalışma tezgâhı](../playground/).
