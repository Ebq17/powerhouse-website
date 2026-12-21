// GET /api/qr?c=PH-XXXXX – QR-Code (PNG) für ein Ticket, führt zur Ticket-Seite
import QRCode from "qrcode";
import { ticketUrl } from "../lib/core.mjs";

export default async (req) => {
  const c = new URL(req.url).searchParams.get("c") || "";
  if (!/^PH-[A-Z0-9]{5}$/.test(c)) return new Response("bad", { status: 400 });
  const png = await QRCode.toBuffer(ticketUrl(c), { type: "png", width: 296, margin: 1, errorCorrectionLevel: "M", color: { dark: "#161616", light: "#FFFFFF" } });
  return new Response(png, { headers: { "content-type": "image/png", "cache-control": "public, max-age=31536000, immutable" } });
};
export const config = { path: "/api/qr" };
