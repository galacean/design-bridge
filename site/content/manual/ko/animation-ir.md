# Animation IR 모델

Animation IR은 소스에 독립적인 2차원 애니메이션 모델입니다. `@galacean/animation-ir`이 형식과 검증의 유일한 기준입니다.

## 장면과 합성

[IRScene](../../api/animation-ir/current/IRScene/)은 합성 목록, 진입 합성 ID, 리소스 레지스트리를 저장합니다. 합성은 레이어를 참조하며 레이어는 공유 프리컴프를 참조할 수 있습니다. ID는 안정적인 식별자이며 렌더링 순서를 추론할 수 없습니다.

## 시간, 좌표, 애니메이션

레이어는 독립된 시간·변환 필드를 가집니다. 속성은 정적 값이나 키프레임 열입니다. 변환기가 원본 형식의 좌표·시간 의미를 IR로 매핑합니다. 원본 필드를 IR에 그대로 복사하지 마세요.

## 검증

```ts
import { validateIRScene } from '@galacean/animation-ir/validator';

const report = validateIRScene(scene);
if (!report.valid) {
  console.error(report.errors);
}
```

검증 보고서는 오류와 경고를 구분합니다. 리소스 이식성·빈 콘텐츠 경고가 모델 무효를 뜻하지는 않습니다. 직접 만들려면 [Animation IR 만들기](../author-animation-ir/), 아니면 [변환 경로](../conversion/)로 계속합니다.
