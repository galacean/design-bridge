# Animation IR 만들기

대부분 변환기가 IR을 생성하지만 직접 만들면 모델을 이해하고 테스트 fixture나 사용자 정의 소스 어댑터를 작성하는 데 도움이 됩니다.
최소 장면에서 시작해 레이어, 키프레임, 리소스를 추가합니다. 필드 정의는 [animation-ir README](https://github.com/galacean/design-bridge/blob/main/packages/animation-ir/README-zh_CN.md)
및 [API 참조](../../api/?package=animation-ir)를 따릅니다.

## 최소 장면

`IRScene`은 진입 합성, 합성 목록, 리소스 레지스트리로 구성됩니다. `format`과 `schemaVersion`은 고정값입니다.

```ts
import { IREndBehavior, IRLayerType, type IRScene } from '@galacean/animation-ir';
import { validateIRScene } from '@galacean/animation-ir/validator';

const scene: IRScene = {
  format: 'animation-ir',
  schemaVersion: '1.1.0',
  entryCompositionId: 'main',
  compositions: [{
    id: 'main',
    name: 'Main',
    width: 750,
    height: 400,
    frameRate: 30,
    inPoint: 0,
    outPoint: 60,
    endBehavior: IREndBehavior.Loop,
    layers: [],
  }],
  assets: [],
};

console.info(validateIRScene(scene).valid);
```

## 시간과 좌표

- 시간 단위는 **프레임**이고 합성마다 고유한 `frameRate`가 있습니다. `60`프레임, 30 fps는 2초입니다.
- 레이어 활성 범위는 반열린 구간 `[inFrame, outFrame)`입니다.
- 원점은 왼쪽 위, X는 오른쪽, Y는 아래이며 단위는 픽셀입니다. 회전은 도, 크기는 배율, 색은 `0..1` RGBA입니다.
- `position`은 부모 좌표계의 anchor 위치, `anchor`는 회전·크기 변경 중심(레이어 로컬 좌표)입니다.
- `layers` 배열은 아래에서 위로 painter order를 따릅니다. `parentId`는 변환만 상속하며 그리기 순서에는 영향을 주지 않습니다.

![좌표 원점은 왼쪽 위이며 X는 오른쪽, Y는 아래로 향합니다. 레이어 활성 구간은 시작점을 포함하고 끝점은 제외합니다. 30 fps에서 60프레임은 2초입니다. position은 부모 좌표계에서의 anchor 위치입니다.](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/J28EQK3H2XkAAAAAQHAAAAgADuimAQFr/original)

## 레이어 추가

레이어 형식에 따라 필수 내용이 정해집니다.

| 형식 | 필수 내용 |
| --- | --- |
| `solid` | `content.color`, `localBounds` |
| `image` | `content.assetId`, `localBounds` |
| `text` | `content`(`fontAssetId` 포함) |
| `shape` | `content.shapes` |
| `precomp` | `content.compositionId`, `content.clipToBounds` |
| `particle` | `content.maxParticles`, `content.startLifetime`(소속 합성 프레임 수), `content.emission`, `localBounds` |
| `null` | 없음. 주로 변환 부모 노드로 사용 |

다음은 단색 배경과 아래로 이동하는 텍스트를 추가하고 텍스트에 시스템 폰트 리소스를 등록합니다.

```ts
const [composition] = scene.compositions;

composition.layers.push(
  {
    id: 'bg',
    type: IRLayerType.Solid,
    time: { inFrame: 0, outFrame: 60 },
    visible: true,
    content: { color: [0.1, 0.1, 0.2, 1] },
    localBounds: { x: 0, y: 0, width: 750, height: 400 },
  },
  {
    id: 'title',
    type: IRLayerType.Text,
    time: { inFrame: 0, outFrame: 60 },
    visible: true,
    content: {
      text: 'Hello',
      color: [1, 1, 1, 1],
      fontAssetId: 'font',
      fontSize: 48,
      letterSpacing: 0,
      lineHeight: 56,
      textAlign: 'center',
    },
    transform: {
      position: {
        type: 'keyframed',
        keyframes: [
          { frame: 0, value: [375, 120, 0], outTangent: { x: 0.33, y: 0 } },
          { frame: 30, value: [375, 200, 0], inTangent: { x: 0.67, y: 1 } },
        ],
      },
    },
  },
);
scene.assets.push({
  id: 'font',
  type: 'font',
  family: 'sans-serif',
  style: 'normal',
  weight: 400,
  source: { kind: 'system' },
});
```

## 애니메이션 속성

애니메이션 가능한 속성(`position`, `scale`, `rotation`, `opacity`)은 `type`으로 구분합니다.

- `{ type: 'static', value }`: 고정값.
- `{ type: 'keyframed', keyframes }`: 키프레임 열. `frame`은 **합성 프레임 영역**에 속하며 레이어 시작점 기준 오프셋이 아닙니다.
  두 키프레임 사이 이징은 시작점의 `outTangent`와 끝점의 `inTangent`로 정하고, `hold`는 다음 키프레임까지 유지함을 뜻합니다.

`anchor`는 정적 속성입니다. 텍스트 내용, 도형 지오메트리, 채움, 선도 정적 데이터이며 애니메이션은 소속 레이어 변환으로 구현합니다.

## 리소스

이미지와 폰트는 `scene.assets`에 등록하고 레이어는 `assetId` / `fontAssetId`로 참조합니다. 리소스 소스:

```ts
import { createIRResourceSource, resolveIRResourceUrl } from '@galacean/animation-ir/adapter';

const imageURL = resolveIRResourceUrl('./a.png', 'https://cdn.example.com/scenes/intro.json');
const externalSource = createIRResourceSource(imageURL);
// { kind: 'url', url: 'https://cdn.example.com/scenes/a.png' }
const embeddedSource = createIRResourceSource('data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22/%3E');
// 내장 소스는 mimeType과 data: 접두사가 없는 Base64 data를 저장합니다.
```

상대 주소는 어댑터가 원본 주소와 함께 해석한 뒤 기록합니다. 시스템 폰트는 실행 환경에 의존하므로 검증에서 이식성 경고를 냅니다.

## 검증과 오류 처리

```ts
import { assertIRScene, validateIRScene } from '@galacean/animation-ir/validator';

const result = validateIRScene(scene);

for (const issue of [...result.errors, ...result.warnings]) {
  console.info(issue.code, issue.path, issue.message);
}
const input: unknown = JSON.parse(serialized);

assertIRScene(input); // 실패 시 IRValidationError를 던지며 성공 시 input의 형식은 IRScene으로 좁혀집니다
```

흔한 문제는 ID 중복, 리소스·Precomp 참조 누락, 부모 레이어 순환, `localBounds` 누락, 잘못된 시간 범위입니다.
`validateIRScene`은 모든 문제를 한 번에 반환해 편집기 표시에 적합하고, `assertIRScene`은 서비스 경계에서 빠르게 실패시키기 좋습니다.
검증 통과는 구조가 유효하다는 뜻일 뿐 리소스 로드나 픽셀 일치를 보장하지 않습니다.

## 출력

유효한 IR은 바로 변환기에 전달할 수 있습니다.

```ts
import { convertIRToGE } from '@galacean/ge-ir';
import { convertIRToDSL } from '@galacean/dsl-ir';

const ge = convertIRToGE(scene);
const editable = convertIRToDSL(scene);
```

다음은 [Lottie와 SVG 가져오기](../import-animation/)에서 변환기로 IR을 생성하는 방법을 알아봅니다.
