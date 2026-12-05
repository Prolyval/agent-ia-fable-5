import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createServer } from "node:http";

const filename = process.argv[2];
if (!filename) throw new Error("Indiquer le chemin du fichier Colisee-10-auras-et-10-attaques-v4.rbxm");
const pack = await readFile(filename);
const digest = createHash("sha256").update(pack).digest("hex");
if (digest !== "8275212a73bdeb158a35a57b16b101285264e29bdb0ca827ade8bb4863f73c49") {
  throw new Error("Ce fichier ne correspond pas au pack Colisée de la release v4.0.0");
}
const port = 49335;
const chunk = 320000;
createServer((req, res) => {
  const reply = (code, value) => {
    res.writeHead(code, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
    res.end(value);
  };
  if (req.method !== "GET" || req.headers.host !== `127.0.0.1:${port}` || req.headers.origin) {
    return reply(403, "Accès local Studio uniquement");
  }
  if (req.url === "/length") return reply(200, String(pack.length));
  const match = /^\/chunk\/(\d+)$/.exec(req.url);
  const offset = match ? Number(match[1]) : -1;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= pack.length || offset % chunk !== 0) return reply(404, "Bloc inconnu");
  reply(200, pack.subarray(offset, offset + chunk).toString("base64"));
}).listen(port, "127.0.0.1", () => console.log(`Pack Colisée prêt sur 127.0.0.1:${port}`));
