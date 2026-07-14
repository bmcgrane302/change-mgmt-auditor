import { createServer } from "node:http";

const PORT = process.env.MOCK_SERVER_PORT || 4000;

const server = createServer((req, res) => {
  if (req.method === "POST" && req.url === "/scan-results") {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      let parsed;
      try {
        parsed = JSON.parse(body);
      } catch {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "invalid JSON body" }));
        return;
      }

      console.log(`[mock-server] received scan-results POST at ${new Date().toISOString()}`);
      console.log(JSON.stringify(parsed, null, 2));

      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ received: true }));
    });
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "not found" }));
});

server.listen(PORT, () => {
  console.log(`[mock-server] listening on http://localhost:${PORT} (POST /scan-results)`);
});
