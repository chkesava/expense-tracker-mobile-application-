/**
 * Local stand-in for the `spendly-files` Edge Function and bucket, for
 * reviewing photo and document features on Expo web against the Firebase
 * emulator (SPENDLY-803). Never used by a release build: the app only calls it
 * in local test mode with EXPO_PUBLIC_SPENDLY_FILES_LOCAL_URL set.
 *
 *   npx tsx scripts/dev-spendly-files.ts        (port 8790)
 *
 * It runs the REAL authorization code (`handleSpendlyFiles` from
 * supabase/functions/spendly-files/handler.ts). The one difference is where
 * the ownership read goes: to the Firestore emulator (project demo-spendly)
 * instead of firestore.googleapis.com, so this checkout's firestore.rules
 * decide ownership exactly as production does. Objects are stored on disk in
 * the gitignored `.emulator-data/spendly-files/`.
 *
 * Routes (the subset of Supabase that spendlyFilesClient uses):
 *   POST /functions/v1/spendly-files                          the function
 *   PUT  /storage/v1/object/upload/sign/spendly-files/<path>  signed upload
 *   GET  /storage/v1/object/sign/spendly-files/<path>?token=  signed download
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { handleSpendlyFiles, type StoragePort } from "../supabase/functions/spendly-files/handler";

const PORT = Number(process.env.SPENDLY_FILES_LOCAL_PORT ?? 8790);
const HOST = "127.0.0.1";
const BASE = `http://${HOST}:${PORT}`;
const PROJECT_ID = "demo-spendly";
const FIRESTORE_EMULATOR = `http://${process.env.FIRESTORE_EMULATOR_HOST ?? "127.0.0.1:8080"}`;
const ROOT = resolve(__dirname, "..", ".emulator-data", "spendly-files");
const BUCKET = "spendly-files";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-upsert, cache-control, x-metadata",
  "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
};

/** Upload tokens (2 h in Supabase) and download tokens (5 min), in memory. */
const uploadTokens = new Map<string, string>();
const downloadTokens = new Map<string, { path: string; expires: number }>();

function fileFor(path: string): string {
  const full = resolve(ROOT, path);
  if (!full.startsWith(ROOT)) throw new Error("path escapes storage root");
  return full;
}

const storage: StoragePort = {
  async createSignedUploadUrl(path) {
    const token = randomBytes(16).toString("hex");
    uploadTokens.set(token, path);
    return { path, token, signedUrl: `${BASE}/storage/v1/object/upload/sign/${BUCKET}/${path}?token=${token}` };
  },
  async createSignedUrl(path, expiresIn) {
    if (!existsSync(fileFor(path))) throw new Error(`object ${path} not found`);
    const token = randomBytes(16).toString("hex");
    downloadTokens.set(token, { path, expires: Date.now() + expiresIn * 1000 });
    return `${BASE}/storage/v1/object/sign/${BUCKET}/${path}?token=${token}`;
  },
  async remove(paths) {
    for (const p of paths) rmSync(fileFor(p), { force: true });
  },
};

/** Point the ownership read at the Firestore emulator, same path and token. */
const emulatorFetch: typeof fetch = (input, init) => {
  const url = String(input).replace(
    /^https:\/\/firestore\.googleapis\.com\/v1\/projects\/[^/]+\//,
    `${FIRESTORE_EMULATOR}/v1/projects/${PROJECT_ID}/`
  );
  return fetch(url, init);
};

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((ok, fail) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => ok(Buffer.concat(chunks)));
    req.on("error", fail);
  });
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  const isBuffer = Buffer.isBuffer(body);
  res.writeHead(status, { ...CORS, ...(isBuffer ? {} : { "content-type": "application/json" }), ...headers });
  res.end(isBuffer ? body : JSON.stringify(body));
}

const server = createServer(async (req, res) => {
  try {
    if (req.method === "OPTIONS") return send(res, 204, "");
    const url = new URL(req.url ?? "/", BASE);
    const objectPrefix = (kind: string) => `/storage/v1/object/${kind}/${BUCKET}/`;

    if (url.pathname === "/functions/v1/spendly-files") {
      const body = await readBody(req);
      const request = new Request(`${BASE}${url.pathname}`, {
        method: req.method,
        headers: req.headers as Record<string, string>,
        body: req.method === "POST" ? body : undefined,
      });
      const response = await handleSpendlyFiles(request, {
        storage,
        firebaseProjectId: PROJECT_ID,
        fetch: emulatorFetch,
      });
      const text = await response.text();
      console.log(`fn ${response.status} ${body.toString().slice(0, 160)}`);
      return send(res, response.status, JSON.parse(text || "{}"));
    }

    if (req.method === "PUT" && url.pathname.startsWith(objectPrefix("upload/sign"))) {
      const path = decodeURIComponent(url.pathname.slice(objectPrefix("upload/sign").length));
      const token = url.searchParams.get("token") ?? "";
      if (uploadTokens.get(token) !== path) return send(res, 400, { error: "invalid signed upload token" });
      const bytes = await readBody(req);
      const file = fileFor(path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, bytes);
      writeFileSync(`${file}.type`, String(req.headers["content-type"] ?? "application/octet-stream"));
      console.log(`stored ${path} (${bytes.length} bytes)`);
      return send(res, 200, { Key: `${BUCKET}/${path}` });
    }

    if (req.method === "GET" && url.pathname.startsWith(objectPrefix("sign"))) {
      const path = decodeURIComponent(url.pathname.slice(objectPrefix("sign").length));
      const grant = downloadTokens.get(url.searchParams.get("token") ?? "");
      if (!grant || grant.path !== path || grant.expires < Date.now()) return send(res, 400, { error: "invalid or expired token" });
      const file = fileFor(path);
      if (!existsSync(file)) return send(res, 404, { error: "not found" });
      const type = existsSync(`${file}.type`) ? readFileSync(`${file}.type`, "utf8") : "application/octet-stream";
      return send(res, 200, readFileSync(file), { "content-type": type });
    }

    send(res, 404, { error: "not found" });
  } catch (error) {
    console.error(error);
    send(res, 500, { error: "local spendly-files failed" });
  }
});

mkdirSync(ROOT, { recursive: true });
server.listen(PORT, HOST, () => {
  console.log(`Local spendly-files on ${BASE} (ownership via Firestore emulator ${FIRESTORE_EMULATOR}, files in ${join(".emulator-data", "spendly-files")})`);
});
