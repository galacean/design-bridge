# สร้างภาพเคลื่อนไหวด้วย KiwiBeat

[KiwiBeat](https://galacean.github.io/kiwi-beat) เป็นเอเจนต์ AI ที่สร้าง DSL ที่แก้ไขได้จากข้อความ รูปภาพ
หรือเลเยอร์แยกกัน โดยใช้ Design Bridge ตรวจสอบ DSL แล้วส่งออกเป็น Lottie JSON และฉาก Galacean Effects (GE) ผ่าน
Animation IR

## สร้างแอนิเมชันกล่องของขวัญความยาวสี่วินาที

กล่องเด้งเบา ๆ เมื่อแตะพื้น กระดาษโปรยตกลงมาด้านหลังและมีประกายดาววาบขึ้นด้านหน้า จากนั้นปุ่มจึงเด้งเข้ามา
ติดตั้งเครื่องมือตามคำแนะนำใน[ที่เก็บโค้ด KiwiBeat](https://github.com/galacean/kiwi-beat) แล้วเปิด
[ตัวอย่างอนุภาค](https://github.com/galacean/kiwi-beat/blob/main/examples/particles/README.md) และเรียกใช้
`celebration-gift`

ในตัวอย่างนี้ `prepare` จะอ่านรูปภาพสี่เลเยอร์ และ `make_raw.py` จะสร้างร่างแทนโมเดลโดยไม่ต้องใช้คีย์
หลังจากตรวจสอบแล้ว `check` จะบันทึกผลลงใน `final.json` หากใช้ `generate` ก็สามารถส่งไฟล์ `dsl.json` ให้ `convert`
ได้เช่นกัน

## ลดการยุบตัวของกล่องเมื่อแตะพื้น

คัดลอก DSL ที่ผ่านการตรวจสอบแล้ว ในเลเยอร์ `gift` ให้ดูที่ `scale.animation` และหาสองช่วงที่ต่อกัน ณ วินาทีที่ 0.53
เปลี่ยนค่า `end` ของช่วงแรกและ `start` ของช่วงถัดไปจาก `[1.08, 0.92, 1]` เป็น `[1.04, 0.96, 1]`
ตรวจสอบและส่งออกอีกครั้งโดยใช้บริบทเดิม แล้วสังเกตว่ากล่องยุบตัวมากน้อยเพียงใดเมื่อแตะพื้น

## เปรียบเทียบผลลัพธ์ที่ส่งออก

เปิด `preview/index.html` แล้วสลับตัวเล่น ทั้ง `lottie.json` และ `ge.json` จะแสดงกล่องและปุ่ม แต่มีเพียง GE
ที่แสดงอนุภาคกระดาษโปรยและประกายดาว หากไม่มีไฟล์ GE ให้ตรวจสอบ `skipped.ge` และ `particles.unbound`
เพื่อหาเลเยอร์อนุภาคที่ยังไม่ได้ผูกกับแหล่งที่มา

ในแอปของคุณ ให้ตรวจสอบโครงสร้างด้วย [validateDSL](../../api/dsl-ir/current/validateDSL/) แล้วสร้าง IR ด้วย
[convertDSLToIR](../../api/dsl-ir/current/convertDSLToIR/) ส่งออกเลเยอร์ทั่วไปด้วย
[convertIRToLottie](../../api/lottie-ir/current/convertIRToLottie/) หรือ
[convertIRToGE](../../api/ge-ir/current/convertIRToGE/) ส่วนอนุภาค GE ต้องใช้ฉากต้นทางและการจับคู่เลเยอร์ด้วย ดู
[คู่มือการแก้ไข DSL](../dsl-editing/)

แจ้งปัญหาการสร้างหรือการดูตัวอย่างที่ [KiwiBeat](https://github.com/galacean/kiwi-beat/issues)
หากพบปัญหาการแปลงที่ทำซ้ำได้ผ่าน API สาธารณะ ให้ส่งตัวอย่าง DSL ที่เล็กที่สุดที่ทำให้เกิดปัญหา
พร้อมเวอร์ชันแพ็กเกจและข้อมูลวินิจฉัยไปที่ [Design Bridge](https://github.com/galacean/design-bridge/issues)
