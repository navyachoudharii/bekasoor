// The sample case runs entirely on canned data: no API call, no microphone,
// so judges can test the full flow even if a key or quota dies.
import { emptyProgress, type CaseData, type Progress, type Receipt } from "./types";

const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d;
};

export const SAMPLE_STORY =
  "मेरा एसबीआई का अकाउंट फ्रीज़ हो गया है। दो हफ़्ते पहले एक कस्टमर ने 826 रुपये UPI से दिए थे, साड़ी ली थी। बैंक वाले बोल रहे हैं साइबर सेल का ऑर्डर है। मेरी दुकान मुंबई के दादर में है, नाम लक्ष्मी साड़ी सेंटर। मेरा नाम सुनीता पाटिल है। खाते में करीब 1,40,000 रुपये फँसे हैं। बिल है मेरे पास।";

export function sampleCase(): CaseData {
  return {
    shopkeeper_name: "Sunita Patil",
    shop_name: "Lakshmi Saree Centre",
    business_type: "saree shop",
    bank_name: "State Bank of India",
    branch: "Dadar",
    city: "Mumbai",
    state: "Maharashtra",
    disputed_amount: 826,
    payment_date: iso(daysAgo(14)),
    item_sold: "a saree",
    balance_stuck: 140000,
    complaint_number: "EXAMPLE-0001",
    cyber_cell: "Cyber Police Station (example)",
    officer_contact: null,
    hold_amount: 140000,
    has_bill: true,
    has_register: null,
    has_cctv: null,
    gst_or_udyam: null,
  };
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** The sample case is part-way up the ladder, with one stuck rung (bank hasn't replied), so judges see the whole journey. */
export function sampleProgress(): Progress {
  const p = emptyProgress();
  p.requisition = { ...p.requisition, sent: iso(daysAgo(11)), done: iso(daysAgo(11)) };
  p.bankLetter = { ...p.bankLetter, sent: iso(daysAgo(10)), proof: true, checkIn: iso(daysAgo(3)) };
  return p;
}

export function sampleReceipt(): Receipt {
  const t = daysAgo(14);
  t.setHours(17, 42, 0, 0);
  return {
    id: "sample-826",
    item: "a saree",
    amount: 826,
    memo: "14",
    spoken: "साड़ी, 826 रुपये, कैश मेमो 14",
    ts: t.toISOString(),
  };
}
