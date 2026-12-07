// KMR SnagWise sync API: stores inspections, photos and settings in Netlify Blobs.
// Every request must carry the team passcode (the SYNC_PASSCODE environment variable)
// in the x-sync-key header.
import { getStore } from "@netlify/blobs";
import { createHash, timingSafeEqual } from "node:crypto";

const JSON_HEADERS = { "content-type": "application/json", "cache-control": "no-store" };
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_JOB = 2 * 1024 * 1024;     // 2 MB of JSON per inspection (photos are stored separately)
const MAX_PHOTO = 5 * 1024 * 1024;   // 5 MB per photo
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });

function passcodeOk(given, wanted) {
  if (!wanted || !given) return false;
  const a = createHash("sha256").update(String(given)).digest();
  const b = createHash("sha256").update(String(wanted)).digest();
  return timingSafeEqual(a, b);
}

async function readJson(req, limit) {
  const text = await req.text();
  if (text.length > limit) throw Object.assign(new Error("too large"), { status: 413 });
  try { return JSON.parse(text); } catch { throw Object.assign(new Error("bad json"), { status: 400 }); }
}

export async function handle(req, store, wantedPasscode) {
  if (!wantedPasscode) return json({ error: "Sync is not set up: add SYNC_PASSCODE in Netlify." }, 503);
  if (!passcodeOk(req.headers.get("x-sync-key"), wantedPasscode)) return json({ error: "Wrong passcode" }, 401);

  const url = new URL(req.url);
  const parts = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
  const [kind, id] = parts;
  const method = req.method;
  if (id !== undefined && !ID.test(id)) return json({ error: "Bad id" }, 400);

  try {
    if (kind === "ping" && method === "GET") return json({ ok: true });

    // Everything a device needs in one call: every inspection (or its deletion marker) and the shared settings.
    // ?since=<server time> returns only what changed after that moment, so routine syncs stay tiny.
    if (kind === "all" && method === "GET") {
      const since = Number(url.searchParams.get("since")) || 0;
      const now = Date.now();
      const { blobs } = await store.list({ prefix: "jobs/" });
      const jobs = (await Promise.all(blobs.map(b => store.get(b.key, { type: "json" }))))
        .filter(r => r && (r.savedAt || 0) > since);
      const s = await store.get("settings", { type: "json" });
      const settings = s && (s.savedAt || 0) > since ? s : null;
      return json({ jobs, settings, now, full: since === 0 });
    }

    if (kind === "jobs" && id) {
      if (method === "PUT") {
        const body = await readJson(req, MAX_JOB);
        const updatedAt = Number(body.updatedAt) || Date.now();
        const savedAt = Date.now();
        const record = body.deleted ? { id, deleted: true, updatedAt, savedAt } : { id, job: body.job, updatedAt, savedAt };
        if (!record.deleted && (!record.job || record.job.id !== id)) return json({ error: "Job id mismatch" }, 400);
        // Last writer wins, but never let an older copy overwrite a newer one.
        const existing = await store.get("jobs/" + id, { type: "json" });
        if (existing && (existing.updatedAt || 0) > updatedAt) return json({ ok: true, stale: true, current: existing });
        await store.setJSON("jobs/" + id, record);
        return json({ ok: true });
      }
    }

    if (kind === "settings" && method === "PUT") {
      const body = await readJson(req, 512 * 1024);
      await store.setJSON("settings", { settings: body.settings || {}, updatedAt: Number(body.updatedAt) || Date.now(), savedAt: Date.now() });
      return json({ ok: true });
    }

    if (kind === "photos" && id) {
      const key = "photos/" + id;
      if (method === "PUT") {
        const type = req.headers.get("content-type") || "";
        if (!/^image\/(jpeg|png|webp)$/.test(type)) return json({ error: "Photos must be JPEG, PNG or WebP" }, 415);
        const buf = await req.arrayBuffer();
        if (buf.byteLength > MAX_PHOTO) return json({ error: "Photo too large" }, 413);
        await store.set(key, buf, { metadata: { type } });
        return json({ ok: true });
      }
      if (method === "GET") {
        const got = await store.getWithMetadata(key, { type: "arrayBuffer" });
        if (!got) return json({ error: "Not found" }, 404);
        return new Response(got.data, { headers: { "content-type": got.metadata?.type || "image/jpeg", "cache-control": "private, max-age=31536000, immutable" } });
      }
      if (method === "DELETE") { await store.delete(key); return json({ ok: true }); }
    }

    return json({ error: "Not found" }, 404);
  } catch (e) {
    return json({ error: e.status ? e.message : "Server error" }, e.status || 500);
  }
}

export default async (req) =>
  handle(req, getStore({ name: "snagwise", consistency: "strong" }), Netlify.env.get("SYNC_PASSCODE"));

export const config = { path: "/api/*" };
