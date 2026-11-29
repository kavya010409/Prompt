import { z } from "zod";
import { scanSchema, scanRow, parseBill, sampleBill } from "../shared/domain";
export async function askAI(prompt: string, image?: string, mime?: string) {
  if (!process.env.GEMINI_API_KEY) throw new Error("AI key not configured");
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${process.env.GEMINI_MODEL || "gemini-2.5-flash"}:generateContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": process.env.GEMINI_API_KEY,
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: prompt },
              ...(image
                ? [{ inline_data: { mime_type: mime, data: image } }]
                : []),
            ],
          },
        ],
        generationConfig: { responseMimeType: "application/json" },
      }),
      signal: AbortSignal.timeout(15000),
    },
  );
  if (!response.ok) throw new Error("AI unavailable");
  const result = await response.json();
  return JSON.parse(
    result.candidates?.[0]?.content?.parts?.[0]?.text || "null",
  );
}
export async function scan(input: z.infer<typeof scanSchema>) {
  if (input.sample)
    return {
      rows: parseBill(sampleBill),
      source: "sample",
      notice: "Sample wholesaler bill. Review every field before adding.",
    };
  if (input.image && input.mime) {
    try {
      const raw = await askAI(
        "Extract invoice or shelf products as a JSON array of {name,quantity,cost,mrp,expiry}. All prices in INR. expiry is YYYY-MM-DD or null if not visible. Do not invent missing values. Omit products without quantity, cost or MRP.",
        input.image,
        input.mime,
      );
      return {
        rows: z.array(scanRow).max(100).parse(raw),
        source: "gemini",
        notice:
          "AI extraction. Check quantities, prices and expiry against the original.",
      };
    } catch {
      /* Return an explicit review fallback, never invented OCR. */
    }
  }
  return {
    rows: parseBill(input.text || ""),
    source: "manual",
    notice:
      "Image extraction unavailable. Paste bill lines as Name | Qty | Cost | MRP | YYYY-MM-DD, or enter products manually. No products were guessed.",
  };
}
