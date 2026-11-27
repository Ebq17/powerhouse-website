// GET /api/image/:id – hochgeladene Plakate ausliefern
import { store } from "../lib/core.mjs";

export default async (req, context) => {
  const id = String(context.params?.id || "").replace(/[^a-z0-9-]/gi, "");
  if (!id) return new Response("not found", { status: 404 });
  const st = await store("images");
  const r = await st.getWithMetadata(id, { type: "arrayBuffer" });
  if (!r) return new Response("not found", { status: 404 });
  return new Response(r.data, { headers: { "content-type": r.metadata?.type || "image/jpeg", "cache-control": "public, max-age=31536000, immutable" } });
};
export const config = { path: "/api/image/:id" };
