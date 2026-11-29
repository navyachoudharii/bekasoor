// Rule-based extractor: the zero-key fallback so the app keeps working
// if the AI service is unavailable. Handles Hindi (Devanagari) and Hinglish.
import type { CaseData, FieldKey, ReceiptDraft } from "./types";

const BANKS: [RegExp, string][] = [
  [/\b(sbi|state bank)\b|एसबीआई|स्टेट बैंक/i, "State Bank of India"],
  [/\bhdfc\b|एचडीएफसी/i, "HDFC Bank"],
  [/\bicici\b|आईसीआईसीआई/i, "ICICI Bank"],
  [/\b(pnb|punjab national)\b|पीएनबी|पंजाब नेशनल/i, "Punjab National Bank"],
  [/\b(bob|bank of baroda|baroda)\b|बैंक ऑफ बड़ौदा|बड़ौदा/i, "Bank of Baroda"],
  [/\bcanara\b|केनरा/i, "Canara Bank"],
  [/\baxis\b|एक्सिस/i, "Axis Bank"],
  [/\bkotak\b|कोटक/i, "Kotak Mahindra Bank"],
  [/\bunion bank\b|यूनियन बैंक/i, "Union Bank of India"],
  [/\bbank of india\b|बैंक ऑफ इंडिया/i, "Bank of India"],
  [/\bidfc\b|आईडीएफसी/i, "IDFC FIRST Bank"],
  [/\byes bank\b|यस बैंक/i, "Yes Bank"],
  [/\bindusind\b|इंडसइंड/i, "IndusInd Bank"],
  [/\bcentral bank\b|सेंट्रल बैंक/i, "Central Bank of India"],
  [/\bindian bank\b|इंडियन बैंक/i, "Indian Bank"],
  [/\bairtel\b|एयरटेल/i, "Airtel Payments Bank"],
  [/\bpaytm\b|पेटीएम/i, "Paytm Payments Bank"],
];

const CITIES: [RegExp, string, string][] = [
  [/mumbai|मुंबई|bombay/i, "Mumbai", "Maharashtra"],
  [/pune|पुणे/i, "Pune", "Maharashtra"],
  [/nagpur|नागपुर/i, "Nagpur", "Maharashtra"],
  [/nashik|नासिक/i, "Nashik", "Maharashtra"],
  [/delhi|दिल्ली/i, "Delhi", "Delhi"],
  [/faridabad|फरीदाबाद/i, "Faridabad", "Haryana"],
  [/gurgaon|gurugram|गुड़गांव|गुरुग्राम/i, "Gurugram", "Haryana"],
  [/indore|इंदौर/i, "Indore", "Madhya Pradesh"],
  [/bhopal|भोपाल/i, "Bhopal", "Madhya Pradesh"],
  [/kanpur|कानपुर/i, "Kanpur", "Uttar Pradesh"],
  [/lucknow|लखनऊ/i, "Lucknow", "Uttar Pradesh"],
  [/noida|नोएडा/i, "Noida", "Uttar Pradesh"],
  [/varanasi|banaras|वाराणसी|बनारस/i, "Varanasi", "Uttar Pradesh"],
  [/jaipur|जयपुर/i, "Jaipur", "Rajasthan"],
  [/ahmedabad|अहमदाबाद/i, "Ahmedabad", "Gujarat"],
  [/surat|सूरत/i, "Surat", "Gujarat"],
  [/patna|पटना/i, "Patna", "Bihar"],
  [/kolkata|calcutta|कोलकाता/i, "Kolkata", "West Bengal"],
  [/bengaluru|bangalore|बेंगलुरु|बैंगलोर/i, "Bengaluru", "Karnataka"],
  [/hyderabad|हैदराबाद/i, "Hyderabad", "Telangana"],
  [/chennai|चेन्नई/i, "Chennai", "Tamil Nadu"],
  [/chandigarh|चंडीगढ़/i, "Chandigarh", "Chandigarh"],
  [/ludhiana|लुधियाना/i, "Ludhiana", "Punjab"],
  [/ranchi|रांची/i, "Ranchi", "Jharkhand"],
];

const STATES: [RegExp, string][] = [
  [/maharashtra|महाराष्ट्र/i, "Maharashtra"],
  [/uttar pradesh|\bup\b|उत्तर प्रदेश|यूपी/i, "Uttar Pradesh"],
  [/madhya pradesh|\bmp\b|मध्य प्रदेश|एमपी/i, "Madhya Pradesh"],
  [/haryana|हरियाणा/i, "Haryana"],
  [/rajasthan|राजस्थान/i, "Rajasthan"],
  [/gujarat|गुजरात/i, "Gujarat"],
  [/bihar|बिहार/i, "Bihar"],
  [/punjab|पंजाब/i, "Punjab"],
  [/karnataka|कर्नाटक/i, "Karnataka"],
  [/telangana|तेलंगाना/i, "Telangana"],
  [/tamil nadu|तमिलनाडु/i, "Tamil Nadu"],
  [/west bengal|bengal|बंगाल/i, "West Bengal"],
  [/jharkhand|झारखंड/i, "Jharkhand"],
  [/delhi|दिल्ली/i, "Delhi"],
];

const ITEMS: [RegExp, string][] = [
  [/saree|sari|साड़ी|साडी/i, "a saree"],
  [/kapda|kapde|कपड़ा|कपड़े|कपडे/i, "clothes"],
  [/mobile|phone|मोबाइल|फ़ोन|फोन/i, "a mobile phone"],
  [/sabzi|sabji|सब्ज़ी|सब्जी/i, "vegetables"],
  [/ration|kirana|राशन|किराना/i, "groceries"],
  [/dawai|dawa|medicine|दवाई|दवा/i, "medicines"],
  [/joota|joote|shoes|जूते|जूता/i, "shoes"],
  [/recharge|रिचार्ज/i, "a mobile recharge"],
  [/mithai|मिठाई/i, "sweets"],
  [/petrol|diesel|पेट्रोल|डीज़ल/i, "fuel"],
];

const YES = /^(\s*)(haan|han|ha|yes|ji haan|hai|हाँ|हां|जी हाँ|जी|है|बिल्कुल|ज़रूर)\b/i;
const NO = /(nahi|nahin|no\b|नहीं|नही|ना\b)/i;

function toNumber(s: string) {
  const n = Number(s.replace(/[,\s]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Picks the amount near a rupee word, else the first number that isn't a year. */
export function findAmount(text: string): number | null {
  const near = text.match(/(?:₹|rs\.?|inr)\s*([\d,]+)|([\d,]+)\s*(?:rupaye|rupaiye|rupees|rupay|rs|रुपए|रुपये|रुपया|रू)/i);
  if (near) return toNumber(near[1] ?? near[2]);
  const all = [...text.matchAll(/\d[\d,]*/g)].map((m) => toNumber(m[0])).filter((n): n is number => n !== null);
  return all.find((n) => n < 1900 || n > 2100) ?? null;
}

const MONTHS: [RegExp, number][] = [
  [/jan(uary)?|जनवरी/i, 0], [/feb(ruary)?|फ़रवरी|फरवरी/i, 1], [/mar(ch)?|मार्च/i, 2], [/apr(il)?|अप्रैल/i, 3],
  [/may|मई/i, 4], [/june?|जून/i, 5], [/july?|जुलाई/i, 6], [/aug(ust)?|अगस्त/i, 7],
  [/sep(t(ember)?)?|सितंबर|सितम्बर/i, 8], [/oct(ober)?|अक्टूबर|अक्तूबर/i, 9], [/nov(ember)?|नवंबर|नवम्बर/i, 10], [/dec(ember)?|दिसंबर|दिसम्बर/i, 11],
];
const MONTH_WORD = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|जनवरी|फ़रवरी|फरवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|सितम्बर|अक्टूबर|अक्तूबर|नवंबर|नवम्बर|दिसंबर|दिसम्बर";
// "25 नवंबर", "25 nov 2026", "25 तारीख", "25th", "25/11", "25-11-2026"
const DATE_RE = new RegExp(
  `(\\d{1,2})\\s*(?:st|nd|rd|th)?\\s*(${MONTH_WORD})(?:\\s*,?\\s*(\\d{4}))?|(\\d{1,2})\\s*(?:tarikh|tareekh|तारीख|तारीख़|ko|को)?\\s*(?:tarikh|tareekh|तारीख|तारीख़)|(\\d{1,2})[/.-](\\d{1,2})(?:[/.-](\\d{2,4}))?`,
  "i"
);

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Finds a payment date in speech. Returns the ISO date and the matched words. */
export function findDate(text: string, today: Date): { date: string; match: string } | null {
  const m = text.match(DATE_RE);
  if (m) {
    let day: number, month: number, year: number | null = null;
    if (m[1]) {
      day = +m[1];
      month = MONTHS.find(([re]) => re.test(m[2]))?.[1] ?? today.getMonth();
      year = m[3] ? +m[3] : null;
    } else if (m[4]) {
      day = +m[4];
      month = today.getMonth();
    } else {
      day = +m[5];
      month = +m[6] - 1;
      year = m[7] ? (m[7].length === 2 ? 2000 + +m[7] : +m[7]) : null;
    }
    if (day >= 1 && day <= 31 && month >= 0 && month <= 11) {
      const d = new Date(year ?? today.getFullYear(), month, day);
      // A date "in the future" means last month / last year.
      if (!year && d.getTime() > today.getTime()) {
        if (m[4]) d.setMonth(d.getMonth() - 1);
        else d.setFullYear(d.getFullYear() - 1);
      }
      return { date: iso(d), match: m[0] };
    }
  }
  const d = new Date(today);
  if (/parso|परसों/i.test(text)) d.setDate(d.getDate() - 2);
  else if (/(^|\s)kal(\s|$)|कल/i.test(text)) d.setDate(d.getDate() - 1);
  else if (/(^|\s)aaj(\s|$)|आज/i.test(text)) {
    /* today */
  } else return null;
  return { date: iso(d), match: "" };
}

/** Devanagari digits (०-९) to ASCII. */
export function normalizeDigits(text: string) {
  return text.replace(/[०-९]/g, (c) => String(c.charCodeAt(0) - 0x0966));
}

function cleanPart(p: string) {
  return p.replace(/^[\s,।]+|[\s,।.]+$/g, "").replace(/\s+(hai|है)$/i, "").trim();
}

/** "मेरा नाम नव्या चौधरी है और दुकान का नाम नव्या फैशन" -> name + shop. */
export function parseNameShop(text: string): { name: string | null; shop: string | null } {
  const nameM = text.match(/(?:mera naam|मेरा नाम|my name is|naam|नाम)\s+(.+?)(?:\s+(?:hai|है))?(?=\s*[,।]|\s+(?:aur|और|and)\s|$)/i);
  const shopM = text.match(/(?:meri dukaan|मेरी दुकान|dukaan|दुकान|shop)(?:\s+(?:ka naam|का नाम|name|is))?(?:\s+(?:hai|है))?\s+(.+?)(?:\s+(?:hai|है))?\s*(?=[,।.]|$)/i);
  let name = nameM ? cleanPart(nameM[1]) : null;
  let shop = shopM ? cleanPart(shopM[1]) : null;
  if (!nameM && !shopM) {
    const parts = text.split(/,|।| और | aur | and /i).map(cleanPart).filter(Boolean);
    name = parts[0] ?? null;
    shop = parts.length > 1 ? parts[1] : null;
  }
  return { name: name || null, shop: shop || null };
}

function findBranch(text: string): string | null {
  const m = text.match(/([\p{L}\p{M}]+(?:\s+[\p{L}\p{M}]+)?)\s+(?:branch|ब्रांच|शाखा)/iu);
  if (!m) return null;
  const words = m[1].split(/\s+/).filter((w) => !/^(ki|ka|की|का|ke|के|meri|मेरी|my|the|wali|वाली)$/i.test(w));
  return words.join(" ") || null;
}

export function rulesExtract(rawText: string, today: Date, askedField?: FieldKey | null): Partial<CaseData> {
  const text = normalizeDigits(rawText);
  const out: Partial<CaseData> = {};
  const dateHit = findDate(text, today);
  // Don't read "25 नवंबर" as ₹25.
  const amount = findAmount(dateHit?.match ? text.replace(dateHit.match, " ") : text);
  // A number in an answer to another question (e.g. "cash memo 14") is not the amount.
  if (amount !== null && (!askedField || askedField === "disputed_amount")) out.disputed_amount = amount;
  for (const [re, name] of BANKS) if (re.test(text)) { out.bank_name = name; break; }
  for (const [re, city, state] of CITIES) if (re.test(text)) { out.city = city; out.state = state; break; }
  if (!out.state) for (const [re, state] of STATES) if (re.test(text)) { out.state = state; break; }
  for (const [re, item] of ITEMS) if (re.test(text)) { out.item_sold = item; break; }
  if (dateHit) out.payment_date = dateHit.date;
  const branch = findBranch(text);
  if (branch) out.branch = branch;
  if (/\bbill\b|बिल|cash memo|कैश मेमो|रसीद/i.test(text)) out.has_bill = !NO.test(text);
  if (/register|रजिस्टर/i.test(text)) out.has_register = !NO.test(text);
  if (/cctv|सीसीटीवी|camera|कैमरा/i.test(text)) out.has_cctv = !NO.test(text);

  // A direct answer to a follow-up question: use the whole answer for that field.
  if (askedField) {
    const clean = text.trim().replace(/[।.]+$/, "");
    if (askedField === "has_bill") {
      if (NO.test(clean)) out.has_bill = false;
      else if (YES.test(clean) || /bill|बिल|रसीद|register|रजिस्टर/i.test(clean)) out.has_bill = true;
    } else if (askedField === "item_sold" && !out.item_sold && clean) {
      out.item_sold = clean;
    } else if (askedField === "shopkeeper_name" && clean) {
      const { name, shop } = parseNameShop(clean);
      if (name) out.shopkeeper_name = name;
      if (shop) out.shop_name = shop;
    } else if (askedField === "branch" && !out.branch && clean) {
      out.branch = clean.replace(/\s*(branch|ब्रांच|शाखा)\s*/gi, " ").replace(/^(meri|मेरी)\s+/i, "").trim() || null;
    } else if (askedField === "bank_name" && !out.bank_name && clean) {
      out.bank_name = clean;
    } else if (askedField === "city" && !out.city && !out.state && clean) {
      out.city = clean;
    }
    // Keep only the fields this question is about, so a shop called
    // "Lakshmi Saree Centre" doesn't overwrite what was sold.
    const related: Partial<Record<FieldKey, FieldKey[]>> = {
      disputed_amount: ["disputed_amount", "payment_date"],
      bank_name: ["bank_name", "branch", "city", "state"],
      city: ["city", "state"],
      item_sold: ["item_sold", "payment_date"],
      shopkeeper_name: ["shopkeeper_name", "shop_name"],
      payment_date: ["payment_date"],
      branch: ["branch", "bank_name", "city", "state"],
      has_bill: ["has_bill", "has_register", "has_cctv"],
    };
    const keep = related[askedField] ?? [askedField];
    for (const k of Object.keys(out) as FieldKey[]) if (!keep.includes(k)) delete out[k];
  }
  return out;
}

export function rulesReceipt(rawText: string): ReceiptDraft {
  const text = normalizeDigits(rawText);
  const amount = findAmount(text);
  const memo = text.match(/(?:memo|मेमो|bill|बिल|rasid|रसीद)\s*(?:no\.?|नंबर|number)?\s*(\d+)/i)?.[1] ?? null;
  let item: string | null = null;
  for (const [re, name] of ITEMS) if (re.test(text)) { item = name; break; }
  if (!item) {
    const first = text.split(/[,،\d]/)[0]?.trim();
    item = first || null;
  }
  return { item, amount, memo };
}
