# การนำเข้า Lottie และ SVG

บทนี้สาธิตอินพุตแอนิเมชันสองชนิดที่ใช้บ่อย ตามลำดับ “อินพุต → IR → ตรวจสอบ → เอาต์พุต” เมื่ออ่านจบ คุณจะแปลง Lottie หรือ SVG เป็น
ฉาก Galacean Effects (GE) และอ่านข้อมูลวินิจฉัยได้

## Lottie → IR → GE

`@galacean/lottie-ir` รับออบเจ็กต์ Lottie JSON หรือสตริงที่ซีเรียลไลซ์ การแปลงเป็นแบบซิงโครนัส และโยน `LottieConverterError` เมื่อล้มเหลว

```ts
import { convertLottieToIR, LottieConverterError } from '@galacean/lottie-ir';
import { validateIRScene } from '@galacean/animation-ir/validator';
import { convertIRToGE } from '@galacean/ge-ir';

try {
  const { scene, diagnostics } = convertLottieToIR(lottieJSON, {
    resourceBaseUrl: 'https://cdn.example.com/lottie/',
  });
  const report = validateIRScene(scene);
  const effects = convertIRToGE(scene);

  console.info(report.valid, diagnostics, effects.scene);
} catch (error) {
  if (error instanceof LottieConverterError) {
    console.error(error.message);
  }
  throw error;
}
```

- `resourceBaseUrl` ต้องเป็นที่อยู่สัมบูรณ์ ใช้แก้พาธรูปภาพและฟอนต์สัมพัทธ์ใน Lottie โดยไม่ดาวน์โหลดทรัพยากรภายนอกระหว่างแปลง
- แต่ละรายการใน `diagnostics` มี `action` (`normalized`, `approximated`, `dropped`, `unsupported`) และพาธ JSON
  เพื่อระบุฟีเจอร์ที่ถูกประมาณหรือละทิ้ง
- `convertIRToGE` คืน `scene` (GE JSONScene), `diagnostics` และ `itemLayerIds` (การแมปองค์ประกอบ GE กับเลเยอร์ IR)

### ZIP พร้อมทรัพยากร

ไฟล์มักส่งมอบเป็น ZIP ให้แยก JSON และทรัพยากรก่อนส่งเข้าตัวแปลง ทรัพยากรใน ZIP จะถูกแปลงเป็น Data URL

```ts
import { convertLottieToIR, extractLottieFromZip } from '@galacean/lottie-ir';

const extracted = await extractLottieFromZip(zipArrayBuffer);
const { scene } = convertLottieToIR(extracted.json, { zipResources: extracted });
```

ข้อความแบบจุดที่มีการเติมสีคงที่และฝัง `chars` สามารถแปลงเป็นเลเยอร์ Shape เวกเตอร์ เก็บโครงร่างอักขระ แต่ข้อความแก้ไขไม่ได้
รูปอักขระที่ขาดหรือไม่รองรับจะใช้ข้อความฟอนต์แทน และแจ้ง `LOTTIE_UNSUPPORTED_TEXT_GLYPHS`
มาสก์ที่สร้างไว้รองรับส่วนย่อยของพาธ add/subtract/intersect ที่เรียงลำดับ ปิด คงที่ และทึบเต็ม หากมีรายการไม่รองรับ จะทิ้งมาสก์ทั้งกลุ่ม
และแจ้ง `LOTTIE_UNSUPPORTED_MASK` IR เก็บมาสก์ความสว่างที่ GE ส่งออกไม่ได้ไว้ได้ จึงต้องอ่านข้อมูลวินิจฉัยทั้งนำเข้าและส่งออก GE

## SVG → GE

[convertSVGToGE](../../api/svg2ir/current/convertSVGToGE/) ของ `@galacean/svg2ir` แปลงสตริง SVG เป็นฉาก GE

```ts
import { convertSVGToGE, splitSVG } from '@galacean/svg2ir';

const context = splitSVG(svgText, {
  frameRate: 30,
  durationSeconds: 5,
});
const { data, warnings } = convertSVGToGE(context);
```

`data` คือ GE JSONScene และ `warnings` แสดงฟีเจอร์ SVG ที่ถูกละทิ้งหรือลดระดับ SVG คงที่ใช้ `durationSeconds` กำหนดเวลาที่แสดง
SVG ที่มีแอนิเมชัน SMIL ใช้ช่วงทำงานของมัน การส่งบริบท `splitSVG` ช่วยเก็บข้อมูลเฉพาะ SVG และใช้ IR ที่แยกแล้วซ้ำ โดยไม่ต้องแยกไฟล์ต้นทางอีก

### ต้องการเฉพาะ IR

หากต้องการแก้ต่อด้วย IR ให้เรียก [convertSVGToIR](../../api/svg2ir/current/convertSVGToIR/) ผลคือ
`{ ir, warnings }` แล้วใช้ `convertIRToGE` หรือ `convertIRToDSL` ต่อได้

### ส่งออกเลเยอร์แบบคงที่

กรณีออกแบบและแยกรูปภาพ/ข้อความ ใช้ `convertSVGToLayers` ซึ่งคืน Promise:

```ts
import { convertSVGToLayers } from '@galacean/svg2ir';

const { size, data, warnings } = await convertSVGToLayers(svgText, {
  rasterScale: 2,
  loadImage: async url => {
    const response = await fetch(url, { headers: { Authorization: token } });

    if (!response.ok) {
      throw new Error(`Image load failed: HTTP ${response.status}`);
    }
    return {
      data: new Uint8Array(await response.arrayBuffer()),
      mimeType: response.headers.get('content-type') ?? 'image/png',
    };
  },
});
```

`size` คือความกว้างสูงแคนวาส `data` คือรายการเลเยอร์ภาพและข้อความ `loadImage` คืนไบต์ดิบและชนิด MIME (ไม่ใช่ Base64) เหมาะกับภาพที่ต้องยืนยันสิทธิ์ หากละไว้จะใช้ `fetch` ส่วน Data URL ฝังตัวไม่ต้องอ่าน
ดูรูปแบบ callback ที่ [SVGImageResourceLoader](../../api/svg2ir/current/SVGImageResourceLoader/)

- สร้างเลเยอร์ตามอาร์เรย์ `data` เพื่อรักษา painter order ข้อความ SVG ดั้งเดิมยังแก้ไขได้ แต่ไม่รู้จำข้อความในรูปภาพ ขอบเขตเลเยอร์ใช้พิกเซลแคนวาส
- เบราว์เซอร์อบกราฟิกคงที่ที่ครบในตัวเป็น PNG โปร่งใสได้ ครอบคลุมการไล่สี ฟิลเตอร์ pattern การตัด และมาสก์ที่รองรับ
  เอฟเฟกต์ระดับกลุ่มอาจรวมรูปทรงย่อย แต่ข้อความและภาพดั้งเดิมยังแยกเก็บ
- การอบต้องรองรับ SVG, Canvas และรูปภาพ การส่งออกใน Node จะแจ้งกราฟิกที่อบไม่ได้ กลุ่มผสมข้อความ/ภาพดั้งเดิม ทรัพยากรวาดภายนอก ฯลฯ อาจอบไม่ได้
- `rasterScale` มีค่าเริ่มต้น `2` เปลี่ยนเฉพาะความละเอียดแรสเตอร์ ไม่เปลี่ยนขนาดแสดงผล แรสเตอร์ทำงานจำกัดที่ 16 ล้านพิกเซล
  เรขาคณิตเวกเตอร์หลังอบแก้ไขไม่ได้ โหมดผสมที่ไม่ใช่ normal จะถูกลดระดับพร้อมคำเตือน
- การส่งออกคงที่ลบองค์ประกอบแอนิเมชัน SMIL โดยไม่สุ่มเฟรมแอนิเมชัน `strict: true` ปฏิเสธฟีเจอร์ไม่รองรับและการลดระดับสไตล์ การอบสำเร็จมีเพียงข้อความแจ้ง

ความสามารถอบข้างต้นเป็นของเอาต์พุตเลเยอร์คงที่ ไม่ได้เพิ่มการรองรับฟิลเตอร์หรือ pattern ให้ SVG → IR → GE

## อ่านข้อมูลวินิจฉัยอย่างไร

| ฟิลด์ | ความหมาย | คำแนะนำ |
| --- | --- | --- |
| `info` + `normalized` | ปรับความหมายต้นทางให้เป็นมาตรฐาน | โดยทั่วไปไม่ต้องแก้ |
| `warning` + `approximated` | เอฟเฟกต์ถูกประมาณ | ตรวจด้วยตาในตัวเล่นเป้าหมาย |
| `warning` + `dropped` | ฟีเจอร์ถูกละทิ้ง | ประเมินผลต่อภาพและแก้ไฟล์หากจำเป็น |
| `warning` + `unsupported` | ไม่รองรับฟีเจอร์ต้นทาง | แก้ฝั่งออกแบบหรือใช้เส้นทางอื่น |

ข้อมูลวินิจฉัยเป็นหลักฐานโดยตรงของความต่างรูปแบบ บันทึกไว้ก่อนจัดเก็บหรือขึ้นใช้งาน และสุ่มตรวจเฟรมตัวแทน
อ่าน[เส้นทางการแปลง](../conversion/) ต่อเพื่อรู้จักอีกหกแพ็กเกจ หรืออ่าน[แนวทางปฏิบัติ](../best-practices/)
