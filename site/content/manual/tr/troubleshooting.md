# Sorun giderme

Nedeni belirtiye göre arayın. Önce tanıları okuyun: dönüştürücü neyin ve neden değiştiğini doğrudan açıklar.

## Tanı özeti

| Kaynak | Konum | İncelenecek |
| --- | --- | --- |
| `lottie2ir`, `ge-ir`, `dsl-ir` | `diagnostics[]` | `severity`, `action`(`normalized` / `approximated` / `dropped` / `unsupported`), `path` |
| `svg2ir` | `warnings[]` | Düşürülen veya atılan SVG özellikleri |
| `shader2ge` | `diagnostics[]` | `code` ve `severity`; **önce error çözün** |
| `figma2ge` | `issues[]` | warning/error, düğüm bulmak için `debugMap` |
| `html2figma` | `diagnostics`, `validation` | Eksik kaynaklar; dosya yapısı |
| `animation-ir` | `validateIRScene` içindeki `errors` / `warnings` | Kararlı `code`, `path`, `layerId` |
| `dsl-ir` | `validateDSL` içindeki `errors` / `warnings` | `code`, `path`, `layerId` |

## Dönüşüm başarısız (hata fırlatır)

| Belirti | Olası neden | Çözüm |
| --- | --- | --- |
| `LottieConverterError` | `INVALID_LOTTIE_JSON`, `ZIP_PARSE_FAILED`, `ZIP_JSON_NOT_FOUND`, `IR_VALIDATION_FAILED`, `CONVERT_PIPELINE_FAILED` | `error.code` ile ayırıp `details` okuyun; ZIP, Lottie JSON içermeli |
| DSL → IR hata verir | Geçersiz DSL/eşleşmeyen koruma | Önce `validateDSL`; `preservedData` aynı sahneden olmalı |
| IR → GE parçacık hatası | Güvenilir GE koruması yok | Eşleşmiş `preservedData` veya `sources` ile özgün içe aktarım ve örnek kimlik eşlemesi |
| `particleSources` yerleştirme hatası | Geçersiz hedef veya bağ | Kök parçacık yaprağı, statik yerleşim, eşit XY; tek sistem veya tüm bağlı grup |
| GE → IR hata verir | Giriş kompozisyonu yok veya veri geçersiz | JSONScene `compositions` kontrolü |
| `.fig` çözülemiyor | Figma ZIP değil veya sıkıştırma bozuk | `canvas.fig` var mı bakın; `make verify-fig` ile kontrol edin |

## Dönüşüm başarılı ama sonuç yanlış

| Belirti | Neden | Çözüm |
| --- | --- | --- |
| IR/GE'de resim/font yok | Göreli yol çözülmedi; dönüşüm kaynak okumaz | Mutlak `resourceBaseUrl` veya ZIP / Data URL verin; çalışma anı yüklemeyi ayarlayın |
| Font tasarımdan farklı | Sistem fontu ortama bağlı | Font kaynağı sağlayın; `IR_ASSET_FONT_SYSTEM_PORTABILITY` uyarısı |
| Efekt yok/bozuk | `dropped` / `approximated` / `unsupported` | `path` ile bulun; tasarımı değiştirin veya yaklaşımı kabul edin |
| GE gidiş dönüşünde alan kaybı | GE koruma verisi geri verilmedi/IR sonrası uzlaştırılmadı | `preservedData` verin; IR değiştiyse önce `updateGEToIRPreservedData` |
| DSL değişikliği işlemedi | Korumalı geri yazım yeni katman/tür değişimini desteklemez | `onWarning` okuyun; IR'de yapın |
| Katman sırası yanlış | Dizi örtüşme sırası sanıldı | IR diziyi; DSL ilk `position.z` kullanır |
| Zaman yanlış | Saniye/kare karıştı | IR kare (kompozisyona özgü fps), DSL/GE saniye |
| Animasyon uzun/kısa | Kompozisyon/katman `endBehavior` farklı | `loop` / `freeze` / `destroy` açıkça ayarlayın |
| Doğrulansa da çizim farklı | Geçerli yapı aynı piksel değil | Hedefte font, kaynak, sürüm kontrolü |
| Node SVG şekilleri yok | Pişirme tarayıcı SVG/Canvas ister | Tarayıcıda çıkarın; uyarı ve `rasterScale` çalışma boyutu sınırına bakın |
| Lottie metni düzenlenemez | Gömülü glifler şekle çevrildi | Font metnini koruyup glif geri dönüş tanılarını okuyun |

## Gölgelendirici

| Belirti | Çözüm |
| --- | --- |
| `SHADER_VERSION_UNSUPPORTED` | GLSL ES 1.0 kullanın: `varying`, `gl_FragColor`, `texture2D` |
| `SHADER_MAIN_MISSING` / `SHADER_OUTPUT_MISSING` | `main()` içinde `gl_FragColor` yazın veya `mainImage` sağlayın |
| Oynatmada gölgelendirici derlenmiyor | Tam GLSL derlemesi yapılmaz; hedefte sözdizimi/hassasiyet ayıklayın |
| Dış atama işlemedi | `UNIFORM_OVERRIDE_*` okuyun; `vec2`/`vec3` yerine `vec4` |
| Doku beyaz | `TEXTURE_FALLBACK_USED`: URL, CORS, girdi biçimi |

## HTML → Figma

| Belirti | Çözüm |
| --- | --- |
| Node çıkarma başarısız | Playwright Chromium kurulu mu; `timeoutMs`, `maxInputBytes` kontrolü |
| Kaynak eksik | `RESOURCE_NOT_FOUND`; yerel kaynakları ZIP / VirtualProject ile verin |
| Tarayıcı `.fig` glif eksikliği | Eşleşen `fonts` baytları veya Local Font Access; kapsam varsayılan kontrol edilir |
| Metin ölçümleri farklı | İkisi de glif yolu destekler; aile, ağırlık, stil, bayt ve şekillendirmeyi eşleyin; uyarıları inceleyin |
| Metin resme döndü | `TEXT_RASTERIZED`; renkli emoji ve etkin sentetik stiller düzenlenebilirliği kaybeder |
| İçe aktarımda düzen değişti | `.fig` varsayılanı `snapshot`; yalnız yeniden akış gerekiyorsa `auto-layout` |
| Animasyon yok | Paket sayfa anlık görüntüsü alır; animasyon/etkileşim geri yüklemez |

## Ortam ve derleme

| Belirti | Çözüm |
| --- | --- |
| Kurulum reddedildi | Depo pnpm zorunlu kılar; Node 24+, pnpm 10+ |
| GE/DSL/Lottie seçicide yok | `web-packages/tests/fixtures/<format>/urls.txt` içine HTTP(S) JSON URL yazın; CORS ve liste hatalarını kontrol edin |
| Node API tarayıcıya geldi | Paketin tarayıcı alt girişini kullanın; Playwright yolunu almayın |

Bulamazsanız en küçük girdiyi, tanıları ve paket sürümlerini kaydedin; tezgâhta üretip [sorun kaydı açın](https://github.com/galacean/design-bridge/issues).
Ayrıca [ortamlar ve sınırları](../runtime-and-limits/) yeniden inceleyebilirsiniz.
