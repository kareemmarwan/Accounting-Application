import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const XLSX = require("xlsx");

const OUT_DIR = "public/templates";
const OUT_FILE = join(OUT_DIR, "opening-import-template.xlsx");

const EXAMPLE_NOTE = "مثال — احذف هذا الصف";

const instructions = [
  ["قالب استيراد أرصدة الافتتاح — المساعد المالي"],
  [],
  ["الهدف: نقل ديون عملائك ومورديك غير المسددة (وأرصدة حساباتك الإضافية) من دفترك أو ملفك القديم إلى التطبيق، ليبدأ نظامك من تاريخ اليوم بهذه الأرصدة بدقة."],
  ["الفواتير المسددة القديمة لا تُدخل — تبقى في دفترك للمرجعية."],
  [],
  ["قواعد عامة (إلزامية):"],
  ["1) لا تغيّر أسماء الأعمدة ولا ترتيبها، ولا تحذف صف العناوين الأول."],
  ["2) ابدأ الكتابة من الصف الثاني فقط، واحذف صفوف الأمثلة التوضيحية."],
  ["3) المبالغ أرقام فقط: بدون رمز ₪ ولا فواصل ولا كلمات. صحيح: 1250.5 — خطأ: 1,250 ₪"],
  ["4) الاسم داخل الورقة الواحدة لا يتكرر؛ إن تكرر ادمج المبالغ في صف واحد."],
  ["5) اترك الخلايا غير المطلوبة فارغة، ولا تضف أعمدة جديدة."],
  ["6) الورقة الفارغة تُتجاهل — املأ ما يناسبك فقط."],
  [],
  ["ماذا تملأ في كل ورقة:"],
  ["«عملاء وديونهم»: صف لكل عميل يدين لك بمبلغ — ضع مجموع دينه الكامل ولو تراكم من عدة فواتير قديمة."],
  ["«موردين ومستحقاتهم»: صف لكل مورد تدفع له رصيداً مستحقاً."],
  ["«مشتريات آجلة غير مسددة» (اختيارية): إن كانت فواتير الشراء غير المسددة مفصلة عندك، أدخلها هنا بتواريخها الأصلية لتُسدَّد فاتورة-فاتورة لاحقاً. قاعدة: من أدخل فواتير مورد هنا لا يكرر مجموعها في ورقة الموردين حتى لا يتضاعف الرصيد."],
  ["«حسابات وأرصدة» (اختيارية): للحسابات الإضافية غير المنشأة في خطوات التهيئة (مثل محفظة جوال باي). الصندوق والبنك الرئيسيان يُنشآن في التهيئة مع رصيديهما — لا تكررهما هنا."],
  [],
  ["قيم مسموحة: النوع = نقدي / بنك / محفظة / أخرى — المزود = بنك فلسطين / PalPay / Jawwal Pay / أخرى"],
  ["التاريخ بصيغة 2026-12-31 (سنة-شهر-يوم) أو خلية تاريخ حقيقية، ولا يكون مستقبلاً."],
  ["المدفوع في ورقة المشتريات لا يتجاوز الإجمالي."],
  ["الأرصدة السالبة (ترجع أنت للمورد أو للعميل) غير مدعومة في القالب — تُضبط يدوياً بعد الاستيراد."],
  [],
  ["بعد رفع الملف ستظهر شاشة معاينة بكل الصفوف وأي أخطاء، ولن يُحفظ شيء قبل موافقتك."],
];

const partyHeaders = ["الاسم *", "الهاتف", "العنوان", "المبلغ المستحق (₪) *", "ملاحظات"];
const partyWidths = [{ wch: 30 }, { wch: 16 }, { wch: 26 }, { wch: 20 }, { wch: 34 }];

const purchaseHeaders = ["اسم المورد *", "رقم الفاتورة", "التاريخ *", "الوصف", "الإجمالي (₪) *", "المدفوع (₪)", "ملاحظات"];
const purchaseWidths = [{ wch: 30 }, { wch: 16 }, { wch: 14 }, { wch: 30 }, { wch: 16 }, { wch: 16 }, { wch: 34 }];

const accountHeaders = ["اسم الحساب *", "النوع *", "المزود", "الرصيد الافتتاحي (₪) *", "ملاحظات"];
const accountWidths = [{ wch: 30 }, { wch: 12 }, { wch: 18 }, { wch: 22 }, { wch: 34 }];

function filteredRef(cols) {
  const end = String.fromCharCode(64 + cols);
  return `A1:${end}1`;
}

const wb = XLSX.utils.book_new();
wb.Workbook = { Views: [{ RTL: true }] };

const wsInstructions = XLSX.utils.aoa_to_sheet(instructions);
wsInstructions["!cols"] = [{ wch: 120 }];
XLSX.utils.book_append_sheet(wb, wsInstructions, "تعليمات");

const customers = XLSX.utils.aoa_to_sheet([
  partyHeaders,
  ["أحمد محمد", "0599123456", "غزة - الشجاعية", "1250.5", EXAMPLE_NOTE],
]);
customers["!cols"] = partyWidths;
customers["!autofilter"] = { ref: filteredRef(partyHeaders.length) };
XLSX.utils.book_append_sheet(wb, customers, "عملاء وديونهم");

const suppliers = XLSX.utils.aoa_to_sheet([
  partyHeaders,
  ["شركة الأمل للتوزيع", "0598765432", "", "3000", EXAMPLE_NOTE],
]);
suppliers["!cols"] = partyWidths;
suppliers["!autofilter"] = { ref: filteredRef(partyHeaders.length) };
XLSX.utils.book_append_sheet(wb, suppliers, "موردين ومستحقاتهم");

const purchases = XLSX.utils.aoa_to_sheet([
  purchaseHeaders,
  ["شركة الأمل للتوزيع", "INV-1024", "2026-10-15", "بضاعة شهر أكتوبر", "5000", "2000", EXAMPLE_NOTE],
]);
purchases["!cols"] = purchaseWidths;
purchases["!autofilter"] = { ref: filteredRef(purchaseHeaders.length) };
XLSX.utils.book_append_sheet(wb, purchases, "مشتريات آجلة غير مسددة");

const accounts = XLSX.utils.aoa_to_sheet([
  accountHeaders,
  ["محفظة جوال باي", "محفظة", "Jawwal Pay", "750", EXAMPLE_NOTE],
]);
accounts["!cols"] = accountWidths;
accounts["!autofilter"] = { ref: filteredRef(accountHeaders.length) };
XLSX.utils.book_append_sheet(wb, accounts, "حسابات وأرصدة");

mkdirSync(OUT_DIR, { recursive: true });
XLSX.writeFile(wb, OUT_FILE);

const check = XLSX.readFile(OUT_FILE);
console.log("تم توليد القالب:", OUT_FILE);
for (const name of check.SheetNames) {
  console.log(`- ${name}: ${check.Sheets[name]["!ref"] ?? "(فارغة)"}`);
}
