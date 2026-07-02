/* ── NAMECHEAP RELAY — a fixed address for a serverless platform ────────────────
   Namecheap's API only accepts calls from whitelisted IPs; Vercel functions have
   none. This ~60-line box is the whole workaround: deploy it anywhere with a
   static outbound IP (Render/Fly/any VPS), whitelist THAT IP at Namecheap, and
   point the app at it via NAMECHEAP_RELAY_URL + NAMECHEAP_RELAY_SECRET.

   Security model: shared-secret Bearer auth, forwards ONLY to the Namecheap API
   host (nothing else, ever), no logging of bodies (they carry the API key), and
   the ClientIp param is overwritten server-side with this box's own address so
   the app never needs to know it.

   Deploy (Render): New Web Service → this repo → root dir relay/namecheap →
   build "npm install" (none needed) → start "node server.mjs" → env RELAY_SECRET.
   Then whitelist the service's outbound IPs (dashboard → Outbound IPs) at
   Namecheap, and set NAMECHEAP_RELAY_URL=https://<service>.onrender.com +
   NAMECHEAP_RELAY_SECRET in Vercel. */

import { createServer } from "node:http";

const PORT = process.env.PORT || 8080;
const SECRET = process.env.RELAY_SECRET;
const NC = "https://api.namecheap.com/xml.response";

// This box's own public address, fetched once — Namecheap requires the ClientIp
// param to match the request's source IP.
let selfIp = null;
async function getSelfIp() {
  if (selfIp) return selfIp;
  const r = await fetch("https://api.ipify.org");
  selfIp = (await r.text()).trim();
  console.log(`[relay] outbound IP ${selfIp} — whitelist this at Namecheap`);
  return selfIp;
}

createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/healthz") {
    res.writeHead(200, { "content-type": "text/plain" });
    return res.end("ok");
  }
  if (req.method !== "POST") { res.writeHead(405); return res.end(); }
  if (!SECRET || req.headers.authorization !== `Bearer ${SECRET}`) {
    res.writeHead(401); return res.end();
  }

  let body = "";
  req.on("data", (c) => { body += c; if (body.length > 100_000) req.destroy(); });
  req.on("end", async () => {
    try {
      const params = new URLSearchParams(body);
      params.set("ClientIp", await getSelfIp());
      const upstream = await fetch(`${NC}?${params.toString()}`, { signal: AbortSignal.timeout(25_000) });
      const xml = await upstream.text();
      res.writeHead(upstream.status, { "content-type": "text/xml" });
      res.end(xml);
    } catch (e) {
      console.error("[relay] upstream failed:", e?.message);
      res.writeHead(502, { "content-type": "text/xml" });
      res.end('<?xml version="1.0"?><ApiResponse Status="ERROR"><Errors><Error Number="0">relay_upstream_failed</Error></Errors></ApiResponse>');
    }
  });
}).listen(PORT, () => console.log(`[relay] listening on ${PORT}`));
