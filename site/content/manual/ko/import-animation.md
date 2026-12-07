# Lottie와 SVG 가져오기

이 장은 입력 → IR → 검증 → 출력 순으로 가장 흔한 두 애니메이션 입력을 설명합니다. Lottie 또는 SVG를
Galacean Effects(GE) 장면으로 변환하고 진단을 읽는 방법을 익힙니다.

## Lottie → IR → GE

`@galacean/lottie-ir`은 Lottie JSON 객체나 직렬화 문자열을 받습니다. 변환은 동기식이며 실패 시 `LottieConverterError`를 던집니다.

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

- `resourceBaseUrl`은 절대 주소여야 하며 Lottie의 상대 이미지·폰트 경로를 해석합니다. 변환 중 외부 리소스를 내려받지 않습니다.
- `diagnostics` 항목에는 `action`(`normalized`, `approximated`, `dropped`, `unsupported`)과 JSON 경로가 있어,
  근사하거나 버린 기능을 찾을 수 있습니다.
- `convertIRToGE`는 `scene`(GE JSONScene), `diagnostics`, `itemLayerIds`(GE 요소와 IR 레이어 매핑)를 반환합니다.

### 리소스가 있는 ZIP

소재는 보통 ZIP으로 전달됩니다. JSON과 리소스를 추출한 뒤 변환기에 넘깁니다. 내부 리소스는 Data URL로 바뀝니다.

```ts
import { convertLottieToIR, extractLottieFromZip } from '@galacean/lottie-ir';

const extracted = await extractLottieFromZip(zipArrayBuffer);
const { scene } = convertLottieToIR(extracted.json, { zipResources: extracted });
```

내장 `chars`가 있는 정적 채움 포인트 텍스트는 벡터 Shape 레이어로 바꿔 글리프 윤곽을 보존할 수 있지만 텍스트 편집성을 잃습니다.
없거나 지원하지 않는 글리프는 폰트 텍스트로 대체하고 `LOTTIE_UNSUPPORTED_TEXT_GLYPHS`를 보고합니다.
작성자 마스크는 순서 있고 닫힌 정적 완전 불투명 add/subtract/intersect 경로의 일부를 지원합니다. 미지원 항목이 있으면 마스크 전체를 버리고,
`LOTTIE_UNSUPPORTED_MASK`를 보고합니다. IR은 GE가 출력하지 못하는 휘도 마스크도 보존하므로 가져오기와 GE 출력 진단을 모두 읽습니다.

## SVG → GE

`@galacean/svg2ir`의 [convertSVGToGE](../../api/svg2ir/current/convertSVGToGE/)는 SVG 문자열을 GE 장면으로 변환합니다.

```ts
import { convertSVGToGE, splitSVG } from '@galacean/svg2ir';

const context = splitSVG(svgText, {
  frameRate: 30,
  durationSeconds: 5,
});
const { data, warnings } = convertSVGToGE(context);
```

`data`는 GE JSONScene이며 `warnings`는 버리거나 축소한 SVG 기능을 나열합니다. 정적 SVG는 `durationSeconds`로 표시 시간을 정하고,
SMIL 애니메이션 SVG는 활성 구간을 사용합니다. `splitSVG` 컨텍스트를 전달하면 SVG 전용 데이터를 유지하고 파싱한 IR을 재사용해 원본 재파싱을 피합니다.

### IR만 필요한 경우

IR 편집을 계속하려면 [convertSVGToIR](../../api/svg2ir/current/convertSVGToIR/)을 호출합니다. 결과는
`{ ir, warnings }`입니다. 이후 `convertIRToGE` 또는 `convertIRToDSL`로 이어갈 수 있습니다.

### 정적 레이어 출력

디자인 및 이미지·텍스트 분리에는 Promise를 반환하는 `convertSVGToLayers`를 사용합니다.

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

`size`는 캔버스 너비·높이, `data`는 이미지와 텍스트 레이어 목록입니다. `loadImage`는 원 바이트와 MIME 형식(Base64 아님)을 반환하므로 인증 이미지에 적합합니다. 생략하면 `fetch`를 사용하고 내장 Data URL은 읽지 않습니다.
콜백 시그니처는 [SVGImageResourceLoader](../../api/svg2ir/current/SVGImageResourceLoader/)를 참고하세요.

- `data` 배열 순서대로 레이어를 만들어 painter order를 유지합니다. 네이티브 SVG 텍스트는 편집 가능하며 이미지 내 글자는 인식하지 않습니다. 레이어 경계 단위는 캔버스 픽셀입니다.
- 브라우저는 자체 완결적인 정적 도형을 투명 PNG로 베이크하며 지원하는 그라데이션, 필터, pattern, 자르기, 마스크를 포함합니다.
  그룹 효과로 자식 도형이 합쳐질 수 있으나 네이티브 텍스트와 이미지는 독립 유지합니다.
- 베이크에는 SVG, Canvas, 이미지 지원이 필요합니다. Node는 베이크할 수 없는 도형을 경고합니다. 네이티브 텍스트·이미지 혼합 그룹, 외부 그리기 리소스 등은 베이크되지 않을 수 있습니다.
- `rasterScale` 기본값은 `2`이며 표시 크기 없이 래스터 해상도만 바꿉니다. 작업 래스터 상한은 1,600만 픽셀입니다.
  베이크된 벡터 형상은 편집 불가하며 normal 외 혼합 모드는 축소하고 경고합니다.
- 정적 출력은 SMIL 요소를 제거하고 애니메이션 프레임을 샘플링하지 않습니다. `strict: true`는 미지원 기능과 스타일 축소를 거부하지만 베이크 성공은 안내만 합니다.

이 베이크 기능은 정적 레이어 출력용이며 SVG → IR → GE에 필터나 pattern 지원이 추가되는 것은 아닙니다.

## 진단 읽기

| 필드 | 의미 | 권장 조치 |
| --- | --- | --- |
| `info` + `normalized` | 원본 의미 표준화 | 보통 처리 불필요 |
| `warning` + `approximated` | 효과 근사 | 대상 플레이어에서 눈으로 확인 |
| `warning` + `dropped` | 기능 삭제 | 시각 영향 평가 후 필요 시 소재 변경 |
| `warning` + `unsupported` | 원본 기능 미지원 | 디자인을 바꾸거나 다른 경로 사용 |

진단은 형식 차이의 직접적인 증거입니다. 저장·배포 전에 로그에 기록하고 대표 프레임을 표본 검사합니다.
다른 여섯 패키지는 [변환 경로](../conversion/), 권장 방법은 [모범 사례](../best-practices/)를 읽으세요.
