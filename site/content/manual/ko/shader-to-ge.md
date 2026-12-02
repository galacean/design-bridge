# Shader에서 GE로 변환하기

`@galacean/shader2ge`는 GLSL 프래그먼트 셰이더를 고정 전체 화면 Quad, 단일 패스, 타임라인이 있는 재생 가능한 GE 장면으로 만듭니다.
이 장에서는 두 입력 형식, uniform과 텍스처, 진단 처리, 재생을 설명합니다.

## 두 입력 형식

### GE 기본 형식: `main()`

고정 버텍스 셰이더는 `vUV`(0..1 UV)와 `vTime`(시간)을 출력합니다. 사용하려면 해당 `varying`을 선언합니다.

```glsl
precision highp float;
varying vec2 vUV;
varying float vTime;
uniform vec4 uResolution;

void main() {
  vec2 uv = vUV;
  uv.x *= uResolution.x / uResolution.y;
  gl_FragColor = vec4(uv, abs(sin(vTime)), 1.0);
}
```

`uResolution`은 선언된 경우에만 할당됩니다. 값은 `previewSize`에서 가져오며 `{ x: width, y: height, z: 1, w: 0 }` 형식입니다.
선언된 `uniform float uTime`은 `vTime` varying으로 바뀝니다. 크기는 `previewSize`로 설정하며,
외부에서 지정한 해상도 값은 대체되고 `UNIFORM_OVERRIDE_IGNORED`가 보고됩니다.

### `mainImage`: ShaderToy 형식

`mainImage` 입력에는 `iTime`, `iResolution`, 실제로 사용하는 `iChannel0`–`iChannel3`가 자동 제공되며 변환기가 `main()`을 생성합니다.

```glsl
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 tex = texture2D(iChannel0, uv);
  fragColor = vec4(tex.rgb * abs(sin(iTime)), tex.a);
}
```

두 형식 모두 **WebGL 1.0 / GLSL ES 1.0** 구문인 `varying`, `gl_FragColor`, `texture2D()`를 사용해야 합니다.
`#version 300 es`, ES 3.0 프래그먼트 입출력 선언과 `texture()`는 지원하지 않습니다.
`mainImage`의 `in`/`out` 함수 매개변수는 유효한 ES 1.0 구문입니다.

## 변환 옵션

```ts
import { convertShaderToGE } from '@galacean/shader2ge';

const result = convertShaderToGE(fragmentSource, {
  sceneName: 'Aurora',
  duration: 8,
  previewSize: [1080, 1080],
  uniformOverrides: { uSpeed: 1.5, uTint: { r: 0.2, g: 0.6, b: 1, a: 1 } },
  channelTextures: { iChannel0: { url: 'https://cdn.example.com/noise.png' } },
});
```

| 옵션 | 설명 | 기본값 |
| --- | --- | --- |
| `sceneName` | 장면 이름 | `ShaderScene` |
| `duration` | 길이(초) | 5 |
| `endBehavior` | 종료 동작 | restart |
| `previewSize` | 미리보기 크기 `[width, height]` | `[512, 512]` |
| `uniformOverrides` | 외부 값 지정 | 없음 |
| `channelTextures` | `iChannel*`의 이미지 텍스처 | 없음 |

결과는 `scene`(GE JSONScene), `uniforms`(감지된 선언, 매개변수 패널 생성에 활용), `diagnostics`를 포함합니다.

## Uniform 매핑

| GLSL 형식 | 외부 값 | 설명 |
| --- | --- | --- |
| `float` | `number` | `materials[].floats`에 기록 |
| `int` | 유한 정수 | `ints`에 기록 |
| `vec4` | `{x,y,z,w}` 또는 `{r,g,b,a}` | 앞은 벡터, 뒤는 색상으로 기록 |
| `sampler2D` | `{ url, ... }` | 이미지, 텍스처, 재질 참조 생성 |
| `vec2` / `vec3` | — | 선언만 감지하고 `UNIFORM_VECTOR_SIZE_UNSUPPORTED` 보고 |

2차원 또는 3차원 벡터는 `vec4`로 전달하고 셰이더에서 `.xy` / `.xyz`로 읽습니다.
같은 채널에 `uniformOverrides`와 `channelTextures`를 함께 설정하면 `uniformOverrides`가 우선합니다.
텍스처는 이미지 URL만 받습니다. 누락되거나 잘못되면 흰색으로 대체하고 경고합니다.

## 진단 처리

`ShaderDiagnostic`은 안정적인 `code`, `severity`(`warning` 또는 `error`), 메시지와 선택적 경로를 포함합니다.
변환기는 예외보다 장면 반환을 시도하므로 **재생 전 error를 반드시 확인해야 합니다**.

```ts
const errors = result.diagnostics.filter(item => item.severity === 'error');

if (errors.length > 0) {
  throw new Error(errors.map(item => `${item.code}: ${item.message}`).join('\n'));
}
```

주요 code: `SHADER_MAIN_MISSING`, `SHADER_OUTPUT_MISSING`(진입점 누락), `SHADER_VERSION_UNSUPPORTED`(ES 3.0 사용),
`UNIFORM_OVERRIDE_UNKNOWN`(지정 이름과 선언 불일치), `TEXTURE_FALLBACK_USED`(텍스처 대체), `OPTION_*_INVALID`(옵션을 기본값으로 대체).

## 재생

변환 자체에는 플레이어가 필요하지 않습니다. 재생에는 GE Player를 사용합니다.

```ts
import { Player } from '@galacean/effects';

const player = new Player({ container });

await player.loadScene(result.scene);
// 페이지 언마운트 또는 장면 교체 시: player.dispose();
```

변환기는 진입점, uniform, JSONScene 참조만 검사하며 전체 GLSL 컴파일은 수행하지 않습니다. 구문 오류와 기기별 WebGL 제한은
실제 런타임에서만 드러나므로 대상 기기에서 재생해 확인합니다.

## 제한

- 고정 전체 화면 지오메트리를 사용하는 단일 패스 프래그먼트 셰이더입니다. 사용자 정의 버텍스 셰이더, 피드백 버퍼, 다중 패스는 지원하지 않습니다.
- 동영상, 큐브, 바이너리 텍스처는 지원하지 않습니다.
- uniform 배열과 행렬은 지원하지 않습니다.

브라우저에서 조정하며 미리 보려면 워크벤치의 `/shader2ge` 페이지를 엽니다. [로컬 워크벤치 체험](../playground/)을 참고하세요.
