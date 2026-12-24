// Supabase Edge Function: recipe-agent
//
// A small, bearer-token-protected HTTP API that lets an AI assistant help with
// meal planning and recipe refinement. It talks to the existing `recipes` table
// and the `recipe_notes` table (see supabase/recipe_notes.sql).
//
// NOTE: this is the Recipe agent. It lives on its OWN slug (`recipe-agent`)
// because the `agent-api` slug is now used by a separate Expense tracker API.
//
// IMPORTANT — deploy with JWT verification OFF, because we authenticate with our
// own AGENT_API_TOKEN (a bearer token) rather than a Supabase user JWT:
//   supabase functions deploy recipe-agent --no-verify-jwt --project-ref <ref>
//
// Secrets (Dashboard > Edge Functions > Secrets, or `supabase secrets set`):
//   AGENT_API_TOKEN = <a long random string the client sends as the bearer>
// Auto-injected by Supabase (do NOT set these yourself):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
//
// The service_role key stays server-side and is never returned to clients.
//
// Routes (all under /functions/v1/recipe-agent):
//   GET   /recipes?q=&category=&tags=&limit=&offset=   list / search (paginated)
//   GET   /recipes/:id                                 full detail + notes
//   PATCH /recipes/:id                                 update recipe fields
//   POST  /recipes/:id/notes                           append a cooking note
//   POST  /recipes/:id/photo                           copy a cover image into Storage
//   POST  /recipes                                     create a recipe
//
// Cover photos: Instagram's own image links expire, so don't put them in
// `photoUrl`. Send them as `imageUrl` instead and the image itself is copied
// into the `recipe-photos` bucket:
//   POST /recipes            { "title": ..., "imageUrl": "https://...cdninstagram.com/..." }
//   POST /recipes/:id/photo  { "imageUrl": "https://...", "replace": false }

import { createClient } from "jsr:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const AGENT_TOKEN = Deno.env.get("AGENT_API_TOKEN") ?? "";

const db = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

// ---- shaping DB rows into clean API JSON (never leak internal-only fields) ----

function recipeSummary(r: Record<string, any>) {
  const d = (r.description ?? "") as string;
  return {
    id: r.id,
    title: r.title,
    category: r.category ?? "",
    photoUrl: r.photo_url ?? null,
    tags: r.tags ?? [],
    description: d.length > 200 ? d.slice(0, 199) + "…" : d,
    deletedAt: r.deleted_at ?? null,
  };
}

function recipeDetail(r: Record<string, any>, notes: Record<string, any>[]) {
  const publicNotes = notes.map(notePublic);
  return {
    id: r.id,
    title: r.title,
    description: r.description ?? "",
    category: r.category ?? "",
    photoUrl: r.photo_url ?? null,
    photos: r.photo_url ? [r.photo_url] : [],
    ingredients: r.ingredients ?? [],
    steps: r.steps ?? [],
    tags: r.tags ?? [],
    notes: publicNotes,
    refinementHistory: publicNotes, // notes ARE the refinement history
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    deletedAt: r.deleted_at ?? null,
    deleteReason: r.delete_reason ?? null,
  };
}

function notePublic(n: Record<string, any>) {
  return {
    id: n.id,
    recipeId: n.recipe_id,
    text: n.text,
    author: n.author,
    createdAt: n.created_at,
  };
}

// ---- validation helpers ----

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class BadRequest extends Error {}

/** Coerce a value to a string[] (or undefined if not provided). Throws on bad type. */
function optStringArray(v: unknown, field: string): string[] | undefined {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v)) throw new BadRequest(`"${field}" must be an array of strings`);
  // Reject objects instead of String()-ing them: that silently stored
  // "[object Object]" when an agent sent e.g. {name, amount} ingredients.
  const bad = v.findIndex((x) => typeof x !== "string" && typeof x !== "number");
  if (bad !== -1) {
    throw new BadRequest(
      `"${field}" must be an array of plain strings (item ${bad} is ${
        Array.isArray(v[bad]) ? "an array" : typeof v[bad]
      }); e.g. ["2 tbsp soy sauce", "3 cloves garlic, minced"]`
    );
  }
  return v.map((x) => String(x)).map((s) => s.trim()).filter((s) => s.length > 0);
}

function optString(v: unknown, field: string): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw new BadRequest(`"${field}" must be a string`);
  return v;
}

async function readJson(req: Request): Promise<Record<string, any>> {
  try {
    const b = await req.json();
    if (b && typeof b === "object" && !Array.isArray(b)) return b;
    throw new Error();
  } catch {
    throw new BadRequest("Body must be a JSON object");
  }
}

async function fetchNotes(recipeId: string) {
  const { data, error } = await db
    .from("recipe_notes")
    .select("*")
    .eq("recipe_id", recipeId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return data ?? [];
}

// ---- cover photos ----

const PHOTO_BUCKET = "recipe-photos"; // same bucket the app uploads to
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const PHOTO_TIMEOUT_MS = 15_000;
// Only Instagram's image servers, so this can't be used to fetch arbitrary URLs.
const PHOTO_HOSTS = ["cdninstagram.com", "fbcdn.net"];

function parseImageUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new BadRequest('"imageUrl" is not a valid URL');
  }
  const allowed = PHOTO_HOSTS.some(
    (h) => url.hostname === h || url.hostname.endsWith(`.${h}`)
  );
  if (url.protocol !== "https:" || url.port || !allowed) {
    throw new BadRequest(
      `"imageUrl" must be a direct https image link from Instagram (${PHOTO_HOSTS.join(" or ")}), not a link to the post`
    );
  }
  return url;
}

/** Identify the image from its first bytes rather than trusting the headers. */
function imageType(b: Uint8Array): { ext: string; contentType: string } | null {
  const ascii = (from: number, to: number) =>
    String.fromCharCode(...b.subarray(from, to));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return { ext: "jpg", contentType: "image/jpeg" };
  }
  if (b[0] === 0x89 && ascii(1, 4) === "PNG") {
    return { ext: "png", contentType: "image/png" };
  }
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") {
    return { ext: "webp", contentType: "image/webp" };
  }
  return null;
}

/** Download an image, giving up as soon as it goes over the size limit. */
async function downloadImage(url: URL): Promise<Uint8Array> {
  const tooBig = () =>
    new BadRequest(`Image is larger than ${MAX_PHOTO_BYTES / 1024 / 1024} MB`);
  try {
    const res = await fetch(url, {
      redirect: "manual", // a redirect could lead away from the allowed hosts
      signal: AbortSignal.timeout(PHOTO_TIMEOUT_MS),
    });
    if (!res.ok || !res.body) {
      await res.body?.cancel();
      throw new BadRequest(
        `Instagram returned ${res.status} for "imageUrl" — the link may have expired; get a fresh one and retry`
      );
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.byteLength;
      if (size > MAX_PHOTO_BYTES) throw tooBig();
      chunks.push(chunk);
    }
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, at);
      at += chunk.byteLength;
    }
    return bytes;
  } catch (e) {
    if (e instanceof BadRequest) throw e;
    console.error("cover download failed:", e);
    throw new BadRequest('Could not download "imageUrl" (network error or timeout)');
  }
}

/** Copy a remote image into the photo bucket and return its permanent URL. */
async function storePhoto(imageUrl: string): Promise<string> {
  const bytes = await downloadImage(parseImageUrl(imageUrl));
  const type = imageType(bytes);
  if (!type) throw new BadRequest('"imageUrl" is not a JPEG, PNG or WebP image');

  const path = `${Date.now()}-${crypto.randomUUID()}.${type.ext}`;
  const { error } = await db.storage
    .from(PHOTO_BUCKET)
    .upload(path, bytes, { contentType: type.contentType, upsert: false });
  if (error) throw new Error(`Photo upload failed: ${error.message}`);
  return db.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl;
}

// ---- endpoint handlers ----

async function listRecipes(url: URL): Promise<Response> {
  const q = (url.searchParams.get("q") ?? "").trim();
  const category = (url.searchParams.get("category") ?? "").trim();
  const tagsParam = (url.searchParams.get("tags") ?? "").trim();
  const limit = Math.min(
    Math.max(parseInt(url.searchParams.get("limit") ?? "20", 10) || 20, 1),
    100
  );
  const offset = Math.max(parseInt(url.searchParams.get("offset") ?? "0", 10) || 0, 0);
  const includeDeleted = url.searchParams.get("includeDeleted") === "true";
  const onlyDeleted = url.searchParams.get("onlyDeleted") === "true";

  let query = db
    .from("recipes")
    .select("*", { count: "exact" })
    .order("updated_at", { ascending: false });

  // Hide soft-deleted recipes unless the caller explicitly asks for them.
  if (onlyDeleted) query = query.not("deleted_at", "is", null);
  else if (!includeDeleted) query = query.is("deleted_at", null);

  if (q) {
    // Strip characters that would break the PostgREST or() filter grammar.
    const safe = q.replace(/[,()*:]/g, " ").trim();
    if (safe) query = query.or(`title.ilike.*${safe}*,description.ilike.*${safe}*`);
  }
  if (category) query = query.eq("category", category);
  if (tagsParam) {
    const tags = tagsParam.split(",").map((t) => t.trim()).filter(Boolean);
    if (tags.length) query = query.contains("tags", tags);
  }

  const { data, error, count } = await query.range(offset, offset + limit - 1);
  if (error) throw error;

  return json({
    data: (data ?? []).map(recipeSummary),
    pagination: { limit, offset, total: count ?? null },
  });
}

async function getRecipe(id: string): Promise<Response> {
  if (!UUID_RE.test(id)) throw new BadRequest("Invalid recipe id");
  const { data, error } = await db
    .from("recipes")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!data) return json({ error: "Recipe not found" }, 404);
  const notes = await fetchNotes(id);
  return json(recipeDetail(data, notes));
}

async function patchRecipe(id: string, req: Request): Promise<Response> {
  if (!UUID_RE.test(id)) throw new BadRequest("Invalid recipe id");
  const body = await readJson(req);

  if ("notes" in body) {
    throw new BadRequest(
      "Notes are append-only — use POST /recipes/:id/notes instead of PATCH"
    );
  }

  const update: Record<string, any> = {};
  const title = optString(body.title, "title");
  if (title !== undefined) {
    if (!title.trim()) throw new BadRequest('"title" cannot be empty');
    update.title = title.trim();
  }
  const description = optString(body.description, "description");
  if (description !== undefined) update.description = description;
  const category = optString(body.category, "category");
  if (category !== undefined) update.category = category;
  // Accept photoUrl (preferred) or photo_url.
  const photo = optString(body.photoUrl ?? body.photo_url, "photoUrl");
  if (photo !== undefined) update.photo_url = photo;
  const ingredients = optStringArray(body.ingredients, "ingredients");
  if (ingredients !== undefined) update.ingredients = ingredients;
  const steps = optStringArray(body.steps, "steps");
  if (steps !== undefined) update.steps = steps;
  const tags = optStringArray(body.tags, "tags");
  if (tags !== undefined) update.tags = tags;

  if (Object.keys(update).length === 0) {
    throw new BadRequest(
      "No updatable fields provided (title, description, category, photoUrl, ingredients, steps, tags)"
    );
  }
  update.updated_at = new Date().toISOString();

  const { data, error } = await db
    .from("recipes")
    .update(update)
    .eq("id", id)
    .select("*")
    .maybeSingle();
  if (error) throw error;
  if (!data) return json({ error: "Recipe not found" }, 404);

  const notes = await fetchNotes(id);
  return json(recipeDetail(data, notes));
}

async function addNote(id: string, req: Request): Promise<Response> {
  if (!UUID_RE.test(id)) throw new BadRequest("Invalid recipe id");
  const body = await readJson(req);
  const text = optString(body.text, "text");
  if (!text || !text.trim()) throw new BadRequest('"text" is required');
  const author = (optString(body.author, "author") ?? "agent").trim() || "agent";

  // Ensure the recipe exists (FK would also enforce this, but a 404 is clearer).
  const { data: recipe, error: findErr } = await db
    .from("recipes")
    .select("id")
    .eq("id", id)
    .maybeSingle();
  if (findErr) throw findErr;
  if (!recipe) return json({ error: "Recipe not found" }, 404);

  const { data, error } = await db
    .from("recipe_notes")
    .insert({ recipe_id: id, text: text.trim(), author })
    .select("*")
    .single();
  if (error) throw error;
  return json(notePublic(data), 201);
}

async function setPhoto(id: string, req: Request): Promise<Response> {
  if (!UUID_RE.test(id)) throw new BadRequest("Invalid recipe id");
  const body = await readJson(req);
  const imageUrl = optString(body.imageUrl, "imageUrl");
  if (!imageUrl || !imageUrl.trim()) throw new BadRequest('"imageUrl" is required');

  const { data: recipe, error: findErr } = await db
    .from("recipes")
    .select("photo_url")
    .eq("id", id)
    .maybeSingle();
  if (findErr) throw findErr;
  if (!recipe) return json({ error: "Recipe not found" }, 404);
  if (recipe.photo_url && body.replace !== true) {
    return json(
      {
        error: 'Recipe already has a photo — send "replace": true to change it',
        photoUrl: recipe.photo_url,
      },
      409
    );
  }

  // Leave updated_at alone: the app sorts by it, and adding a cover shouldn't
  // move an old recipe to the top of the list.
  const { data, error } = await db
    .from("recipes")
    .update({ photo_url: await storePhoto(imageUrl) })
    .eq("id", id)
    .select("*")
    .maybeSingle();
  if (error) throw error;
  if (!data) return json({ error: "Recipe not found" }, 404);

  // A replaced photo stays in the bucket, so a mistaken replace can be undone.
  return json({
    ...recipeDetail(data, await fetchNotes(id)),
    previousPhotoUrl: recipe.photo_url || null,
  });
}

async function createRecipe(req: Request): Promise<Response> {
  const body = await readJson(req);
  const title = optString(body.title, "title");
  if (!title || !title.trim()) throw new BadRequest('"title" is required');
  const imageUrl = optString(body.imageUrl, "imageUrl");

  const row = {
    title: title.trim(),
    description: optString(body.description, "description") ?? "",
    category: optString(body.category, "category") ?? "",
    photo_url: optString(body.photoUrl ?? body.photo_url, "photoUrl") ?? null,
    ingredients: optStringArray(body.ingredients, "ingredients") ?? [],
    steps: optStringArray(body.steps, "steps") ?? [],
    tags: optStringArray(body.tags, "tags") ?? [],
  };

  // A bad cover shouldn't cost us the recipe: save it anyway and report why.
  let photoError: string | undefined;
  if (imageUrl?.trim()) {
    try {
      row.photo_url = await storePhoto(imageUrl);
    } catch (e) {
      photoError = e instanceof Error ? e.message : "Could not save the photo";
    }
  }

  const { data, error } = await db.from("recipes").insert(row).select("*").single();
  if (error) throw error;
  // Created recipes are published immediately (no review queue).
  return json({ ...recipeDetail(data, []), ...(photoError && { photoError }) }, 201);
}

async function softDeleteRecipe(id: string, req: Request): Promise<Response> {
  if (!UUID_RE.test(id)) throw new BadRequest("Invalid recipe id");

  // Reason may come from a JSON body or a ?reason= query param (both optional).
  let reason: string | undefined;
  const ct = req.headers.get("content-type") ?? "";
  if (ct.includes("application/json")) {
    try {
      const body = await req.json();
      if (body && typeof body === "object") reason = optString(body.reason, "reason");
    } catch {
      // ignore empty/invalid body — reason is optional
    }
  }
  if (reason === undefined) {
    reason = new URL(req.url).searchParams.get("reason") ?? undefined;
  }

  const { data, error } = await db
    .from("recipes")
    .update({
      deleted_at: new Date().toISOString(),
      delete_reason: reason?.trim() || null,
    })
    .eq("id", id)
    .is("deleted_at", null) // don't clobber an existing delete timestamp
    .select("*")
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    // Either the recipe doesn't exist, or it's already deleted.
    const { data: existing } = await db
      .from("recipes")
      .select("id, deleted_at")
      .eq("id", id)
      .maybeSingle();
    if (!existing) return json({ error: "Recipe not found" }, 404);
    return json({ id, deleted: true, alreadyDeleted: true });
  }
  return json({
    id: data.id,
    deleted: true,
    deletedAt: data.deleted_at,
    deleteReason: data.delete_reason,
  });
}

async function restoreRecipe(id: string): Promise<Response> {
  if (!UUID_RE.test(id)) throw new BadRequest("Invalid recipe id");
  const { data, error } = await db
    .from("recipes")
    .update({ deleted_at: null, delete_reason: null })
    .eq("id", id)
    .select("*")
    .maybeSingle();
  if (error) throw error;
  if (!data) return json({ error: "Recipe not found" }, 404);
  const notes = await fetchNotes(id);
  return json(recipeDetail(data, notes));
}

async function deleteNote(recipeId: string, noteId: string): Promise<Response> {
  if (!UUID_RE.test(recipeId)) throw new BadRequest("Invalid recipe id");
  if (!UUID_RE.test(noteId)) throw new BadRequest("Invalid note id");
  const { data, error } = await db
    .from("recipe_notes")
    .delete()
    .eq("id", noteId)
    .eq("recipe_id", recipeId)
    .select("id");
  if (error) throw error;
  if (!data || data.length === 0) return json({ error: "Note not found" }, 404);
  return json({ id: noteId, deleted: true });
}

// ---- router ----

/** Constant-time token check: hash both sides so length and content don't leak timing. */
async function tokenMatches(given: string, expected: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(given)),
    crypto.subtle.digest("SHA-256", enc.encode(expected)),
  ]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  // Config sanity.
  if (!SERVICE_KEY || !SUPABASE_URL) {
    return json({ error: "Server not configured (service role key missing)" }, 500);
  }
  if (!AGENT_TOKEN) {
    return json({ error: "Server not configured (AGENT_API_TOKEN not set)" }, 500);
  }

  // Bearer auth.
  const authz = req.headers.get("Authorization") ?? "";
  const token = authz.startsWith("Bearer ") ? authz.slice(7).trim() : "";
  if (!token || !(await tokenMatches(token, AGENT_TOKEN))) {
    return json({ error: "Unauthorized" }, 401);
  }

  const url = new URL(req.url);
  // Path after the function name, e.g. "/recipes/<id>/notes".
  // Strip everything up to and including this function's slug, leaving the
  // route (e.g. "/recipes/<id>"). Mirrors the proven original pattern.
  const path = url.pathname.replace(/^.*\/recipe-agent/, "");
  const seg = path.split("/").filter(Boolean); // ["recipes", id?, "notes"?]

  try {
    if (seg[0] !== "recipes") {
      return json({ error: "Not found" }, 404);
    }

    // /recipes
    if (seg.length === 1) {
      if (req.method === "GET") return await listRecipes(url);
      if (req.method === "POST") return await createRecipe(req);
      return json({ error: "Method not allowed" }, 405);
    }

    // /recipes/:id
    if (seg.length === 2) {
      const id = seg[1];
      if (req.method === "GET") return await getRecipe(id);
      if (req.method === "PATCH") return await patchRecipe(id, req);
      if (req.method === "DELETE") return await softDeleteRecipe(id, req);
      return json({ error: "Method not allowed" }, 405);
    }

    // /recipes/:id/notes, /recipes/:id/photo  and  /recipes/:id/restore
    if (seg.length === 3) {
      const id = seg[1];
      if (seg[2] === "notes") {
        if (req.method === "POST") return await addNote(id, req);
        return json({ error: "Method not allowed" }, 405);
      }
      if (seg[2] === "photo") {
        if (req.method === "POST") return await setPhoto(id, req);
        return json({ error: "Method not allowed" }, 405);
      }
      if (seg[2] === "restore") {
        if (req.method === "POST") return await restoreRecipe(id);
        return json({ error: "Method not allowed" }, 405);
      }
      return json({ error: "Not found" }, 404);
    }

    // /recipes/:id/notes/:noteId
    if (seg.length === 4 && seg[2] === "notes") {
      const id = seg[1];
      const noteId = seg[3];
      if (req.method === "DELETE") return await deleteNote(id, noteId);
      return json({ error: "Method not allowed" }, 405);
    }

    return json({ error: "Not found" }, 404);
  } catch (e) {
    if (e instanceof BadRequest) return json({ error: e.message }, 400);
    console.error("agent-api error:", e);
    const message = e instanceof Error ? e.message : "Internal error";
    return json({ error: message }, 500);
  }
});
