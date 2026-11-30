# 충실도를 유지하는 편집

편집 가능한 DSL과 보존 sidecar는 짝지어 저장합니다. sidecar는 DSL로 투영할 때 직접 표현할 수 없는 원본 데이터와 매핑을 기록합니다.

![GE를 IR과 DSL로 변환하며 DSL과 DSL 보존 데이터는 짝지어 저장합니다. 편집 후 IR에 다시 쓰고 GE 보존 데이터를 먼저 조정한 다음 GE를 내보냅니다.](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/IKqvSpVdLzYAAAAAQIAAAAgADuimAQFr/original)

## IR과 DSL 왕복

```ts
import { convertIRToDSL, convertDSLToIR } from '@galacean/dsl-ir';

const editable = convertIRToDSL(scene);
// editable.dsl을 편집하고 editable.preservedData는 유지합니다.
const restored = convertDSLToIR(editable.dsl, {
  preservedData: editable.preservedData,
});
console.info(restored.scene, restored.diagnostics);
```

[IRToDSLPreservedData](../../api/dsl-ir/current/IRToDSLPreservedData/)는 생성한 DSL과 짝지어야 합니다. 다른 장면의 sidecar는 섞어 쓰지 못합니다. 변환기는 입력을 수정하지 않습니다.

## GE 원본 보존

GE → IR은 자체 `GEToIRPreservedData`를 반환합니다. 앱은 GE와 DSL sidecar를 별도로 관리하고 IR → GE 시 GE 보존 데이터를 전달합니다. IR 편집 후에는 먼저 `updateGEToIRPreservedData`로 조정합니다. [DSL 편집 가이드](../dsl-editing/)를 참고하세요. DSL 패키지는 GE sidecar를 처리하지 않습니다.

GE 전용 런타임 요소, 컴포넌트 트랙, 재질, 미디어, 파티클 렌더링 설정을 이 sidecar에 보존할 수 있습니다.
페이로드 보존이 해당 필드의 IR/DSL 편집 가능성을 뜻하지 않으며 재생에는 호환 런타임 플러그인이 필요합니다.
파티클 소스를 새 합성에 넣을 때 `convertIRToGE`의 `sources`로 원래 가져오기 결과와 ID 매핑을 전달하고 출력 단계가 이를 조정하게 합니다.

## 편집 범위

복구 가능한 미지원 편집은 진단을 생성합니다. 잘못된 DSL, IR, 불일치 sidecar는 예외를 던질 수 있습니다. 진단과 실제 렌더링을 함께 확인하고 성공 반환을 픽셀 일치로 해석하지 않습니다.
