## Design Bridge가 해결하는 문제

애니메이션과 디자인 소재는 Lottie, SVG, Figma, HTML, Shader, Galacean Effects(GE) 등의 형식에 흩어져 있으며,
각자 데이터 모델이 있어 형식 쌍마다 변환을 직접 구현하기 쉽습니다. Design Bridge는
원본에 독립적인 중간 형식 **Animation IR**과 사람·AI가 편집하기 쉬운 **DSL**을 도입합니다.

![Lottie와 SVG를 Animation IR로 가져오고 IR과 GE, DSL을 양방향으로 변환합니다. SVG 정적 레이어 출력, GLSL, HTML/Figma는 각각 독립적인 직접 변환 경로를 사용합니다.](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/TeENQ7peDd0AAAAAQIAAAAgADuimAQFr/original)

각 패키지는 한 단계만 담당하고 앱이 필요에 따라 조합합니다. 새 애니메이션 어댑터는 IR을 재사용하고 Shader와 디자인 파일은 각자의 직접 변환 경로를 사용합니다.

## 적합한 용도

| 목표 | 권장 경로 | 읽을 문서 |
| --- | --- | --- |
| Lottie를 Galacean Effects에서 사용 | `lottie-ir` → `ge-ir` | [Lottie와 SVG 가져오기](./import-animation/) |
| SVG를 애니메이션 장면 또는 정적 레이어로 변환 | `svg2ir` | [Lottie와 SVG 가져오기](./import-animation/) |
| 코드로 애니메이션 생성·편집 | `animation-ir` | [Animation IR 만들기](./author-animation-ir/) |
| 텍스트나 이미지로 애니메이션 만들기 | KiwiBeat → DSL → IR | [KiwiBeat로 애니메이션 만들기](./kiwi-beat/) |
| 사용자·AI가 DSL로 기존 GE 변경 | `ge-ir` + `dsl-ir` | [DSL 편집 가이드](./dsl-editing/), [충실도를 유지하는 편집](./fidelity-editing/) |
| GLSL 효과를 GE 재질로 사용 | `shader2ge` | [Shader에서 GE로 변환하기](./shader-to-ge/) |
| 웹 페이지를 편집 가능한 디자인으로 복원 | `html2figma` | [디자인 파일과 웹 페이지 가져오기](./design-to-ge/) |
| Figma 디자인을 애니메이션 런타임에 연결 | `figma2ge` | [디자인 파일과 웹 페이지 가져오기](./design-to-ge/) |
| 변환 결과가 예상과 다름 | — | [문제 해결](./troubleshooting/) |

## 5분 만에 시작

설치 후 두 번 호출하면 Lottie → GE 변환을 완료합니다.

```ts
import { convertLottieToIR } from '@galacean/lottie-ir';
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertLottieToIR(lottieJSON);
const effects = convertIRToGE(result.scene);

console.info(result.diagnostics, effects.scene);
```

`convertLottieToIR`은 동기 함수입니다. 두 결과의 `diagnostics`는 어떤 의미를 보존하고,
정규화·삭제·미지원으로 처리했는지 알려줍니다. **저장·재생 전에 진단을 확인**하는 것은 모든 변환기의 기본 사용 습관입니다.
전체 설치와 패키지 선택은 [빠른 시작](./getting-started/)을 참고하세요.

## 사용 전 알아둘 원칙

- **무손실을 약속하지 않음**: 화살표는 지원 방향일 뿐 모든 소재의 완전한 복원을 뜻하지 않습니다. 입력, 진단, 대상 환경이 결과를 결정합니다.
- **IR은 중심이지만 필수 경유지는 아님**: HTML → Figma, Figma → GE, Shader → GE는 Animation IR을 지나지 않습니다. 입력과 목표에 가장 짧은 경로를 고릅니다.
- **편집은 보존 경로 사용**: DSL과 DSL sidecar를 짝지어 저장하고 독립 GE sidecar도 유지합니다. IR 편집 후 GE sidecar를 먼저 조정하고 GE를 내보냅니다.
- **브라우저와 Node.js 기능이 다름**: 핵심 변환은 브라우저에서 가능하지만 `html2figma` 루트 등은 Node.js와 Playwright가 필요합니다. [실행 환경과 제한](./runtime-and-limits/)을 참고하세요.

## 학습 경로 선택

1. **빠른 연동**: [빠른 시작](./getting-started/) → [Lottie와 SVG 가져오기](./import-animation/) → [모범 사례](./best-practices/). 기존 소재를 신속하게 GE로 변환합니다.
2. **모델 이해**: [변환 경로](./conversion/) → [Animation IR 모델](./animation-ir/) → [Animation IR 만들기](./author-animation-ir/). 확장 개발이나 프로그래밍 생성에 적합합니다.
3. **편집과 쓰기**: [DSL 편집 가이드](./dsl-editing/) → [충실도를 유지하는 편집](./fidelity-editing/) → [모범 사례](./best-practices/). 편집기 구축이나 AI 변경 연동에 적합합니다.
4. **디자인과 Shader**: [디자인 파일과 웹 페이지 가져오기](./design-to-ge/), [Shader에서 GE로 변환하기](./shader-to-ge/).

왼쪽 목차에 학습 순서대로 전체 페이지가 있습니다. 정확한 함수 시그니처는 [API 참조](../api/)를 사용하세요.

## 로컬에서 실시간 체험

매뉴얼의 코드는 정적 예시입니다. 실제 소재를 올려 변환 결과를 보고 디버깅하려면 소스 저장소를 복제하고,
`pnpm install && pnpm dev`로 `web-packages` 워크벤치를 시작합니다(기본 `http://localhost:8080`).
페이지 진입점, 입력 목록, 디버깅 권장은 [로컬 워크벤치 체험](./playground/)을 참고하세요.
