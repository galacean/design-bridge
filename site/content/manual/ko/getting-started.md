# 빠른 시작

Design Bridge는 조합 가능한 TypeScript 변환 라이브러리입니다. 입력에 맞는 패키지를 선택하고 Animation IR을 공통 중간 형식으로 사용합니다.

## 설치

Node.js 24 이상이 필요합니다. 앱은 필요한 패키지만 설치할 수 있으며 이 저장소 개발에는 pnpm 10을 사용합니다.

```bash
pnpm add @galacean/lottie2ir @galacean/ge-ir
```

## 첫 변환

```ts
import { convertLottieToIR } from '@galacean/lottie2ir';
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertLottieToIR(lottieJSON);
const effects = convertIRToGE(result.scene);
console.info(result.diagnostics, effects.scene);
```

`lottieJSON`은 Lottie 애니메이션 객체입니다. diagnostics를 확인한 뒤 결과를 저장하거나 재생합니다.

## 패키지 선택

| 입력 | 목표 | 패키지 |
| --- | --- | --- |
| Lottie JSON / ZIP | GE | `@galacean/lottie2ir` + `@galacean/ge-ir` |
| SVG | GE, IR 또는 정적 레이어 | `@galacean/svg2ir` |
| 기존 GE | 편집 가능한 DSL / IR | `@galacean/ge-ir` + `@galacean/dsl-ir` |
| HTML / CSS | Figma | `@galacean/html2figma` |
| Figma `.fig` | GE | `@galacean/figma2ge` |
| GLSL fragment shader | GE | `@galacean/shader2ge` |

## 권장 읽기 순서

1. [변환 경로](../conversion/): 여덟 패키지와 경로를 파악하고 필요한 것을 고릅니다.
2. [Animation IR 모델](../animation-ir/), [Animation IR 만들기](../author-animation-ir/): 공통 데이터 모델을 이해합니다.
3. [Lottie와 SVG 가져오기](../import-animation/), [Shader에서 GE로 변환하기](../shader-to-ge/), [디자인 파일과 웹 페이지 가져오기](../design-to-ge/): 입력별 경로를 고릅니다.
4. [DSL 편집 가이드](../dsl-editing/), [충실도를 유지하는 편집](../fidelity-editing/): GE ↔ IR ↔ DSL 왕복 편집을 배웁니다.
5. [모범 사례](../best-practices/), [문제 해결](../troubleshooting/): 권장 방법을 적용하고 현상으로 문제를 찾습니다.
6. [로컬 워크벤치 체험](../playground/), [실행 환경과 제한](../runtime-and-limits/): 실시간 디버깅과 실행 경계를 알아봅니다.

[convertLottieToIR](../../api/lottie2ir/current/convertLottieToIR/)의 입력 계약도 직접 볼 수 있습니다.
