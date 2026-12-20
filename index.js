import pg from "pg";
import bcrypt from "bcryptjs";
import { createHmac, timingSafeEqual } from "node:crypto";

const { Pool } = pg;
let pool;
const attempts = new Map();
const encoder = new TextEncoder();

function db() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not configured");
  if (!pool) pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5, idleTimeoutMillis: 10000, connectionTimeoutMillis: 10000, ssl: { rejectUnauthorized: false } });
  return pool;
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", ...headers } });
}

function corsHeaders(origin) {
  const allowed = (process.env.APP_ORIGINS || "").split(",").map(x => x.trim()).filter(Boolean);
  if (!origin) return {};
  if (!allowed.includes(origin)) return { "Vary": "Origin" };
  return { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "authorization,content-type", "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Vary": "Origin" };
}

function b64url(input) {
  return Buffer.from(input).toString("base64url");
}

function signToken(payload) {
  if (!process.env.JWT_SECRET) throw new Error("JWT_SECRET is not configured");
  const head = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify(payload));
  const signature = createHmac("sha256", process.env.JWT_SECRET).update(head + "." + body).digest("base64url");
  return head + "." + body + "." + signature;
}

function verifyToken(token) {
  if (!process.env.JWT_SECRET || !token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const expected = createHmac("sha256", process.env.JWT_SECRET).update(parts[0] + "." + parts[1]).digest();
  let actual;
  try { actual = Buffer.from(parts[2], "base64url"); } catch { return null; }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch { return null; }
}

async function readBody(request) {
  try { return await request.json(); } catch { return null; }
}

async function authenticate(request) {
  const value = request.headers.get("authorization") || "";
  const token = value.startsWith("Bearer ") ? value.slice(7) : "";
  const claims = verifyToken(token);
  if (!claims?.sub) return null;
  const result = await db().query(
    "SELECT id, username, display_name, role, is_active FROM app_users WHERE id = $1 LIMIT 1",
    [claims.sub]
  );
  const user = result.rows[0];
  if (!user || !user.is_active) return null;
  return user;
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const origin = request.headers.get("origin");
    const headers = corsHeaders(origin);

    if (request.method === "OPTIONS") {
      if (origin && !headers["Access-Control-Allow-Origin"]) return json({ error: "origin_not_allowed" }, 403);
      return new Response(null, { status: 204, headers });
    }

    try {
      if (origin && !headers["Access-Control-Allow-Origin"]) return json({ error: "origin_not_allowed" }, 403);

      if (request.method === "GET" && url.pathname === "/health") {
        await db().query("SELECT 1");
        return json({ ok: true, service: "Wiki Business API v2", database: "connected" }, 200, headers);
      }

      if (request.method === "POST" && url.pathname === "/login") {
        const body = await readBody(request);
        const username = String(body?.username || "").trim();
        const password = String(body?.password || "");
        if (!username || !password || username.length > 100 || password.length > 200) {
          return json({ error: "invalid_credentials" }, 400, headers);
        }
        const now = Date.now();
        const prior = attempts.get(username);
        if (prior && prior.until > now && prior.count >= 8) {
          return json({ error: "too_many_attempts" }, 429, headers);
        }
        const record = prior && prior.until > now ? prior : { count: 0, until: now + 60000 };
        record.count += 1;
        attempts.set(username, record);

        const result = await db().query(
          "SELECT id, username, password_hash, display_name, role, is_active FROM app_users WHERE username = $1 LIMIT 1",
          [username]
        );
        const user = result.rows[0];
        const valid = !!user && user.is_active && await bcrypt.compare(password, user.password_hash);
        if (!valid) return json({ error: "invalid_credentials" }, 401, headers);

        attempts.delete(username);
        const issued = Math.floor(now / 1000);
        const token = signToken({ sub: user.id, iat: issued, exp: issued + 8 * 60 * 60 });
        return json({ token, token_type: "Bearer", expires_in: 28800, user: {
          id: user.id, username: user.username, display_name: user.display_name, role: user.role
        } }, 200, headers);
      }

      if (request.method === "GET" && url.pathname === "/me") {
        const user = await authenticate(request);
        if (!user) return json({ error: "unauthorized" }, 401, headers);
        return json({ user }, 200, headers);
      }

      const user = await authenticate(request);
      if (!user) return json({ error: "unauthorized" }, 401, headers);

      if (request.method === "GET" && url.pathname === "/branches") {
        const result = await db().query("SELECT * FROM branches ORDER BY id");
        return json({ data: result.rows }, 200, headers);
      }

      if (request.method === "GET" && url.pathname === "/currencies") {
        const result = await db().query("SELECT * FROM currencies ORDER BY code");
        return json({ data: result.rows }, 200, headers);
      }

      if (request.method === "GET" && url.pathname === "/accounts") {
        const result = await db().query(
          "SELECT id, account_code, name, account_type, branch_id, phone, notes, is_active, created_at FROM accounts ORDER BY name"
        );
        return json({ data: result.rows }, 200, headers);
      }

      return json({ error: "not_found" }, 404, headers);
    } catch (error) {
      // Keep database details and secrets out of client responses.
      return json({ error: "internal_server_error" }, 500, headers);
    }
  }
};