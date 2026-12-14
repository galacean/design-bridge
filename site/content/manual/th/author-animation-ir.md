# สร้าง Animation IR

ส่วนใหญ่ตัวแปลงสร้าง IR ให้ แต่การสร้างเองช่วยให้เข้าใจโมเดล และเหมาะกับการเขียน fixture ทดสอบหรืออะแดปเตอร์ต้นทางกำหนดเอง
บทนี้เริ่มจากฉากขั้นต่ำ แล้วเพิ่มเลเยอร์ คีย์เฟรม และทรัพยากรทีละขั้น นิยามฟิลด์ให้ยึด [animation-ir README](https://github.com/galacean/design-bridge/blob/main/packages/animation-ir/README-zh_CN.md)
และ [เอกสาร API](../../api/?package=animation-ir)

## ฉากขั้นต่ำ

`IRScene` ประกอบด้วยคอมโพสิชันจุดเข้า รายการคอมโพสิชัน และทะเบียนทรัพยากร `format` และ `schemaVersion` เป็นค่าคงที่

```ts
import { IREndBehavior, IRLayerType, type IRScene } from '@galacean/animation-ir';
import { validateIRScene } from '@galacean/animation-ir/validator';

const scene: IRScene = {
  format: 'animation-ir',
  schemaVersion: '1.1.0',
  entryCompositionId: 'main',
  compositions: [{
    id: 'main',
    name: 'Main',
    width: 750,
    height: 400,
    frameRate: 30,
    inPoint: 0,
    outPoint: 60,
    endBehavior: IREndBehavior.Loop,
    layers: [],
  }],
  assets: [],
};

console.info(validateIRScene(scene).valid);
```

## เวลาและพิกัด

- หน่วยเวลาเป็น**เฟรม** แต่ละคอมโพสิชันมี `frameRate` ของตัวเอง `60` เฟรมที่ 30 fps เท่ากับ 2 วินาที
- ช่วงทำงานของเลเยอร์เป็นช่วงครึ่งเปิด `[inFrame, outFrame)`
- จุดกำเนิดพิกัดอยู่ซ้ายบน X ไปขวา Y ลงล่าง หน่วยพิกเซล การหมุนเป็นองศา สเกลเป็นตัวคูณ สีเป็น RGBA ช่วง `0..1`
- `position` คือตำแหน่ง anchor ในพิกัดโหนดแม่ ส่วน `anchor` คือศูนย์หมุนและสเกลในพิกัดภายในเลเยอร์
- อาร์เรย์ `layers` เรียง painter order จากล่างขึ้นบน `parentId` สืบทอดเฉพาะการแปลง ไม่กระทบลำดับวาด

![จุดกำเนิดพิกัดอยู่ซ้ายบน X ไปทางขวาและ Y ลงล่าง ช่วงทำงานของเลเยอร์รวมจุดเริ่มแต่ไม่รวมจุดสิ้นสุด ที่ 30 fps จำนวน 60 เฟรมเท่ากับ 2 วินาที position คือตำแหน่ง anchor ในระบบพิกัดของโหนดแม่](https://mdn.alipayobjects.com/huamei_e8ydlc/afts/img/iUOuT7msr9MAAAAAQHAAAAgADuimAQFr/original)

## เพิ่มเลเยอร์

ชนิดเลเยอร์กำหนดข้อมูลบังคับ:

| ชนิด | ข้อมูลบังคับ |
| --- | --- |
| `solid` | `content.color`, `localBounds` |
| `image` | `content.assetId`, `localBounds` |
| `text` | `content` (รวม `fontAssetId`) |
| `shape` | `content.shapes` |
| `precomp` | `content.compositionId`, `content.clipToBounds` |
| `particle` | `content.maxParticles`, `content.startLifetime` (จำนวนเฟรมของคอมโพสิชันเจ้าของ), `content.emission`, `localBounds` |
| `null` | ไม่มี มักใช้เป็นโหนดแม่สำหรับการแปลง |

ต่อไปเพิ่มพื้นหลังสีเดียวและข้อความที่เคลื่อนลง พร้อมลงทะเบียนทรัพยากรฟอนต์ระบบให้ข้อความ:

```ts
const [composition] = scene.compositions;

composition.layers.push(
  {
    id: 'bg',
    type: IRLayerType.Solid,
    time: { inFrame: 0, outFrame: 60 },
    visible: true,
    content: { color: [0.1, 0.1, 0.2, 1] },
    localBounds: { x: 0, y: 0, width: 750, height: 400 },
  },
  {
    id: 'title',
    type: IRLayerType.Text,
    time: { inFrame: 0, outFrame: 60 },
    visible: true,
    content: {
      text: 'Hello',
      color: [1, 1, 1, 1],
      fontAssetId: 'font',
      fontSize: 48,
      letterSpacing: 0,
      lineHeight: 56,
      textAlign: 'center',
    },
    transform: {
      position: {
        type: 'keyframed',
        keyframes: [
          { frame: 0, value: [375, 120, 0], outTangent: { x: 0.33, y: 0 } },
          { frame: 30, value: [375, 200, 0], inTangent: { x: 0.67, y: 1 } },
        ],
      },
    },
  },
);
scene.assets.push({
  id: 'font',
  type: 'font',
  family: 'sans-serif',
  style: 'normal',
  weight: 400,
  source: { kind: 'system' },
});
```

## พร็อพเพอร์ตีแอนิเมชัน

พร็อพเพอร์ตีที่ทำแอนิเมชันได้ (`position`, `scale`, `rotation`, `opacity`) แยกด้วย `type`:

- `{ type: 'static', value }`: ค่าคงที่
- `{ type: 'keyframed', keyframes }`: ลำดับคีย์เฟรม `frame` อยู่ใน**โดเมนเฟรมของคอมโพสิชัน** ไม่ใช่ออฟเซ็ตจากจุดเริ่มเลเยอร์
  easing ระหว่างสองคีย์เฟรมขึ้นกับ `outTangent` ของจุดเริ่มและ `inTangent` ของจุดจบ ส่วน `hold` หมายถึงคงค่าจนถึงคีย์เฟรมถัดไป

`anchor` เป็นค่าคงที่ เนื้อหาข้อความ เรขาคณิตรูปทรง การเติมและเส้นขอบก็เป็นข้อมูลคงที่ หากต้องการแอนิเมชันให้ใช้การแปลงของเลเยอร์เจ้าของ

## ทรัพยากร

รูปภาพและฟอนต์ลงทะเบียนใน `scene.assets` เลเยอร์อ้างอิงผ่าน `assetId` / `fontAssetId` แหล่งทรัพยากร:

```ts
import { createIRResourceSource, resolveIRResourceUrl } from '@galacean/animation-ir/adapter';

const imageURL = resolveIRResourceUrl('./a.png', 'https://cdn.example.com/scenes/intro.json');
const externalSource = createIRResourceSource(imageURL);
// { kind: 'url', url: 'https://cdn.example.com/scenes/a.png' }
const embeddedSource = createIRResourceSource('data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22/%3E');
// แหล่งข้อมูลฝังตัวเก็บ mimeType และ Base64 data ที่ไม่มีคำนำหน้า data:
```

อะแดปเตอร์ควรแก้ที่อยู่สัมพัทธ์ร่วมกับที่อยู่ต้นทางก่อนเขียน ฟอนต์ระบบขึ้นกับสภาพแวดล้อม การตรวจจะแจ้งคำเตือนการพกพา

## การตรวจสอบและจัดการข้อผิดพลาด

```ts
import { assertIRScene, validateIRScene } from '@galacean/animation-ir/validator';

const result = validateIRScene(scene);

for (const issue of [...result.errors, ...result.warnings]) {
  console.info(issue.code, issue.path, issue.message);
}
const input: unknown = JSON.parse(serialized);

assertIRScene(input); // ล้มเหลวจะโยน IRValidationError; สำเร็จจะจำกัดชนิด input เป็น IRScene
```

ปัญหาที่พบบ่อย: ID ซ้ำ การอ้างอิงทรัพยากรหรือ Precomp ที่ไม่มีเป้าหมาย วงจรเลเยอร์แม่ ไม่มี `localBounds` และช่วงเวลาไม่ถูกต้อง
`validateIRScene` คืนปัญหาทั้งหมดครั้งเดียว เหมาะกับแสดงในตัวแก้ไข ส่วน `assertIRScene` เหมาะกับหยุดทันทีที่ขอบเขตบริการ
ตรวจผ่านแปลว่าโครงสร้างถูกต้องเท่านั้น ไม่รับประกันว่าจะโหลดทรัพยากรได้หรือพิกเซลตรงกัน

## เอาต์พุต

ส่ง IR ที่ถูกต้องให้ตัวแปลงได้โดยตรง:

```ts
import { convertIRToGE } from '@galacean/ge-ir';
import { convertIRToDSL } from '@galacean/dsl-ir';

const ge = convertIRToGE(scene);
const editable = convertIRToDSL(scene);
```

อ่าน[การนำเข้า Lottie และ SVG](../import-animation/) ต่อเพื่อเรียนรู้การสร้าง IR ด้วยตัวแปลง
