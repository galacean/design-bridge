# แนวทางปฏิบัติ

หน้านี้แนะนำแนวทางตามสถานการณ์ ตัวอย่างเป็นโค้ดคงที่ ไม่รันบนหน้าทันที หากต้องการดูผลจริง ดู[ทดลองในเวิร์กเบนช์ภายในเครื่อง](../playground/)

## กรณีที่ 1: นำไฟล์ Lottie ขึ้นใช้งานด้วย GE

1. ตรวจด้วย `validateIRScene` ทันทีหลังแปลง แล้วจึงสร้าง GE
2. วนอ่าน `diagnostics` บันทึกรายการ `dropped`, `unsupported` ลงล็อกบิลด์ และให้ฝ่ายออกแบบสุ่มตรวจรายการ `approximated`
3. แก้พาธทรัพยากรสัมพัทธ์ทั้งหมดด้วย `resourceBaseUrl` (ที่อยู่สัมบูรณ์) `extractLottieFromZip` แปลงทรัพยากรในแพ็กเกจที่รองรับเป็น Data URL
   ส่วนทรัพยากรภายนอกที่ไม่มีใน ZIP ต้องยังเข้าถึงได้ขณะทำงาน
4. ใช้หน้าเปรียบเทียบเฟรมในเวิร์กเบนช์ตรวจเฟรมตัวแทน แล้วทดสอบถดถอยแบบชุด

```ts
import { validateIRScene } from '@galacean/animation-ir/validator';
import { convertLottieToIR } from '@galacean/lottie2ir';

const { scene, diagnostics } = convertLottieToIR(lottieJSON, { resourceBaseUrl });
const report = validateIRScene(scene);

if (!report.valid) {
  throw new Error('Invalid IR scene');
}
const blocking = diagnostics.filter(item => item.action === 'unsupported');

if (blocking.length > 0) {
  console.warn('Unsupported Lottie features', blocking);
}
```

## กรณีที่ 2: แก้ไข GE เดิมอย่างควบคุมได้ (รวมการแก้ด้วย AI)

เส้นทางคือ `GE → IR → DSL → แก้ไข → IR → GE` หัวใจคือเก็บข้อมูลที่จับคู่ไว้สองชุด และลดการแก้ DSL ให้น้อยที่สุด

```ts
import { convertGEToIR, convertIRToGE, updateGEToIRPreservedData } from '@galacean/ge-ir';
import { convertDSLToIR, convertIRToDSL, validateDSL } from '@galacean/dsl-ir';

const imported = convertGEToIR(geScene, { frameRate: 30 });
const editable = convertIRToDSL(imported.scene);

const nextDSL = await editDSL(editable.dsl); // ผู้ใช้หรือโมเดลแก้ไข

if (validateDSL(nextDSL).result === 'fail') {
  throw new Error('Invalid DSL');
}
const restored = convertDSLToIR(nextDSL, { preservedData: editable.preservedData });
const gePreserved = updateGEToIRPreservedData(imported.scene, restored.scene, imported.preservedData);
const output = convertIRToGE(restored.scene, { preservedData: gePreserved });
```

- ต้องเก็บ `imported.preservedData` (GE sidecar) และ `editable.preservedData` (DSL sidecar) พร้อมฉากที่สร้างข้อมูลนั้น
  อย่านำไปใช้ข้ามฉาก
- หลังเขียน DSL กลับเป็น IR ใหม่ ต้องใช้ `updateGEToIRPreservedData` ประสาน GE sidecar ก่อนส่งออก GE
- ตรวจเอาต์พุตโมเดลด้วย `validateDSL` ก่อน แล้วแปลงเมื่อผ่าน หากตรวจไม่ผ่าน ให้ส่งรายการปัญหากลับไปแก้แทนการย้อนใช้ค่าเดิมแบบเงียบ
- แก้เฉพาะฟิลด์ที่ต้องเปลี่ยน ให้ sidecar คืนเลเยอร์ที่ไม่แก้ เพื่อรักษาความหมายเดิมของ GE ให้มากที่สุด
- ใช้ `convertDSLToIR` กับ callback `onChange` / `onWarning` เพื่อตรวจสอบว่าการแก้ครั้งนี้นำไปใช้จริงอย่างไร
- แพ็กเกจ GE และ DSL ไม่พึ่งกัน แอปพลิเคชันเป็นผู้เชื่อมต่อ เก็บ sidecar สองชุดแยกฟิลด์และส่งให้เฉพาะอะแดปเตอร์เจ้าของ

## กรณีที่ 3: แอนิเมชันเวกเตอร์ SVG และการแยกรูปภาพ/ข้อความเป็นเลเยอร์

- ต้องการเล่น: `convertSVGToGE` ส่งออก GE ตรวจ `warnings` แล้วส่งให้ตัวเล่น
- ต้องการแก้ต่อ: ใช้ `convertSVGToIR` แล้วตามเส้นทางแก้ไข DSL
- ต้องการส่งมอบแบบแยกเลเยอร์: ใช้ `convertSVGToLayers` และอ่านรูปภาพทั้งหมดผ่าน `loadImage` เพื่อจัดการสิทธิ์กับแคช
- การส่งออกแบบคงที่ในเบราว์เซอร์อบกราฟิกที่รองรับเป็น PNG ได้ รักษาลำดับอาร์เรย์ ตรวจคำเตือนการอบ และใช้ `rasterScale` เลือกความละเอียดเอาต์พุต
  Node ไม่มีเส้นทางแรสเตอร์ของเบราว์เซอร์นี้
- ระยะเวลา SVG แบบเคลื่อนไหวมาจากช่วงทำงาน SMIL ส่วน SVG คงที่ให้ส่ง `durationSeconds` ชัดเจน อย่าพึ่งค่าเริ่มต้น
- ฟอนต์ในฉาก GE ต้องพร้อมใช้ขณะทำงาน โดยส่งผ่านตัวเลือก `fonts`

## กรณีที่ 4: สร้างหน้าเว็บกลับเป็น Figma

- กำหนด `viewport` คงที่ ปิดสคริปต์ที่ไม่จำเป็น และรวมทรัพยากรใน ZIP หรือโปรเจกต์เสมือน การสกัดใน Node รองรับ `networkPolicy: 'offline'` ด้วย
  API เบราว์เซอร์ไม่มีสวิตช์ออฟไลน์ที่เทียบเท่า
- ส่งไบต์ฟอนต์หรือขอสิทธิ์ Local Font Access เมื่อส่งออกในเบราว์เซอร์ การสร้าง `.fig` ในเบราว์เซอร์ปฏิเสธข้อความที่มองเห็นแต่ขาดรูปอักขระโดยค่าเริ่มต้น
  ใช้เลย์เอาต์ snapshot เพื่อเก็บตำแหน่งที่วัดได้ และเปิด Auto Layout เฉพาะเมื่อตั้งใจให้จัดเรียงใหม่ได้
- ตรวจ `result.validation` หลังสร้างไฟล์ แล้วจึงเขียน `result.bytes`
- การโต้ตอบและแอนิเมชัน CSS ของหน้าจะไม่คืนกลับ ให้ใช้เป็นภาพบันทึกแบบออกแบบ
- ใช้จุดเข้ารากใน Node.js และ `@galacean/html2figma/browser` ในเบราว์เซอร์ อย่านำเส้นทาง Playwright เข้าเบราว์เซอร์

## กรณีที่ 5: จากงานออกแบบ Figma สู่ GE

```ts
const { message, images } = decodeFigFile(figBytes);
const result = convertFigmaToEffects(message, {}, images);

if (result.issues.length > 0) {
  console.warn(result.issues);
}
```

แพ็กเกจนี้ยังอยู่ระหว่างพัฒนา หลังอัปเกรดแต่ละครั้งให้ทดสอบถดถอยด้วยชุด `.fig` ตัวแทนเดิม โดยเน้นการประมาณเลย์เอาต์ ข้อความ และเอฟเฟกต์
หากต้องการเส้นทางครบจากเว็บถึงรันไทม์ ให้แอปพลิเคชันเชื่อม `html2figma` กับ `figma2ge` ชัดเจน อย่าคาดหวังการแปลงไร้การสูญเสียในขั้นเดียว

## กรณีที่ 6: ใช้ Shader เป็นพื้นหลังที่สร้างด้วยโปรแกรม

- ใช้ fragment shader รอบเดียวและไวยากรณ์ WebGL 1.0 โดยคอมไพล์ยืนยันใน GE Runtime เป้าหมายก่อน
- ใช้ `uniformOverrides` เปิดพารามิเตอร์ให้ปรับ และ `channelTextures` ผูกเท็กซ์เจอร์รูปภาพ ใช้ `result.uniforms` สร้างแผงพารามิเตอร์ได้
- ระบุ `duration`, `previewSize` และ `endBehavior` ชัดเจน อย่าพึ่งค่าเริ่มต้น 5 วินาทีและ 512×512

```ts
const result = convertShaderToGE(fragmentSource, {
  duration: 8,
  previewSize: [1080, 1080],
  uniformOverrides: { uSpeed: 1.5 },
});
```

## แนวปฏิบัติทางวิศวกรรมทั่วไป

| แนวปฏิบัติ | เหตุผล |
| --- | --- |
| อ่านข้อมูลวินิจฉัย คำเตือน หรือ issues เสมอ | แปลงสำเร็จไม่ได้หมายถึงความหมายไม่สูญเสีย |
| เก็บฐานอ้างอิงการแก้ไขแยกกัน | อะแดปเตอร์ GE/IR/DSL เก็บอินพุตไว้ แต่การส่งออก HTML ใน Node อัปเดตแหล่งฟอนต์ของโหนดฉากที่ส่งเข้า |
| เก็บ sidecar พร้อมผลลัพธ์ที่ตรงกัน | ข้อมูลรักษาความเที่ยงตรงตรงกับฉากแบบหนึ่งต่อหนึ่ง |
| ทดสอบถดถอยด้วยตัวอย่างเล็กและคงที่ | การทดสอบเป็นชุดช่วยพบความต่างจากการอัปเกรด |
| นำเข้าผ่านจุดเข้าสาธารณะของแพ็กเกจเท่านั้น | พาธภายในไม่อยู่ในสัญญาที่เสถียร |
| ตรวจพิกเซลในตัวเล่นเป้าหมาย | ตรวจผ่านไม่ได้หมายความว่าเรนเดอร์เหมือนกัน |

รายละเอียดแต่ละกรณี: [คู่มือแก้ไข DSL](../dsl-editing/), [คู่มือแปลง Shader เป็น GE](../shader-to-ge/), [การนำเข้าไฟล์ออกแบบและหน้าเว็บ](../design-to-ge/)

ถัดไป: [การแก้ปัญหา](../troubleshooting/) แล้ว[ทดลองในเวิร์กเบนช์ภายในเครื่อง](../playground/)
