import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

import {
  buildUpiReceiptOcrPrompt,
  isAcceptableBase64Image,
  isEmptyOcrResult,
  isSupportedOcrImageType,
  parseUpiReceiptOcrResponse,
  UPI_RECEIPT_OCR_MODEL,
  type UpiReceiptOcrResult,
} from "../../shared/utils/upiReceiptOcr";

/**
 * SPENDLY-807: "Share to Spendly" screenshot OCR.
 *
 * Copies the nutrition-ai pattern (SPENDLY-24): the Gemini key lives only in
 * this function's environment (`GEMINI_API_KEY`), the caller proves who they
 * are with a Firebase ID token, and the function returns validated JSON. It
 * needs only firebase-admin/auth, so the Cloudflare backup Worker serves it
 * too (cloudflare/functions.ts).
 *
 * Nothing about the receipt is logged: no amounts, names, ids or image bytes.
 */

type NetlifyEvent = {
  httpMethod?: string;
  headers?: Record<string, string | undefined>;
  body?: string | null;
};

type NetlifyResult = {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
};

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(statusCode: number, payload: Record<string, unknown>): NetlifyResult {
  return {
    statusCode,
    headers: { ...CORS, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  };
}

function header(event: NetlifyEvent, name: string): string {
  const headers = event.headers ?? {};
  const match = Object.keys(headers).find((key) => key.toLowerCase() === name.toLowerCase());
  return match ? String(headers[match] ?? "") : "";
}

function initAdmin() {
  if (getApps().length > 0) return;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT ?? "";
  if (!raw) {
    throw new Error("FIREBASE_SERVICE_ACCOUNT is not set on this site.");
  }
  const creds = JSON.parse(raw) as { project_id?: string; projectId?: string };
  initializeApp({
    credential: cert(creds as Parameters<typeof cert>[0]),
    projectId: creds.project_id ?? creds.projectId,
  });
}

interface GeminiGenerateResponse {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }> };
    finishReason?: string;
  }>;
  promptFeedback?: { blockReason?: string };
}

/** What the handler needs from the outside world; tests inject fakes. */
export interface UpiReceiptOcrPorts {
  verifyIdToken: (token: string) => Promise<{ uid: string }>;
  apiKey: string;
  fetch: typeof fetch;
  model?: string;
}

export const OCR_ERRORS = {
  method: "Use POST.",
  auth: "Sign in first.",
  body: "Send the receipt image as base64 with its MIME type.",
  type: "Share a JPEG, PNG or WebP screenshot.",
  size: "That screenshot is too large. Share a smaller image.",
  config: "Receipt scanning is not configured.",
  unreachable: "Could not reach receipt scanning.",
  rateLimited: "Receipt scanning is busy. Try again in a minute.",
  upstream: "Receipt scanning failed. Try again.",
  unreadable: "Couldn't read a transaction from that screenshot.",
} as const;

/** The error's `status` field from Google's JSON body (e.g. INVALID_ARGUMENT); never the message, which may echo input. */
async function geminiStatusHint(response: Response): Promise<string> {
  try {
    const body = (await response.clone().json()) as { error?: { status?: string; code?: number } };
    return body.error?.status ?? "";
  } catch {
    return "";
  }
}

export function createUpiReceiptOcrHandler(ports: UpiReceiptOcrPorts) {
  return async function handle(event: NetlifyEvent): Promise<NetlifyResult> {
    if (event.httpMethod === "OPTIONS") {
      return { statusCode: 204, headers: CORS, body: "" };
    }
    if (event.httpMethod !== "POST") {
      return json(405, { error: OCR_ERRORS.method });
    }

    const authHeader = header(event, "authorization");
    const token = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
    if (!token) return json(401, { error: OCR_ERRORS.auth });
    try {
      await ports.verifyIdToken(token);
    } catch {
      return json(401, { error: OCR_ERRORS.auth });
    }

    let body: { image?: unknown; mimeType?: unknown } = {};
    try {
      body = event.body ? (JSON.parse(event.body) as typeof body) : {};
    } catch {
      return json(400, { error: OCR_ERRORS.body });
    }
    if (!isSupportedOcrImageType(body.mimeType)) return json(400, { error: OCR_ERRORS.type });
    if (typeof body.image !== "string" || body.image.length === 0) return json(400, { error: OCR_ERRORS.body });
    if (!isAcceptableBase64Image(body.image)) {
      return json(413, { error: OCR_ERRORS.size });
    }

    const apiKey = ports.apiKey.trim();
    if (!apiKey) return json(500, { error: OCR_ERRORS.config });

    const model = ports.model ?? UPI_RECEIPT_OCR_MODEL;
    const geminiUrl = `https://generativelanguage.googleapis.com/v1/models/${model}:generateContent`;
    let geminiResponse: Response;
    try {
      geminiResponse = await ports.fetch(geminiUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: buildUpiReceiptOcrPrompt() },
                { inline_data: { mime_type: body.mimeType.toLowerCase(), data: body.image } },
              ],
            },
          ],
          generationConfig: { temperature: 0, responseMimeType: "application/json" },
        }),
      });
    } catch (error) {
      // Status and transport errors only; never the image or the key.
      console.warn("upi-receipt-ocr: Gemini unreachable", error instanceof Error ? error.message : String(error));
      return json(502, { error: OCR_ERRORS.unreachable });
    }

    if (!geminiResponse.ok) {
      console.warn("upi-receipt-ocr: Gemini responded", geminiResponse.status, await geminiStatusHint(geminiResponse));
    }
    if (geminiResponse.status === 429) {
      return json(429, { error: OCR_ERRORS.rateLimited });
    }
    if (!geminiResponse.ok) {
      return json(502, { error: OCR_ERRORS.upstream });
    }

    let result: UpiReceiptOcrResult;
    try {
      const payload = (await geminiResponse.json()) as GeminiGenerateResponse;
      const rawText =
        payload.candidates?.[0]?.content?.parts
          ?.map((part) => part.text || "")
          .join("") ?? "";
      result = parseUpiReceiptOcrResponse(rawText);
    } catch {
      return json(502, { error: OCR_ERRORS.upstream });
    }

    if (isEmptyOcrResult(result)) {
      return json(422, { error: OCR_ERRORS.unreadable });
    }
    return json(200, { result });
  };
}

export async function handler(event: NetlifyEvent): Promise<NetlifyResult> {
  try {
    initAdmin();
  } catch (error) {
    return json(500, {
      error: error instanceof Error ? error.message : "Admin SDK failed to start.",
    });
  }
  const handle = createUpiReceiptOcrHandler({
    verifyIdToken: async (token) => {
      const decoded = await getAuth().verifyIdToken(token);
      return { uid: decoded.uid };
    },
    apiKey: process.env.GEMINI_API_KEY ?? "",
    fetch,
  });
  return handle(event);
}
