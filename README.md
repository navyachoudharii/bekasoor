# Bekasoor · बेकसूर

**Your account was frozen over one bad UPI payment. Say what happened in Hindi, and get the letters you need to unfreeze it.**

When a scam victim reports fraud, the money trail is traced and every account it touched gets frozen, including innocent shopkeepers who just sold something to a fraudster's mule. In one Faridabad case, 36,000+ accounts were reportedly flagged or frozen, some over payments as small as ₹826. The official way out (the I4C Grievance Redressal Module, and asking for a lien on only the disputed amount) exists, but it's in English, goes through forms, and almost nobody knows about it.

Bekasoor is a voice-first web app for those shopkeepers:

1. **Speak**: tell what happened in Hindi or Hinglish.
2. **Follow-ups**: the app asks up to 4 spoken questions for anything missing.
3. **Read-back**: it reads the facts back. Correct anything by voice ("नहीं, 862 था" / "no, it was 862"), or say "हाँ" (yes).
4. **Documents**, in Hindi and English, ready to print or share:
   - a request asking the bank branch for the freeze details and to file a GRM grievance,
   - a letter to the cyber cell asking for a lien on only the disputed amount,
   - a personal evidence checklist with next steps.

**Suraksha Rasid ("protection receipt")**: after any UPI sale, say one line ("साड़ी, 826 रुपये, मेमो 14"). If a freeze ever comes, the matching receipt attaches itself to the letter as Annexure A (only if it has the same amount and was recorded within two days of the payment).

## Try it

Open the app and tap **"नमूना केस देखें" (Try the sample case)**. It runs entirely on canned data, with no microphone, login or API calls.

Voice input uses the browser's built-in speech recognition (`hi-IN`). That is supported in Chrome and Safari (not yet tested on a real phone). Every voice step also has a text box.

## Run locally

```bash
npm install
npm run dev   # http://localhost:3030
```

## Deploy (Vercel)

```bash
npx vercel          # first deploy, follow the prompts
npx vercel --prod
```

Optional: set `ANTHROPIC_API_KEY` in the Vercel project's environment variables. With a key, Claude (`claude-opus-5-5`, low effort) extracts the facts from speech. Without one, or if a call fails, a built-in rule-based Hindi/Hinglish extractor takes over, including in the browser if the server can't be reached.

## How it's built

- Next.js (App Router), TypeScript, no UI framework.
- `app/api/extract/route.ts`: fact extraction using structured outputs (zod schema), with a fallback to `lib/rules.ts`.
- `lib/letters.ts`: fixed letter templates. **The AI only extracts facts and never writes legal text.** The single cited ruling, *Kartik Yogeshwar Chatur v. Union of India*, 2025 SCC OnLine Bom 4778 (Bombay HC, Nagpur Bench, decided 20 Nov 2025), is hard-coded. It is cited as binding for Maharashtra accounts and relied on as persuasive elsewhere.
- `lib/speech.ts`: browser speech recognition and text-to-speech (no key).
- Receipts are stored only in the browser (localStorage). The app never asks for an account number; the letters leave it blank to fill in by hand.

## Safety

- Everything it produces is a truthful statement in the account holder's own name, sent to the bank and police, who still investigate. It asks for the disputed amount to stay on hold, so a real mule gains nothing.
- It never produces anything that looks like a police or bank document.
- It is a drafting aid, not legal advice. Users are pointed to their District Legal Services Authority for free legal help.
