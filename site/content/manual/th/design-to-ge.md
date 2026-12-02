# การนำเข้าไฟล์ออกแบบและหน้าเว็บ

บทนี้ครอบคลุมสองเส้นทางที่แยกจาก Animation IR: HTML/CSS → Figma (`@galacean/html2figma`) และ Figma `.fig` → GE (`@galacean/figma2ge`)
คุณต้องเชื่อมต่อทั้งสองขั้นตอนเอง เส้นทางนี้ไม่ได้แปลงแบบไร้การสูญเสียด้วยคลิกเดียว

## HTML / CSS → Figma

### เลือกจุดเข้า

| สภาพแวดล้อม | พาธนำเข้า | คำอธิบาย |
| --- | --- | --- |
| Node.js | `@galacean/html2figma` หรือ `/node` | ใช้ Playwright Chromium และอ่านไฟล์ภายในเครื่องได้ |
| เบราว์เซอร์ | `@galacean/html2figma/browser` | ใช้ iframe และ `Document` โดยไม่พึ่ง Node.js |
| ZIP ในเบราว์เซอร์ | `@galacean/html2figma/browser/zip` | ZIP → `VirtualProject` |
| เอาต์พุตในเบราว์เซอร์ | `@galacean/html2figma/browser/clipboard`, `/browser/file` | คลิปบอร์ดและดาวน์โหลด `.fig` |

### Node.js: ไฟล์ HTML → `.fig`

```ts
import { writeFile } from 'node:fs/promises';
import { createFigmaFile, extractSceneDocument } from '@galacean/html2figma';

const extracted = await extractSceneDocument('/absolute/path/to/page.html', false, {
  viewport: { width: 390, height: 844 },
  scriptPolicy: 'disabled',
  networkPolicy: 'offline',
  timeoutMs: 30_000,
});
const { bytes, validation } = await createFigmaFile(
  [{ name: 'Imported page', sceneData: extracted.root }],
  { documentName: 'Imported page' },
);

console.info(extracted.diagnostics, validation.warnings);
await writeFile('imported-page.fig', bytes);
```

เรียก `pnpm exec playwright install chromium` ในโปรเจกต์ที่ใช้งานก่อน `extractSceneDocument` เก็บข้อมูลวินิจฉัยการสกัดไว้;
`extractScene` คืนเฉพาะโหนดรากของฉาก ทั้งคู่รับสตริง HTML เมื่ออาร์กิวเมนต์ที่สองเป็น `true`
หากการตรวจโครงสร้างล้มเหลว การสร้างไฟล์จะโยนข้อยกเว้น แม้สำเร็จแล้วก็ควรตรวจคำเตือนที่ส่งกลับ

### เบราว์เซอร์: สตริง HTML หรือ ZIP

```ts
import { extractSceneDocumentFromHTML } from '@galacean/html2figma/browser';
import { createFigmaFileFromSceneDocuments, downloadFigmaFile } from '@galacean/html2figma/browser/file';

const html = '<div style="width:320px;height:180px;background:#2563eb"></div>';
const extracted = await extractSceneDocumentFromHTML(html, {
  viewport: { width: 390, height: 844 },
  scriptPolicy: 'disabled',
});
const result = await createFigmaFileFromSceneDocuments(extracted, { documentName: 'Imported page' });

downloadFigmaFile(result.bytes, 'imported-page.fig');
```

ตัวอย่างที่มีเฉพาะรูปทรงนี้ไม่ต้องตั้งค่าฟอนต์ ZIP `file` ที่ได้จากตัวเลือกไฟล์สามารถแนบ CSS รูปภาพ และฟอนต์ภายในเครื่องได้:

```ts
import { extractSceneDocumentFromProject } from '@galacean/html2figma/browser';
import { createVirtualProjectFromZip } from '@galacean/html2figma/browser/zip';

const project = await createVirtualProjectFromZip(file, { entryPath: 'index.html' });
const projectDocument = await extractSceneDocumentFromProject(project, { scriptPolicy: 'disabled' });
```

ทรัพยากรโปรเจกต์ที่ขาดจะรายงานใน `diagnostics` เป็น `RESOURCE_NOT_FOUND` ให้ใช้ `createFigmaFileFromSceneDocuments` เดิม
ส่งออก `projectDocument` จุดเข้ารากของ Node มี `extractSceneDocumentFromProject` ของตัวเอง

### เลย์เอาต์ ฟอนต์ และคลิปบอร์ด

`.fig` ใช้ `layoutMode: 'snapshot'` โดยค่าเริ่มต้นเพื่อเก็บตำแหน่งและขนาดที่วัดได้ ส่วน `layoutMode: 'auto-layout'` จะอนุมานเลย์เอาต์ที่จัดเรียงใหม่ได้
จึงอาจเปลี่ยนรูปลักษณ์ การสร้างคลิปบอร์ดจะอนุมาน Auto Layout

เบราว์เซอร์รองรับการเข้ารหัสเส้นพาธของรูปอักขระจริง ให้ไบต์ฟอนต์ที่ตรงกับ CSS ของหน้าที่เรนเดอร์ หรือใน Chromium ที่รองรับ
ใช้ Local Font Access ผ่านการอนุญาตของผู้ใช้และ HTTPS / localhost โดย `localFontAccess` รองรับ `auto` (ค่าเริ่มต้น), `disabled`, `required`
เมื่ออ่านฟอนต์เป็น `fontBytes` แล้ว:

```ts
const result = await createFigmaFileFromSceneDocuments(extracted, {
  fonts: [{ family: 'Brand Sans', bytes: fontBytes, weight: 400 }],
  localFontAccess: 'disabled',
  requireTextGlyphs: true,
});
```

เอกสารควรใช้ตระกูลฟอนต์ น้ำหนัก และสไตล์เดียวกัน และโหลดฟอนต์ CSS ก่อนสกัด

| ฝั่งส่งออก `.fig` | พฤติกรรมเริ่มต้นเมื่อไม่มีรูปอักขระที่ต้องแสดง | ตัวเลือก |
| --- | --- | --- |
| Node.js | เตือน และอาจใช้รูปอักขระแทนที่ | `requireTextGlyphs: true` ปฏิเสธอักขระที่ขาด |
| เบราว์เซอร์ | ปฏิเสธเมื่อขาดรูปอักขระที่จำเป็น | `requireTextGlyphs: false` อนุญาตข้อความแก้ไขได้แบบสำรอง |

การอนุญาตให้ใช้ค่าทดแทนไม่ได้รับประกันว่าจะมองเห็นข้อความหรือคงเลย์เอาต์ใน Figma ได้ อีโมจิสีในข้อความแนวนอนจากซ้ายไปขวาสามารถจับเป็นรูปภาพได้;
การตั้ง `rasterizeSyntheticText: true` ขณะสกัดยังจับสไตล์ฟอนต์สังเคราะห์ของเบราว์เซอร์ที่รองรับเป็นรูปภาพและรายงาน `TEXT_RASTERIZED`
ส่วนข้อความเหล่านี้จะแก้ไขไม่ได้อีก

เอาต์พุตคลิปบอร์ดต้องเตรียมข้อมูลก่อน แล้วเขียนใน callback ของการคลิกปุ่ม:

```ts
import {
  createFigmaClipboardFromSceneDocuments, writeFigmaClipboardHTML,
} from '@galacean/html2figma/browser/clipboard';

const clipboard = await createFigmaClipboardFromSceneDocuments(extracted);

copyButton.addEventListener('click', () => {
  void writeFigmaClipboardHTML(clipboard.html).catch(error => console.error(error));
});
```

`copyButton` เป็นปุ่มที่แอปพลิเคชันจัดให้ การเขียนยังขึ้นกับสิทธิ์คลิปบอร์ดและข้อกำหนดบริบทที่ปลอดภัย
`createCurrentFigmaClipboard` ของ Node เตรียมข้อมูลแบบอะซิงโครนัส ส่วนแอปพลิเคชันโฮสต์เป็นผู้เขียนคลิปบอร์ดจริง

### นโยบายความปลอดภัย

การสกัด HTML จะรันเนื้อหาที่ไม่เชื่อถือหรือเชื่อถือได้บางส่วน:

| นโยบาย | ค่า | ความหมาย |
| --- | --- | --- |
| `scriptPolicy` ในเบราว์เซอร์ | `disabled` / `sandboxed` (ค่าเริ่มต้น) / `trusted` | ไม่รัน / รันใน iframe แยก / รันด้วยสิทธิ์ของผู้เรียก |
| `scriptPolicy` ใน Node | `trusted` (ค่าเริ่มต้น) / `disabled` | กำหนดว่าจะรันสคริปต์อินพุตหรือไม่ |
| `networkPolicy` ใน Node | `allow` (ค่าเริ่มต้น) / `offline` | กำหนดว่าจะดักคำขอ HTTP(S) หรือไม่ |
| `maxInputBytes`, `timeoutMs` ใน Node | ค่าเริ่มต้น 10 MiB, 30 วินาที | ขนาด HTML อินพุตและเวลาจำกัดในการสกัด |
| `timeoutMs`, `signal` ในเบราว์เซอร์ | ค่าเริ่มต้น 60 วินาที พร้อม `AbortSignal` ที่ไม่บังคับ | เวลาจำกัดและการยกเลิก ไม่มีตัวเลือก `maxInputBytes` |

โหมดออฟไลน์ของ Node **ไม่ได้**แยกการเข้าถึงไฟล์ภายในเครื่อง และไม่ควบคุมการสร้างไฟล์/คลิปบอร์ดในขั้นต่อไป
`disabled` ของเบราว์เซอร์ปิดเฉพาะสคริปต์ ไม่ได้บล็อกคำขอรูปภาพ/ฟอนต์ และสคริปต์ใน sandbox ยังอาจร้องขอทรัพยากรภายนอก
เมื่อจัดการหน้าเว็บที่ไม่เชื่อถือ ให้ใช้กระบวนการแยกที่จำกัดไฟล์/เครือข่ายในระดับระบบปฏิบัติการและจำกัดทรัพยากร อย่าใส่คีย์ลับหรือที่อยู่บริการภายในลงในหน้า

### การตรวจสอบและผลลัพธ์ที่คาดหวัง

- ขณะสร้างจะตรวจรายการ ZIP การอ้างอิงโหนด ดัชนี blob แฮชรูปภาพ ฯลฯ ต้องตรวจ `validation`
- ตรวจโครงสร้าง `.fig` ที่มีอยู่จากรากคลังได้ด้วย `make verify-fig FILE="/absolute/path/design.fig"`
- ผลลัพธ์คือ**ภาพบันทึกหน้าเว็บ** ข้อความที่รองรับแก้ไขได้ แต่ไม่คืนการโต้ตอบ JS, แอนิเมชัน CSS หรือตรรกะแอปพลิเคชัน และแมป Flex/Grid, ไล่สี เงา เบลอ และเส้นขอบตารางได้บางส่วน
- SVG แบบอินไลน์ พิกเซล Canvas ที่อ่านได้ และ poster วิดีโอแบบคงที่สามารถจับเป็นรูปภาพ แต่ไม่จับเฟรมวิดีโอที่กำลังเล่น
  ใช้ `IMAGE_CAPTURE_MISSING`, `BACKGROUND_IMAGE_CAPTURE_MISSING` ระบุตำแหน่งพิกเซลที่ขาดได้
- ทั้งเบราว์เซอร์และ Node สร้างรูปอักขระได้ แต่การแยกฟอนต์ จัดรูปข้อความ ใช้ฟอนต์สำรอง และสิทธิ์อาจต่างกัน ข้อความซับซ้อน ฟอนต์ผสม ขวาไปซ้าย หรือแนวตั้งอาจไม่ตรงต้นฉบับ
- การส่งออกไฟล์ใน Node จะอัปเดตแหล่งฟอนต์ของโหนดฉากที่ส่งเข้า หากต้องการเก็บฐานอ้างอิงเดิม ให้คัดลอกฉากก่อน
- โครงสร้างถูกต้องไม่ได้หมายความว่าพิกเซลตรงกัน ควรตรวจเบื้องต้นใน Figma ดั้งเดิมก่อนเผยแพร่

## Figma `.fig` → GE

```ts
import { convertFigmaToEffects, decodeFigFile } from '@galacean/figma2ge';

const response = await fetch('/scene.fig');
const { message, images } = decodeFigFile(new Uint8Array(await response.arrayBuffer()));
const result = convertFigmaToEffects(message, { compositionName: 'Design', compositionDuration: 5 }, images);

for (const issue of result.issues) {
  console.warn(issue.type, issue.message);
}
```

- `decodeFigFile` รองรับรายการ ZIP แบบ stored / deflate และข้อมูล deflate / zstd ใน `canvas.fig` และทำงานในเบราว์เซอร์ได้
- `ConvertOptions` รองรับ `compositionName`, `compositionDuration` และ `includeInvisibleNodes`
- `result.scene` คือ GE JSONScene แบบย่อ ส่วน `result.debugMap` เก็บการแมปโหนด Figma ไปยังองค์ประกอบ GE เพื่อค้นปัญหา
- `result.issues` มี warning และ error แม้มี issue ตัวแปลงก็อาจคืนฉากได้ และ issues ว่าง**ไม่ได้**แปลว่ารักษาความเที่ยงตรงครบถ้วน
- ไม่รองรับการโต้ตอบต้นแบบ และอ่านไฟล์ผ่าน URL / API ของ Figma ไม่ได้ ผู้เรียกต้องเตรียมไบต์ `.fig` เอง
- แพ็กเกจนี้ยังอยู่ระหว่างพัฒนา Auto Layout เอฟเฟกต์ ข้อความ และคอมโพเนนต์อาจถูกประมาณหรือละทิ้ง ก่อนทดสอบสาธารณะให้ตรวจสิทธิ์ของไฟล์ `.fig`

## เชื่อมต่อ: หน้าเว็บ → Figma → GE

สองแพ็กเกจไม่มีเส้นทางคลิกเดียว ใช้ `html2figma` สร้างไบต์ `.fig` ก่อน แล้วถอดรหัสและแปลงตามส่วนก่อนหน้า แต่ละขั้นมีข้อมูลวินิจฉัยและข้อจำกัดของตัวเอง
ความคลาดเคลื่อนอาจสะสม สำหรับหน้าสำคัญให้ตรวจ `validation` และ `issues` แยกกัน และตรวจด้วยตาใน GE Runtime ก่อนเชื่อมต่อควรใช้หน้าตัวแทน
ยืนยันว่าไฟล์ `.fig` อ่านได้ด้วย `decodeFigFile`

หากต้องการทดลองทันที ให้ใช้หน้า `/html2figma` และ `/figma2ge` ของเวิร์กเบนช์ ดู[ทดลองในเวิร์กเบนช์ภายในเครื่อง](../playground/)
