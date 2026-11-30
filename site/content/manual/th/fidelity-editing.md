# การแก้ไขโดยรักษาความเที่ยงตรง

เก็บ DSL ที่แก้ไขได้คู่กับ sidecar รักษาความเที่ยงตรง sidecar บันทึกข้อมูลต้นทางและการแมปที่แสดงโดยตรงไม่ได้เมื่อฉายเป็น DSL

![แปลง GE เป็น IR และ DSL โดยเก็บ DSL คู่กับข้อมูลรักษาความเที่ยงตรงของ DSL หลังแก้ไขให้เขียนกลับเป็น IR แล้วประสานข้อมูลรักษาความเที่ยงตรงของ GE ก่อนส่งออก GE](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/0D6lQLan1uEAAAAAQIAAAAgADuimAQFr/original)

## IR และ DSL ไปกลับ

```ts
import { convertIRToDSL, convertDSLToIR } from '@galacean/dsl-ir';

const editable = convertIRToDSL(scene);
// แก้ editable.dsl โดยเก็บ editable.preservedData ไว้
const restored = convertDSLToIR(editable.dsl, {
  preservedData: editable.preservedData,
});
console.info(restored.scene, restored.diagnostics);
```

[IRToDSLPreservedData](../../api/dsl-ir/current/IRToDSLPreservedData/) ต้องจับคู่กับ DSL ที่สร้างมัน ห้ามผสม sidecar ข้ามฉาก ตัวแปลงไม่แก้ไขอินพุต

## รักษาต้นทาง GE

GE → IR คืน `GEToIRPreservedData` ของตัวเอง แอปพลิเคชันเก็บ sidecar ของ GE และ DSL แยกกัน และส่งข้อมูลรักษาความเที่ยงตรง GE กลับเมื่อ IR → GE หากแก้ IR ให้ใช้ `updateGEToIRPreservedData` ประสานก่อน ดู[คู่มือแก้ไข DSL](../dsl-editing/) แพ็กเกจ DSL ไม่จัดการ GE sidecar

องค์ประกอบรันไทม์เฉพาะ GE แทร็กคอมโพเนนต์ วัสดุ สื่อ และการตั้งค่าเรนเดอร์อนุภาคเก็บใน sidecar นี้ได้
การเก็บข้อมูลไม่ได้แปลว่าจะแก้ฟิลด์เหล่านั้นผ่าน IR หรือ DSL ได้ การเล่นยังต้องมีปลั๊กอินรันไทม์ที่ตรงกัน
เมื่อวางแหล่งอนุภาคในคอมโพสิชันใหม่ ให้ใช้ `convertIRToGE` กับ `sources` เพื่อส่งผลนำเข้าเดิมและการแมป ID ให้ขั้นส่งออกประสานแหล่งเหล่านี้

## ขอบเขตการแก้ไข

การแก้ที่ไม่รองรับแต่กู้คืนได้จะแจ้งข้อมูลวินิจฉัย DSL หรือ IR ที่ไม่ถูกต้อง หรือ sidecar ที่ไม่ตรงอาจโยนข้อยกเว้น อ่านข้อมูลวินิจฉัยและตรวจผลเรนเดอร์จริง อย่าถือว่าคืนค่าสำเร็จแปลว่าพิกเซลตรงกัน
