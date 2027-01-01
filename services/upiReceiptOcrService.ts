import { ImageManipulator, SaveFormat } from "expo-image-manipulator";

import { isLocalTestMode } from "@/lib/env";
import { classifyError, logError, logWarning } from "@/lib/errors";
import { fetchWithTimeout, isAbortError } from "@/lib/fetchWithTimeout";
import { functionOrigins, getFunctionsBackupOrigin, shouldTryNextOrigin } from "@/shared/utils/functionOrigins";
import type { SharedFile } from "@/modules/share-receiver";
import { getPublicAppOrigin } from "@/shared/utils/paymentRequestUrl";
import type { ImportedTransaction } from "@/shared/utils/upiImport/types";
import {
  isAcceptableBase64Image,
  ocrResultToImportedTransaction,
  UPI_RECEIPT_OCR_MAX_BYTES,
  upiReceiptOcrFunctionUrl,
  validateUpiReceiptOcrRaw,
  type UpiReceiptOcrRaw,
} from "@/shared/utils/upiReceiptOcr";

/**
 * SPENDLY-807: send a shared screenshot to the receipt OCR function and get
 * back an `ImportedTransaction` in the same shape the text parser produces.
 *
 * The Gemini key never reaches the device (SPENDLY-24): the client sends the
 * downscaled image plus a Firebase ID token to `upi-receipt-ocr`. Text shares
 * never come here; they are parsed on-device.
 */

export type UpiReceiptOcrErrorKind =
  | "unsupported"
  /** This build has no OCR endpoint (never retryable). */
  | "unavailable"
  | "too_large"
  | "offline"
  | "timeout"
  | "auth"
  | "rate_limited"
  | "unreadable"
  | "server";

export class UpiReceiptOcrError extends Error {
  readonly kind: UpiReceiptOcrErrorKind;
  /** The user can try again later without changing anything. */
  readonly retryable: boolean;

  constructor(kind: UpiReceiptOcrErrorKind, message: string) {
    super(message);
    this.name = "UpiReceiptOcrError";
    this.kind = kind;
    this.retryable = kind === "offline" || kind === "timeout" || kind === "rate_limited" || kind === "server";
  }
}

/** Longest edge after downscaling; a phone screenshot is readable well below this. */
export const OCR_MAX_EDGE = 1600;
const OCR_TIMEOUT_MS = 45_000;
const JPEG_QUALITY_STEPS = [0.8, 0.65, 0.5];

export function isOcrCandidate(file: Pick<SharedFile, "mimeType">): boolean {
  return file.mimeType.toLowerCase().startsWith("image/");
}

interface PreparedImage {
  base64: string;
  mimeType: "image/jpeg";
}

/**
 * Re-encodes the screenshot as a JPEG no larger than OCR_MAX_EDGE on its
 * longest side, lowering quality until it fits the function's payload cap.
 */
export async function prepareImageForOcr(uri: string): Promise<PreparedImage> {
  const probe = await ImageManipulator.manipulate(uri).renderAsync();
  const longest = Math.max(probe.width, probe.height);
  const scale = longest > OCR_MAX_EDGE ? OCR_MAX_EDGE / longest : 1;
  const width = Math.max(1, Math.round(probe.width * scale));

  for (const quality of JPEG_QUALITY_STEPS) {
    const context = ImageManipulator.manipulate(uri);
    if (scale < 1) context.resize({ width });
    const rendered = await context.renderAsync();
    const saved = await rendered.saveAsync({ compress: quality, format: SaveFormat.JPEG, base64: true });
    const base64 = (saved.base64 ?? "").replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
    if (isAcceptableBase64Image(base64)) return { base64, mimeType: "image/jpeg" };
  }
  throw new UpiReceiptOcrError("too_large", `That screenshot is too large even after compression (limit ${Math.round(UPI_RECEIPT_OCR_MAX_BYTES / (1024 * 1024))} MB).`);
}

function kindForStatus(status: number): UpiReceiptOcrErrorKind {
  if (status === 401 || status === 403) return "auth";
  if (status === 413) return "too_large";
  if (status === 422) return "unreadable";
  if (status === 429) return "rate_limited";
  if (status === 400) return "unsupported";
  return "server";
}

/**
 * OCR one shared image. Throws `UpiReceiptOcrError`; the caller shows
 * `message` and offers Retry when `retryable`.
 */
export async function extractTransactionFromImage(file: SharedFile): Promise<ImportedTransaction> {
  if (!isOcrCandidate(file)) {
    throw new UpiReceiptOcrError("unsupported", "Share a screenshot (JPEG, PNG or WebP) of the receipt.");
  }

  // SPENDLY-810: the share host first, then the Cloudflare backup, which
  // serves the same function. The test build reaches the emulator only, so
  // it never tries the backup.
  const origins = functionOrigins(getPublicAppOrigin(), isLocalTestMode() ? "" : getFunctionsBackupOrigin());
  const urls = origins.map(upiReceiptOcrFunctionUrl).filter(Boolean);
  if (urls.length === 0) {
    throw new UpiReceiptOcrError("unavailable", "Receipt scanning is not configured in this build.");
  }

  const [{ getFirebaseAuth }] = await Promise.all([import("@/lib/firebase")]);
  const idToken = await getFirebaseAuth()?.currentUser?.getIdToken();
  if (!idToken) throw new UpiReceiptOcrError("auth", "Sign in first.");

  let prepared: PreparedImage;
  try {
    prepared = await prepareImageForOcr(file.uri);
  } catch (error) {
    if (error instanceof UpiReceiptOcrError) throw error;
    logError("upiImport.ocr.prepare", error);
    throw new UpiReceiptOcrError("unsupported", "Couldn't open that image. Share the screenshot again.");
  }

  const body = JSON.stringify({ image: prepared.base64, mimeType: prepared.mimeType });
  const response = await postToFirstWorkingOrigin(urls, idToken, body);

  const payload = (await response.json().catch(() => ({}))) as { error?: string; result?: UpiReceiptOcrRaw | Record<string, unknown> };
  if (!response.ok) {
    const kind = kindForStatus(response.status);
    throw new UpiReceiptOcrError(kind, payload.error || "Receipt scanning failed. Try again.");
  }
  if (!payload.result || typeof payload.result !== "object") {
    throw new UpiReceiptOcrError("server", "Receipt scanning returned nothing. Try again.");
  }

  // The function already validated; re-validate so a changed server can never
  // hand the app a shape it did not expect.
  const result = validateUpiReceiptOcrRaw(toRaw(payload.result as Record<string, unknown>));
  return ocrResultToImportedTransaction(result, file.name || "screenshot");
}

/**
 * Posts to each host in turn. A host that is unreachable, times out, lacks
 * the function (404) or fails on its side (5xx) hands over to the next; the
 * last host's failure is the one reported. A 4xx about the request is final.
 */
async function postToFirstWorkingOrigin(urls: string[], idToken: string, body: string): Promise<Response> {
  let lastError: UpiReceiptOcrError | null = null;
  let lastResponse: Response | null = null;
  for (let i = 0; i < urls.length; i += 1) {
    const url = urls[i];
    const isLast = i === urls.length - 1;
    try {
      const response = await fetchWithTimeout(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${idToken}`,
          "Content-Type": "application/json",
        },
        body,
        timeoutMs: OCR_TIMEOUT_MS,
      });
      if (!shouldTryNextOrigin({ kind: "response", status: response.status }) || isLast) return response;
      lastResponse = response;
      logWarning("upiImport.ocr.fallback", new Error(`OCR host answered ${response.status}; trying the backup host`));
    } catch (error) {
      if (isAbortError(error)) {
        lastError = new UpiReceiptOcrError("timeout", "Receipt scanning took too long. Check your connection and try again.");
      } else if (classifyError(error) === "network") {
        lastError = new UpiReceiptOcrError("offline", "You're offline. Connect to the internet to scan this screenshot.");
      } else {
        logError("upiImport.ocr.request", error);
        lastError = new UpiReceiptOcrError("server", "Couldn't reach receipt scanning. Try again.");
      }
      if (isLast) throw lastError;
    }
  }
  if (lastResponse) return lastResponse;
  throw lastError ?? new UpiReceiptOcrError("server", "Couldn't reach receipt scanning. Try again.");
}

/** The function replies in the app's camelCase shape; map it back to the raw keys the validator reads. */
function toRaw(result: Record<string, unknown>): UpiReceiptOcrRaw {
  return {
    amount: result.amount,
    currency: "INR",
    transaction_type: result.direction,
    merchant_name: result.merchantName,
    upi_id: result.upiId,
    transaction_id: result.referenceId,
    transaction_date: result.date,
    transaction_time: result.time,
    payment_app: result.paymentApp,
    transaction_status: result.status,
    paid_from: result.accountHint,
    note: result.note,
    confidence: result.confidence,
  };
}
