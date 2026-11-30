# 디자인 파일과 웹 페이지 가져오기

이 장은 Animation IR과 독립적인 HTML/CSS → Figma(`@galacean/html2figma`)와 Figma `.fig` → GE(`@galacean/figma2ge`)를 다룹니다.
둘 다 명시적으로 연결해야 하며, 한 번에 무손실로 변환하는 경로는 아닙니다.

## HTML / CSS → Figma

### 진입점 선택

| 실행 환경 | 가져오기 경로 | 설명 |
| --- | --- | --- |
| Node.js | `@galacean/html2figma` 또는 `/node` | Playwright Chromium 기반, 로컬 파일 읽기 가능 |
| 브라우저 | `@galacean/html2figma/browser` | iframe과 `Document` 기반, Node.js 불필요 |
| 브라우저 ZIP | `@galacean/html2figma/browser/zip` | ZIP → `VirtualProject` |
| 브라우저 출력 | `@galacean/html2figma/browser/clipboard`, `/browser/file` | 클립보드, `.fig` 다운로드 |

### Node.js: HTML 파일 → `.fig`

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

사용 프로젝트에서 먼저 `pnpm exec playwright install chromium`을 실행합니다. `extractSceneDocument`는 추출 진단을 보존하며,
`extractScene`은 장면 루트 노드만 반환합니다. 둘 다 두 번째 인수가 `true`이면 HTML 문자열을 받습니다.
구조 검증 실패 시 파일 생성이 예외를 던집니다. 성공해도 반환된 경고를 확인해야 합니다.

### 브라우저: HTML 문자열 또는 ZIP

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

도형만 있는 이 예시는 폰트 설정이 필요 없습니다. 파일 선택기로 얻은 ZIP `file`은 로컬 CSS, 이미지, 폰트를 제공할 수 있습니다.

```ts
import { extractSceneDocumentFromProject } from '@galacean/html2figma/browser';
import { createVirtualProjectFromZip } from '@galacean/html2figma/browser/zip';

const project = await createVirtualProjectFromZip(file, { entryPath: 'index.html' });
const projectDocument = await extractSceneDocumentFromProject(project, { scriptPolicy: 'disabled' });
```

프로젝트 리소스 누락은 `diagnostics`에 `RESOURCE_NOT_FOUND`로 보고됩니다. 같은 `createFigmaFileFromSceneDocuments`로
`projectDocument`를 내보냅니다. Node 루트 진입점에는 별도의 `extractSceneDocumentFromProject`가 있습니다.

### 레이아웃, 폰트, 클립보드

`.fig`는 기본적으로 `layoutMode: 'snapshot'`을 사용해 측정한 위치와 크기를 유지합니다. `layoutMode: 'auto-layout'`은 재배치 가능한 레이아웃을 추론하므로
모양이 달라질 수 있습니다. 클립보드 생성은 Auto Layout을 추론합니다.

브라우저는 실제 글리프 경로 인코딩을 지원합니다. 페이지 렌더링 CSS와 일치하는 폰트 바이트를 제공하거나, 지원하는 Chromium 브라우저에서
사용자 허가와 HTTPS / localhost 환경으로 Local Font Access를 사용합니다. `localFontAccess`는 `auto`(기본), `disabled`, `required`를 지원합니다.
폰트를 `fontBytes`로 읽은 경우:

```ts
const result = await createFigmaFileFromSceneDocuments(extracted, {
  fonts: [{ family: 'Brand Sans', bytes: fontBytes, weight: 400 }],
  localFontAccess: 'disabled',
  requireTextGlyphs: true,
});
```

문서는 같은 폰트 패밀리, 굵기, 스타일을 사용해야 하며 추출 전에 CSS 폰트를 로드해야 합니다.

| `.fig` 내보내기 환경 | 보이는 텍스트의 글리프 누락 시 기본 동작 | 옵션 |
| --- | --- | --- |
| Node.js | 경고, 대체 글리프를 사용할 수 있음 | `requireTextGlyphs: true`로 누락 거부 |
| 브라우저 | 필수 글리프 누락 거부 | `requireTextGlyphs: false`로 편집 가능한 텍스트 대체 허용 |

대체 허용은 Figma에서의 표시나 레이아웃 일치를 보장하지 않습니다. 가로 왼쪽→오른쪽 텍스트의 컬러 emoji는 이미지로 캡처할 수 있습니다.
추출 시 `rasterizeSyntheticText: true`를 설정하면 지원하는 브라우저 합성 폰트 스타일도 이미지로 캡처하고 `TEXT_RASTERIZED`를 보고합니다.
이 텍스트 조각은 더 이상 편집할 수 없습니다.

클립보드 출력은 먼저 데이터를 준비하고 버튼 클릭 콜백에서 기록합니다.

```ts
import {
  createFigmaClipboardFromSceneDocuments, writeFigmaClipboardHTML,
} from '@galacean/html2figma/browser/clipboard';

const clipboard = await createFigmaClipboardFromSceneDocuments(extracted);

copyButton.addEventListener('click', () => {
  void writeFigmaClipboardHTML(clipboard.html).catch(error => console.error(error));
});
```

`copyButton`은 앱이 제공하는 버튼입니다. 기록에는 클립보드 권한과 보안 컨텍스트 요건이 계속 적용됩니다.
Node의 `createCurrentFigmaClipboard`는 데이터를 비동기로 준비하며 실제 클립보드 기록은 호스트 앱이 수행합니다.

### 보안 정책

HTML 추출은 신뢰할 수 없거나 부분적으로만 신뢰하는 콘텐츠를 실행합니다.

| 정책 | 값 | 의미 |
| --- | --- | --- |
| 브라우저 `scriptPolicy` | `disabled` / `sandboxed`(기본) / `trusted` | 실행 안 함 / 격리 iframe에서 실행 / 호출자 권한으로 실행 |
| Node `scriptPolicy` | `trusted`(기본) / `disabled` | 입력 스크립트 실행 여부 |
| Node `networkPolicy` | `allow`(기본) / `offline` | HTTP(S) 요청 차단 여부 |
| Node `maxInputBytes`, `timeoutMs` | 기본 10 MiB, 30초 | 입력 HTML 크기와 추출 기한 |
| 브라우저 `timeoutMs`, `signal` | 기본 60초, 선택적 `AbortSignal` | 추출 기한과 취소. `maxInputBytes` 옵션 없음 |

Node 오프라인 모드는 로컬 파일 접근을 **격리하지 않으며**, 이후 파일/클립보드 생성도 통제하지 않습니다.
브라우저 `disabled`는 스크립트만 비활성화하고 이미지/폰트 요청은 차단하지 않습니다. 샌드박스 스크립트도 외부 리소스를 요청할 수 있습니다.
신뢰할 수 없는 페이지는 OS 수준 파일/네트워크 제한과 리소스 상한이 있는 격리 프로세스에서 처리하고, 키나 내부 서비스 주소를 페이지에 넣지 마세요.

### 검증과 예상 결과

- 생성 시 ZIP 항목, 노드 참조, blob 인덱스, 이미지 해시 등을 검사합니다. 반드시 `validation`을 확인합니다.
- 기존 `.fig`는 저장소 루트에서 `make verify-fig FILE="/absolute/path/design.fig"`로 구조를 검사할 수 있습니다.
- 결과는 **페이지 스냅샷**입니다. 지원하는 텍스트는 편집 가능하지만 JS 상호작용, CSS 애니메이션, 앱 로직은 복원하지 않습니다. Flex/Grid, 그라데이션, 그림자, 흐림, 표 테두리는 일부만 매핑합니다.
- 인라인 SVG, 읽을 수 있는 Canvas 픽셀, 정적 동영상 poster는 이미지로 캡처할 수 있습니다. 재생 중인 동영상 프레임은 캡처하지 않습니다.
  `IMAGE_CAPTURE_MISSING`, `BACKGROUND_IMAGE_CAPTURE_MISSING`으로 누락 픽셀을 찾습니다.
- 브라우저와 Node 모두 글리프 생성을 지원하지만 폰트 파싱, 조형, 대체, 권한은 다를 수 있습니다. 복잡한 문자, 혼합 폰트, 오른쪽→왼쪽 또는 세로쓰기는 원본과 일치하지 않을 수 있습니다.
- Node 파일 출력은 전달된 장면 노드의 폰트 소스를 갱신합니다. 불변 기준이 필요하면 먼저 장면을 복사합니다.
- 구조가 유효해도 픽셀 일치는 보장되지 않습니다. 공개 전에 네이티브 Figma에서 간단히 검증하세요.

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

- `decodeFigFile`은 ZIP의 stored / deflate 항목과 `canvas.fig` 안의 deflate / zstd 데이터를 지원하며 브라우저에서 실행됩니다.
- `ConvertOptions`는 `compositionName`, `compositionDuration`, `includeInvisibleNodes`를 지원합니다.
- `result.scene`은 간소화된 GE JSONScene입니다. `result.debugMap`은 Figma 노드와 GE 요소 매핑을 보관해 문제를 찾기 쉽게 합니다.
- `result.issues`는 warning과 error를 포함합니다. issue가 있어도 장면을 반환할 수 있으며, issues가 비어도 완전한 충실도를 **뜻하지 않습니다**.
- 프로토타입 상호작용과 Figma URL / API 파일 읽기는 지원하지 않습니다. 호출자가 `.fig` 바이트를 제공해야 합니다.
- 이 패키지는 개발 중입니다. 자동 레이아웃, 효과, 텍스트, 컴포넌트는 근사하거나 생략됩니다. 공개 테스트 전에 `.fig` 소재의 사용 허가를 확인합니다.

## 연결: 웹 페이지 → Figma → GE

두 패키지에 단일 호출 경로는 없습니다. 먼저 `html2figma`로 `.fig` 바이트를 얻은 다음 앞 절처럼 디코딩하고 변환합니다. 각 단계에 진단과 제한이 있고
오차가 누적되므로 중요한 페이지는 `validation`과 `issues`를 각각 확인하고 GE Runtime에서 눈으로 검사합니다. 연결 전에 대표 페이지로
`.fig`를 `decodeFigFile`이 읽을 수 있는지 확인합니다.

실시간 체험은 워크벤치의 `/html2figma`와 `/figma2ge`를 사용합니다. [로컬 워크벤치 체험](../playground/)을 참고하세요.
