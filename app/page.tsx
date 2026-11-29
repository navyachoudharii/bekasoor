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
} from "@/lib/types";
import { bankRequest, checklist, cyberCellLetter, matchingReceipts, readBack, fmtDate, type Lang } from "@/lib/letters";
import { SAMPLE_STORY, sampleCase, sampleReceipt } from "@/lib/sample";
import { rulesExtract, rulesReceipt } from "@/lib/rules";

type Screen = "home" | "rasid" | "story" | "followup" | "readback" | "docs";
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
  const [tab, setTab] = useState<"bank" | "cell" | "check">("bank");
  const [editing, setEditing] = useState<FieldKey | null>(null);
  const [draft, setDraft] = useState("");
  const [pendingReceipt, setPendingReceipt] = useState<(ReceiptDraft & { spoken: string }) | null>(null);
  const L = useListener();
  const caseRef = useRef(caseData);
  caseRef.current = caseData;

  useEffect(() => setReceipts(loadReceipts()), []);
  const saveReceipts = (list: Receipt[]) => {
    setReceipts(list);
    localStorage.setItem(STORE, JSON.stringify(list));
  };

  const go = (s: Screen) => {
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
    async (text: string, askedField: FieldKey | null, after: "followups" | "readback") => {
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
        setSource(source);
        const merged = mergeCase(caseRef.current, data as Partial<CaseData>);
        setCaseData(merged);
        caseRef.current = merged;
        if (after === "followups") askNext(merged, askedField ? asked : []);
        else {
          setScreen("readback");
          speak(readBack(merged));
        }
      } catch {
        setFlash("कुछ गड़बड़ हुई, फिर से कोशिश करें। (Something went wrong — please try again.)");
      } finally {
        setBusy(false);
      }
    },
    [askNext, asked]
  );

  const startStory = () => {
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
      go("docs");
      return;
    }
    handleCaseText(text, null, "readback");
  };

  const runSample = () => {
    const c = sampleCase();
    setCaseData(c);
    caseRef.current = c;
    setStory(SAMPLE_STORY);
    setAsked([]);
    setSource("sample");
    const r = sampleReceipt();
    const existing = loadReceipts();
    if (!existing.some((x) => x.id === r.id)) saveReceipts([r, ...existing]);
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
      const n = Number(t.replace(/[^\d.]/g, ""));
      value = t && Number.isFinite(n) && n > 0 ? n : null;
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

  const stepIndex = screen === "story" ? 0 : screen === "followup" ? 1 : screen === "readback" ? 2 : screen === "docs" ? 3 : -1;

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
                कैसे काम करता है <small>How it works</small>
              </h2>
              <ol className="how-steps">
                <li>
                  <span className="num">1</span>
                  <b>बोलकर बताइए</b>
                  <span>क्या हुआ, कौन सा बैंक, कितनी रकम।</span>
                  <small>Tell what happened</small>
                </li>
                <li>
                  <span className="num">2</span>
                  <b>कुछ सवालों के जवाब</b>
                  <span>जो छूट गया, वो हम पूछ लेंगे।</span>
                  <small>Answer a few questions</small>
                </li>
                <li>
                  <span className="num">3</span>
                  <b>जाँचें और सुधारें</b>
                  <span>हम पढ़कर सुनाएँगे, आप बोलकर सुधारें।</span>
                  <small>Check and correct</small>
                </li>
                <li>
                  <span className="num">4</span>
                  <b>पत्र पाएँ</b>
                  <span>बैंक और साइबर सेल के लिए, हिंदी और अंग्रेज़ी में।</span>
                  <small>Get your letters</small>
                </li>
              </ol>
            </section>

            <section className="facts-strip">
              <div>
                <b>36,000+</b>
                <span>खाते, एक ही फरीदाबाद केस में फ्लैग या फ्रीज़ हुए (प्रेस रिपोर्ट)</span>
                <small>accounts reportedly flagged or frozen in one Faridabad case</small>
              </div>
              <div>
                <b>₹826</b>
                <span>की एक पेमेंट पर एक दुकानदार का पूरा खाता फ्रीज़</span>
                <small>one payment that froze a shopkeeper&apos;s entire account</small>
              </div>
              <div>
                <b>1 जुलाई 2027</b>
                <span>से RBI के नए नियम लागू होंगे — मदद आज चाहिए</span>
                <small>when RBI&apos;s new rules take effect; the pain is now</small>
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
              <button className="btn-green xl block" onClick={() => go("docs")}>
                हाँ, सही है — पत्र बनाएँ
                <small>Yes, correct: make my letters</small>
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

        {screen === "docs" && (
          <section className="docs-layout">
            <aside className="docs-side no-print">
              <p className="kicker">चरण 4 · Step 4</p>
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
  ["पत्र", "Letters"],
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
