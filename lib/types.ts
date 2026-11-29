export type CaseData = {
  shopkeeper_name: string | null;
  shop_name: string | null;
  business_type: string | null;
  bank_name: string | null;
  branch: string | null;
  city: string | null;
  state: string | null;
  disputed_amount: number | null;
  payment_date: string | null; // YYYY-MM-DD
  item_sold: string | null;
  balance_stuck: number | null;
  complaint_number: string | null;
  cyber_cell: string | null;
  officer_contact: string | null; // investigating officer name / phone, from the bank call
  hold_amount: number | null; // amount the bank says is on hold
  has_bill: boolean | null;
  has_register: boolean | null;
  has_cctv: boolean | null;
  gst_or_udyam: string | null;
};

export type Receipt = {
  id: string;
  item: string;
  amount: number;
  memo: string | null;
  spoken: string;
  ts: string; // ISO timestamp
};

export type ReceiptDraft = { item: string | null; amount: number | null; memo: string | null };

export const emptyCase = (): CaseData => ({
  shopkeeper_name: null,
  shop_name: null,
  business_type: null,
  bank_name: null,
  branch: null,
  city: null,
  state: null,
  disputed_amount: null,
  payment_date: null,
  item_sold: null,
  balance_stuck: null,
  complaint_number: null,
  cyber_cell: null,
  officer_contact: null,
  hold_amount: null,
  has_bill: null,
  has_register: null,
  has_cctv: null,
  gst_or_udyam: null,
});

export type FieldKey = keyof CaseData;

/** Follow-up questions, in priority order. At most MAX_FOLLOWUPS are asked. */
export const FOLLOWUPS: { key: FieldKey; hi: string; en: string }[] = [
  { key: "disputed_amount", hi: "कितने रुपये की पेमेंट की वजह से खाता फ्रीज़ हुआ? रकम बताइए।", en: "How much was the payment that got your account frozen?" },
  { key: "bank_name", hi: "आपका खाता किस बैंक में है?", en: "Which bank is your account in?" },
  { key: "city", hi: "आपकी दुकान किस शहर और किस राज्य में है?", en: "Which city and state is your shop in?" },
  { key: "item_sold", hi: "उस पेमेंट के बदले आपने क्या बेचा था?", en: "What did you sell for that payment?" },
  { key: "payment_date", hi: "वह पेमेंट किस तारीख को आई थी? जैसे “25 नवंबर” या “परसों”।", en: "On what date did that payment come in? For example “25 November” or “day before yesterday”." },
  { key: "shopkeeper_name", hi: "आपका नाम और आपकी दुकान का नाम क्या है?", en: "What is your name and your shop's name?" },
  { key: "branch", hi: "आपका खाता बैंक की किस ब्रांच में है?", en: "Which branch of the bank is your account in?" },
  { key: "has_bill", hi: "क्या आपके पास उस बिक्री का बिल या रजिस्टर में एंट्री है?", en: "Do you have a bill or register entry for that sale?" },
];
export const MAX_FOLLOWUPS = 6;

export function missingFollowups(c: CaseData) {
  return FOLLOWUPS.filter((q) => {
    if (q.key === "city") return !c.city && !c.state;
    return c[q.key] === null || c[q.key] === "";
  });
}

/** Overlay non-null values from `update` onto `base`. */
export function mergeCase(base: CaseData, update: Partial<CaseData>): CaseData {
  const out = { ...base };
  for (const k of Object.keys(update) as FieldKey[]) {
    const v = update[k];
    if (v !== null && v !== undefined && v !== "") (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

// ---------- The case ladder: what happens after the first letters ----------
export type StepKey = "requisition" | "bankLetter" | "grievance" | "cellLetter" | "noc" | "released";
export type StepState = {
  done: string | null; // YYYY-MM-DD when finished
  sent: string | null; // YYYY-MM-DD when the letter / request went out
  proof: boolean; // stamped copy, email copy or post receipt kept
  checkIn: string | null; // the date the shopkeeper chose to check for a reply
  followUps: string[]; // dates follow-up letters were made
  note: string | null; // e.g. grievance ID, how it was sent
};
export type Progress = Record<StepKey, StepState>;
export type LogEntry = { date: string; kind: "bribe" | "note"; text: string };

const emptyStep = (): StepState => ({ done: null, sent: null, proof: false, checkIn: null, followUps: [], note: null });
export const emptyProgress = (): Progress => ({
  requisition: emptyStep(),
  bankLetter: emptyStep(),
  grievance: emptyStep(),
  cellLetter: emptyStep(),
  noc: emptyStep(),
  released: emptyStep(),
});
