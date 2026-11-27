// GET /api/donate – öffentliche Spendendaten (im Admin gepflegt)
import { json, store } from "../lib/core.mjs";

export default async () => {
  const d = (await (await store("settings")).get("donate", { type: "json" })) || {};
  return json({ holder: d.holder || "", iban: d.iban || "", bic: d.bic || "", bank: d.bank || "", paypal: d.paypal || "", purpose: d.purpose || "Spende POWERHOUSE", note: d.note || "" });
};
export const config = { path: "/api/donate" };
