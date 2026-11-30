# คู่มือแปลง Shader เป็น GE

`@galacean/shader2ge` ห่อแฟรกเมนต์เชดเดอร์ GLSL เป็นฉาก GE ที่เล่นได้ โดยใช้ Quad เต็มจอแบบคงที่ เรนเดอร์รอบเดียว และมีไทม์ไลน์
บทนี้ครอบคลุมรูปแบบอินพุตสองแบบ uniform และเท็กซ์เจอร์ การจัดการข้อมูลวินิจฉัย และการเล่น

## รูปแบบอินพุตสองแบบ

### รูปแบบดั้งเดิมของ GE: `main()`

เวอร์เท็กซ์เชดเดอร์ที่กำหนดไว้จะส่งออก `vUV` (UV ช่วง 0..1) และ `vTime` (เวลา) หากต้องการใช้ ให้ประกาศ `varying` ที่ตรงกัน:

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

`uResolution` จะได้รับค่าเฉพาะเมื่อมีการประกาศ โดยนำค่าจาก `previewSize` ในรูปแบบ `{ x: width, y: height, z: 1, w: 0 }`
การประกาศ `uniform float uTime` จะถูกเขียนใหม่เป็น varying `vTime` ใช้ `previewSize` กำหนดขนาด;
ค่าความละเอียดที่กำหนดจากภายนอกจะถูกแทนที่ และรายงาน `UNIFORM_OVERRIDE_IGNORED`

### `mainImage`: รูปแบบ ShaderToy

อินพุต `mainImage` จะได้รับ `iTime`, `iResolution` และ `iChannel0`–`iChannel3` ที่ใช้งานจริงโดยอัตโนมัติ ตัวแปลงจะสร้าง `main()`:

```glsl
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 tex = texture2D(iChannel0, uv);
  fragColor = vec4(tex.rgb * abs(sin(iTime)), tex.a);
}
```

ทั้งสองรูปแบบต้องใช้ไวยากรณ์ **WebGL 1.0 / GLSL ES 1.0** ได้แก่ `varying`, `gl_FragColor`, `texture2D()`;
ไม่รองรับ `#version 300 es`, การประกาศอินพุต/เอาต์พุตแฟรกเมนต์ของ ES 3.0 และ `texture()`;
`mainImage` มีพารามิเตอร์ฟังก์ชัน `in`/`out` ที่เป็นไวยากรณ์ ES 1.0 ถูกต้อง

## ตัวเลือกการแปลง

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

| ตัวเลือก | คำอธิบาย | ค่าเริ่มต้น |
| --- | --- | --- |
| `sceneName` | ชื่อฉาก | `ShaderScene` |
| `duration` | ระยะเวลา (วินาที) | 5 |
| `endBehavior` | พฤติกรรมเมื่อจบ | restart |
| `previewSize` | ขนาดพรีวิว `[width, height]` | `[512, 512]` |
| `uniformOverrides` | ค่าจากภายนอก | ไม่มี |
| `channelTextures` | เท็กซ์เจอร์รูปภาพของ `iChannel*` | ไม่มี |

ผลลัพธ์มี `scene` (GE JSONScene), `uniforms` (การประกาศที่ตรวจพบ ใช้สร้างแผงพารามิเตอร์ได้) และ `diagnostics`

## การแมป Uniform

| ชนิด GLSL | ค่าจากภายนอก | คำอธิบาย |
| --- | --- | --- |
| `float` | `number` | เขียนลง `materials[].floats` |
| `int` | จำนวนเต็มที่มีค่าจำกัด | เขียนลง `ints` |
| `vec4` | `{x,y,z,w}` หรือ `{r,g,b,a}` | แบบแรกเขียนเวกเตอร์ แบบหลังเขียนสี |
| `sampler2D` | `{ url, ... }` | สร้างรูปภาพ เท็กซ์เจอร์ และการอ้างอิงวัสดุ |
| `vec2` / `vec3` | — | ตรวจพบเฉพาะการประกาศ และรายงาน `UNIFORM_VECTOR_SIZE_UNSUPPORTED` |

เมื่อต้องส่งเวกเตอร์สองหรือสามมิติ ให้ใช้ `vec4` และอ่านด้วย `.xy` / `.xyz` ในเชดเดอร์
หากกำหนดทั้ง `uniformOverrides` และ `channelTextures` ให้ช่องเดียวกัน จะใช้ `uniformOverrides` เป็นหลัก
เท็กซ์เจอร์รับเฉพาะ URL รูปภาพ หากไม่มีหรือไม่ถูกต้อง จะใช้สีขาวแทนและแจ้งเตือน

## การจัดการข้อมูลวินิจฉัย

`ShaderDiagnostic` มี `code` ที่คงที่, `severity` (`warning` หรือ `error`), ข้อความ และพาธที่ไม่บังคับ
ตัวแปลงจะพยายามคืนฉากแทนการโยนข้อยกเว้น ดังนั้น**ต้องตรวจสอบ error ก่อนเล่น**:

```ts
const errors = result.diagnostics.filter(item => item.severity === 'error');

if (errors.length > 0) {
  throw new Error(errors.map(item => `${item.code}: ${item.message}`).join('\n'));
}
```

code ที่พบบ่อย: `SHADER_MAIN_MISSING`, `SHADER_OUTPUT_MISSING` (ไม่มีจุดเข้า), `SHADER_VERSION_UNSUPPORTED` (ใช้ ES 3.0),
`UNIFORM_OVERRIDE_UNKNOWN` (ชื่อค่าที่กำหนดไม่ตรงกับการประกาศ), `TEXTURE_FALLBACK_USED` (ใช้เท็กซ์เจอร์สำรอง), `OPTION_*_INVALID` (แทนตัวเลือกด้วยค่าเริ่มต้น)

## การเล่น

การแปลงไม่จำเป็นต้องมีตัวเล่น ใช้ GE Player สำหรับเล่น:

```ts
import { Player } from '@galacean/effects';

const player = new Player({ container });

await player.loadScene(result.scene);
// เมื่อออกจากหน้าหรือเปลี่ยนฉาก: player.dispose();
```

ตัวแปลงตรวจเฉพาะจุดเข้า uniform และการอ้างอิง JSONScene โดยไม่คอมไพล์ GLSL ทั้งหมด ข้อผิดพลาดไวยากรณ์และข้อจำกัด WebGL ของอุปกรณ์จะปรากฏ
เมื่อทำงานจริงเท่านั้น จึงควรทดลองเล่นบนอุปกรณ์เป้าหมาย

## ข้อจำกัด

- รองรับแฟรกเมนต์เชดเดอร์รอบเดียวและเรขาคณิตเต็มจอแบบคงที่ ไม่รองรับเวอร์เท็กซ์เชดเดอร์กำหนดเอง บัฟเฟอร์ป้อนกลับ หรือการเรนเดอร์หลายรอบ
- ไม่รองรับเท็กซ์เจอร์วิดีโอ คิวบ์ หรือไบนารี
- ไม่รองรับอาร์เรย์ uniform และเมทริกซ์

หากต้องการปรับพารามิเตอร์และพรีวิวในเบราว์เซอร์แบบทันที ให้เปิดหน้า `/shader2ge` ของเวิร์กเบนช์ ดู[ทดลองในเวิร์กเบนช์ภายในเครื่อง](../playground/)
