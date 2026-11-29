// Fixed letter templates. The AI only extracts facts; every legal sentence
// here is written and checked by hand, never generated.
import type { CaseData, Receipt } from "./types";

export type Lang = "en" | "hi";
export type Doc = { title: string; body: string };

const BLANK = "____________";
const v = (x: string | number | null | undefined) => (x === null || x === undefined || x === "" ? BLANK : String(x));
const item = (c: CaseData, lang: Lang) => (lang === "hi" ? v(c.item_sold?.replace(/^(a|an|the)\s+/i, "")) : v(c.item_sold));
const inr = (n: number | null) => (n === null ? `₹${BLANK}` : `₹${n.toLocaleString("en-IN")}`);

export function fmtDate(iso: string | null, lang: Lang) {
  if (!iso) return BLANK;
  const d = new Date(iso + "T00:00:00");
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(lang === "hi" ? "hi-IN" : "en-IN", { day: "numeric", month: "long", year: "numeric" });
}

const today = (lang: Lang) => new Date().toLocaleDateString(lang === "hi" ? "hi-IN" : "en-IN", { day: "numeric", month: "long", year: "numeric" });

/** The one verified ruling. Binding in Maharashtra, persuasive elsewhere. */
export const RULING = {
  name: "Kartik Yogeshwar Chatur v. Union of India",
  citation: "2025 SCC OnLine Bom 4778",
  court: "Bombay High Court (Nagpur Bench)",
  when: "decided 20 November 2025",
};

function rulingPara(c: CaseData, lang: Lang) {
  const binding = c.state === "Maharashtra";
  if (lang === "hi") {
    return `${RULING.name} (${RULING.citation}, 20 नवंबर 2025 को निर्णीत) में माननीय बॉम्बे हाईकोर्ट (नागपुर बेंच) ने कहा है कि जाँच एजेंसी BNSS की धारा 106 के तहत बैंक खाते को डेबिट-फ्रीज़ नहीं कर सकती (कुर्की के लिए धारा 107 के तहत आदेश चाहिए), और बैंक केवल विवादित रकम पर लियन (lien) लगा सकते हैं, जब तक कोई सक्षम प्राधिकारी अलग आदेश न दे। ${
      binding ? "मेरा खाता महाराष्ट्र में है, जहाँ यह फ़ैसला बाध्यकारी है।" : "मैं सम्मानपूर्वक इस फ़ैसले पर भरोसा करता/करती हूँ।"
    }`;
  }
  return `In ${RULING.name} (${RULING.citation}, ${RULING.when}), the Hon'ble ${RULING.court} held that an investigating agency cannot debit-freeze a bank account under Section 106 of the BNSS (attachment needs an order under Section 107), and that banks may only place the disputed amount under lien unless a competent authority orders otherwise. ${
    binding ? "My account is held in Maharashtra, where this judgment is binding." : "I respectfully rely on this judgment."
  }`;
}

function enclosures(c: CaseData, receipts: Receipt[], lang: Lang): string[] {
  const hi = lang === "hi";
  const list: string[] = [];
  if (receipts.length) list.push(hi ? "अनुलग्नक A: बोलकर दर्ज की गई बिक्री रसीद (सुरक्षा रसीद)" : "Annexure A: Spoken sale record (Suraksha Rasid)");
  if (c.has_bill) list.push(hi ? "उस बिक्री का बिल / कैश मेमो" : "Bill / cash memo for the sale");
  if (c.has_register) list.push(hi ? "स्टॉक / बिक्री रजिस्टर का पन्ना" : "Page of the stock / sales register");
  if (c.has_cctv) list.push(hi ? "दुकान का CCTV फुटेज (पेन ड्राइव में)" : "CCTV footage from the shop (on a pen drive)");
  list.push(hi ? "UPI स्टेटमेंट, जिसमें वह पेमेंट दिख रही है" : "UPI statement showing the payment");
  list.push(hi ? "पिछले 3 महीने का बैंक स्टेटमेंट" : "Bank statement for the last 3 months");
  list.push(
    c.gst_or_udyam
      ? hi ? `व्यवसाय का प्रमाण (GST / उद्यम: ${c.gst_or_udyam})` : `Proof of business (GST / Udyam: ${c.gst_or_udyam})`
      : hi ? "व्यवसाय का प्रमाण (GST / उद्यम / दुकान लाइसेंस)" : "Proof of business (GST / Udyam / shop licence)"
  );
  list.push(hi ? "पहचान पत्र (आधार / PAN) की कॉपी" : "Copy of ID proof (Aadhaar / PAN)");
  return list;
}

const numbered = (items: string[]) => items.map((x, i) => `${i + 1}. ${x}`).join("\n");

function annexure(receipts: Receipt[], lang: Lang) {
  if (!receipts.length) return "";
  const hi = lang === "hi";
  const rows = receipts
    .map((r) => {
      const when = new Date(r.ts).toLocaleString(hi ? "hi-IN" : "en-IN", { dateStyle: "medium", timeStyle: "short" });
      return `• ${when} — ${r.item}, ₹${r.amount.toLocaleString("en-IN")}${r.memo ? (hi ? `, मेमो नं. ${r.memo}` : `, memo no. ${r.memo}`) : ""}\n  ${hi ? "बोला गया" : "Spoken"}: "${r.spoken}"`;
    })
    .join("\n");
  return hi
    ? `\n\n──────────\nअनुलग्नक A: सुरक्षा रसीद\nये बिक्री रिकॉर्ड Bekasoor ऐप में बोलकर दर्ज किए गए थे। हर रिकॉर्ड के साथ उसे दर्ज करने का समय लिखा है:\n${rows}`
    : `\n\n──────────\nAnnexure A: Suraksha Rasid\nThese sale records were spoken into the Bekasoor app. The time shown is when each record was made:\n${rows}`;
}

/** What the bank said on the phone, as one sentence (empty if the call step was skipped). */
function callLine(c: CaseData, lang: Lang) {
  if (!c.hold_amount && !c.cyber_cell && !c.complaint_number) return "";
  if (lang === "hi") {
    return `\n\nफ़ोन पर बैंक ने मुझे बताया कि ${c.cyber_cell ? `${c.cyber_cell} के कहने पर ` : ""}${c.hold_amount ? `${inr(c.hold_amount)} पर रोक लगी है` : "रोक लगी है"}${c.complaint_number ? ` (शिकायत नंबर ${c.complaint_number})` : ""}।`;
  }
  return `\n\nOn the phone, the bank told me that ${c.hold_amount ? `${inr(c.hold_amount)} is on hold` : "the hold was placed"}${c.cyber_cell ? ` at the request of ${c.cyber_cell}` : ""}${c.complaint_number ? ` (complaint no. ${c.complaint_number})` : ""}.`;
}

export function bankRequest(c: CaseData, receipts: Receipt[], lang: Lang): Doc {
  const encl = numbered(enclosures(c, receipts, lang));
  if (lang === "hi") {
    return {
      title: "बैंक को अनुरोध पत्र",
      body: `सेवा में,
शाखा प्रबंधक,
${v(c.bank_name)}, ${v(c.branch)} शाखा, ${v(c.city)}

दिनांक: ${today("hi")}

विषय: मेरे खाते पर लगी रोक (डेबिट फ्रीज़) की जानकारी, और नेशनल साइबर क्राइम पोर्टल के शिकायत निवारण मॉड्यूल (GRM) पर शिकायत दर्ज करने हेतु अनुरोध

खाताधारक: ${v(c.shopkeeper_name)}, ${v(c.shop_name)} के मालिक
खाता संख्या: ${BLANK}

महोदय/महोदया,

मेरे उपरोक्त खाते पर रोक लगा दी गई है। मेरी जानकारी के अनुसार, यह ${fmtDate(c.payment_date, "hi")} को मिली ${inr(c.disputed_amount)} की UPI पेमेंट से जुड़ा है, जो मेरी दुकान पर ${item(c, "hi")} की सामान्य बिक्री के बदले मिली थी। मुझे इस बात की कोई जानकारी नहीं थी कि यह पैसा किसी धोखाधड़ी से जुड़ा हो सकता है।${callLine(c, "hi")}

आपसे निवेदन है कि:
1. मुझे लिखित में इस रोक की जानकारी दें: NCRP शिकायत / एक्नॉलेजमेंट नंबर, किस साइबर सेल या थाने ने रोक लगवाई, जाँच अधिकारी का संपर्क, और रोकी गई सटीक रकम।
2. मेरी ओर से नेशनल साइबर क्राइम रिपोर्टिंग पोर्टल के शिकायत निवारण मॉड्यूल (GRM) पर शिकायत दर्ज करें और मुझे शिकायत ID दें।
3. रोक को केवल विवादित रकम ${inr(c.disputed_amount)} तक (लियन) सीमित करें और बाकी खाता चलाने दें, क्योंकि मेरा व्यापार, सप्लायरों का भुगतान और घर का खर्च इसी खाते पर निर्भर है।${c.balance_stuck ? `\n   (अभी खाते में कुल ${inr(c.balance_stuck)} रुके हुए हैं।)` : ""}

मैं लेन-देन और अपने व्यापार के प्रमाण संलग्न कर रहा/रही हूँ और हर जाँच में पूरा सहयोग करने को तैयार हूँ।

भवदीय,
${v(c.shopkeeper_name)}
${v(c.shop_name)}, ${v(c.city)}
मोबाइल: ${BLANK}

संलग्नक:
${encl}${annexure(receipts, "hi")}`,
    };
  }
  return {
    title: "Request to the bank",
    body: `To,
The Branch Manager,
${v(c.bank_name)}, ${v(c.branch)} Branch, ${v(c.city)}

Date: ${today("en")}

Subject: Request for details of the debit freeze on my account, and for registering a grievance on the NCRP Grievance Redressal Module (GRM)

Account holder: ${v(c.shopkeeper_name)}, proprietor of ${v(c.shop_name)}
Account number: ${BLANK}

Sir/Madam,

My above account has been debit-frozen. As far as I know, this relates to a UPI payment of ${inr(c.disputed_amount)} received on ${fmtDate(c.payment_date, "en")} for the sale of ${v(c.item_sold)} at my shop in the ordinary course of business. I had no knowledge that this money might be linked to any fraud.${callLine(c, "en")}

I request you to kindly:
1. Give me in writing the details of the hold: the NCRP complaint / acknowledgement number, the cyber cell or police station that requested it, the investigating officer's contact details, and the exact amount under hold.
2. Register a grievance on my behalf on the Grievance Redressal Module of the National Cybercrime Reporting Portal, and share the grievance ID with me.
3. Restrict the hold to a lien on the disputed amount of ${inr(c.disputed_amount)} and allow me to operate the rest of the account, as my business, supplier payments and household expenses depend on it.${c.balance_stuck ? `\n   (A total of ${inr(c.balance_stuck)} is currently blocked.)` : ""}

I enclose proof of the transaction and of my business, and I am ready to co-operate fully with any enquiry.

Yours faithfully,
${v(c.shopkeeper_name)}
${v(c.shop_name)}, ${v(c.city)}
Mobile: ${BLANK}

Enclosures:
${encl}${annexure(receipts, "en")}`,
  };
}

export function cyberCellLetter(c: CaseData, receipts: Receipt[], lang: Lang): Doc {
  const encl = numbered(enclosures(c, receipts, lang));
  const cell = c.cyber_cell ?? (lang === "hi" ? `${BLANK} (बैंक से मिला साइबर सेल / थाने का नाम)` : `${BLANK} (cyber cell / police station named by the bank)`);
  if (lang === "hi") {
    return {
      title: "साइबर सेल को पत्र",
      body: `सेवा में,
जाँच अधिकारी / पुलिस अधीक्षक (साइबर सेल),
${cell}${c.officer_contact ? `\nध्यान दें: ${c.officer_contact}` : ""}

दिनांक: ${today("hi")}

विषय: एक ईमानदार व्यापारी का प्रतिवेदन — बैंक खाते से डेबिट फ्रीज़ हटाने और रोक को केवल विवादित रकम तक सीमित करने हेतु
संदर्भ: NCRP शिकायत / एक्नॉलेजमेंट नंबर ${v(c.complaint_number)}

महोदय/महोदया,

मैं ${v(c.shopkeeper_name)}, ${v(c.city)}, ${v(c.state)} में ${v(c.shop_name)} चलाता/चलाती हूँ। ${fmtDate(c.payment_date, "hi")} को मुझे अपनी दुकान पर ${item(c, "hi")} की बिक्री के बदले UPI से ${inr(c.disputed_amount)} मिले। यह एक सामान्य बिक्री थी। उस बिक्री के अलावा पेमेंट करने वाले व्यक्ति से मेरा कोई संबंध नहीं है, और मुझे नहीं पता था कि यह पैसा किसी धोखाधड़ी से जुड़ा हो सकता है।

इसके कारण ${v(c.bank_name)} में मेरा पूरा खाता फ्रीज़ कर दिया गया है, जबकि विवादित रकम केवल ${inr(c.disputed_amount)} है।${c.balance_stuck ? ` अभी कुल ${inr(c.balance_stuck)} रुके हुए हैं।` : ""}${callLine(c, "hi")}

${rulingPara(c, "hi")}

अतः आपसे निवेदन है कि:
1. रोक को केवल विवादित रकम ${inr(c.disputed_amount)} पर लियन तक सीमित किया जाए और बैंक को बाकी खाता चालू करने का निर्देश दिया जाए, या बैंक को अनापत्ति प्रमाण पत्र (NOC) जारी किया जाए।
2. यदि कोई और दस्तावेज़ चाहिए तो मुझे बताया जाए। मैं जाँच में पूरा सहयोग करूँगा/करूँगी।

घोषणा: ऊपर लिखी सभी बातें मेरी जानकारी के अनुसार सत्य हैं।

भवदीय,
${v(c.shopkeeper_name)}
${v(c.shop_name)}, ${v(c.city)}
मोबाइल: ${BLANK}

संलग्नक:
${encl}${annexure(receipts, "hi")}`,
    };
  }
  return {
    title: "Letter to the cyber cell",
    body: `To,
The Investigating Officer / Superintendent of Police (Cyber Cell),
${cell}${c.officer_contact ? `\nAttention: ${c.officer_contact}` : ""}

Date: ${today("en")}

Subject: Representation by a bona fide merchant for release of the debit freeze on my bank account, and request to restrict the hold to the disputed amount
Reference: NCRP complaint / acknowledgement no. ${v(c.complaint_number)}

Sir/Madam,

I, ${v(c.shopkeeper_name)}, run ${v(c.shop_name)} in ${v(c.city)}, ${v(c.state)}. On ${fmtDate(c.payment_date, "en")} I received ${inr(c.disputed_amount)} through UPI as payment for ${v(c.item_sold)} sold at my shop. This was an ordinary sale. I have no connection with the person who made the payment beyond that sale, and I had no knowledge that the money might be linked to any fraud.

As a result, my entire account with ${v(c.bank_name)} has been debit-frozen, although the disputed amount is only ${inr(c.disputed_amount)}.${c.balance_stuck ? ` A total of ${inr(c.balance_stuck)} is currently blocked.` : ""}${callLine(c, "en")}

${rulingPara(c, "en")}

I therefore respectfully request that:
1. The hold be restricted to a lien on the disputed amount of ${inr(c.disputed_amount)} and the bank be directed to allow operation of the rest of the account, or a No Objection Certificate be issued to the bank.
2. I be informed of any further document required. I will co-operate fully with the investigation.

Declaration: The facts stated above are true to the best of my knowledge.

Yours faithfully,
${v(c.shopkeeper_name)}
${v(c.shop_name)}, ${v(c.city)}
Mobile: ${BLANK}

Enclosures:
${encl}${annexure(receipts, "en")}`,
  };
}

export function checklist(c: CaseData, receipts: Receipt[], lang: Lang): Doc {
  const hi = lang === "hi";
  const mark = (have: boolean | null | undefined) => (have ? "✅" : "⬜");
  const items: [boolean | null, string][] = [
    [receipts.length > 0, hi ? `सुरक्षा रसीद (${receipts.length} मिली, अपने आप जुड़ गई)` : `Suraksha Rasid (${receipts.length} found, attached automatically)`],
    [c.has_bill, hi ? "उस बिक्री का बिल / कैश मेमो" : "Bill / cash memo for the sale"],
    [c.has_register, hi ? "स्टॉक / बिक्री रजिस्टर के पन्ने की फ़ोटो" : "Photo of the stock / sales register page"],
    [c.has_cctv, hi ? "उस दिन का CCTV क्लिप (अगर है)" : "CCTV clip from that day (if you have one)"],
    [null, hi ? "UPI ऐप से उस पेमेंट का स्क्रीनशॉट / स्टेटमेंट" : "Screenshot / statement of the payment from your UPI app"],
    [null, hi ? "पिछले 3 महीने का बैंक स्टेटमेंट" : "Bank statement for the last 3 months"],
    [c.gst_or_udyam ? true : null, hi ? "GST / उद्यम / दुकान लाइसेंस" : "GST / Udyam / shop licence"],
    [null, hi ? "आधार / PAN की कॉपी" : "Copy of Aadhaar / PAN"],
  ];
  const steps = hi
    ? [
        "बैंक वाला पत्र शाखा में जमा करें और रिसीविंग (मुहर लगी कॉपी) लें।",
        "बैंक से NCRP शिकायत नंबर, साइबर सेल का नाम और GRM शिकायत ID लें।",
        "साइबर सेल वाले पत्र में ये जानकारी भरें और उसे ईमेल / डाक से भेजें।",
        "हर कॉपी और रिसीविंग संभालकर रखें। जवाब न आए तो बैंक के शिकायत अधिकारी से संपर्क करें।",
      ]
    : [
        "Hand the bank letter in at your branch and get a stamped receiving copy.",
        "Get the NCRP complaint number, the cyber cell's name and the GRM grievance ID from the bank.",
        "Fill those into the cyber cell letter and send it by email or post.",
        "Keep every copy and receipt. If there's no reply, contact the bank's grievance officer.",
      ];
  return {
    title: hi ? "सबूत की चेकलिस्ट और अगले कदम" : "Evidence checklist and next steps",
    body: `${hi ? "साथ लगाने के लिए" : "Documents to attach"}:\n${items.map(([h, t]) => `${mark(h)} ${t}`).join("\n")}\n\n${hi ? "अगले कदम" : "Next steps"}:\n${numbered(steps)}`,
  };
}

/** Receipts for the disputed payment: same amount, recorded within 2 days of
 *  the payment date (or before today if the date is unknown). A receipt made
 *  after the fact is never attached as proof. */
export function matchingReceipts(c: CaseData, receipts: Receipt[]) {
  if (!receipts.length || c.disputed_amount === null) return [];
  const amount = c.disputed_amount;
  const sameAmount = receipts.filter((r) => Math.abs(r.amount - amount) <= 1);
  if (!c.payment_date) {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    return sameAmount.filter((r) => new Date(r.ts).getTime() < startOfToday.getTime());
  }
  const day = new Date(c.payment_date + "T12:00:00").getTime();
  return sameAmount.filter((r) => Math.abs(new Date(r.ts).getTime() - day) <= 2 * 86400000);
}

export function readBack(c: CaseData) {
  const parts = [
    "मैंने समझा:",
    c.shopkeeper_name ? `आप ${c.shopkeeper_name} हैं${c.shop_name ? `, ${c.shop_name} से` : ""}।` : "",
    `आपका ${c.bank_name ?? "बैंक"} का खाता${c.city ? `, ${c.city} में,` : ""} ${c.disputed_amount !== null ? `${c.disputed_amount} रुपये की` : "एक"} UPI पेमेंट की वजह से फ्रीज़ हुआ है।`,
    c.item_sold ? `यह पेमेंट ${c.item_sold} की बिक्री के लिए थी।` : "",
    c.payment_date ? `पेमेंट की तारीख ${fmtDate(c.payment_date, "hi")} है।` : "",
    c.has_bill === true ? "आपके पास बिल है।" : c.has_bill === false ? "आपके पास बिल नहीं है।" : "",
    "क्या यह सही है? सही है तो 'हाँ' बोलें, नहीं तो सुधार बोलें।",
  ];
  return parts.filter(Boolean).join(" ");
}
