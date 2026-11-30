# 모범 사례

용도별 권장 방법입니다. 예시는 정적 코드이며 이 페이지에서 실시간 실행되지 않습니다. 실제 결과는 [로컬 워크벤치 체험](../playground/)에서 확인합니다.

## 용도 1: Lottie 소재를 GE로 배포하기

1. 변환 직후 `validateIRScene`으로 검증하고 GE를 생성합니다.
2. `diagnostics`를 순회해 `dropped`, `unsupported` 항목을 빌드 로그에 기록하고 `approximated`는 디자이너가 표본 검사합니다.
3. 상대 리소스 경로는 절대 주소인 `resourceBaseUrl`로 해석합니다. `extractLottieFromZip`은 지원되는 내부 리소스를 Data URL로 변환하며,
   ZIP에 없는 외부 리소스는 여전히 런타임에서 접근 가능해야 합니다.
4. 워크벤치 프레임 비교로 대표 프레임을 검증한 뒤 일괄 회귀 테스트를 수행합니다.

```ts
import { validateIRScene } from '@galacean/animation-ir/validator';
import { convertLottieToIR } from '@galacean/lottie2ir';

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

## 용도 2: 기존 GE를 제어하며 편집하기(AI 편집 포함)

경로는 `GE → IR → DSL → 편집 → IR → GE`입니다. 두 쌍의 데이터를 저장하고 DSL 변경을 최소화하는 것이 핵심입니다.

```ts
import { convertGEToIR, convertIRToGE, updateGEToIRPreservedData } from '@galacean/ge-ir';
import { convertDSLToIR, convertIRToDSL, validateDSL } from '@galacean/dsl-ir';

const imported = convertGEToIR(geScene, { frameRate: 30 });
const editable = convertIRToDSL(imported.scene);

const nextDSL = await editDSL(editable.dsl); // 사용자 또는 모델이 수정

if (validateDSL(nextDSL).result === 'fail') {
  throw new Error('Invalid DSL');
}
const restored = convertDSLToIR(nextDSL, { preservedData: editable.preservedData });
const gePreserved = updateGEToIRPreservedData(imported.scene, restored.scene, imported.preservedData);
const output = convertIRToGE(restored.scene, { preservedData: gePreserved });
```

- `imported.preservedData`(GE sidecar)와 `editable.preservedData`(DSL sidecar)는 생성한 장면과 함께 저장하고,
  다른 장면에서 재사용하지 않습니다.
- DSL 쓰기로 새 IR을 얻으면 반드시 먼저 `updateGEToIRPreservedData`로 GE sidecar를 조정하고 GE를 출력합니다.
- 모델 출력은 `validateDSL` 통과 후 변환합니다. 실패하면 조용히 대체하지 말고 문제 목록을 모델에 돌려줘 수정합니다.
- 필요한 필드만 수정하고 나머지 레이어는 sidecar가 복원하게 하면 원래 GE 의미를 최대한 유지할 수 있습니다.
- `convertDSLToIR`의 `onChange` / `onWarning` 콜백으로 실제 반영한 편집을 감사할 수 있습니다.
- GE와 DSL 패키지는 서로 의존하지 않고 앱 계층이 연결합니다. sidecar는 별도 필드에 저장해 각각 해당 어댑터에만 전달합니다.

## 용도 3: SVG 벡터 애니메이션과 이미지·텍스트 레이어

- 재생하려면 `convertSVGToGE`로 GE를 출력하고 `warnings` 확인 후 플레이어에 전달합니다.
- 계속 편집하려면 `convertSVGToIR`을 호출하고 DSL 편집 경로를 사용합니다.
- 레이어로 나누어 전달하려면 `convertSVGToLayers`를 사용하고 이미지는 `loadImage`로 통합해서 읽으며 인증과 캐시를 처리합니다.
- 브라우저 정적 출력은 지원 도형을 PNG로 베이크할 수 있습니다. 배열 순서를 유지하고 경고를 확인하며 `rasterScale`로 출력 해상도를 선택합니다.
  Node는 이 브라우저 래스터화 경로를 제공하지 않습니다.
- 동적 SVG 길이는 SMIL 활성 구간에서 가져옵니다. 정적 SVG는 기본값에 의존하지 말고 `durationSeconds`를 명시합니다.
- GE 장면 폰트는 런타임에서 사용 가능해야 하며 `fonts` 옵션으로 주입합니다.

## 용도 4: 웹 페이지를 Figma로 복원하기

- `viewport`를 고정하고 불필요한 스크립트를 끈 뒤 리소스를 ZIP이나 가상 프로젝트에 넣습니다. Node 추출은 `networkPolicy: 'offline'`도 지원하지만,
  브라우저 API에는 대응하는 오프라인 설정이 없습니다.
- 브라우저 출력은 폰트 바이트나 Local Font Access 권한을 제공합니다. 브라우저 `.fig` 생성은 기본적으로 보이는 글자의 글리프 누락을 거부합니다.
  측정 위치를 보존하려면 스냅샷 레이아웃을 사용하고 재배치가 필요할 때만 Auto Layout을 켭니다.
- 파일 생성 후 `result.validation`을 확인하고 `result.bytes`를 기록합니다.
- 상호작용과 CSS 애니메이션은 복원되지 않습니다. 디자인 스냅샷으로 사용합니다.
- Node.js는 루트 진입점, 브라우저는 `@galacean/html2figma/browser`를 사용하며 브라우저에 Playwright 경로를 포함하지 않습니다.

## 용도 5: Figma 디자인을 GE로 변환하기

```ts
const { message, images } = decodeFigFile(figBytes);
const result = convertFigmaToEffects(message, {}, images);

if (result.issues.length > 0) {
  console.warn(result.issues);
}
```

이 패키지는 개발 중입니다. 업데이트마다 같은 대표 `.fig`로 회귀 검사하고 레이아웃, 텍스트, 효과의 근사 항목을 살펴봅니다.
웹 페이지부터 런타임까지 필요하면 앱이 `html2figma`와 `figma2ge`를 명시적으로 연결하며 한 번의 무손실 변환을 기대하지 않습니다.

## 용도 6: Shader를 절차적 배경으로 쓰기

- 단일 패스 fragment shader와 WebGL 1.0 구문을 유지하고 먼저 대상 GE Runtime에서 컴파일을 확인합니다.
- `uniformOverrides`로 조정값을 노출하고 `channelTextures`로 이미지 텍스처를 연결합니다. `result.uniforms`로 매개변수 패널을 생성할 수 있습니다.
- 기본 5초와 512×512에 의존하지 말고 `duration`, `previewSize`, `endBehavior`를 명시합니다.

```ts
const result = convertShaderToGE(fragmentSource, {
  duration: 8,
  previewSize: [1080, 1080],
  uniformOverrides: { uSpeed: 1.5 },
});
```

## 공통 개발 습관

| 습관 | 이유 |
| --- | --- |
| 항상 진단, 경고, issues 읽기 | 변환 성공이 의미의 무손실을 보장하지 않음 |
| 편집 기준을 별도로 저장 | GE/IR/DSL 어댑터는 입력을 보존하지만 Node HTML 출력은 전달된 노드의 폰트 소스를 갱신 |
| sidecar와 대응 결과 함께 저장 | 보존 데이터는 장면과 일대일 대응 |
| 작고 안정적인 예제로 회귀 검사 | 일괄 회귀로 업데이트 차이를 발견 |
| 공개 진입점에서만 가져오기 | 내부 경로는 안정적인 계약에 포함되지 않음 |
| 대상 플레이어에서 픽셀 검증 | 검증 통과가 렌더링 일치를 뜻하지 않음 |

자세한 용도: [DSL 편집 가이드](../dsl-editing/), [Shader에서 GE로 변환하기](../shader-to-ge/), [디자인 파일과 웹 페이지 가져오기](../design-to-ge/).

다음은 [문제 해결](../troubleshooting/), 이어서 [로컬 워크벤치 체험](../playground/)입니다.
