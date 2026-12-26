/**
 * MCP server for Claude: reads sales and stock from the Togolese Shop API.
 *
 * Claude connects to POST /mcp/<MCP_PATH_SECRET>. A custom connector in Claude takes no header,
 * so the long secret in the address is what keeps others out: keep the address private.
 */
import { timingSafeEqual } from "node:crypto";
import express from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { checkConfig } from "./api.js";
import { registerTools } from "./tools.js";

const PORT = Number(process.env.PORT) || 3333;
const PATH_SECRET = process.env.MCP_PATH_SECRET || "";

const missing = checkConfig();
if (PATH_SECRET.length < 32) missing.push("MCP_PATH_SECRET (32 caractères ou plus)");
if (missing.length) {
  console.error(`Configuration incomplète : ${missing.join(", ")}`);
  process.exit(1);
}

function secretMatches(given: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(PATH_SECRET);
  return a.length === b.length && timingSafeEqual(a, b);
}

function buildServer(): McpServer {
  const server = new McpServer(
    { name: "togolese-gestion", version: "1.0.0" },
    { instructions: "Ventes et stock de Togolese Shop (Lomé), en lecture seule. Montants en FCFA, dates au format AAAA-MM-JJ, heure de Lomé (UTC)." },
  );
  registerTools(server);
  return server;
}

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));

app.get("/", (_req, res) => {
  res.json({ status: "ok", service: "togolese-mcp" });
});

// Stateless: every request gets its own server and transport, nothing is kept between calls
app.post("/mcp/:secret", async (req, res) => {
  if (!secretMatches(req.params.secret)) return res.status(404).json({ error: "Not found" });
  const server = buildServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error("[mcp]", err);
    if (!res.headersSent) {
      res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Erreur interne" }, id: null });
    }
  }
});

// No sessions, so no event stream to open or close
app.all("/mcp/:secret", (req, res) => {
  if (!secretMatches(req.params.secret)) return res.status(404).json({ error: "Not found" });
  res.status(405).set("Allow", "POST").json({
    jsonrpc: "2.0", error: { code: -32000, message: "Méthode non permise." }, id: null,
  });
});

app.listen(PORT, () => {
  console.log(`togolese-mcp à l'écoute sur le port ${PORT}`);
});
