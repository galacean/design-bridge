# Animation IR 模型

Animation IR 是來源無關的二維動畫模型。`@galacean/animation-ir` 是型別與驗證的唯一真源。

## 場景與合成

[IRScene](../../api/animation-ir/current/IRScene/)保存合成列表、入口合成 ID 和資源註冊表。合成引用圖層，圖層可以再引用共享的預合成；ID 是穩定身份，不能據此推斷渲染順序。

## 時間、坐標與動畫

圖層包含獨立的時間和變換欄位。屬性可以是靜態值或關鍵影格序列；轉換器負責把來源格式的坐標與時間語義映射到 IR。不要直接把一個格式的原始欄位複製成 IR。

## 驗證

```ts
import { validateIRScene } from '@galacean/animation-ir/validator';

const report = validateIRScene(scene);
if (!report.valid) {
  console.error(report.errors);
}
```

驗證報告區分錯誤和警告。資源可移植性或空內容警告不等同於無效模型。想親手構建場景，見[構建 Animation IR](../author-animation-ir/)；否則繼續閱讀[轉換鏈路](../conversion/)。
