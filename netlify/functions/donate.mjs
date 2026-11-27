// GET /api/donate – öffentliche Spendendaten (im Admin gepflegt)
import { json, store } from "../lib/core.mjs";

const DEFAULT_PAYPAL = "https://www.paypal.com/qrcodes/p2pqrc/3P5CPM2BR7JDU";

export default async () => {
  const d = (await (await store("settings")).get("donate", { type: "json" })) || {};
  return json({ holder: d.holder || "", iban: d.iban || "", bic: d.bic || "", bank: d.bank || "", paypal: d.paypal || DEFAULT_PAYPAL, paypalQr: (d.paypal && d.paypal !== DEFAULT_PAYPAL) ? "" : "/images/paypal-qr.png", purpose: d.purpose || "Spende POWERHOUSE", note: d.note || "" });
};
export const config = { path: "/api/donate" };
