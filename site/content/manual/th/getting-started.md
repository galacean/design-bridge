# เริ่มต้นใช้งาน

Design Bridge มีไลบรารีแปลง TypeScript ที่ประกอบใช้ร่วมกันได้ เลือกแพ็กเกจตามรูปแบบอินพุต โดยใช้ Animation IR เป็นรูปแบบกลางร่วม

## การติดตั้ง

ต้องใช้ Node.js 24 ขึ้นไป แอปพลิเคชันติดตั้งเฉพาะแพ็กเกจที่ต้องการได้ การพัฒนาคลังนี้ใช้ pnpm 10

```bash
pnpm add @galacean/lottie2ir @galacean/ge-ir
```

## การแปลงครั้งแรก

```ts
import { convertLottieToIR } from '@galacean/lottie2ir';
import { convertIRToGE } from '@galacean/ge-ir';

const result = convertLottieToIR(lottieJSON);
const effects = convertIRToGE(result.scene);
console.info(result.diagnostics, effects.scene);
```

`lottieJSON` คือออบเจ็กต์แอนิเมชัน Lottie ของคุณ ตรวจ diagnostics ก่อนบันทึกหรือเล่นผลลัพธ์

## ควรใช้แพ็กเกจใด

| อินพุต | เป้าหมาย | แพ็กเกจ |
| --- | --- | --- |
| Lottie JSON / ZIP | GE | `@galacean/lottie2ir` + `@galacean/ge-ir` |
| SVG | GE, IR หรือเลเยอร์คงที่ | `@galacean/svg2ir` |
| GE ที่มีอยู่ | DSL / IR ที่แก้ไขได้ | `@galacean/ge-ir` + `@galacean/dsl-ir` |
| HTML / CSS | Figma | `@galacean/html2figma` |
| Figma `.fig` | GE | `@galacean/figma2ge` |
| GLSL fragment shader | GE | `@galacean/shader2ge` |

## ลำดับการอ่านที่แนะนำ

1. [เส้นทางการแปลง](../conversion/): รู้จักแปดแพ็กเกจและเส้นทางที่เลือกได้ก่อน แล้วเลือกสิ่งที่ต้องใช้
2. [โมเดล Animation IR](../animation-ir/), [สร้าง Animation IR](../author-animation-ir/): เข้าใจโมเดลข้อมูลร่วม
3. [การนำเข้า Lottie และ SVG](../import-animation/), [คู่มือแปลง Shader เป็น GE](../shader-to-ge/), [การนำเข้าไฟล์ออกแบบและหน้าเว็บ](../design-to-ge/): เลือกเส้นทางตามอินพุต
4. [คู่มือแก้ไข DSL](../dsl-editing/), [การแก้ไขโดยรักษาความเที่ยงตรง](../fidelity-editing/): เรียนรู้การแก้ไปกลับ GE ↔ IR ↔ DSL
5. [แนวทางปฏิบัติ](../best-practices/), [การแก้ปัญหา](../troubleshooting/): ใช้แนวทางแนะนำและค้นปัญหาตามอาการ
6. [ทดลองในเวิร์กเบนช์ภายในเครื่อง](../playground/), [สภาพแวดล้อมและข้อจำกัด](../runtime-and-limits/): ดีบักทันทีและเข้าใจขอบเขตการทำงาน

หรือดูสัญญาอินพุตของ [convertLottieToIR](../../api/lottie2ir/current/convertLottieToIR/) โดยตรง
