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
      speak(readBack(c));
      return;
    }
    setCurrentQ(next);
    setAsked([...alreadyAsked, next.key]);
    setScreen("followup");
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
            className={`mic ${L.listening ? "on" : ""}`}
            disabled={busy}
            onClick={() => (L.listening ? L.stop() : L.start(onText))}
            aria-label={L.listening ? "Stop" : "Speak"}
          >
            {L.listening ? "■" : "🎤"}
          </button>
          <p className="mic-label">{busy ? "समझ रहे हैं… (Understanding…)" : L.listening ? "सुन रहे हैं… बोलकर फिर दबाएँ (Listening — tap to finish)" : hint}</p>
          {L.listening && L.live && <p className="live">“{L.live}”</p>}
        </>
      ) : (
        <p className="note">इस ब्राउज़र में आवाज़ नहीं चलती — Chrome खोलें या नीचे टाइप करें। (Voice isn&apos;t supported here: use Chrome or type below.)</p>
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
        <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="या यहाँ टाइप करें… (or type here)" disabled={busy} />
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
        setFlash("कॉपी हो गया (Copied)");
      }
    } catch {
      /* user cancelled */
    }
  };

  const fieldRows: [string, string][] = [
    ["नाम · Name", caseData.shopkeeper_name ?? "—"],
    ["दुकान · Shop", caseData.shop_name ?? "—"],
    ["बैंक · Bank", [caseData.bank_name, caseData.branch].filter(Boolean).join(", ") || "—"],
    ["जगह · Place", [caseData.city, caseData.state].filter(Boolean).join(", ") || "—"],
    ["विवादित रकम · Disputed", caseData.disputed_amount !== null ? `₹${caseData.disputed_amount.toLocaleString("en-IN")}` : "—"],
    ["तारीख · Date", caseData.payment_date ? fmtDate(caseData.payment_date, "en") : "—"],
    ["क्या बेचा · Item sold", caseData.item_sold ?? "—"],
    ["रुकी रकम · Blocked", caseData.balance_stuck !== null ? `₹${caseData.balance_stuck.toLocaleString("en-IN")}` : "—"],
    ["बिल · Bill", caseData.has_bill === null ? "—" : caseData.has_bill ? "हाँ · Yes" : "नहीं · No"],
  ];

  return (
    <main>
      <header className="top no-print">
        <button className="brand" onClick={() => go("home")}>
          बेकसूर <span>Bekasoor</span>
        </button>
        {screen !== "home" && (
          <button className="ghost" onClick={() => go("home")}>
            ← होम
          </button>
        )}
      </header>

      {flash && <p className="flash no-print">{flash}</p>}

      {screen === "home" && (
        <section className="stack">
          <h1>
            खाता फ्रीज़? <br />
            <em>आप बेकसूर हैं।</em>
          </h1>
          <p className="lead">
            किसी ग्राहक की धोखाधड़ी वाली UPI पेमेंट से आपका पूरा खाता फ्रीज़ हो गया? बोलकर बताइए, हम बैंक और साइबर सेल के लिए पत्र तैयार कर देंगे।
            <br />
            <span className="en">Account frozen over one bad UPI payment? Tell us by voice and get the letters for your bank and the cyber cell.</span>
          </p>
          <button className="card primary" onClick={startStory}>
            <span className="icon">🔒</span>
            <span>
              <b>मेरा खाता फ्रीज़ हो गया</b>
              <small>My account is frozen: start here</small>
            </span>
          </button>
          <button className="card" onClick={() => go("rasid")}>
            <span className="icon">🧾</span>
            <span>
              <b>सुरक्षा रसीद: बिक्री बोलें</b>
              <small>Protection receipt: log each UPI sale by voice ({receipts.length} saved)</small>
            </span>
          </button>
          <button className="card subtle" onClick={runSample}>
            <span className="icon">▶</span>
            <span>
              <b>नमूना केस देखें</b>
              <small>Try the sample case (no microphone needed)</small>
            </span>
          </button>
          <p className="fine">
            Bekasoor आपसे खाता नंबर कभी नहीं माँगता। यह कानूनी सलाह नहीं है, भेजने से पहले हर बात जाँच लें। मुफ़्त कानूनी मदद: ज़िला विधिक सेवा प्राधिकरण (DLSA)।
            <br />
            Bekasoor never asks for your account number. Drafting aid, not legal advice. Check every fact before sending. Free legal help: your District Legal Services Authority.
          </p>
        </section>
      )}

      {screen === "rasid" && (
        <section className="stack">
          <h2>सुरक्षा रसीद</h2>
          <p className="lead">
            हर UPI बिक्री के बाद एक लाइन बोलें। अगर कभी खाता फ्रीज़ हुआ, तो यह सबूत अपने आप पत्र के साथ जुड़ जाएगा।
            <br />
            <span className="en">After each UPI sale, say one line. If your account is ever frozen, this proof attaches itself to your letter.</span>
          </p>
          {!pendingReceipt && mic(onReceiptText, "बोलें: “साड़ी, 826 रुपये, मेमो 14”")}
          {pendingReceipt && (
            <div className="confirm">
              <p>
                <b>{pendingReceipt.item ?? "?"}</b> · {pendingReceipt.amount ? `₹${pendingReceipt.amount.toLocaleString("en-IN")}` : "रकम नहीं मिली (no amount)"}
                {pendingReceipt.memo && ` · मेमो ${pendingReceipt.memo}`}
              </p>
              <p className="live">“{pendingReceipt.spoken}”</p>
              <div className="row">
                <button className="btn" onClick={savePending} disabled={!pendingReceipt.amount}>
                  ✅ सेव करें
                </button>
                <button className="btn ghost" onClick={() => setPendingReceipt(null)}>
                  दोबारा बोलें
                </button>
              </div>
            </div>
          )}
          <h3>सेव की गई रसीदें · Saved ({receipts.length})</h3>
          <ul className="receipts">
            {receipts.map((r) => (
              <li key={r.id}>
                <div>
                  <b>₹{r.amount.toLocaleString("en-IN")}</b> · {r.item}
                  {r.memo ? ` · memo ${r.memo}` : ""}
                  <small>{new Date(r.ts).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</small>
                </div>
                <button className="x" aria-label="Delete" onClick={() => saveReceipts(receipts.filter((x) => x.id !== r.id))}>
                  ✕
                </button>
              </li>
            ))}
            {!receipts.length && <li className="empty">अभी कोई रसीद नहीं। (No receipts yet.)</li>}
          </ul>
        </section>
      )}

      {screen === "story" && (
        <section className="stack">
          <p className="step">कदम 1 / 3 · Step 1 of 3</p>
          <h2>क्या हुआ? बोलकर बताइए</h2>
          <p className="lead">
            कौन सा बैंक, कितने रुपये की पेमेंट, आपने क्या बेचा था, दुकान कहाँ है।
            <br />
            <span className="en">Which bank, how much the payment was, what you sold, where your shop is.</span>
          </p>
          {mic(onStory, "माइक दबाकर बोलें (Tap and speak)")}
        </section>
      )}

      {screen === "followup" && currentQ && (
        <section className="stack">
          <p className="step">
            कदम 2 / 3 · सवाल {asked.length} / {Math.min(MAX_FOLLOWUPS, asked.length + missingFollowups(caseData).filter((q) => !asked.includes(q.key)).length)}
          </p>
          <h2>{currentQ.hi}</h2>
          <p className="en">{currentQ.en}</p>
          <button className="ghost small" onClick={() => speak(currentQ.hi)}>
            🔊 फिर सुनें
          </button>
          {mic(onAnswer, "जवाब बोलें (Speak your answer)")}
          <button className="ghost" onClick={skipQuestion} disabled={busy}>
            नहीं पता · छोड़ें (Skip)
          </button>
        </section>
      )}

      {screen === "readback" && (
        <section className="stack">
          <p className="step">कदम 3 / 3 · जाँचें (Check)</p>
          <h2>क्या यह सही है?</h2>
          {story && <p className="live">“{story}”</p>}
          <table className="facts">
            <tbody>
              {fieldRows.map(([k, val]) => (
                <tr key={k}>
                  <th>{k}</th>
                  <td>{val}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {source && (
            <p className="fine">
              {source === "claude" ? "AI ने समझा (understood by AI)" : source === "rules" ? "ऑफ़लाइन तरीके से समझा (understood offline)" : "नमूना केस (sample case)"}
            </p>
          )}
          <button className="ghost small" onClick={() => speak(readBack(caseData))}>
            🔊 फिर सुनें (Hear again)
          </button>
          <button className="btn big" onClick={() => go("docs")}>
            ✅ हाँ, सही है · पत्र बनाएँ
          </button>
          <p className="mic-label">गलत है? सुधार बोलें, जैसे “नहीं, 862 था” (Wrong? Say the correction)</p>
          {mic(onCorrection, "सुधार बोलें (Speak the correction)")}
        </section>
      )}

      {screen === "docs" && (
        <section className="stack wide">
          <div className="no-print">
            <h2>आपके पत्र तैयार हैं</h2>
            <p className="lead en">Your documents are ready. Fill in the blanks (account number, mobile) by hand before you send them.</p>
            {matched.length > 0 && (
              <p className="badge">
                🧾 {matched.length} सुरक्षा रसीद अपने आप जुड़ गई · {matched.length} protection receipt attached automatically
              </p>
            )}
            <div className="tabs">
              <button className={tab === "bank" ? "on" : ""} onClick={() => setTab("bank")}>
                बैंक पत्र
              </button>
              <button className={tab === "cell" ? "on" : ""} onClick={() => setTab("cell")}>
                साइबर सेल पत्र
              </button>
              <button className={tab === "check" ? "on" : ""} onClick={() => setTab("check")}>
                चेकलिस्ट
              </button>
            </div>
            <div className="row">
              <div className="seg">
                <button className={lang === "en" ? "on" : ""} onClick={() => setLang("en")}>
                  English
                </button>
                <button className={lang === "hi" ? "on" : ""} onClick={() => setLang("hi")}>
                  हिंदी
                </button>
              </div>
              <button className="btn" onClick={() => window.print()}>
                🖨 PDF / Print
              </button>
              <button className="btn ghost" onClick={shareDoc}>
                📤 शेयर
              </button>
            </div>
          </div>
          <article className="letter">
            <h3>{doc.title}</h3>
            <div className="body">{doc.body}</div>
            <p className="disclaimer">
              {lang === "hi"
                ? "Bekasoor से तैयार किया गया मसौदा। यह कानूनी सलाह नहीं है। भेजने से पहले हर तथ्य जाँच लें।"
                : "Draft prepared with Bekasoor. Not legal advice. Check every fact before sending."}
            </p>
          </article>
          <button className="ghost no-print" onClick={() => go("readback")}>
            ← जानकारी बदलें (Edit details)
          </button>
        </section>
      )}
    </main>
  );
}
