"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useListener, speak, stopSpeaking } from "@/lib/speech";
import {
  emptyCase,
  mergeCase,
  missingFollowups,
  MAX_FOLLOWUPS,
  type CaseData,
  type FieldKey,
  type Receipt,
  type ReceiptDraft,
  type Progress,
  type StepKey,
  type StepState,
  type LogEntry,
  emptyProgress,
} from "@/lib/types";
import { bankRequest, checklist, cyberCellLetter, followUpLetter, caseFile, matchingReceipts, readBack, fmtDate, type Lang } from "@/lib/letters";
import { SAMPLE_STORY, sampleCase, sampleReceipt, sampleProgress } from "@/lib/sample";
import { rulesExtract, rulesReceipt, findAmount } from "@/lib/rules";

type Screen = "home" | "rasid" | "story" | "followup" | "readback" | "call" | "docs" | "track";
const CASE_STORE = "bekasoor.case.v2";

type SavedCase = { caseData: CaseData; progress: Progress; log: LogEntry[]; savedAt: string };

function loadCase(): SavedCase | null {
  try {
    const raw = localStorage.getItem(CASE_STORE);
    return raw ? (JSON.parse(raw) as SavedCase) : null;
  } catch {
    return null;
  }
}
function storeCase(c: SavedCase | null) {
  try {
    if (c) localStorage.setItem(CASE_STORE, JSON.stringify(c));
    else localStorage.removeItem(CASE_STORE);
  } catch {
    /* storage blocked: the app still works for this visit */
  }
}
const todayIso = () => new Date().toISOString().slice(0, 10);
const STORE = "bekasoor.receipts.v1";
const YES_ONLY = /^\s*(haan|han|ha|yes|ji|ji haan|sahi|sahi hai|haan sahi hai|हाँ|हां|जी|जी हाँ|सही|सही है|हाँ सही है|हां सही है|बिल्कुल)\s*[।.!]?\s*$/i;

function loadReceipts(): Receipt[] {
  try {
    return JSON.parse(localStorage.getItem(STORE) || "[]") as Receipt[];
  } catch {
    return [];
  }
}

type ExtractPayload =
  | { mode: "case"; text: string; current: CaseData; askedField: FieldKey | null; today: string }
  | { mode: "receipt"; text: string };

/** Calls the server; if the network or server fails, runs the rules extractor in the browser. */
async function callExtract(payload: ExtractPayload): Promise<{ data: unknown; source: "claude" | "rules" }> {
  try {
    const res = await fetch("/api/extract", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(25_000),
    });
    if (!res.ok) throw new Error(`extract failed: ${res.status}`);
    return (await res.json()) as { data: unknown; source: "claude" | "rules" };
  } catch {
    if (payload.mode === "receipt") return { data: rulesReceipt(payload.text), source: "rules" };
    return { data: rulesExtract(payload.text, new Date(payload.today), payload.askedField), source: "rules" };
  }
}

type EditField = { key: FieldKey; hi: string; en: string; kind: "text" | "money" | "date" | "bool"; optional?: boolean; placeholder?: string };
const EDIT_FIELDS: EditField[] = [
  { key: "bank_name", hi: "बैंक", en: "Bank", kind: "text", placeholder: "State Bank of India" },
  { key: "branch", hi: "ब्रांच", en: "Branch", kind: "text", placeholder: "Lajpat Nagar" },
  { key: "disputed_amount", hi: "विवादित रकम", en: "Disputed amount (₹)", kind: "money", placeholder: "826" },
  { key: "payment_date", hi: "पेमेंट की तारीख", en: "Payment date", kind: "date" },
  { key: "item_sold", hi: "क्या बेचा", en: "Item sold", kind: "text", placeholder: "a saree" },
  { key: "city", hi: "शहर", en: "City", kind: "text", placeholder: "Mumbai" },
  { key: "state", hi: "राज्य", en: "State", kind: "text", placeholder: "Maharashtra" },
  { key: "shopkeeper_name", hi: "आपका नाम", en: "Your name", kind: "text" },
  { key: "shop_name", hi: "दुकान का नाम", en: "Shop name", kind: "text" },
  { key: "balance_stuck", hi: "कुल रुकी रकम", en: "Total blocked (₹)", kind: "money", placeholder: "140000" },
  { key: "has_bill", hi: "बिल / रजिस्टर", en: "Bill / register", kind: "bool" },
  { key: "complaint_number", hi: "शिकायत नंबर", en: "NCRP complaint no.", kind: "text", optional: true },
  { key: "cyber_cell", hi: "साइबर सेल / थाना", en: "Cyber cell / police station", kind: "text", optional: true },
];

const CALL_FIELDS: { key: FieldKey; hi: string; en: string; placeholder?: string }[] = [
  { key: "complaint_number", hi: "शिकायत / एक्नॉलेजमेंट नंबर", en: "NCRP complaint no.", placeholder: "31411250098765" },
  { key: "cyber_cell", hi: "साइबर सेल / थाना", en: "Cyber cell / police station", placeholder: "Faridabad Cyber Police Station" },
  { key: "officer_contact", hi: "जाँच अधिकारी का नाम / नंबर", en: "Investigating officer", placeholder: "SI Rakesh Kumar, 98765 43210" },
  { key: "hold_amount", hi: "कितनी रकम पर रोक है", en: "Amount on hold (₹)", placeholder: "1,40,000" },
];

const addDays = (iso: string, n: number) => {
  const d = new Date(iso + "T12:00:00");
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
};

/** The ladder. Each rung: who decides, what you send, what proof to keep, what to do if stuck. */
const LADDER: { key: StepKey; hi: string; en: string; who: string; detail: string; letter?: boolean; optional?: boolean }[] = [
  {
    key: "requisition",
    hi: "पता करें: किसने और कितनी रकम पर रोक लगाई",
    en: "Find out who froze it and for how much",
    who: "बैंक · The bank",
    detail: "बैंक से पुलिस के पत्र (requisition) की कॉपी और उसमें लिखी रकम माँगें। केरल हाईकोर्ट (2023) ने बैंकों से कहा था कि रोक उसी रकम तक रखें। · Ask the bank for the police requisition and the amount in it.",
  },
  {
    key: "bankLetter",
    hi: "बैंक को लिखित आवेदन दें",
    en: "Give the bank your written request",
    who: "बैंक शाखा · Your branch",
    detail: "ब्रांच में जमा करें, मुहर लगी रिसीविंग कॉपी रखें। · Hand it in and keep a stamped receiving copy.",
    letter: true,
  },
  {
    key: "grievance",
    hi: "शिकायत पोर्टल पर शिकायत (अगर बैंक दर्ज करे)",
    en: "Grievance on the official portal, if your bank files one",
    who: "बैंक · The bank",
    detail: "बैंक से पूछें कि वह शिकायत निवारण पोर्टल पर आपकी शिकायत कैसे दर्ज करेगा, और ID लिख लें। · Ask your bank how it raises a grievance on the portal, and note the ID.",
    optional: true,
  },
  {
    key: "cellLetter",
    hi: "साइबर सेल को पत्र भेजें, बिना यात्रा के शुरू करें",
    en: "Send the cyber cell your letter, start without travelling",
    who: "जाँच अधिकारी · The investigating officer",
    detail: "ईमेल या रजिस्टर्ड डाक से, सबूत के साथ। ईमेल / डाक की रसीद रखें। · By email or registered post, with proof. Keep the email or postal receipt.",
    letter: true,
  },
  {
    key: "noc",
    hi: "साइबर सेल की मंज़ूरी",
    en: "Cyber cell clears it",
    who: "साइबर सेल · The cyber cell",
    detail: "साइबर सेल बैंक को NOC देता है या सिर्फ़ विवादित रकम पर रोक रखने को कहता है। · It gives the bank an NOC, or limits the hold to the disputed amount.",
  },
  {
    key: "released",
    hi: "बाकी खाता चालू, लिखित पुष्टि लें",
    en: "Rest of the account released, in writing",
    who: "बैंक · The bank",
    detail: "बैंक से लिखित पुष्टि लें और केस फ़ाइल में रखें। · Get written confirmation from the bank.",
  },
];

function callScript(c: CaseData): [string, string][] {
  const bank = c.bank_name ?? "आपके बैंक";
  const amt = c.disputed_amount !== null ? `₹${c.disputed_amount.toLocaleString("en-IN")}` : "विवादित रकम";
  return [
    [`नमस्ते, मेरा ${bank} में खाता है${c.branch ? `, ${c.branch} ब्रांच` : ""}। मेरे खाते पर रोक लगी है।`, "Hello, I have an account with you. My account has been put on hold."],
    ["यह रोक किस पुलिस पत्र (requisition) पर लगी है? उसकी कॉपी और NCRP शिकायत नंबर दीजिए।", "Which police requisition is this hold based on? Please give me a copy and the NCRP complaint number."],
    ["किस साइबर सेल या पुलिस थाने ने रोक लगवाई है? जाँच अधिकारी का नाम और नंबर क्या है?", "Which cyber cell or police station asked for it? What is the investigating officer's name and number?"],
    [`उस पत्र में कितनी रकम लिखी है? रोक सिर्फ़ उतनी रकम (${amt}) पर रखिए, पूरे खाते पर नहीं।`, `What amount does that requisition name? Please hold only that amount (${amt}), not the whole account.`],
    ["मेरी ओर से शिकायत निवारण मॉड्यूल (GRM) पर शिकायत दर्ज कर दीजिए। मैं लिखित आवेदन भी दूँगा/दूँगी।", "Please file a grievance for me on the Grievance Redressal Module. I will also give a written request."],
  ];
}

export default function Home() {
  const [screen, setScreen] = useState<Screen>("home");
  const [caseData, setCaseData] = useState<CaseData>(emptyCase());
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [busy, setBusy] = useState(false);
  const [source, setSource] = useState<"claude" | "rules" | "sample" | null>(null);
  const [asked, setAsked] = useState<FieldKey[]>([]);
  const [currentQ, setCurrentQ] = useState<{ key: FieldKey; hi: string; en: string } | null>(null);
  const [story, setStory] = useState("");
  const [typed, setTyped] = useState("");
  const [flash, setFlash] = useState<string | null>(null);
  const [lang, setLang] = useState<Lang>("en");
  const [tab, setTab] = useState<"bank" | "cell" | "check" | "follow" | "file">("bank");
  const [followStep, setFollowStep] = useState<StepKey>("bankLetter");
  const [log, setLog] = useState<LogEntry[]>([]);
  const [bribeOpen, setBribeOpen] = useState(false);
  const [bribe, setBribe] = useState({ who: "", amount: "", how: "", date: "" });
  const [editing, setEditing] = useState<FieldKey | null>(null);
  const [progress, setProgress] = useState<Progress>(emptyProgress());
  const [holdDraft, setHoldDraft] = useState("");
  const [saved, setSaved] = useState<SavedCase | null>(null);
  const [draft, setDraft] = useState("");
  const [pendingReceipt, setPendingReceipt] = useState<(ReceiptDraft & { spoken: string }) | null>(null);
  const L = useListener();
  const caseRef = useRef(caseData);
  caseRef.current = caseData;

  useEffect(() => {
    setReceipts(loadReceipts());
    setSaved(loadCase());
  }, []);

  // Keep the case on this phone once it reaches the check step, so the shopkeeper can come back.
  useEffect(() => {
    if (!["readback", "call", "docs", "track"].includes(screen)) return;
    if (source === "sample") return;
    const c: SavedCase = { caseData, progress, log, savedAt: new Date().toISOString() };
    storeCase(c);
    setSaved(c);
  }, [caseData, progress, log, screen, source]);

  const resumeCase = (to: Screen) => {
    if (!saved) return;
    setCaseData(saved.caseData);
    caseRef.current = saved.caseData;
    setProgress(saved.progress ?? emptyProgress());
    setLog(saved.log ?? []);
    setSource(null);
    go(to);
  };

  const updateStep = (k: StepKey, patch: Partial<StepState>) => setProgress((p) => ({ ...p, [k]: { ...p[k], ...patch } }));
  const markStep = (k: StepKey, done: boolean) => updateStep(k, { done: done ? todayIso() : null });
  const markSent = (k: StepKey, date: string) =>
    setProgress((p) => ({ ...p, [k]: { ...p[k], sent: date || null, checkIn: p[k].checkIn ?? (date ? addDays(date, 7) : null) } }));
  const makeFollowUp = (k: StepKey) => {
    updateStep(k, { followUps: [...progress[k].followUps, todayIso()], checkIn: addDays(todayIso(), 7) });
    setFollowStep(k);
    setTab("follow");
    go("docs");
  };
  const saveBribe = () => {
    if (!bribe.who && !bribe.amount && !bribe.how) return;
    const text = [bribe.who && `कौन / who: ${bribe.who}`, bribe.amount && `रकम / amount: ${bribe.amount}`, bribe.how && `कैसे / how: ${bribe.how}`].filter(Boolean).join("; ");
    setLog((l) => [...l, { date: bribe.date || todayIso(), kind: "bribe", text }]);
    setBribe({ who: "", amount: "", how: "", date: "" });
    setBribeOpen(false);
    setFlash("दर्ज हो गया। पैसे न दें। · Recorded in your case file. Don't pay.");
  };

  // Bank-call answers: speak what the bank said, or type it.
  const onBankCall = (text: string) => handleCaseText(text, "complaint_number", "call");
  const saveReceipts = (list: Receipt[]) => {
    setReceipts(list);
    localStorage.setItem(STORE, JSON.stringify(list));
  };

  const go = (s: Screen) => {
    if (s === "call") setHoldDraft(caseRef.current.hold_amount ? String(caseRef.current.hold_amount) : "");
    stopSpeaking();
    L.cancel();
    setTyped("");
    setFlash(null);
    setScreen(s);
    window.scrollTo(0, 0);
  };

  // ---------- Case flow ----------
  const askNext = useCallback((c: CaseData, alreadyAsked: FieldKey[]) => {
    const next = missingFollowups(c).find((q) => !alreadyAsked.includes(q.key));
    if (!next || alreadyAsked.length >= MAX_FOLLOWUPS) {
      setCurrentQ(null);
      setScreen("readback");
      window.scrollTo(0, 0);
      speak(readBack(c));
      return;
    }
    setCurrentQ(next);
    setAsked([...alreadyAsked, next.key]);
    setScreen("followup");
    window.scrollTo(0, 0);
    setTyped("");
    speak(next.hi);
  }, []);

  const handleCaseText = useCallback(
    async (text: string, askedField: FieldKey | null, after: "followups" | "readback" | "call") => {
      setBusy(true);
      setFlash(null);
      try {
        const { data, source } = await callExtract({
          mode: "case",
          text,
          current: caseRef.current,
          askedField,
          today: new Date().toISOString(),
        });
        setSource((prev) => (prev === "sample" ? prev : source));
        const merged = mergeCase(caseRef.current, data as Partial<CaseData>);
        setCaseData(merged);
        caseRef.current = merged;
        if (after === "followups") askNext(merged, askedField ? asked : []);
        else if (after === "call") {
          setHoldDraft(merged.hold_amount ? merged.hold_amount.toLocaleString("en-IN") : "");
          setFlash("✓ बैंक की जानकारी जुड़ गई · Added what the bank told you");
          if (!progress.requisition.done) setProgress((p) => ({ ...p, requisition: { ...p.requisition, done: todayIso(), sent: p.requisition.sent ?? todayIso() } }));
        } else {
          setScreen("readback");
          speak(readBack(merged));
        }
      } catch {
        setFlash("कुछ गड़बड़ हुई, फिर से कोशिश करें। (Something went wrong — please try again.)");
      } finally {
        setBusy(false);
      }
    },
    [askNext, asked, progress.requisition.done]
  );

  const startStory = () => {
    setProgress(emptyProgress());
    setLog([]);
    setCaseData(emptyCase());
    caseRef.current = emptyCase();
    setAsked([]);
    setStory("");
    setSource(null);
    go("story");
    setTimeout(() => speak("क्या हुआ? अपनी भाषा में बताइए। कौन सा बैंक, कितने रुपये की पेमेंट, आपने क्या बेचा था, और दुकान कहाँ है।"), 150);
  };

  const onStory = (text: string) => {
    setStory(text);
    setAsked([]);
    handleCaseText(text, null, "followups");
  };

  const onAnswer = (text: string) => {
    if (!currentQ) return;
    handleCaseText(text, currentQ.key, "followups");
  };

  const skipQuestion = () => askNext(caseRef.current, asked);

  const onCorrection = (text: string) => {
    if (YES_ONLY.test(text)) {
      go("call");
      return;
    }
    handleCaseText(text, null, "readback");
  };

  const runSample = () => {
    setProgress(sampleProgress());
    setLog([]);
    const c = sampleCase();
    setCaseData(c);
    caseRef.current = c;
    setStory(SAMPLE_STORY);
    setAsked([]);
    setSource("sample");
    const r = sampleReceipt();
    // Always refresh the sample receipt so its date matches the sample payment.
    saveReceipts([r, ...loadReceipts().filter((x) => x.id !== r.id)]);
    go("readback");
    setTimeout(() => speak(readBack(c)), 150);
  };

  // ---------- Rasid flow ----------
  const onReceiptText = async (text: string) => {
    setBusy(true);
    setFlash(null);
    try {
      const { data } = await callExtract({ mode: "receipt", text });
      const d = data as ReceiptDraft;
      setPendingReceipt({ ...d, spoken: text });
      if (d.amount) speak(`${d.item ?? ""}, ${d.amount} रुपये। सेव करें?`);
      else speak("रकम समझ नहीं आई, फिर से बोलें।");
    } catch {
      setFlash("कुछ गड़बड़ हुई, फिर से कोशिश करें।");
    } finally {
      setBusy(false);
    }
  };

  const savePending = () => {
    if (!pendingReceipt?.amount) return;
    const r: Receipt = {
      id: crypto.randomUUID(),
      item: pendingReceipt.item || "item",
      amount: pendingReceipt.amount,
      memo: pendingReceipt.memo,
      spoken: pendingReceipt.spoken,
      ts: new Date().toISOString(),
    };
    saveReceipts([r, ...receipts]);
    setPendingReceipt(null);
    setFlash("✅ रसीद सेव हो गई (Receipt saved)");
    speak("रसीद सेव हो गई।");
  };

  // ---------- Shared mic block ----------
  const mic = (onText: (t: string) => void, hint: string) => (
    <div className="mic-block">
      {L.supported ? (
        <>
          <button
            className={`mic ${L.listening ? "on" : ""} ${busy ? "busy" : ""}`}
            disabled={busy}
            onClick={() => (L.listening ? L.stop() : L.start(onText))}
            aria-label={L.listening ? "रोकें · Stop" : "बोलें · Speak"}
          >
            {busy ? <span className="spinner" aria-hidden /> : L.listening ? <StopIcon /> : <MicIcon />}
          </button>
          <p className="mic-label" aria-live="polite">
            {busy ? "समझ रहे हैं… · Understanding…" : L.listening ? "सुन रहे हैं — बोलकर फिर से दबाएँ · Listening, tap to finish" : hint}
          </p>
          {L.listening && L.live && <p className="live">“{L.live}”</p>}
        </>
      ) : (
        <p className="note">इस ब्राउज़र में आवाज़ नहीं चलती। Chrome खोलें या नीचे टाइप करें। · Voice isn&apos;t supported here: use Chrome or type below.</p>
      )}
      {L.error && <p className="note warn">{L.error}</p>}
      <form
        className="typebox"
        onSubmit={(e) => {
          e.preventDefault();
          if (typed.trim()) {
            onText(typed.trim());
            setTyped("");
          }
        }}
      >
        <input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder="या यहाँ टाइप करें · or type here"
          aria-label="टाइप करें · Type instead"
          disabled={busy}
        />
        <button type="submit" disabled={busy || !typed.trim()}>
          भेजें
        </button>
      </form>
    </div>
  );

  const matched = matchingReceipts(caseData, receipts);
  const docs = {
    follow: followUpLetter(caseData, followStep, progress[followStep].sent, lang),
    file: caseFile(caseData, progress, log, matched, lang),
    bank: bankRequest(caseData, matched, lang),
    cell: cyberCellLetter(caseData, matched, lang),
    check: checklist(caseData, matched, lang),
  };
  const doc = docs[tab];

  const shareDoc = async () => {
    const text = `${doc.title}\n\n${doc.body}`;
    try {
      if (navigator.share) await navigator.share({ title: doc.title, text });
      else {
        await navigator.clipboard.writeText(text);
        setFlash("कॉपी हो गया · Copied");
      }
    } catch {
      /* user cancelled */
    }
  };

  const fieldValue = (f: EditField): string | null => {
    const v = caseData[f.key];
    if (v === null || v === "") return null;
    if (f.kind === "money") return `₹${(v as number).toLocaleString("en-IN")}`;
    if (f.kind === "date") return fmtDate(v as string, "en");
    if (f.kind === "bool") return v ? "हाँ · Yes" : "नहीं · No";
    return String(v);
  };

  const startEdit = (f: EditField) => {
    const v = caseData[f.key];
    setEditing(f.key);
    setDraft(v === null ? "" : f.kind === "bool" ? (v ? "yes" : "no") : String(v));
  };

  const saveEdit = (f: EditField) => {
    const t = draft.trim();
    let value: string | number | boolean | null = t || null;
    if (f.kind === "money") {
      value = t ? findAmount(t) ?? (Number(t.replace(/[^\d.]/g, "")) || null) : null;
    } else if (f.kind === "bool") value = t === "yes" ? true : t === "no" ? false : null;
    const next = { ...caseRef.current, [f.key]: value } as CaseData;
    caseRef.current = next;
    setCaseData(next);
    setEditing(null);
  };

  const money = (n: number | null) => (n !== null ? `₹${n.toLocaleString("en-IN")}` : null);
  const facts: { hi: string; en: string; value: string | null }[] = [
    { hi: "बैंक", en: "Bank", value: [caseData.bank_name, caseData.branch].filter(Boolean).join(", ") || null },
    { hi: "विवादित रकम", en: "Disputed amount", value: money(caseData.disputed_amount) },
    { hi: "पेमेंट की तारीख", en: "Payment date", value: caseData.payment_date ? fmtDate(caseData.payment_date, "en") : null },
    { hi: "क्या बेचा", en: "Item sold", value: caseData.item_sold },
    { hi: "जगह", en: "Place", value: [caseData.city, caseData.state].filter(Boolean).join(", ") || null },
    { hi: "नाम", en: "Name", value: caseData.shopkeeper_name },
    { hi: "दुकान", en: "Shop", value: caseData.shop_name },
    { hi: "रुकी हुई रकम", en: "Total blocked", value: money(caseData.balance_stuck) },
    { hi: "बिल / रजिस्टर", en: "Bill / register", value: caseData.has_bill === null ? null : caseData.has_bill ? "हाँ · Yes" : "नहीं · No" },
  ];

  const factsPanel = (title: string) => (
    <aside className="panel facts-panel">
      <h3 className="panel-title">{title}</h3>
      <ul className="fact-list">
        {facts.map((f) => (
          <li key={f.en} className={f.value ? "got" : ""}>
            <span className="tick" aria-hidden>
              {f.value ? "✓" : ""}
            </span>
            <span className="fact-label">
              {f.hi} <small>{f.en}</small>
            </span>
            <span className="fact-value">{f.value ?? "—"}</span>
          </li>
        ))}
      </ul>
    </aside>
  );

  const stepIndex = screen === "story" ? 0 : screen === "followup" ? 1 : screen === "readback" ? 2 : screen === "call" ? 3 : screen === "docs" ? 4 : screen === "track" ? 5 : -1;

  return (
    <>
      <div className="tricolour" aria-hidden>
        <span />
        <span />
        <span />
      </div>
      <header className="site-header no-print">
        <div className="container header-inner">
          <button className="brand" onClick={() => go("home")} aria-label="बेकसूर होम · Bekasoor home">
            <Logo />
            <span className="brand-text">
              <b>बेकसूर</b>
              <small>Bekasoor · फ्रीज़ खाते के लिए मदद</small>
            </span>
          </button>
          <nav className="nav">
            <button className={screen === "rasid" ? "on" : ""} onClick={() => go("rasid")}>
              सुरक्षा रसीद
            </button>
            <button onClick={runSample}>नमूना केस</button>
            <button className="nav-cta" onClick={startStory}>
              शुरू करें
            </button>
          </nav>
        </div>
      </header>

      <main className="container main">
        {flash && <p className="flash no-print">{flash}</p>}

        {stepIndex >= 0 && <Stepper current={stepIndex} />}

        {screen === "home" && (
          <>
            <section className="hero">
              <div className="hero-copy">
                <p className="eyebrow">ईमानदार दुकानदारों के लिए · For honest shopkeepers</p>
                <h1>
                  खाता फ्रीज़ हो गया?
                  <br />
                  <span className="accent">आप बेकसूर हैं।</span>
                </h1>
                <p className="lead">
                  किसी ग्राहक की धोखाधड़ी वाली UPI पेमेंट की वजह से पूरा खाता बंद हो गया? हिंदी में बोलकर बताइए। कुछ ही मिनट में बैंक और साइबर सेल के लिए पत्र तैयार।
                </p>
                <p className="lead-en">
                  Your whole account frozen over one bad UPI payment? Explain it by voice in Hindi and get ready-to-send letters for your bank and the cyber cell in minutes.
                </p>
                <div className="cta-row">
                  <button className="btn-primary xl" onClick={startStory}>
                    <MicIcon />
                    <span>
                      बोलकर शुरू करें
                      <small>Start by voice</small>
                    </span>
                  </button>
                  <button className="btn-outline xl" onClick={runSample}>
                    <span>
                      नमूना केस देखें
                      <small>Try the sample case</small>
                    </span>
                  </button>
                </div>
                <ul className="trust">
                  <li>
                    <b>खाता नंबर नहीं माँगते</b>
                    <span>Never asks your account number</span>
                  </li>
                  <li>
                    <b>हिंदी में बोलें</b>
                    <span>Speak in Hindi or Hinglish</span>
                  </li>
                  <li>
                    <b>पूरी तरह मुफ़्त</b>
                    <span>Completely free</span>
                  </li>
                </ul>
              </div>

              <div className="hero-side">
                {saved && (saved.caseData.disputed_amount !== null || saved.caseData.bank_name) && (
                  <div className="resume-card">
                    <p className="resume-kicker">आपका केस · Your case</p>
                    <p className="resume-main">
                      {saved.caseData.bank_name ?? "बैंक"} · {saved.caseData.disputed_amount !== null ? `₹${saved.caseData.disputed_amount.toLocaleString("en-IN")}` : "—"}
                    </p>
                    <p className="resume-sub">
                      {Object.values(saved.progress ?? {}).filter((st) => st?.done).length} / 6 कदम पूरे · steps done
                    </p>
                    <div className="row">
                      <button className="btn-primary" onClick={() => resumeCase("track")}>
                        जारी रखें · Continue
                      </button>
                      <button className="btn-outline" onClick={() => resumeCase("docs")}>
                        पत्र देखें · Letters
                      </button>
                    </div>
                  </div>
                )}
                <div className="rights-card">
                  <p className="rights-kicker">आपका अधिकार · Your right</p>
                  <p className="rights-main">पूरा खाता नहीं — सिर्फ़ विवादित रकम रोकी जा सकती है।</p>
                  <p className="rights-en">Only the disputed amount should be held, not your whole account.</p>
                  <p className="rights-cite">
                    बॉम्बे हाईकोर्ट (नागपुर बेंच), <i>Kartik Yogeshwar Chatur v. Union of India</i>, 20 नवंबर 2025
                  </p>
                </div>
                <button className="rasid-card" onClick={() => go("rasid")}>
                  <span className="rasid-icon" aria-hidden>
                    <ReceiptIcon />
                  </span>
                  <span>
                    <b>सुरक्षा रसीद</b>
                    <span>हर UPI बिक्री के बाद एक लाइन बोलें, सबूत पहले से तैयार रहेगा।</span>
                    <small>Protection receipt: log each UPI sale by voice · {receipts.length} saved</small>
                  </span>
                </button>
              </div>
            </section>

            <section className="how">
              <h2 className="section-title">
                पत्र पर नहीं रुकते, खाता खुलने तक साथ <small>We don&apos;t stop at a letter</small>
              </h2>
              <ol className="how-steps">
                <li>
                  <span className="num">1</span>
                  <b>बोलकर बताइए</b>
                  <span>हिंदी में, जैसे किसी से बात करते हैं।</span>
                  <small>Tell what happened, by voice</small>
                </li>
                <li>
                  <span className="num">2</span>
                  <b>पता करें किसने रोका</b>
                  <span>बैंक से पुलिस का पत्र और उसमें लिखी रकम।</span>
                  <small>Find out who froze it, and for how much</small>
                </li>
                <li>
                  <span className="num">3</span>
                  <b>सही दफ़्तर, सही पत्र, सबूत के साथ</b>
                  <span>बैंक और साइबर सेल, बिना यात्रा के शुरुआत।</span>
                  <small>The right request to the right office, with proof</small>
                </li>
                <li>
                  <span className="num">4</span>
                  <b>जवाब तक पीछा</b>
                  <span>जवाब न आए तो अगला पत्र। ज़रूरत हो तो वकील के लिए पूरी केस फ़ाइल।</span>
                  <small>Follow up until it&apos;s released, or a lawyer takes over</small>
                </li>
              </ol>
            </section>

            <section className="facts-strip">
              <div>
                <b>₹300 → ₹4 लाख</b>
                <span>केरल के एक पथिरी विक्रेता का खाता एक GPay पेमेंट पर 6.5 महीने फ्रीज़ रहा। उन्हें कभी पता नहीं चला कि क्यों खुला।</span>
                <small>A Kerala food seller, 2022 to 2023 (Onmanorama)</small>
              </div>
              <div>
                <b>4 बार दिल्ली</b>
                <span>एक व्यक्ति ने ₹5,000 के विवाद में ₹5 लाख फ्रीज़ होने पर करीब ₹2.5 लाख ख़र्च किए, 7 महीने लगे।</span>
                <small>Four trips to Delhi, about 7 months (Onmanorama, name changed)</small>
              </div>
              <div>
                <b>36,000+</b>
                <span>खाते एक ही फरीदाबाद केस में फ्लैग या फ्रीज़ हुए (प्रेस रिपोर्ट)</span>
                <small>accounts reportedly flagged or frozen in one case, 2025</small>
              </div>
            </section>
          </>
        )}

        {screen === "rasid" && (
          <section className="two-col">
            <div className="panel">
              <p className="kicker">सुरक्षा रसीद · Protection receipt</p>
              <h2>हर UPI बिक्री के बाद एक लाइन बोलें</h2>
              <p className="sub">
                अगर कभी खाता फ्रीज़ हुआ, तो उसी रकम की रसीद अपने आप पत्र के साथ जुड़ जाएगी।
                <br />
                <span className="en">If your account is ever frozen, the matching receipt attaches itself to your letter.</span>
              </p>
              {!pendingReceipt && mic(onReceiptText, "बोलें: “साड़ी, 826 रुपये, मेमो 14”")}
              {pendingReceipt && (
                <div className="confirm">
                  <p className="confirm-main">
                    <b>{pendingReceipt.amount ? `₹${pendingReceipt.amount.toLocaleString("en-IN")}` : "रकम नहीं मिली · no amount"}</b>
                    <span>
                      {pendingReceipt.item ?? "?"}
                      {pendingReceipt.memo && ` · मेमो ${pendingReceipt.memo}`}
                    </span>
                  </p>
                  <p className="live">“{pendingReceipt.spoken}”</p>
                  <div className="row">
                    <button className="btn-green" onClick={savePending} disabled={!pendingReceipt.amount}>
                      सेव करें · Save
                    </button>
                    <button className="btn-outline" onClick={() => setPendingReceipt(null)}>
                      दोबारा बोलें · Retry
                    </button>
                  </div>
                </div>
              )}
            </div>
            <aside className="panel">
              <h3 className="panel-title">
                सेव की गई रसीदें <small>Saved receipts ({receipts.length})</small>
              </h3>
              <ul className="receipts">
                {receipts.map((r) => (
                  <li key={r.id}>
                    <div>
                      <b>₹{r.amount.toLocaleString("en-IN")}</b>
                      <span>
                        {r.item}
                        {r.memo ? ` · memo ${r.memo}` : ""}
                      </span>
                      <small>{new Date(r.ts).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</small>
                    </div>
                    <button className="x" aria-label="हटाएँ · Delete" onClick={() => saveReceipts(receipts.filter((x) => x.id !== r.id))}>
                      ✕
                    </button>
                  </li>
                ))}
                {!receipts.length && <li className="empty">अभी कोई रसीद नहीं · No receipts yet</li>}
              </ul>
            </aside>
          </section>
        )}

        {screen === "story" && (
          <section className="two-col">
            <div className="panel">
              <p className="kicker">चरण 1 · Step 1</p>
              <h2>क्या हुआ? बोलकर बताइए</h2>
              <p className="sub">
                कौन सा बैंक, कितने रुपये की पेमेंट, आपने क्या बेचा था, और दुकान कहाँ है।
                <br />
                <span className="en">Which bank, how much the payment was, what you sold, and where your shop is.</span>
              </p>
              {mic(onStory, "माइक दबाकर बोलें · Tap the mic and speak")}
            </div>
            {factsPanel("हम क्या समझे · What we've understood")}
          </section>
        )}

        {screen === "followup" && currentQ && (
          <section className="two-col">
            <div className="panel">
              <p className="kicker">
                सवाल {asked.length} · Question {asked.length}
              </p>
              <h2>{currentQ.hi}</h2>
              <p className="sub en">{currentQ.en}</p>
              <button className="link-btn" onClick={() => speak(currentQ.hi)}>
                🔊 फिर सुनें · Hear again
              </button>
              {mic(onAnswer, "जवाब बोलें · Speak your answer")}
              <button className="link-btn center" onClick={skipQuestion} disabled={busy}>
                नहीं पता — छोड़ें · Don&apos;t know, skip
              </button>
            </div>
            {factsPanel("हम क्या समझे · What we've understood")}
          </section>
        )}

        {screen === "readback" && (
          <section className="two-col readback">
            <div className="panel">
              <p className="kicker">चरण 3 · Step 3</p>
              <h2>क्या यह जानकारी सही है?</h2>
              <p className="sub en">Is this correct? We&apos;ve read it out loud as well.</p>
              <p className="edit-hint">कोई जानकारी गलत या खाली है? उस पर टैप करके बदलें। · Tap any field to fill or fix it.</p>
              <dl className="fact-grid">
                {EDIT_FIELDS.map((f) => {
                  const value = fieldValue(f);
                  if (editing === f.key) {
                    return (
                      <div key={f.key} className="editing">
                        <dt>
                          {f.hi} <small>{f.en}</small>
                        </dt>
                        <form
                          className="edit-row"
                          onSubmit={(e) => {
                            e.preventDefault();
                            saveEdit(f);
                          }}
                        >
                          {f.kind === "bool" ? (
                            <select value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus aria-label={f.en}>
                              <option value="">—</option>
                              <option value="yes">हाँ · Yes</option>
                              <option value="no">नहीं · No</option>
                            </select>
                          ) : (
                            <input
                              autoFocus
                              aria-label={f.en}
                              type={f.kind === "date" ? "date" : "text"}
                              inputMode={f.kind === "money" ? "numeric" : undefined}
                              value={draft}
                              placeholder={f.placeholder}
                              onChange={(e) => setDraft(e.target.value)}
                            />
                          )}
                          <button type="submit" className="save">
                            ✓
                          </button>
                          <button type="button" className="cancel" onClick={() => setEditing(null)} aria-label="रद्द करें · Cancel">
                            ✕
                          </button>
                        </form>
                      </div>
                    );
                  }
                  return (
                    <div key={f.key} className={`${value ? "" : "missing"} ${f.optional ? "optional" : ""}`}>
                      <button className="cell-btn" onClick={() => startEdit(f)}>
                        <dt>
                          {f.hi} <small>{f.en}</small>
                        </dt>
                        <dd>
                          {value ?? (f.optional ? "अगर पता हो · if known" : "भरें · Add")}
                          <span className="pen" aria-hidden>
                            ✎
                          </span>
                        </dd>
                      </button>
                    </div>
                  );
                })}
              </dl>
              {story && (
                <details className="story">
                  <summary>आपने जो बोला · What you said</summary>
                  <p>“{story}”</p>
                </details>
              )}
              {source && (
                <p className="fine">
                  {source === "claude" ? "AI ने समझा · Understood by AI" : source === "rules" ? "ऑफ़लाइन तरीके से समझा · Understood offline" : "नमूना केस · Sample case"}
                </p>
              )}
            </div>
            <aside className="panel confirm-panel">
              <button className="btn-green xl block" onClick={() => go("call")}>
                हाँ, सही है · आगे बढ़ें
                <small>Yes, correct: continue</small>
              </button>
              <button className="link-btn center" onClick={() => speak(readBack(caseData))}>
                🔊 फिर सुनें · Hear again
              </button>
              <div className="divider">
                <span>गलत है? · Something wrong?</span>
              </div>
              {mic(onCorrection, "सुधार बोलें, जैसे “नहीं, 862 था” · Say the correction")}
            </aside>
          </section>
        )}

        {screen === "call" && (
          <section className="two-col">
            <div className="panel">
              <p className="kicker">चरण 4 · Step 4 (ज़रूरी नहीं · optional)</p>
              <h2>पहले बैंक को कॉल करें</h2>
              <p className="sub">
                बैंक से पूछें कि रोक किस पुलिस पत्र पर लगी है और उसमें कितनी रकम लिखी है। केरल हाईकोर्ट (2023) ने बैंकों से कहा था कि रोक उसी रकम तक रखें। ये जवाब आपके पत्रों में जुड़ जाएँगे।
                <br />
                <span className="en">Ask which police requisition the hold is based on and what amount it names. In 2023 the Kerala High Court told banks to limit the freeze to that amount. Your answers go into your letters.</span>
              </p>
              <h3 className="script-title">कॉल पर यह पूछें · Ask this on the call</h3>
              <ol className="script">
                {callScript(caseData).map(([hi, en], i) => (
                  <li key={i}>
                    <span className="hi-line">{hi}</span>
                    <small>{en}</small>
                  </li>
                ))}
              </ol>
              <button className="link-btn" onClick={() => speak(callScript(caseData).map(([hi]) => hi).join(" "))}>
                🔊 स्क्रिप्ट सुनें · Hear the script
              </button>
              <p className="tip">
                कस्टमर केयर नंबर डेबिट कार्ड के पीछे, पासबुक या बैंक ऐप में होता है। ब्रांच जाकर भी पूछ सकते हैं। · The customer care number is on the back of your debit card, in your passbook or bank app. You can also ask at the branch.
              </p>
              <p className="warn-box">
                <b>सावधान:</b> खाता खुलवाने के नाम पर कोई भी “पुलिस”, “अफ़सर” या एजेंट पैसे माँगे, तो वह धोखा है। · Anyone asking you for money to unfreeze your account is a scam.
              </p>
            </div>
            <aside className="panel">
              <h3 className="panel-title">
                बैंक ने क्या बताया? <small>What did the bank tell you? Speak it or type it.</small>
              </h3>
              {mic(onBankCall, "बोलें: “शिकायत नंबर …, … साइबर सेल, … रुपये पर रोक”")}
              <div className="call-fields">
                {CALL_FIELDS.map((f) => (
                  <label key={f.key} className="call-field">
                    <span>
                      {f.hi} <small>{f.en}</small>
                    </span>
                    <input
                      id={`call-${f.key}`}
                      value={f.key === "hold_amount" ? holdDraft : ((caseData[f.key] as string | null) ?? "")}
                      inputMode={f.key === "hold_amount" ? "numeric" : undefined}
                      placeholder={f.placeholder}
                      onChange={(e) => {
                        const v = e.target.value;
                        if (f.key === "hold_amount") {
                          setHoldDraft(v);
                          const n = v.trim() ? findAmount(v) ?? (Number(v.replace(/[^\d]/g, "")) || null) : null;
                          const next = { ...caseRef.current, hold_amount: n };
                          caseRef.current = next;
                          setCaseData(next);
                        } else {
                          const next = { ...caseRef.current, [f.key]: v || null } as CaseData;
                          caseRef.current = next;
                          setCaseData(next);
                        }
                      }}
                    />
                  </label>
                ))}
              </div>
              <button
                className="btn-green xl block"
                onClick={() => {
                  if ((caseData.complaint_number || caseData.cyber_cell || caseData.hold_amount) && !progress.requisition.done) markStep("requisition", true);
                  go("docs");
                }}
              >
                पत्र बनाएँ
                <small>Make my letters</small>
              </button>
              <button className="link-btn center" onClick={() => go("docs")}>
                अभी कॉल नहीं किया, आगे बढ़ें · Skip for now
              </button>
            </aside>
          </section>
        )}

        {screen === "track" && (
          <section className="two-col">
            <div className="panel">
              <p className="kicker">चरण 6 · Step 6</p>
              <h2>जब तक खाता न खुले, हम साथ हैं</h2>
              <p className="sub">
                हर सीढ़ी पर: किसे भेजना है, क्या सबूत रखना है, और जवाब न आए तो अगला पत्र। आपका केस इसी फ़ोन पर सेव रहता है।
                <br />
                <span className="en">Each rung says who decides, what to send, what proof to keep, and what to do if nobody replies. Your case stays on this phone.</span>
              </p>
              <ol className="track">
                {LADDER.map((t, i) => {
                  const st = progress[t.key];
                  const done = !!st.done;
                  const overdue = !done && !!st.checkIn && st.checkIn <= todayIso();
                  return (
                    <li key={t.key} className={`${done ? "done" : ""} ${overdue ? "overdue" : ""}`}>
                      <span className="track-dot">{done ? "✓" : i + 1}</span>
                      <div className="track-body">
                        <b>{t.hi}</b>
                        <small>
                          {t.en} · {t.who}
                          {t.optional ? " · ज़रूरी नहीं / optional" : ""}
                        </small>
                        <p>{t.detail}</p>

                        {t.key === "requisition" && !done && (
                          <div className="row">
                            <button className="btn-outline small-btn" onClick={() => go("call")}>
                              कॉल स्क्रिप्ट · Call script
                            </button>
                            <button className="btn-green small-btn" onClick={() => markStep("requisition", true)}>
                              पता चल गया · Found out
                            </button>
                            <button className="link-btn" onClick={() => { markSent("requisition", st.sent ?? todayIso()); makeFollowUp("bankLetter"); }}>
                              बैंक ने नहीं बताया? · Bank won&apos;t say?
                            </button>
                          </div>
                        )}

                        {t.letter && !done && (
                          <div className="rung-form">
                            <label>
                              भेजने की तारीख़ · Sent on
                              <input id={`sent-${t.key}`} type="date" value={st.sent ?? ""} onChange={(e) => markSent(t.key, e.target.value)} />
                            </label>
                            <label className="check-label">
                              <input id={`proof-${t.key}`} type="checkbox" checked={st.proof} onChange={(e) => updateStep(t.key, { proof: e.target.checked })} />
                              {t.key === "bankLetter" ? "मुहर लगी रिसीविंग कॉपी रखी · Kept a stamped copy" : "ईमेल / डाक रसीद रखी · Kept the email or postal receipt"}
                            </label>
                            <label>
                              जवाब कब तक देखें · Check for a reply on
                              <input id={`check-${t.key}`} type="date" value={st.checkIn ?? ""} onChange={(e) => updateStep(t.key, { checkIn: e.target.value || null })} />
                            </label>
                            {st.followUps.length > 0 && <p className="fine">फ़ॉलो-अप बने · Follow-ups made: {st.followUps.map((d) => fmtDate(d, "en")).join(", ")}</p>}
                            {overdue && <p className="overdue-note">जवाब का समय निकल गया · Your check-in date has passed</p>}
                            <div className="row">
                              <button className="btn-outline small-btn" onClick={() => { setTab(t.key === "bankLetter" ? "bank" : "cell"); go("docs"); }}>
                                पत्र देखें · View letter
                              </button>
                              <button className={overdue ? "btn-primary small-btn" : "btn-outline small-btn"} onClick={() => makeFollowUp(t.key)} disabled={!st.sent}>
                                जवाब नहीं आया? फ़ॉलो-अप · No reply? Follow up
                              </button>
                              <button className="btn-green small-btn" onClick={() => markStep(t.key, true)}>
                                जवाब मिला · Got a reply
                              </button>
                            </div>
                          </div>
                        )}

                        {t.key === "grievance" && !done && (
                          <div className="row">
                            <input id="grievance-id" className="track-input" placeholder="शिकायत ID · Grievance ID" value={st.note ?? ""} onChange={(e) => updateStep("grievance", { note: e.target.value || null })} />
                            <button className="btn-green small-btn" onClick={() => markStep("grievance", true)} disabled={!st.note}>
                              सेव · Save
                            </button>
                          </div>
                        )}

                        {(t.key === "noc" || t.key === "released") && !done && (
                          <button className="btn-green small-btn" onClick={() => markStep(t.key, true)}>
                            हो गया · Mark done
                          </button>
                        )}

                        {done && (
                          <button className="link-btn" onClick={() => markStep(t.key, false)}>
                            ✓ {fmtDate(st.done, "en")}
                            {st.note ? ` · ${st.note}` : ""} · पूर्ववत करें / undo
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
              <div className="handover">
                <b>{progress.released.done ? "आपका खाता चालू हो गया 🎉" : "रास्ता बंद लग रहा है?"}</b>
                <span>
                  {progress.released.done
                    ? "Your account is released. Keep the case file and the bank's written confirmation."
                    : "Take your case file to a lawyer or your District Legal Services Authority (ask whether you qualify for free legal aid). In Kerala (2023) and Bombay (2025), people in your situation got relief from the High Court."}
                </span>
                <button className="btn-primary" onClick={() => { setTab("file"); go("docs"); }}>
                  केस फ़ाइल देखें · Open case file
                </button>
              </div>
            </div>
            <aside className="panel">
              <h3 className="panel-title">
                किसी ने पैसे माँगे? <small>Did anyone ask you for money to unfreeze it?</small>
              </h3>
              <p className="warn-box">
                <b>पैसे न दें।</b> खाता खुलवाने के लिए पैसे माँगना अपराध है। Gujarat और Kerala में ऐसे मामलों में पुलिसकर्मियों पर केस दर्ज हुए हैं। · Don&apos;t pay. In Gujarat and Kerala, police officers have been booked in such cases.
              </p>
              <p className="sub">
                कौन, कब, कितना, कैसे: लिख लें। कॉल रिकॉर्डिंग या मैसेज संभालकर रखें। अपने राज्य के भ्रष्टाचार निरोधक ब्यूरो (ACB) या वरिष्ठ पुलिस अधिकारी को शिकायत कर सकते हैं।
                <br />
                <span className="en">Note who, when, how much and how. Keep call recordings or messages. You can complain to your state&apos;s Anti-Corruption Bureau or a senior police officer.</span>
              </p>
              {!bribeOpen ? (
                <button className="btn-outline block" onClick={() => setBribeOpen(true)}>
                  घटना दर्ज करें · Record what happened
                </button>
              ) : (
                <div className="call-fields">
                  <label className="call-field">
                    <span>कौन (नाम / पद / थाना) <small>Who</small></span>
                    <input id="bribe-who" value={bribe.who} onChange={(e) => setBribe({ ...bribe, who: e.target.value })} />
                  </label>
                  <label className="call-field">
                    <span>कितने पैसे माँगे <small>Amount asked</small></span>
                    <input id="bribe-amount" value={bribe.amount} onChange={(e) => setBribe({ ...bribe, amount: e.target.value })} />
                  </label>
                  <label className="call-field">
                    <span>कैसे (फ़ोन / मिलकर / मैसेज) <small>How</small></span>
                    <input id="bribe-how" value={bribe.how} onChange={(e) => setBribe({ ...bribe, how: e.target.value })} />
                  </label>
                  <label className="call-field">
                    <span>तारीख़ <small>Date</small></span>
                    <input id="bribe-date" type="date" value={bribe.date} onChange={(e) => setBribe({ ...bribe, date: e.target.value })} />
                  </label>
                  <button className="btn-primary" onClick={saveBribe}>
                    केस फ़ाइल में जोड़ें · Add to case file
                  </button>
                </div>
              )}
              {log.filter((l) => l.kind === "bribe").length > 0 && (
                <ul className="help-list">
                  {log.filter((l) => l.kind === "bribe").map((l, i) => (
                    <li key={i}>
                      <b>{fmtDate(l.date, "en")}</b>
                      <span>{l.text}</span>
                    </li>
                  ))}
                </ul>
              )}
              <button className="btn-outline block" onClick={() => go("docs")}>
                ← पत्र देखें · Back to letters
              </button>
            </aside>
          </section>
        )}

        {screen === "docs" && (
          <section className="docs-layout">
            <aside className="docs-side no-print">
              <p className="kicker">चरण 5 · Step 5</p>
              <h2>आपके पत्र तैयार हैं</h2>
              <p className="sub en">Fill in the blanks (account number, mobile) by hand, then print or share.</p>
              {matched.length > 0 && (
                <p className="badge">
                  ✓ {matched.length} सुरक्षा रसीद अपने आप जुड़ गई
                  <small>{matched.length} protection receipt attached as Annexure A</small>
                </p>
              )}
              <div className="doc-tabs" role="tablist">
                {(
                  [
                    ["bank", "बैंक को पत्र", "Request to your bank"],
                    ["cell", "साइबर सेल को पत्र", "Letter to the cyber cell"],
                    ["check", "चेकलिस्ट", "Evidence & next steps"],
                    ...(progress[followStep].followUps.length ? ([["follow", "फ़ॉलो-अप पत्र", "Follow-up letter"]] as const) : []),
                    ["file", "केस फ़ाइल", "Case file for a lawyer"],
                  ] as const
                ).map(([k, hi, en]) => (
                  <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>
                    <b>{hi}</b>
                    <small>{en}</small>
                  </button>
                ))}
              </div>
              <div className="seg" role="group" aria-label="भाषा · Language">
                <button className={lang === "hi" ? "on" : ""} onClick={() => setLang("hi")}>
                  हिंदी
                </button>
                <button className={lang === "en" ? "on" : ""} onClick={() => setLang("en")}>
                  English
                </button>
              </div>
              <div className="doc-actions">
                <button className="btn-primary block" onClick={() => window.print()}>
                  PDF / प्रिंट करें
                </button>
                <button className="btn-outline block" onClick={shareDoc}>
                  शेयर करें · Share
                </button>
                <button className="btn-green block" onClick={() => go("track")}>
                  आगे क्या करें? · What next
                </button>
                <button className="link-btn" onClick={() => go("readback")}>
                  ← जानकारी बदलें · Edit details
                </button>
              </div>
            </aside>
            <article className="letter">
              <p className="letter-title">{doc.title}</p>
              <div className="body">{doc.body}</div>
              <p className="disclaimer">
                {lang === "hi"
                  ? "Bekasoor से तैयार किया गया मसौदा। यह कानूनी सलाह नहीं है। भेजने से पहले हर तथ्य जाँच लें।"
                  : "Draft prepared with Bekasoor. Not legal advice. Check every fact before sending."}
              </p>
            </article>
          </section>
        )}
      </main>

      <footer className="site-footer no-print">
        <div className="container footer-inner">
          <p>
            <b>बेकसूर एक स्वतंत्र, मुफ़्त टूल है। यह कोई सरकारी सेवा नहीं है और कानूनी सलाह नहीं देता।</b> भेजने से पहले हर बात जाँच लें। मुफ़्त कानूनी मदद के लिए अपने ज़िला विधिक सेवा प्राधिकरण (DLSA) से संपर्क करें।
          </p>
          <p className="en">
            Bekasoor is an independent, free tool. It is not a government service and does not give legal advice. Check every fact before sending. For free legal help, contact your District Legal Services Authority.
          </p>
        </div>
      </footer>
    </>
  );
}

const STEPS = [
  ["बताइए", "Speak"],
  ["सवाल", "Questions"],
  ["जाँचें", "Check"],
  ["बैंक कॉल", "Call bank"],
  ["पत्र", "Letters"],
  ["आगे", "Track"],
] as const;

function Stepper({ current }: { current: number }) {
  return (
    <ol className="stepper no-print" aria-label="प्रगति · Progress">
      {STEPS.map(([hi, en], i) => (
        <li key={en} className={i < current ? "done" : i === current ? "now" : ""} aria-current={i === current ? "step" : undefined}>
          <span className="dot">{i < current ? "✓" : i + 1}</span>
          <span className="lbl">
            {hi}
            <small>{en}</small>
          </span>
        </li>
      ))}
    </ol>
  );
}

function Logo() {
  return (
    <svg className="logo" viewBox="0 0 40 44" aria-hidden>
      <path d="M20 2 37 8v13c0 10.5-7.2 18.6-17 21C10.2 39.6 3 31.5 3 21V8L20 2Z" fill="#0f2a52" />
      <path d="M20 2 37 8v4H3V8L20 2Z" fill="#e8731a" />
      <path d="m12.5 23.5 5 5 10-11" fill="none" stroke="#fff" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function MicIcon() {
  return (
    <svg viewBox="0 0 24 24" className="icon" aria-hidden>
      <rect x="8.5" y="2.5" width="7" height="12" rx="3.5" fill="currentColor" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3.5M8.5 21.5h7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function StopIcon() {
  return (
    <svg viewBox="0 0 24 24" className="icon" aria-hidden>
      <rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" />
    </svg>
  );
}

function ReceiptIcon() {
  return (
    <svg viewBox="0 0 24 24" className="icon" aria-hidden>
      <path d="M6 2.5h12v19l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4-2 1.4v-19Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M9 8h6M9 11.5h6M9 15h4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}
