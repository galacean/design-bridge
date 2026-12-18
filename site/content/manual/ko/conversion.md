# 변환 경로

Design Bridge는 애니메이션 모델, 디자인 파일, Shader 연동을 위한 여덟 독립 패키지입니다. 입력과 목표에 따라 선택하며,
모든 소재를 Animation IR로 먼저 바꿀 필요는 없습니다.

## 기능 개요

| 패키지 | 변환 방향 | 주요 용도 |
| --- | --- | --- |
| `@galacean/animation-ir` | 소스 독립 2차원 애니메이션 모델 | 형식, 키프레임, 모델 검증. IR의 유일한 기준 |
| `@galacean/lottie-ir` | JSON / ZIP → IR → JSON | 지원되는 Lottie 레이어와 애니메이션 가져오기 및 내보내기 |
| `@galacean/svg2ir` | SVG → IR / GE / 정적 레이어 | 벡터 입력, 장면 출력, 이미지·텍스트 분리 |
| `@galacean/ge-ir` | GE ↔ IR | Galacean Effects JSONScene 해석·생성 |
| `@galacean/dsl-ir` | DSL ↔ IR | 편집 가능한 표현, 검증, 충실도 유지 재조립 |
| `@galacean/html2figma` | HTML / CSS → Figma | Figma Scene, 클립보드, `.fig` 생성 |
| `@galacean/figma2ge` | Figma `.fig` → GE | 디자인 파일 디코딩 및 GE 장면 생성. 개발 중 |
| `@galacean/shader2ge` | GLSL fragment shader → GE | 전체 화면 재질, 텍스처, 타임라인 구성 |

화살표는 제공하는 변환 방향이며 모든 기능의 무손실을 보장하지 않습니다. 진단, 보존 데이터, 대상 환경이 실제 결과를 결정합니다.

## 입력에서 IR로

Lottie는 [convertLottieToIR](../../api/lottie-ir/current/convertLottieToIR/), SVG는 [convertSVGToIR](../../api/svg2ir/current/convertSVGToIR/), GE는 [convertGEToIR](../../api/ge-ir/current/convertGEToIR/)를 사용합니다. 각 결과의 진단은 정규화·삭제·미지원 의미를 설명합니다.

## GE, IR, DSL 양방향 편집

`GE ↔ IR ↔ DSL`의 각 단계에 독립 API가 있습니다.

- GE → IR: [convertGEToIR](../../api/ge-ir/current/convertGEToIR/).
- IR → GE: [convertIRToGE](../../api/ge-ir/current/convertIRToGE/).
- IR → DSL: [convertIRToDSL](../../api/dsl-ir/current/convertIRToDSL/).
- DSL → IR: [convertDSLToIR](../../api/dsl-ir/current/convertDSLToIR/).

GE와 DSL 변환기는 서로 의존하지 않고 앱이 IR로 명시적으로 조합합니다. 편집할 때 DSL과 `IRToDSLPreservedData`를
짝지어 저장하고 GE 전용 의미는 `GEToIRPreservedData`로 관리합니다. 양방향 변환이 임의 편집 후 완전한 복원을 뜻하지는 않습니다.

새 합성에 기존 파티클 시스템을 놓을 때 `convertDSLToIR`은 `particleSources`를 받고 `sourceInstances`를 반환합니다.
대응하는 원래 GE 가져오기 결과와 ID 매핑을 `sources`로 `convertIRToGE`에 전달합니다.
배치 요건과 전체 예시는 [DSL 편집 가이드](../dsl-editing/)를 참고하세요.

```ts
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertIRToGE(scene);
console.info(result.scene, result.diagnostics);
```

GE 출력은 JSONScene이며 호환 Galacean Effects 플레이어에 전달합니다. 전체 편집 과정은 [충실도를 유지하는 편집](../fidelity-editing/)을 참고하세요.

[KiwiBeat 선물 상자 예제](../kiwi-beat/)에서는 같은 DSL을 Lottie와 GE로 내보내는 방법을 설명합니다.

## HTML / CSS에서 Figma로

웹 페이지에서 디자인 데이터를 복원하려면 `@galacean/html2figma`를 사용하며 Animation IR은 필요 없습니다.
렌더링한 레이아웃, 텍스트, 이미지, 지원 스타일을 추출하고 Figma Scene, 클립보드 콘텐츠, `.fig`를 출력합니다.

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

`result.validation`을 확인한 뒤 `result.bytes`를 사용합니다. 루트 진입점은 Node.js용이며 Playwright Chromium에 의존합니다.
브라우저는 `@galacean/html2figma/browser`로 추출하고 `/browser/file` 또는 `/browser/clipboard`로 결과 데이터를 만듭니다.
HTML 문자열, Document, 리소스가 있는 가상 프로젝트/ZIP은 진입점이 다릅니다. 자세한 내용은
[html2figma API](../../api/?package=html2figma).

`.fig`는 기본적으로 스냅샷 레이아웃을 사용합니다. 브라우저 출력은 글리프 경로 인코딩을 지원하고 기본적으로 보이는 텍스트의 완전한 글리프를 요구합니다.
폰트 바이트나 Local Font Access 권한을 제공해야 합니다. 환경별 기본값, 폰트 설정, 클립보드 흐름은 [디자인 파일과 웹 페이지 가져오기](../design-to-ge/)를 참고하세요.

페이지 스냅샷이므로 JavaScript 상호작용, CSS 애니메이션 타임라인, 앱 로직을 Figma 동작으로 바꾸지 않습니다.
텍스트는 편집 가능하지만 폰트, 리소스, CSS 지원 범위가 결과에 영향을 줍니다. 입력 스크립트, 네트워크, 파일 접근 권한은 호출자가 관리합니다.
스크립트 비활성화나 네트워크 오프라인은 로컬 파일의 완전한 격리가 아닙니다.

## Figma 디자인 파일에서 GE로

`.fig`를 애니메이션 런타임에 넣으려면 독립 패키지 `@galacean/figma2ge`를 사용합니다.

```ts
import { convertFigmaToEffects, decodeFigFile } from '@galacean/figma2ge';

const { message, images } = decodeFigFile(figBytes);
const result = convertFigmaToEffects(message, {}, images);
```

`figBytes`는 호출자가 제공한 `.fig` 파일 바이트입니다. `result.issues` 확인 후 `result.scene`을 호환 플레이어에 전달합니다.
아직 개발 중이므로 일부 레이아웃, 효과, 텍스트, 컴포넌트를 근사·생략하며 Figma URL / API 가져오기는 포함하지 않습니다.
패키지 내부 Figma IR을 사용하며 Animation IR은 아닙니다.

`HTML / CSS → Figma → GE`는 앱이 두 패키지를 명시적으로 연결해야 하며, 웹에서 런타임으로 한 번에 무손실 변환하는 기능은 아닙니다.
[figma2ge README](https://github.com/galacean/design-bridge/blob/main/packages/figma2ge/README-zh_CN.md)를 참고하세요.

## GLSL Shader에서 GE로

기존 절차적 시각 효과는 `@galacean/shader2ge`로 GE JSONScene을 직접 생성하며 IR로 먼저 변환할 필요가 없습니다.
GE 형식 `main()`과 `mainImage` 프래그먼트 셰이더를 받아 전체 화면 Quad, Shader, 재질, 타임라인을 생성합니다.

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

`result.scene` 사용 전에 `result.diagnostics`를 확인합니다. 변환에는 플레이어가 필요 없지만 재생에는 호환 GE Runtime과
WebGL 1.0이 필요합니다. 지원 이미지 텍스처와 일부 uniform은 설정할 수 있고 미지원 값은 경고나 대체가 발생할 수 있습니다.

고정 전체 화면 지오메트리의 단일 패스 fragment shader용이며 GLSL ES 3.0, 사용자 정의 버텍스 셰이더,
피드백 버퍼, 다중 패스 구성은 지원하지 않습니다. GPU 컴파일과 런타임 검증을 대신하지도 않습니다.
[shader2ge API](../../api/?package=shader2ge)를 참고하세요.

## 조합과 검증

먼저 입력과 목표를 고른 뒤 필요한 패키지를 설치합니다. 진단과 대응 sidecar를 유지하고 대상 플랫폼의 폰트, 리소스,
실행 환경을 확인합니다. 구조 검증 통과가 픽셀 일치를 보장하지 않습니다. 전체 실행 경계는 [실행 환경과 제한](../runtime-and-limits/)을 참고하세요.
