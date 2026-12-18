# DSL 편집 가이드

DSL은 사람과 모델이 편집하는 JSON입니다. 시간은 **초**, 색은 문자열, 애니메이션은 구간 곡선으로 표현해 Animation IR보다 읽고 쓰기 쉽습니다.
`@galacean/dsl-ir`은 검증과 IR 간 양방향 변환을 제공합니다. 필드는 [Composition](../../api/dsl-ir/current/Composition/) 등의 형식을 참고하며,
정식 정의는 [schema.ts](https://github.com/galacean/design-bridge/blob/main/packages/dsl-ir/src/dsl/schema.ts)입니다.

## 문서 구조

DSL 문서는 `meta`와 `layers`로 구성됩니다.

```ts
import { validateDSL, convertDSLToIR, type Composition } from '@galacean/dsl-ir';

const dsl: Composition = {
  meta: {
    name: 'demo',
    duration: 2, // 초
    fps: 30,
    width: 750,
    height: 400,
    loop: true,
    background_color: '#101020',
  },
  layers: [{
    id: 'title',
    name: 'title',
    type: 'text',
    width: 400,
    height: 60,
    description: { self: 'Title text', composite: 'Title text' },
    position: {
      a: true,
      animation: [{
        t: [0, 1], // 이 구간의 시작·종료 시각(초)
        start: [375, 120, 0],
        end: [375, 200, 0],
        easing: [0.33, 0, 0.67, 1], // 3차 베지어 곡선
      }],
    },
    opacity: { a: false, value: 1 },
    text: { content: 'Hello', size: 48, color: '#ffffff', align: 'center' },
  }],
};
```

- 레이어 형식: `null`(변환 노드), `layer`(이미지, `asset` 필요), `text`(`text` 필요), `particle`(`particle` 필요).
- `{ a: false, value }`는 정적 값, `{ a: true, animation: [...] }`는 구간 애니메이션입니다. 인접 구간의 끝점과 시작점은 서로 달라도 되며,
  순간적인 초기화를 표현할 수 있습니다.
- `position.z`의 **초깃값**이 같은 부모 아래 레이어의 쌓임 순서를 결정하며, 클수록 위에 놓입니다. 배열 순서로 가림 순서를 정하지 않습니다.
- `time_range`, `rotation`, `scale`, `anchor`, `opacity`는 생략 가능합니다. 보존 쓰기에서는 원본 값, 새 변환에서는 기본값을 사용합니다.
- 텍스트 로컬 원점은 수평 정렬점과 첫 줄 기준선의 교점입니다. 너비와 높이는 추가 이동을 만들지 않습니다. IR 텍스트 경계 오프셋으로 변환하고 부모 변환은 유지하며,
  텍스트 앵커는 한 번만 적용합니다.

## 먼저 검증하고 변환하기

`validateDSL`은 임의의 입력을 받고 예외를 던지지 않으며, `result`(`'pass'` 또는 `'fail'`), `errors`, `warnings`를 반환합니다.

```ts
const report = validateDSL(dsl);

if (report.result === 'fail') {
  for (const issue of report.errors) {
    console.error(issue.code, issue.path, issue.message);
  }
}
```

각 문제에는 안정적인 `code`, JSON `path`, 선택적 `layerId`가 있습니다. 수동 편집과 모델 출력 모두 먼저 검증하고,
`errors`를 그대로 모델에 돌려주면 스스로 수정하게 할 수 있습니다.

## 처음부터 만들기

새로 만든 DSL에는 보존 데이터가 필요하지 않습니다.

```ts
const { scene, diagnostics } = convertDSLToIR(dsl);
```

변환된 `scene`은 항상 Animation IR 계약을 만족하며 `convertIRToGE`를 이어서 호출할 수 있습니다.

텍스트나 이미지로 DSL 초안을 만들려면 [KiwiBeat 예제](../kiwi-beat/)를 참고하세요.

## 기존 장면 편집

IR에서 DSL을 내보내고 `preservedData`를 DSL과 함께 저장합니다.

```ts
import { convertIRToDSL } from '@galacean/dsl-ir';

const { dsl, preservedData } = convertIRToDSL(scene);
const edited = structuredClone(dsl);

edited.layers[0].opacity = { a: false, value: 0.5 };

const result = convertDSLToIR(edited, {
  preservedData,
  onChange: change => console.info(change.kind, change.op, change.field),
  onWarning: warning => console.warn(warning.code, warning.message),
});
```

- `onChange`는 반영한 수정을 항목별로 보고하고, `onWarning`은 새 레이어나 형식 변경처럼 안전하게 무시한 편집을 보고합니다. warning은 변환을 중단하지 않습니다.
- `preservedData`는 `JSON.stringify`로 저장할 수 있지만 내부 구조를 수정하거나 그 구조에 의존하지 마세요.
- 보존 쓰기는 기존 레이어 필드 편집, 삭제, 같은 부모 아래 재정렬을 지원합니다.
- 프리컴프는 DSL에서 펼쳐집니다. 공유 인스턴스는 같은 원본 레이어를 함께 편집하며, 같은 필드의 충돌은 원래 값을 유지하고 warning을 보고합니다.
- 잘못된 DSL, 불일치 보존 데이터, 원본 깊이를 유지할 수 없는 위치 편집은 예외를 던집니다. 처리 후 마지막 유효 장면을 유지하고 성공한 뒤 교체합니다.

## GE와 조합하기

GE 장면을 편집할 때 GE와 DSL 보존 데이터는 **독립적**입니다. DSL을 써서 새 IR을 얻은 뒤 GE 보존 데이터를 먼저 조정하고 내보냅니다.

```ts
import { convertGEToIR, convertIRToGE, updateGEToIRPreservedData } from '@galacean/ge-ir';

const imported = convertGEToIR(geScene, { frameRate: 30 });
const editable = convertIRToDSL(imported.scene);
const edited = structuredClone(editable.dsl);

edited.meta.duration = 4;

const updated = convertDSLToIR(edited, { preservedData: editable.preservedData });
const gePreserved = updateGEToIRPreservedData(imported.scene, updated.scene, imported.preservedData);
const output = convertIRToGE(updated.scene, { preservedData: gePreserved });
```

`updateGEToIRPreservedData`를 빠뜨리면 GE sidecar와 편집한 IR이 불일치합니다.

## 파티클 레이어

파티클은 `type: 'particle'`인 일반 레이어로, `options`(`maxCount`, `startLifetime`)와 `emission`을 편집할 수 있습니다.
(`rateOverTime`, `bursts`).

- 수치는 GE `NumberExpression`의 부분집합인 고정값 또는 무작위 범위를 사용합니다. IR 곡선은 진단과 함께 투영하며, 편집하지 않은 필드는 sidecar가 보존합니다.
- `startLifetime`, burst 시각과 간격은 초, `rateOverTime`은 초당 파티클 수입니다. 어댑터는 프리컴프 내부를 포함해 파티클 소속 IR 합성의 프레임률로 변환합니다.
- `burst.cycles` 생략 또는 `0`은 계속 반복입니다. 한 번만 방출하려면 `cycles: 1`을 명시합니다. 반복 시 `interval`(초)은 0보다 커야 합니다.
- `shape`는 원본 어댑터가 제공하는 읽기 전용 방출기 지오메트리로, 모델 이해를 돕습니다. 직접 써서 반환하지 마세요.
- 렌더러, 텍스처, GE 전용 필드는 GE 보존 데이터에 남습니다. 파티클 출력에는 원 장면 또는 아래 배치 소스별 신뢰할 수 있는 GE sidecar가 필요합니다.

## 파티클 소스 조합

`particleSources`를 사용하면 기존 파티클 시스템과 일반 레이어를 완전한 대상 DSL에 배치할 수 있습니다.
아래의 `fullDSL`은 검증된 대상 문서이며 ID가 `target-particle`인 루트 파티클 말단 노드를 포함합니다.
`particleGE`는 신뢰할 수 있는 GE 3.6 소스이며 파티클 합성은 자체 완결적이어야 합니다.

```ts
import { convertDSLToIR, convertIRToDSL } from '@galacean/dsl-ir';
import { convertGEToIR, convertIRToGE } from '@galacean/ge-ir';

const particle = convertGEToIR(particleGE, { frameRate: 30 });
const source = convertIRToDSL(particle.scene);
const sourceLayer = source.dsl.layers.find(layer => layer.type === 'particle' && layer.parent == null);

if (sourceLayer === undefined) {
  throw new Error('The source needs a root particle layer');
}
const converted = convertDSLToIR(fullDSL, {
  particleSources: [{
    preservedData: source.preservedData,
    layers: { 'target-particle': sourceLayer.id },
  }],
});
const exported = convertIRToGE(converted.scene, {
  sources: converted.sourceInstances?.map(({ idMap }) => ({ ...particle, idMap })),
});
```

- `layers`는 대상 DSL ID를 원본 DSL ID에 매핑합니다. 각 항목은 한 시스템 또는 완전한 소스 그룹을 별도 IR Precomp에 배치합니다.
  상호 연결된 시스템은 함께 유지해야 하며 반복 배치는 서로 다른 항목을 사용합니다.
- 대상은 루트 파티클 말단 노드여야 하며 정적 위치, Z축 회전만, XY 균일 배율, `scale.z = 1`이 필요합니다.
  한 항목을 공유하는 시스템은 대상 크기와 배치 변환이 같아야 합니다.
- 대상 너비·높이·위치는 소스 영역을 비율 유지해 넣고 자르지 않습니다. `position.z`가 일반 레이어와의 쌓임 순서를 정합니다.
  선택적 `authoringBounds`는 소스 영역을 고르며, 기본값은 전체 소스 캔버스입니다.
- 회전과 배율은 래퍼에 적용하고 원본 방출기는 바꾸지 않습니다. 원본 레이어 복제로 새 배치를 만들 때 먼저 둘을 초기화합니다.
  이름, 불투명도, 시간, 편집 가능한 파티클 매개변수는 계속 원본 IR을 갱신합니다.
- `time_range` 생략 시 파티클과 조상을 호스트 길이까지 연장하며 명시된 시간은 유지합니다. `meta.duration`은 호스트 재생 구간을 정합니다.
- 여러 소스에서는 반환한 `sourceIndex` / `idMap`을 같은 인덱스의 원래 GE 가져오기 결과와 짝지읍니다.
  GE 출력은 `sources`로 원본 페이로드를 복원·조정하며 DSL 패키지는 GE sidecar를 읽지 않습니다.

GE 소스 배치는 월드 공간 움직임을 조정하고 기본적으로 스프라이트 크기 보정을 켭니다. `GE_PARTICLE_SIZE_COMPENSATION`,
`GE_PARTICLE_TEXTURE_FILL_MISSING`, `GE_PARTICLE_DEPTH_CLIPPED` 등의 진단을 확인합니다.
각 소스의 `sizeCompensation`은 `false` 또는 고정 양수 배율로 설정합니다. `particleTextureFills`는 원래 ParticleSystem 컴포넌트 ID별로
미리 계산한 평균 알파 커버리지를 제공합니다. 자세한 내용은
[GE 파티클 가이드](https://github.com/galacean/design-bridge/blob/main/packages/ge-ir/README-zh_CN.md#粒子空间适配)를 참고하세요.

## 자주 발생하는 오류

| 현상 | 원인 | 조치 |
| --- | --- | --- |
| 편집 후 레이어 순서가 그대로임 | DSL은 배열 대신 `position.z`로 정렬 | 초기 `position.z` 수정 |
| 새 레이어가 안 보임 | 보존 쓰기는 레이어 추가 미지원 | `onWarning` 확인 후 IR에서 추가 |
| 보존 데이터 불일치 예외 | 다른 장면의 `preservedData` 사용 | 해당 DSL과 짝지어 저장 |
| 폰트 크기 검증 실패 | `size`, `line_height`는 0보다 커야 함 | 값 수정 |

[충실도를 유지하는 편집](../fidelity-editing/)으로 계속하거나 [모범 사례](../best-practices/)로 돌아갑니다.
