// Jede Nacht: komplette Sicherung als JSON in Google Drive (Ordner „06 Backups“)
import { buildBackup, driveSend, driveConfigured, store } from "../lib/core.mjs";

export default async () => {
  if (!driveConfigured()) return;
  const data = await buildBackup();
  const day = new Date().toISOString().slice(0, 10);
  const r = await driveSend({ kind: "backup", folder: "Backups", name: `powerhouse-backup-${day}.json`, mimeType: "application/json",
    base64: Buffer.from(JSON.stringify(data, null, 2)).toString("base64"), description: "Automatische Nacht-Sicherung" });
  await (await store("settings")).setJSON("lastBackup", { at: new Date().toISOString(), ok: r.ok, error: r.error || "", url: r.url || "", auto: true });
};
export const config = { schedule: "0 2 * * *" };
