# 문제 해결

현상에 따라 원인을 찾습니다. 먼저 진단을 읽으세요. 변환기가 변경 위치와 이유를 직접 설명합니다.

## 진단 빠른 참조

| 소스 | 위치 | 확인할 내용 |
| --- | --- | --- |
| `lottie-ir`, `ge-ir`, `dsl-ir` | `diagnostics[]` | `severity`, `action`(`normalized` / `approximated` / `dropped` / `unsupported`), `path` |
| `svg2ir` | `warnings[]` | 축소되거나 삭제된 SVG 기능 |
| `shader2ge` | `diagnostics[]` | `code`와 `severity`; **error 먼저 처리** |
| `figma2ge` | `issues[]` | warning과 error, 노드 위치는 `debugMap` |
| `html2figma` | `diagnostics`, `validation` | 리소스 누락, 파일 구조 검증 |
| `animation-ir` | `validateIRScene`의 `errors` / `warnings` | 안정적인 `code`, `path`, `layerId` |
| `dsl-ir` | `validateDSL`의 `errors` / `warnings` | `code`, `path`, `layerId` |

## 변환 실패(예외)

| 현상 | 가능한 원인 | 조치 |
| --- | --- | --- |
| `LottieConverterError` | `INVALID_LOTTIE_JSON`, `ZIP_PARSE_FAILED`, `ZIP_JSON_NOT_FOUND`, `IR_VALIDATION_FAILED`, `CONVERT_PIPELINE_FAILED` | `error.code`로 구분하고 `details` 읽기. ZIP에 Lottie JSON 필요 |
| DSL → IR 예외 | 잘못된 DSL, 보존 데이터 불일치 | 먼저 `validateDSL`; `preservedData`가 같은 장면 것인지 확인 |
| IR → GE 예외(파티클) | 신뢰할 GE 보존 데이터 없음 | 대응하는 `preservedData` 또는 `sources`로 원본 가져오기 결과와 인스턴스 ID 매핑 전달 |
| `particleSources` 배치 예외 | 대상 지오메트리 또는 소스 연결이 잘못됨 | 루트 파티클 말단 노드, 정적 배치, XY 균일 배율을 사용하고 한 시스템 또는 완전한 결합 그룹 연결 |
| GE → IR 예외 | 진입 합성 누락, 필수 데이터가 잘못됨 | JSONScene의 `compositions` 확인 |
| `.fig` 디코딩 실패 | Figma ZIP이 아니거나 압축 데이터 손상 | `canvas.fig` 포함 확인 후 `make verify-fig`로 검사 |

## 변환 성공 후 결과가 다름

| 현상 | 원인 | 조치 |
| --- | --- | --- |
| IR/GE 결과에서 이미지·폰트가 안 보임 | 상대 경로 미해결, IR/GE는 리소스를 읽지 않음 | 절대 `resourceBaseUrl` 또는 ZIP / Data URL을 쓰고 런타임 로드 마련 |
| 폰트가 디자인과 다름 | 시스템 폰트는 환경에 의존 | 폰트 리소스 제공. 검증 시 `IR_ASSET_FONT_SYSTEM_PORTABILITY` 경고 |
| 효과 누락 또는 변형 | `dropped` / `approximated` / `unsupported` 진단 | `path`로 찾아 디자인을 수정하거나 근사 허용 |
| GE 왕복 후 일부 속성 누락 | GE 보존 데이터 미전달 또는 IR 수정 후 sidecar 미조정 | `preservedData` 전달. IR 수정 시 먼저 `updateGEToIRPreservedData` |
| DSL 편집 미반영 | 레이어 추가·형식 변경 등 보존 쓰기 미지원 | `onWarning` 확인 후 IR에서 처리 |
| 레이어 순서가 다름 | 배열 순서를 가림 순서로 해석 | IR은 배열의 painter order, DSL은 초기 `position.z` |
| 시간이 다름 | 초와 프레임 혼동 | IR은 프레임(합성마다 프레임률 독립), DSL과 GE는 초 |
| 길이가 예상보다 길거나 짧음 | 합성과 레이어의 `endBehavior` 차이 | `loop` / `freeze` / `destroy` 명시 |
| 검증 통과 후에도 렌더링 차이 | 구조 유효성과 픽셀 일치는 다름 | 대상 플레이어의 폰트, 리소스, 버전 확인 |
| Node SVG 정적 도형 누락 | 베이크에 브라우저 SVG와 Canvas 필요 | 브라우저에서 출력하고 경고 및 `rasterScale` 작업 크기 상한 확인 |
| Lottie 텍스트 편집 불가 | 지원하는 내장 글리프가 도형화됨 | 편집이 필요하면 폰트 텍스트 소스를 유지하고 글리프 대체 진단 확인 |

## Shader

| 현상 | 조치 |
| --- | --- |
| `SHADER_VERSION_UNSUPPORTED` | GLSL ES 1.0의 `varying`, `gl_FragColor`, `texture2D` 사용 |
| `SHADER_MAIN_MISSING` / `SHADER_OUTPUT_MISSING` | `main()`에서 `gl_FragColor` 기록 또는 `mainImage` 제공 |
| 재생 시 shader 컴파일 오류 | 전체 GLSL 컴파일을 하지 않음. 대상 기기에서 구문과 정밀도 검사 |
| 외부 값 지정 무효 | `UNIFORM_OVERRIDE_*` 진단 확인. `vec2`/`vec3` 대신 `vec4` 사용 |
| 텍스처가 흰색 | `TEXTURE_FALLBACK_USED`: URL, CORS, 입력 형식 확인 |

## HTML → Figma

| 현상 | 조치 |
| --- | --- |
| Node 추출 실패 | Playwright Chromium 설치와 `timeoutMs`, `maxInputBytes` 확인 |
| 리소스 누락 | `RESOURCE_NOT_FOUND` 확인 후 ZIP / VirtualProject에 로컬 리소스 포함 |
| 브라우저 `.fig` 출력 시 글리프 누락 | 맞는 `fonts` 바이트 또는 Local Font Access 권한 제공. 기본적으로 글리프 범위 검사 |
| 두 환경의 텍스트 측정 차이 | 둘 다 글리프 경로 지원. 패밀리, 굵기, 스타일, 폰트 바이트, 조형을 맞추고 검증 경고 확인 |
| 텍스트가 이미지가 됨 | `TEXT_RASTERIZED` 확인. 컬러 emoji와 활성화한 합성 폰트는 텍스트 편집성을 잃음 |
| 가져온 후 레이아웃 변화 | `.fig` 기본은 `snapshot`. 흐름 레이아웃 추론이 필요할 때만 `auto-layout` |
| 애니메이션 없음 | 페이지 스냅샷만 수행하고 애니메이션·상호작용은 복원하지 않음 |

## 환경과 빌드

| 현상 | 조치 |
| --- | --- |
| 설치 거부 | pnpm 필수. Node 24 이상, pnpm 10 이상 |
| 워크벤치에서 GE/DSL/Lottie 목록 없음 | 해당 `web-packages/tests/fixtures/<format>/urls.txt`에 HTTP(S) JSON URL을 넣고 CORS와 목록 오류 확인 |
| 브라우저에 Node 전용 API 포함 | 각 패키지 browser 하위 진입점을 쓰고 Playwright 경로는 포함하지 않음 |

해결하지 못하면 최소 입력, 진단 출력, 패키지 버전을 저장하고 워크벤치에서 재현한 뒤 [issue 등록](https://github.com/galacean/design-bridge/issues)을 합니다.
[실행 환경과 제한](../runtime-and-limits/)도 참고하세요.
