# KiwiBeat로 애니메이션 만들기

[KiwiBeat](https://galacean.github.io/kiwi-beat)는 텍스트, 이미지 또는 개별 레이어에서 편집 가능한 DSL을 생성하는 AI 애니메이션 에이전트입니다. Design
Bridge로 DSL을 검증하고 Animation IR을 거쳐 Lottie JSON과 Galacean Effects(GE) 장면을 내보냅니다.

## 4초짜리 선물 상자 애니메이션 만들기

상자가 바닥에 닿으며 살짝 튀어 오릅니다. 뒤에서는 색종이가 떨어지고 앞에서는 별빛이 반짝인 뒤 버튼이 나타납니다.
[KiwiBeat 저장소](https://github.com/galacean/kiwi-beat)의 안내에 따라 도구를 설치하고
[파티클 예제](https://github.com/galacean/kiwi-beat/blob/main/examples/particles/README.md)에서 `celebration-gift`를 실행하세요.

이 예제에서는 `prepare`로 이미지 레이어 네 개를 읽고 모델 대신 `make_raw.py`로 초안을 만들어 모델 키가 필요 없습니다. `check`는 검증 후 `final.json`을 저장합니다.
`generate`로 만든 `dsl.json`도 `convert`에 전달할 수 있습니다.

## 착지할 때 덜 눌리게 조정하기

검증한 DSL을 복사하고 `gift` 레이어의 `scale.animation`에서 0.53초에 맞닿는 두 구간을 찾습니다. 앞 구간의 `end`와 다음 구간의 `start`를 모두
`[1.08, 0.92, 1]`에서 `[1.04, 0.96, 1]`로 바꿉니다. 기존 컨텍스트로 다시 검증하고 내보내서 상자가 착지할 때 얼마나 눌리는지 확인하세요.

## 내보낸 결과 비교하기

`preview/index.html`을 열고 플레이어를 전환합니다. `lottie.json`과 `ge.json` 모두 상자와 버튼을 표시하지만 색종이와 별빛 파티클은 GE에서만 보입니다. GE 파일이 없다면
`skipped.ge`와 `particles.unbound`에서 소스가 연결되지 않은 파티클 레이어를 확인하세요.

앱에서 [validateDSL](../../api/dsl-ir/current/validateDSL/)로 구조를 확인한 다음
[convertDSLToIR](../../api/dsl-ir/current/convertDSLToIR/)로 IR을 만듭니다. 일반 레이어는
[convertIRToLottie](../../api/lottie-ir/current/convertIRToLottie/) 또는
[convertIRToGE](../../api/ge-ir/current/convertIRToGE/)로 내보냅니다. GE 파티클에는 소스 장면과 레이어 매핑도 필요합니다.
[DSL 편집 가이드](../dsl-editing/)를 참고하세요.

생성 또는 미리 보기 문제는 [KiwiBeat](https://github.com/galacean/kiwi-beat/issues)에 신고하세요. 공개 API로 재현되는 변환 문제는
[Design Bridge](https://github.com/galacean/design-bridge/issues)에 최소 DSL 예제, 패키지 버전 및 진단 정보와 함께 알려 주세요.
