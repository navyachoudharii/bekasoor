import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { rulesExtract, rulesReceipt } from "@/lib/rules";
import { FOLLOWUPS, type CaseData, type FieldKey } from "@/lib/types";

export const runtime = "nodejs";

const nStr = z.string().nullable();
const CaseSchema = z.object({
  shopkeeper_name: nStr,
  shop_name: nStr,
  business_type: nStr,
  bank_name: nStr,
  branch: nStr,
  city: nStr,
  state: nStr,
  disputed_amount: z.number().nullable(),
  payment_date: nStr,
  item_sold: nStr,
  balance_stuck: z.number().nullable(),
  complaint_number: nStr,
  cyber_cell: nStr,
  officer_contact: nStr,
  hold_amount: z.number().nullable(),
  has_bill: z.boolean().nullable(),
  has_register: z.boolean().nullable(),
  has_cctv: z.boolean().nullable(),
  gst_or_udyam: nStr,
});

const ReceiptSchema = z.object({
  item: nStr,
  amount: z.number().nullable(),
  memo: nStr,
});

const CASE_SYSTEM = `You extract facts for Bekasoor, an app that helps Indian shopkeepers whose bank account was frozen because a customer paid them with money later linked to cyber fraud.
The shopkeeper speaks Hindi, Hinglish or English; the text is a speech-recognition transcript and may contain recognition errors.

Return every field. Rules:
- Only record facts the speaker actually said. Use null for anything not said. Never guess names, numbers, banks or places.
- disputed_amount: the rupee amount of the payment that caused the freeze, as a number. balance_stuck: total money blocked in the account, if said.
- payment_date: resolve relative words (aaj/आज = today, kal/कल = yesterday, parso/परसों = two days ago) against today's date given below; format YYYY-MM-DD.
- bank_name: full English name (e.g. "SBI" -> "State Bank of India"). city and state in English. If only a well-known city is given, fill its state.
- item_sold: short English phrase, e.g. "a saree".
- shopkeeper_name and shop_name: as spoken, transliterated to English letters.
- has_bill / has_register / has_cctv: true or false only if the speaker said so.
- If CURRENT FACTS are given, the new text adds to or corrects them: return the full updated set, keeping current facts the new text does not change. If the speaker corrects a value ("nahi, 862 tha" = "no, it was 862"), use the corrected value.
- If a QUESTION is given, the text is the answer to that question.
- complaint_number: the NCRP complaint / acknowledgement number (usually a long number). cyber_cell: the cyber cell or police station that asked for the freeze, with its city or state if said. officer_contact: the investigating officer's name and/or phone number. hold_amount: the rupee amount the bank says is on hold.`;

const RECEIPT_SYSTEM = `You turn a shopkeeper's one-line spoken sale note (Hindi, Hinglish or English) into a sale record.
item: short English phrase for what was sold. amount: rupees as a number. memo: bill / cash memo number if said, else null. Use null for anything not said.`;

// Short timeout, no retries: a slow call falls back to the rules extractor.
const client = process.env.ANTHROPIC_API_KEY ? new Anthropic({ timeout: 20_000, maxRetries: 0 }) : null;

type Body =
  | { mode: "case"; text: string; current: CaseData; askedField?: FieldKey | null; today: string }
  | { mode: "receipt"; text: string };

export async function POST(req: Request) {
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return Response.json({ error: "bad json" }, { status: 400 });
  }
  if (body.mode === "case" && JSON.stringify(body.current ?? {}).length > 4000) {
    return Response.json({ error: "current too large" }, { status: 400 });
  }
  if (!body.text || typeof body.text !== "string" || body.text.length > 4000) {
    return Response.json({ error: "text required (max 4000 chars)" }, { status: 400 });
  }

  if (body.mode === "receipt") {
    if (client) {
      try {
        const res = await client.messages.parse({
          model: "claude-opus-5-5",
          max_tokens: 4096,
          system: RECEIPT_SYSTEM,
          messages: [{ role: "user", content: body.text }],
          output_config: { format: zodOutputFormat(ReceiptSchema), effort: "low" },
        });
        if (res.stop_reason !== "refusal" && res.parsed_output) {
          return Response.json({ data: res.parsed_output, source: "claude" });
        }
      } catch (e) {
        console.error("receipt extraction failed, using rules:", e);
      }
    }
    return Response.json({ data: rulesReceipt(body.text), source: "rules" });
  }

  const today = new Date(body.today || Date.now());
  const question = body.askedField === "complaint_number"
    ? "What did the bank tell you on the phone: the complaint number, which cyber cell or police station, the officer's contact, and how much is on hold?"
    : body.askedField ? FOLLOWUPS.find((q) => q.key === body.askedField)?.en : null;
  if (client) {
    try {
      const prompt = [
        `Today's date: ${today.toISOString().slice(0, 10)}`,
        `CURRENT FACTS: ${JSON.stringify(body.current)}`,
        question ? `QUESTION: ${question}` : null,
        `NEW TEXT FROM THE SHOPKEEPER:\n${body.text}`,
      ]
        .filter(Boolean)
        .join("\n\n");
      const res = await client.messages.parse({
        model: "claude-opus-5-5",
        max_tokens: 8192,
        system: CASE_SYSTEM,
        messages: [{ role: "user", content: prompt }],
        output_config: { format: zodOutputFormat(CaseSchema), effort: "low" },
      });
      if (res.stop_reason !== "refusal" && res.parsed_output) {
        return Response.json({ data: res.parsed_output, source: "claude" });
      }
    } catch (e) {
      console.error("case extraction failed, using rules:", e);
    }
  }
  return Response.json({ data: rulesExtract(body.text, today, body.askedField ?? null), source: "rules" });
}
