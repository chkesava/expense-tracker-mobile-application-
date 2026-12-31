/** One stream the sender attached, already copied into Spendly's cache. */
export interface SharedFile {
  /** `file://` URI inside the app cache; safe to read with expo-file-system. */
  uri: string;
  /** Lower-cased MIME type (`image/png`, `application/pdf`, ...). */
  mimeType: string;
  /** The sender's display name for the file. */
  name: string;
  /** Bytes copied. */
  size: number;
}

/** What the Android Sharesheet handed Spendly (SPENDLY-805). */
export interface SharedContent {
  /** Unique per delivery; the review screen looks the payload up by it. */
  id: string;
  action: "send" | "send_multiple";
  /** The intent's declared type, when the sender set one. */
  mimeType: string | null;
  /** `EXTRA_TEXT`, trimmed. Most UPI apps share their receipt as text. */
  text: string | null;
  /** `EXTRA_HTML_TEXT`, when present. */
  html: string | null;
  /** `EXTRA_SUBJECT`, when present. */
  subject: string | null;
  /** Images and PDFs; unsupported or oversized streams are dropped natively. */
  files: SharedFile[];
  receivedAtMs: number;
}

export type ShareListener = (content: SharedContent) => void;

export interface ShareSubscription {
  remove(): void;
}
