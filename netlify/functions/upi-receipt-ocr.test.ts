import { describe, expect, it, vi } from "vitest";

import { createUpiReceiptOcrHandler, OCR_ERRORS, type UpiReceiptOcrPorts } from "./upi-receipt-ocr";

const IMAGE = "A".repeat(200);

function geminiReply(text: string, status = 200) {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function ports(overrides: Partial<UpiReceiptOcrPorts> = {}) {
  const fetchMock = vi.fn(async () =>
    geminiReply(
      JSON.stringify({
        amount: 450,
        transaction_type: "expense",
        merchant_name: "Swiggy",
        transaction_id: "123456789012",
        transaction_date: "2026-12-30",
        payment_app: "google_pay",
        transaction_status: "success",
        confidence: 0.95,
      })
    )
  );
  const p: UpiReceiptOcrPorts = {
    verifyIdToken: async (token) => {
      if (token === "good") return { uid: "user-a" };
      throw new Error("invalid");
    },
    apiKey: "secret-key",
    fetch: fetchMock as unknown as typeof fetch,
    ...overrides,
  };
  return { p, fetchMock };
}

const post = (body: unknown, authorization = "Bearer good") => ({
  httpMethod: "POST",
  headers: { Authorization: authorization },
  body: typeof body === "string" ? body : JSON.stringify(body),
});

const parse = (result: { body: string }) => JSON.parse(result.body) as { error?: string; result?: Record<string, unknown> };

describe("upi-receipt-ocr", () => {
  it("answers CORS preflight and rejects non-POST", async () => {
    const { p } = ports();
    const handle = createUpiReceiptOcrHandler(p);
    expect((await handle({ httpMethod: "OPTIONS" })).statusCode).toBe(204);
    expect((await handle({ httpMethod: "GET" })).statusCode).toBe(405);
  });

  it("requires a valid Firebase ID token before touching Gemini", async () => {
    const { p, fetchMock } = ports();
    const handle = createUpiReceiptOcrHandler(p);
    expect((await handle(post({ image: IMAGE, mimeType: "image/png" }, ""))).statusCode).toBe(401);
    expect((await handle(post({ image: IMAGE, mimeType: "image/png" }, "Bearer bad"))).statusCode).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("validates the body: JSON, MIME type, base64 and size", async () => {
    const { p, fetchMock } = ports();
    const handle = createUpiReceiptOcrHandler(p);
    expect((await handle(post("not json"))).statusCode).toBe(400);
    expect(parse(await handle(post({ image: IMAGE, mimeType: "application/pdf" }))).error).toBe(OCR_ERRORS.type);
    expect(parse(await handle(post({ mimeType: "image/png" }))).error).toBe(OCR_ERRORS.body);
    expect((await handle(post({ image: "data:image/png;base64," + IMAGE, mimeType: "image/png" }))).statusCode).toBe(413);
    expect((await handle(post({ image: "A".repeat(5 * 1024 * 1024), mimeType: "image/png" }))).statusCode).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails closed when the key is missing", async () => {
    const { p, fetchMock } = ports({ apiKey: "  " });
    const result = await createUpiReceiptOcrHandler(p)(post({ image: IMAGE, mimeType: "image/png" }));
    expect(result.statusCode).toBe(500);
    expect(parse(result).error).toBe(OCR_ERRORS.config);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends the image inline with the extraction prompt and the key in a header, never in the URL", async () => {
    const { p, fetchMock } = ports();
    const result = await createUpiReceiptOcrHandler(p)(post({ image: IMAGE, mimeType: "image/JPEG" }));
    expect(result.statusCode).toBe(200);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://generativelanguage.googleapis.com/v1/models/gemini-3.5-flash-lite:generateContent");
    expect(url).not.toContain("secret-key");
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("secret-key");
    const body = JSON.parse(String(init.body)) as {
      contents: Array<{ parts: Array<{ text?: string; inline_data?: { mime_type: string; data: string } }> }>;
      generationConfig: { responseMimeType: string };
    };
    expect(body.contents[0].parts[0].text).toContain("receipt extraction engine");
    expect(body.contents[0].parts[1].inline_data).toEqual({ mime_type: "image/jpeg", data: IMAGE });
    expect(body.generationConfig.responseMimeType).toBe("application/json");
  });

  it("returns the validated result", async () => {
    const { p } = ports();
    const result = parse(await createUpiReceiptOcrHandler(p)(post({ image: IMAGE, mimeType: "image/png" })));
    expect(result.result).toEqual({
      amount: 450,
      direction: "expense",
      merchantName: "Swiggy",
      upiId: null,
      referenceId: "123456789012",
      date: "2026-12-30",
      time: null,
      paymentApp: "google_pay",
      status: "success",
      accountHint: null,
      note: null,
      confidence: 0.95,
    });
  });

  it("maps Gemini failures: unreachable, rate limited, upstream error, bad JSON, nothing readable", async () => {
    const image = { image: IMAGE, mimeType: "image/png" };
    const run = async (fetchImpl: () => Promise<Response>) =>
      createUpiReceiptOcrHandler(ports({ fetch: fetchImpl as unknown as typeof fetch }).p)(post(image));

    const unreachable = await run(async () => {
      throw new Error("ECONNRESET");
    });
    expect(unreachable.statusCode).toBe(502);
    expect(parse(unreachable).error).toBe(OCR_ERRORS.unreachable);

    const limited = await run(async () => new Response("{}", { status: 429 }));
    expect(limited.statusCode).toBe(429);
    expect(parse(limited).error).toBe(OCR_ERRORS.rateLimited);

    const upstream = await run(async () => new Response("{}", { status: 500 }));
    expect(upstream.statusCode).toBe(502);

    const notJson = await run(async () => geminiReply("I cannot read this image."));
    expect(notJson.statusCode).toBe(502);
    expect(parse(notJson).error).toBe(OCR_ERRORS.upstream);

    const empty = await run(async () => geminiReply(JSON.stringify({ amount: null, merchant_name: null, confidence: 0.1 })));
    expect(empty.statusCode).toBe(422);
    expect(parse(empty).error).toBe(OCR_ERRORS.unreadable);
  });

  it("passes a failed receipt through with its status so the app can refuse to save it", async () => {
    const { p } = ports({
      fetch: (async () => geminiReply(JSON.stringify({ amount: 450, merchant_name: "Swiggy", transaction_status: "failed", confidence: 0.9 }))) as unknown as typeof fetch,
    });
    const result = parse(await createUpiReceiptOcrHandler(p)(post({ image: IMAGE, mimeType: "image/png" })));
    expect(result.result?.status).toBe("failed");
  });

  it("never echoes the image or the key in an error", async () => {
    const { p } = ports({ fetch: (async () => new Response("boom", { status: 500 })) as unknown as typeof fetch });
    const result = await createUpiReceiptOcrHandler(p)(post({ image: IMAGE, mimeType: "image/png" }));
    expect(result.body).not.toContain(IMAGE);
    expect(result.body).not.toContain("secret-key");
  });
});
