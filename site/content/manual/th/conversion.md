# เส้นทางการแปลง

Design Bridge มีแปดแพ็กเกจอิสระ ครอบคลุมโมเดลแอนิเมชัน ไฟล์ออกแบบ และ Shader เลือกเส้นทางตามอินพุตและเป้าหมาย
ไม่จำเป็นต้องแปลงไฟล์ทั้งหมดเป็น Animation IR ก่อน

## ภาพรวมความสามารถ

| แพ็กเกจ | ทิศทางการแปลง | การใช้งานหลัก |
| --- | --- | --- |
| `@galacean/animation-ir` | โมเดลแอนิเมชันสองมิติไม่ขึ้นกับแหล่ง | ชนิด คีย์เฟรม และตรวจโมเดล เป็นแหล่งอ้างอิงหลักเพียงแห่งเดียวของ IR |
| `@galacean/lottie-ir` | JSON / ZIP → IR → JSON | นำเข้าและส่งออกเลเยอร์และแอนิเมชัน Lottie ที่รองรับ |
| `@galacean/svg2ir` | SVG → IR / GE / เลเยอร์คงที่ | นำเข้าเวกเตอร์ ส่งออกฉาก และแยกรูปภาพ/ข้อความ |
| `@galacean/ge-ir` | GE ↔ IR | แยกและสร้าง Galacean Effects JSONScene |
| `@galacean/dsl-ir` | DSL ↔ IR | รูปแบบแก้ไขได้ การตรวจสอบ และประกอบกลับรักษาความเที่ยงตรง |
| `@galacean/html2figma` | HTML / CSS → Figma | สร้าง Figma Scene คลิปบอร์ด และไฟล์ `.fig` |
| `@galacean/figma2ge` | Figma `.fig` → GE | ถอดรหัสไฟล์ออกแบบและสร้างฉาก GE อยู่ระหว่างพัฒนา |
| `@galacean/shader2ge` | GLSL fragment shader → GE | ห่อวัสดุเต็มจอ เท็กซ์เจอร์ และไทม์ไลน์ |

ลูกศรบอกทิศทางที่มีให้ ไม่รับประกันว่าทุกฟีเจอร์ไร้การสูญเสีย ข้อมูลวินิจฉัย ข้อมูลรักษาความเที่ยงตรง และสภาพแวดล้อมเป้าหมายร่วมกำหนดผลจริง

## จากอินพุตสู่ IR

Lottie ใช้ [convertLottieToIR](../../api/lottie-ir/current/convertLottieToIR/) ส่วน SVG ใช้ [convertSVGToIR](../../api/svg2ir/current/convertSVGToIR/) และ GE ใช้ [convertGEToIR](../../api/ge-ir/current/convertGEToIR/) ข้อมูลวินิจฉัยในผลแต่ละตัวอธิบายความหมายที่ปรับมาตรฐาน ละทิ้ง หรือไม่รองรับ

## แก้ไขสองทางระหว่าง GE, IR และ DSL

แต่ละช่วงของ `GE ↔ IR ↔ DSL` มี API แยกกัน:

- GE → IR: [convertGEToIR](../../api/ge-ir/current/convertGEToIR/)
- IR → GE: [convertIRToGE](../../api/ge-ir/current/convertIRToGE/)
- IR → DSL: [convertIRToDSL](../../api/dsl-ir/current/convertIRToDSL/)
- DSL → IR: [convertDSLToIR](../../api/dsl-ir/current/convertDSLToIR/)

ตัวแปลง GE และ DSL ไม่พึ่งกัน แอปพลิเคชันประกอบผ่าน IR อย่างชัดเจน เมื่อแก้ไข ให้เก็บ DSL และ `IRToDSLPreservedData`
เป็นคู่ ความหมายเฉพาะ GE จัดการด้วย `GEToIRPreservedData` การแปลงสองทางไม่ได้หมายความว่าคืนกลับได้ครบหลังแก้ไขใดก็ได้

เมื่อวางระบบอนุภาคเดิมในคอมโพสิชันใหม่ `convertDSLToIR` รับ `particleSources` และคืน `sourceInstances`;
ส่งผลนำเข้า GE เดิมและการแมป ID ที่ตรงกันผ่าน `sources` ให้ `convertIRToGE`
ข้อกำหนดการวางและตัวอย่างสมบูรณ์ดู[คู่มือแก้ไข DSL](../dsl-editing/)

```ts
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertIRToGE(scene);
console.info(result.scene, result.diagnostics);
```

เอาต์พุต GE เป็น JSONScene ที่ส่งให้ตัวเล่น Galacean Effects ที่เข้ากันได้ได้ ขั้นตอนแก้ไขครบดู[การแก้ไขโดยรักษาความเที่ยงตรง](../fidelity-editing/)

[ตัวอย่างกล่องของขวัญใน KiwiBeat](../kiwi-beat/) แสดงวิธีส่งออก DSL เดียวกันเป็น Lottie และ GE

## HTML / CSS เป็น Figma

หากต้องการกู้ข้อมูลออกแบบจากหน้าเว็บ ใช้ `@galacean/html2figma` โดยไม่ต้องผ่าน Animation IR
แพ็กเกจสกัดเลย์เอาต์ ข้อความ ภาพ และสไตล์ที่รองรับหลังเรนเดอร์ แล้วส่งออก Figma Scene เนื้อหาคลิปบอร์ด หรือไฟล์ `.fig`

```ts
import { createFigmaFile, extractScene } from '@galacean/html2figma';

const sceneData = await extractScene('/absolute/path/to/page.html', false, {
  viewport: { width: 390, height: 844 },
  scriptPolicy: 'disabled',
  networkPolicy: 'offline',
});
const result = await createFigmaFile(
  [{ name: 'Imported page', sceneData }],
  { documentName: 'Imported page' },
);
```

ตรวจ `result.validation` ก่อนใช้ `result.bytes` จุดเข้ารากสำหรับ Node.js พึ่ง Playwright Chromium;
เบราว์เซอร์สกัดจาก `@galacean/html2figma/browser` และสร้างข้อมูลเป้าหมายผ่าน `/browser/file` หรือ `/browser/clipboard`
สตริง HTML, Document และโปรเจกต์เสมือน/ZIP พร้อมทรัพยากรมีจุดเข้าต่างกัน ดูรายละเอียดที่
[html2figma API](../../api/?package=html2figma)

การส่งออก `.fig` ใช้เลย์เอาต์ snapshot โดยค่าเริ่มต้น การส่งออกในเบราว์เซอร์รองรับการเข้ารหัสพาธรูปอักขระ และต้องมีรูปอักขระข้อความที่มองเห็นครบโดยค่าเริ่มต้น
ควรให้ไบต์ฟอนต์หรือสิทธิ์ Local Font Access ค่าเริ่มต้นสองฝั่ง การตั้งค่าฟอนต์ และขั้นตอนคลิปบอร์ดดู[การนำเข้าไฟล์ออกแบบและหน้าเว็บ](../design-to-ge/)

นี่คือภาพบันทึกหน้าเว็บ ไม่แปลงการโต้ตอบ JavaScript ไทม์ไลน์แอนิเมชัน CSS หรือตรรกะแอปเป็นพฤติกรรม Figma
ข้อความแก้ไขได้ แต่ฟอนต์ ทรัพยากร และขอบเขต CSS ที่รองรับส่งผลต่อผลลัพธ์ ผู้เรียกควบคุมสคริปต์อินพุต เครือข่าย และสิทธิ์เข้าถึงไฟล์
การปิดสคริปต์หรือเครือข่ายออฟไลน์ไม่เท่ากับการแยกไฟล์ภายในอย่างสมบูรณ์

## ไฟล์ออกแบบ Figma เป็น GE

หากต้องการนำ `.fig` เข้ารันไทม์แอนิเมชัน ให้ใช้ `@galacean/figma2ge` ที่แยกต่างหาก:

```ts
import { convertFigmaToEffects, decodeFigFile } from '@galacean/figma2ge';

const { message, images } = decodeFigFile(figBytes);
const result = convertFigmaToEffects(message, {}, images);
```

`figBytes` คือไบต์ไฟล์ `.fig` ที่ผู้เรียกเตรียม ตรวจ `result.issues` แล้วส่ง `result.scene` ให้ตัวเล่นที่เข้ากันได้
แพ็กเกจนี้ยังอยู่ระหว่างพัฒนา เลย์เอาต์ เอฟเฟกต์ ข้อความ และคอมโพเนนต์บางส่วนจะประมาณหรือละ ไม่รวมการดึงผ่าน Figma URL / API
ใช้ Figma IR ภายในแพ็กเกจ ซึ่งเป็นคนละโมเดลกับ Animation IR

`HTML / CSS → Figma → GE` ต้องให้แอปพลิเคชันเชื่อมสองแพ็กเกจชัดเจน ไม่ใช่การแปลงเว็บไซต์สู่รันไทม์แบบคลิกเดียวไร้การสูญเสีย
ดู [figma2ge README](https://github.com/galacean/design-bridge/blob/main/packages/figma2ge/README-zh_CN.md)

## GLSL Shader เป็น GE

หากมีเอฟเฟกต์ภาพที่สร้างด้วยโปรแกรมแล้ว ใช้ `@galacean/shader2ge` สร้าง GE JSONScene โดยตรง ไม่ต้องแปลงเป็น IR ก่อน
รับแฟรกเมนต์เชดเดอร์ `main()` แบบ GE และ `mainImage` แล้วสร้าง Quad เต็มจอ Shader วัสดุ และไทม์ไลน์

```ts
import { convertShaderToGE } from '@galacean/shader2ge';

const result = convertShaderToGE(`
  precision highp float;
  varying vec2 vUV;
  varying float vTime;

  void main() {
    vec3 color = 0.5 + 0.5 * cos(vTime + vUV.xyx + vec3(0.0, 2.0, 4.0));
    gl_FragColor = vec4(color, 1.0);
  }
`, { duration: 5, previewSize: [1280, 720] });
```

ตรวจ `result.scene` ก่อนใช้ โดยอ่าน `result.diagnostics` การแปลงไม่ต้องมีตัวเล่น แต่การเล่นจริงต้องมี GE Runtime ที่เข้ากันได้
และ WebGL 1.0 ตั้งค่าเท็กซ์เจอร์รูปภาพและ uniform บางชนิดที่รองรับได้ ค่าที่ไม่รองรับอาจมีคำเตือนหรือใช้ค่าทดแทน

การแปลงนี้สำหรับ fragment shader รอบเดียวบนเรขาคณิตเต็มจอคงที่ ไม่รองรับ GLSL ES 3.0 เวอร์เท็กซ์เชดเดอร์กำหนดเอง
บัฟเฟอร์ป้อนกลับ หรือการจัดการเรนเดอร์หลายรอบ และไม่ทดแทนการคอมไพล์ GPU กับการตรวจขณะทำงาน
ดู [shader2ge API](../../api/?package=shader2ge)

## การประกอบและตรวจสอบ

เลือกอินพุตและเป้าหมายก่อน แล้วติดตั้งแพ็กเกจที่ต้องการ เก็บข้อมูลวินิจฉัยและ sidecar ที่จับคู่ ตรวจฟอนต์ ทรัพยากร และ
สภาพแวดล้อมเป้าหมาย การตรวจโครงสร้างผ่านไม่ได้หมายถึงพิกเซลตรงกัน ขอบเขตการทำงานครบดู[สภาพแวดล้อมและข้อจำกัด](../runtime-and-limits/)
