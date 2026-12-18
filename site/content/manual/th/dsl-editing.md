# คู่มือแก้ไข DSL

DSL เป็น JSON สำหรับให้คนและโมเดลแก้ไข ใช้เวลาเป็น**วินาที** สีเป็นสตริง และแอนิเมชันเป็นเส้นโค้งแบ่งช่วง จึงอ่านและเขียนง่ายกว่า Animation IR
`@galacean/dsl-ir` มีการตรวจสอบและแปลงไปกลับกับ IR นิยามฟิลด์ดูชนิดอย่าง [Composition](../../api/dsl-ir/current/Composition/)
นิยามอ้างอิงหลักคือ [schema.ts](https://github.com/galacean/design-bridge/blob/main/packages/dsl-ir/src/dsl/schema.ts)

## โครงสร้างเอกสาร

เอกสาร DSL ประกอบด้วย `meta` และ `layers`:

```ts
import { validateDSL, convertDSLToIR, type Composition } from '@galacean/dsl-ir';

const dsl: Composition = {
  meta: {
    name: 'demo',
    duration: 2, // วินาที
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
        t: [0, 1], // เวลาเริ่มและสิ้นสุดของช่วงนี้ (วินาที)
        start: [375, 120, 0],
        end: [375, 200, 0],
        easing: [0.33, 0, 0.67, 1], // เส้นโค้งเบซิเยร์กำลังสาม
      }],
    },
    opacity: { a: false, value: 1 },
    text: { content: 'Hello', size: 48, color: '#ffffff', align: 'center' },
  }],
};
```

- ชนิดเลเยอร์: `null` (โหนดแปลงรูป), `layer` (รูปภาพ ต้องมี `asset`), `text` (ต้องมี `text`), `particle` (ต้องมี `particle`)
- พร็อพเพอร์ตีใช้ `{ a: false, value }` สำหรับค่าคงที่ และ `{ a: true, animation: [...] }` สำหรับแอนิเมชันแบ่งช่วง จุดจบและจุดเริ่มของช่วงติดกันอาจต่างกัน
  เพื่อแสดงการรีเซ็ตทันที
- **ค่าเริ่มต้น**ของ `position.z` กำหนดการซ้อนเลเยอร์ระดับเดียวกัน ค่ายิ่งมากยิ่งอยู่บน ลำดับอาร์เรย์ไม่ได้กำหนดการบัง
- ละ `time_range`, `rotation`, `scale`, `anchor`, `opacity` ได้ เมื่อไม่ระบุ การเขียนกลับแบบรักษาความเที่ยงตรงจะใช้ค่าต้นฉบับ การแปลงใหม่ใช้ค่าเริ่มต้น
- จุดกำเนิดข้อความภายในคือจุดตัดของตำแหน่งจัดแนวนอนกับเส้นฐานบรรทัดแรก ความกว้างสูงไม่เพิ่มการเลื่อน การแปลงใช้การชดเชยขอบเขตข้อความ IR โดยคงการแปลงของโหนดแม่
  และใช้จุดยึดข้อความเพียงครั้งเดียว

## ตรวจสอบก่อนแปลง

`validateDSL` รับอินพุตใดก็ได้ ไม่โยนข้อยกเว้น และคืน `result` (`'pass'` หรือ `'fail'`), `errors` และ `warnings`:

```ts
const report = validateDSL(dsl);

if (report.result === 'fail') {
  for (const issue of report.errors) {
    console.error(issue.code, issue.path, issue.message);
  }
}
```

แต่ละปัญหามี `code` คงที่, JSON `path` และ `layerId` ที่ไม่บังคับ ทั้งการแก้ไขด้วยมือและเอาต์พุตโมเดลควรผ่านขั้นนี้ก่อน
ส่ง `errors` กลับให้โมเดลตามเดิมเพื่อให้แก้ไขตัวเองได้

## สร้างจากศูนย์

DSL ที่สร้างใหม่ไม่ต้องมีข้อมูลรักษาความเที่ยงตรง:

```ts
const { scene, diagnostics } = convertDSLToIR(dsl);
```

`scene` หลังแปลงจะตรงตามสัญญา Animation IR เสมอ และส่งต่อเข้า `convertIRToGE` ได้

หากต้องการสร้างร่าง DSL จากข้อความหรือรูปภาพ โปรดดู[ตัวอย่าง KiwiBeat](../kiwi-beat/)

## แก้ไขฉากที่มีอยู่

ส่งออก DSL จาก IR และเก็บ `preservedData` คู่กับ DSL:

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

- `onChange` รายงานการแก้ไขที่นำไปใช้ทีละรายการ ส่วน `onWarning` รายงานการแก้ไขที่ละเว้นอย่างปลอดภัย (เช่นเพิ่มเลเยอร์ เปลี่ยนชนิด) warning ไม่หยุดการแปลง
- เก็บ `preservedData` ถาวรด้วย `JSON.stringify` ได้ แต่อย่าแก้ไขหรือพึ่งโครงสร้างภายใน
- การเขียนกลับรักษาความเที่ยงตรงรองรับการแก้ฟิลด์ ลบ และจัดลำดับใหม่ภายใต้โหนดแม่เดิมของเลเยอร์ที่มีอยู่
- พรีคอมโพสิชันจะถูกคลี่ใน DSL อินสแตนซ์ที่แชร์กันแก้เลเยอร์ต้นทางเดียวกันร่วมกัน หากแก้ฟิลด์เดียวกันขัดแย้ง จะเก็บค่าเดิมและแจ้ง warning
- DSL ไม่ถูกต้อง ข้อมูลรักษาความเที่ยงตรงไม่ตรง หรือการแก้ตำแหน่งที่รักษาความลึกเดิมไม่ได้ จะโยนข้อยกเว้น เมื่อจับได้ให้เก็บฉากที่ถูกต้องล่าสุด และแทนที่หลังสำเร็จเท่านั้น

## ใช้ร่วมกับ GE

เมื่อแก้ฉาก GE ข้อมูลรักษาความเที่ยงตรงของ GE และ DSL **แยกจากกัน** หลังเขียน DSL กลับเป็น IR ใหม่ ให้ประสานข้อมูลของ GE ก่อนส่งออก:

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

หากข้าม `updateGEToIRPreservedData` GE sidecar จะไม่สอดคล้องกับ IR ที่แก้แล้ว

## เลเยอร์อนุภาค

อนุภาคเป็นเลเยอร์ปกติที่มี `type: 'particle'` แก้ไข `options` (`maxCount`, `startLifetime`) และ `emission` ได้
(`rateOverTime`, `bursts`)

- ค่าตัวเลขใช้ส่วนย่อยของ GE `NumberExpression`: ค่าคงที่หรือช่วงสุ่ม เส้นโค้ง IR จะถูกฉายพร้อมข้อมูลวินิจฉัย และ sidecar จะรักษาฟิลด์ที่ไม่แก้ไว้
- `startLifetime` เวลา burst และช่วงห่างใช้วินาที ส่วน `rateOverTime` ใช้อนุภาคต่อวินาที อะแดปเตอร์แปลงตามอัตราเฟรมของคอมโพสิชัน IR ที่มีอนุภาค รวมถึงภายในพรีคอมโพสิชัน
- เมื่อไม่ระบุ `burst.cycles` หรือเป็น `0` หมายถึงทำซ้ำต่อเนื่อง หากต้องการปล่อยครั้งเดียวต้องตั้ง `cycles: 1` ชัดเจน เมื่อทำซ้ำ `interval` (วินาที) ต้องมากกว่า 0
- `shape` เป็นเรขาคณิตตัวปล่อยแบบอ่านอย่างเดียวจากอะแดปเตอร์ต้นทาง เพื่อช่วยโมเดลเข้าใจ อย่าเขียนกลับเอง
- ตัวเรนเดอร์ เท็กซ์เจอร์ และฟิลด์เฉพาะ GE เก็บในข้อมูลรักษาความเที่ยงตรงของ GE การส่งออกอนุภาคต้องมีฉากเดิมหรือ GE sidecar ที่เชื่อถือได้ของแต่ละแหล่งที่วางตามด้านล่าง

## รวมแหล่งอนุภาค

ใช้ `particleSources` เพื่อวางระบบอนุภาคที่มีอยู่และเลเยอร์ทั่วไปใน DSL เป้าหมายฉบับสมบูรณ์เดียว
`fullDSL` ในตัวอย่างต่อไปเป็นเอกสารเป้าหมายที่ผ่านการตรวจสอบ มีโหนดใบอนุภาคระดับราก ID `target-particle`;
`particleGE` เป็นแหล่ง GE 3.6 ที่เชื่อถือได้ คอมโพสิชันอนุภาคต้องมีองค์ประกอบที่จำเป็นครบในตัว:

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

- `layers` แมป ID ของ DSL เป้าหมายไปยัง ID ของ DSL ต้นทาง แต่ละรายการวางหนึ่งระบบหรือกลุ่มต้นทางครบชุดใน IR Precomp แยกกัน;
  ระบบที่เชื่อมโยงกันต้องอยู่ด้วยกัน การวางซ้ำใช้คนละรายการ
- เป้าหมายต้องเป็นโหนดใบอนุภาคระดับราก ตำแหน่งคงที่ หมุนเฉพาะแกน Z สเกล XY เท่ากัน และ `scale.z = 1`
  ระบบที่ใช้รายการเดียวกันต้องมีขนาดเป้าหมายและการแปลงเพื่อวางเหมือนกัน
- ความกว้างสูงและตำแหน่งเป้าหมายจะวางพื้นที่ต้นทางแบบรักษาสัดส่วนโดยไม่ครอป `position.z` กำหนดลำดับซ้อนกับเลเยอร์ทั่วไป
  ใช้ `authoringBounds` ที่ไม่บังคับเพื่อเลือกพื้นที่ต้นทาง ค่าเริ่มต้นคือแคนวาสต้นทางทั้งหมด
- การหมุนและสเกลใช้กับชั้นห่อ ไม่แก้ตัวปล่อยต้นทาง เมื่อโคลนเลเยอร์ต้นทางทำเลย์เอาต์ใหม่ ควรรีเซ็ตสองฟิลด์นี้ก่อน
  ชื่อ ความทึบ เวลา และพารามิเตอร์อนุภาคที่แก้ไขได้ยังอัปเดต IR ต้นทาง
- หากละ `time_range` อนุภาคและโหนดบรรพบุรุษจะขยายถึงระยะเวลาของโฮสต์ เวลาที่ระบุชัดเจนคงเดิม `meta.duration` ควบคุมหน้าต่างการเล่นของโฮสต์
- เมื่อมีหลายแหล่ง ให้จับคู่ `sourceIndex` / `idMap` ที่คืนมากับผลนำเข้า GE ต้นฉบับในดัชนีเดียวกัน
  การส่งออก GE ใช้ `sources` กู้คืนและประสานข้อมูลต้นทาง แพ็กเกจ DSL ไม่อ่าน GE sidecar

การวางแหล่ง GE จะปรับการเคลื่อนไหวในพิกัดโลกและเปิดการชดเชยขนาดสไปรต์โดยค่าเริ่มต้น ตรวจข้อมูลวินิจฉัย `GE_PARTICLE_SIZE_COMPENSATION`,
`GE_PARTICLE_TEXTURE_FILL_MISSING`, `GE_PARTICLE_DEPTH_CLIPPED` เป็นต้น
`sizeCompensation` ของแต่ละแหล่งตั้งเป็น `false` หรือตัวคูณบวกคงที่ได้ ส่วน `particleTextureFills` ใช้ ID คอมโพเนนต์ ParticleSystem เดิม
เพื่อให้ค่าเฉลี่ยการครอบคลุมความทึบที่คำนวณล่วงหน้า รายละเอียดดู
[คู่มืออนุภาค GE](https://github.com/galacean/design-bridge/blob/main/packages/ge-ir/README-zh_CN.md#粒子空间适配)

## ข้อผิดพลาดที่พบบ่อย

| อาการ | สาเหตุ | วิธีแก้ |
| --- | --- | --- |
| ลำดับเลเยอร์ไม่เปลี่ยนหลังแก้ไข | DSL เรียงด้วย `position.z` ไม่ใช่ลำดับอาร์เรย์ | เปลี่ยนค่าเริ่มต้นของ `position.z` |
| เลเยอร์ใหม่ไม่ปรากฏ | การเขียนกลับรักษาความเที่ยงตรงไม่รองรับการเพิ่มเลเยอร์ | ดู `onWarning` และเพิ่มจากฝั่ง IR |
| แจ้งว่าข้อมูลรักษาความเที่ยงตรงไม่ตรง | ใช้ `preservedData` ของฉากอื่น | เก็บคู่กับ DSL ที่ตรงกัน |
| ตรวจขนาดฟอนต์ไม่ผ่าน | `size`, `line_height` ต้องมากกว่า 0 | แก้ค่าตัวเลข |

อ่านต่อที่[การแก้ไขโดยรักษาความเที่ยงตรง](../fidelity-editing/) หรือกลับไป[แนวทางปฏิบัติ](../best-practices/)
