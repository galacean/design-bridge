# 로컬 워크벤치에서 체험하기

사이트는 문서와 정적 코드 예제만 제공합니다. 변환을 실행하고 조정하며 렌더링을 보려면 소스 저장소의
`web-packages` 워크벤치를 사용합니다. Vite + React 로컬 디버깅 앱이며 npm 라이브러리로 배포하지 않습니다.

## 시작

Node.js 24+와 pnpm 10+가 필요합니다.

```bash
git clone https://github.com/galacean/design-bridge.git
cd design-bridge
pnpm install
pnpm dev
```

`http://localhost:8080`을 엽니다. 워크벤치에는 프로덕션 빌드 명령이 없으며 개발 서버로만 사용합니다.

Node/Playwright HTML 추출 경로를 사용하면 Chromium을 한 번 별도 설치합니다.

```bash
pnpm --filter @galacean/html2figma exec playwright install chromium
```

## 목표에 맞는 페이지 선택

| 목표 | 열기 | 설명 |
| --- | --- | --- |
| Lottie를 GE로 변환하고 미리보기·동영상 출력 | `/lottie2ge` | 처음 체험하기 좋은 페이지 |
| DSL 편집 및 GE 미리보기 | `/dsl2ge` | 온라인 미리보기와 JSON 출력 |
| GLSL Shader 디버깅 | `/shader2ge` | 편집, 조정, GE 미리보기 |
| 웹 페이지를 Figma 데이터로 변환 | `/html2figma` | ZIP / HTML → Figma Scene, 클립보드, `.fig` |
| `.fig` 가져오기 | `/figma2ge` | 디코딩, 변환, 장면 미리보기 |
| GE의 DSL 또는 IR 편집 | `/ge2dsl-bundle`, `/ir-editing` | 분리, 편집, 충실도 유지 재조립 |
| 왕복 충실도 검증 | `/ge2ir`, `/ge2dsl` | GE 왕복 비교 |
| 렌더링 차이 비교 | `/frame-test` | Lottie와 GE 프레임별 비교 |
| SVG 렌더링 비교 | `/svg-frame-test` | SVG와 GE 비교, 미리보기, 출력 |
| 일괄 프레임 회귀 | `/auto-frame-test`, `/ge-auto-frame-test`, `/svg-auto-frame-test` | Lottie, GE 왕복 또는 SVG |
| DSL 검증 | `/dsl-validator` | 형식과 의미 검사 |

## 권장 학습 순서

1. `/lottie2ge`: Lottie를 로드해 결과와 진단을 보고 [Lottie와 SVG 가져오기](../import-animation/)와 비교합니다.
2. `/ir-editing` 또는 `/ge2dsl-bundle`: GE를 편집 가능한 데이터로 분리하고 재조립해 [충실도를 유지하는 편집](../fidelity-editing/)을 이해합니다.
3. `/frame-test`: 같은 소재의 원본 형식과 GE 출력을 비교하며 근사와 삭제를 판단합니다.
4. `/shader2ge`, `/html2figma`, `/figma2ge`: 필요에 따라 다른 경로도 체험합니다.

## 로컬 입력과 출력

다음 경로는 모두 `web-packages/` 기준입니다. GE, DSL, Lottie 선택기는 목록의 HTTP(S) JSON URL을 읽으며 로컬 입력 디렉터리는 검색하지 않습니다.

| 경로 | 용도 |
| --- | --- |
| `tests/fixtures/lottie/urls.txt` | Lottie 변환, 프레임 비교, 일괄 회귀 |
| `tests/fixtures/ge/urls.txt` | GE 왕복, DSL / IR 편집 |
| `tests/fixtures/dsl/urls.txt` | DSL → GE와 형식 검증 |
| `tmp/dsl-input` | GE → DSL 일괄 출력, DSL 선택기에 추가되지 않음 |
| `tmp/output` | 변환 후 저장한 장면과 이미지 |
| `tmp/html-input` | HTML/ZIP 임시 업로드, API가 정리 |

줄마다 URL 하나를 적으며 빈 줄과 중복은 무시합니다. 빈 목록은 입력을 선택하지 않고 목록 누락·잘못된 URL은 오류를 냅니다.
브라우저 읽기는 CORS를 충족해야 합니다. 지원하는 일회성 로컬 가져오기는 파일 선택기를 사용할 수 있습니다.
SVG 비교는 `tmp/svg_input`, `tmp/svg_dynamic_tests/`의 로컬 예제를 사용하며 `tmp/` 출력은 Git에서 무시합니다.

위 설치 명령은 Node HTML 추출용 Chromium을 준비합니다. 프레임 회귀 CLI는 로컬 Chrome, Chromium, Edge를 사용하며,
자동 검색 실패 시 `CHROME_EXECUTABLE`을 설정합니다. 워크벤치와 로컬 파일 API는 개발 기기에서만 사용합니다.

## 직접 만든 변환 디버깅

- `packages/*/src` 수정 후 개발 서버는 workspace 소스를 사용하므로 먼저 빌드할 필요가 없습니다.
- 페이지에서 재현한 뒤 최소 입력을 해당 패키지의 테스트 fixture로 저장합니다.
- 개별 패키지 테스트 실행: `pnpm --filter @galacean/lottie-ir test`.
- 자세한 페이지, 일괄 API, 디렉터리 규칙은 저장소의
  [web-packages README](https://github.com/galacean/design-bridge/blob/main/web-packages/README-zh_CN.md).

차이가 나면 먼저 [실행 환경과 제한](../runtime-and-limits/), 다음으로 [API 참조](../../api/)에서 계약을 확인합니다.
