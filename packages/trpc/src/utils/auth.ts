import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

// ===== QY-quant SaaS 认证工具（零外部依赖，纯 Node crypto）=====
//
// JWT:  HS256 (HMAC-SHA256), 自实现 sign/verify, 不引入 jsonwebtoken。
// 密码:  scrypt (N=16384, r=8, p=1) 生成 32 字节 salt + 64 字节 derived key,
//        存储格式 "s2:<salt_hex>:<hash_hex>"。
//
// 密钥:  从环境变量 AUTH_SECRET 读取; 缺省回退到 ADMIN_PASSWORD;
//        两者都没有或太短时, 首次 sign/verify 即抛错, 避免以弱密钥上线。
// ===== SaaS 认证工具结束 =====

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, keyLen: 64 } as const;

export function getAuthSecret(): string {
  const secret =
    process.env.AUTH_SECRET || process.env.ADMIN_PASSWORD;
  if (!secret || secret.length < 16) {
    throw new Error(
      "AUTH_SECRET missing or too short. Set AUTH_SECRET (>=16 chars) in the environment.",
    );
  }
  return secret;
}

// ---------- 密码哈希 ----------

export function hashPassword(plain: string): string {
  const salt = randomBytes(16);
  const derived = scryptSync(plain, salt, SCRYPT_PARAMS.keyLen, SCRYPT_PARAMS);
  return `s2:${salt.toString("hex")}:${derived.toString("hex")}`;
}

export function verifyPassword(plain: string, stored: string): boolean {
  if (!stored || !stored.startsWith("s2:")) return false;
  const [, saltHex, hashHex] = stored.split(":");
  const salt = Buffer.from(saltHex, "hex");
  const expected = Buffer.from(hashHex, "hex");
  const actual = scryptSync(plain, salt, SCRYPT_PARAMS.keyLen, SCRYPT_PARAMS);
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

// ---------- JWT (HS256) ----------

export type JwtPayload = {
  sub: string; // user id
  email: string;
  iat: number;
  exp: number;
};

function base64url(input: Buffer | string): string {
  const buf = typeof input === "string" ? Buffer.from(input, "utf8") : input;
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(input: string): Buffer {
  let b64 = input.replace(/-/g, "+").replace(/_/g, "/");
  while (b64.length % 4 !== 0) b64 += "=";
  return Buffer.from(b64, "base64");
}

export function signToken(payload: Omit<JwtPayload, "iat" | "exp">, ttlSeconds = 7 * 24 * 3600): string {
  const secret = getAuthSecret();
  const now = Math.floor(Date.now() / 1000);
  const full: JwtPayload = { ...payload, iat: now, exp: now + ttlSeconds };
  const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = base64url(JSON.stringify(full));
  const signature = base64url(createHmac("sha256", secret).update(`${header}.${body}`).digest());
  return `${header}.${body}.${signature}`;
}

export function verifyToken(token: string): JwtPayload | null {
  const secret = getAuthSecret();
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, body, signature] = parts;
  const expected = createHmac("sha256", secret).update(`${header}.${body}`).digest();
  const actual = b64urlDecode(signature);
  if (actual.length !== expected.length) return null;
  if (!timingSafeEqual(actual, expected)) return null;

  let payload: JwtPayload;
  try {
    payload = JSON.parse(b64urlDecode(body).toString("utf8"));
  } catch {
    return null;
  }
  if (typeof payload.exp !== "number" || payload.exp < Math.floor(Date.now() / 1000)) {
    return null;
  }
  if (typeof payload.sub !== "string") return null;
  return payload;
}

// ===== SaaS 认证工具结束 =====
