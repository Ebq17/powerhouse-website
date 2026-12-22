// GET /api/girocode?c=PH-XXXXX – EPC-QR (GiroCode) für die Überweisung des Teilnahmebeitrags
import QRCode from "qrcode";
import { loadEvents, findTicket, loadDonate, payInfo, epcPayload } from "../lib/core.mjs";

export default async (req) => {
  const c = new URL(req.url).searchParams.get("c") || "";
  const t = await findTicket(c);
  if (!t) return new Response("not found", { status: 404 });
  const ev = (await loadEvents()).find((e) => e.id === t.entry.eventId);
  const pay = ev && payInfo(ev, t.entry, await loadDonate());
  const data = epcPayload(pay);
  if (!data) return new Response("no bank", { status: 404 });
  const png = await QRCode.toBuffer(data, { type: "png", width: 260, margin: 1, errorCorrectionLevel: "M" });
  return new Response(png, { headers: { "content-type": "image/png", "cache-control": "public, max-age=3600" } });
};
export const config = { path: "/api/girocode" };
