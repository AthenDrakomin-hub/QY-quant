import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

// ===== QY-quant SaaS：交易所 API 密钥 AES-256-GCM 加密 =====
//
// 设计:
//   - 主密钥 MASTER_ENCRYPTION_KEY: 32 字节 (64 字符 hex)。
//   - 每条记录随机 12 字节 IV (nonce) + 12 字节 tag, 与密文一起存储:
//       存储格式 = "enc:v1:<iv_hex>:<tag_hex>:<cipher_hex>"
//   - 解密仅发生在内存中(供 CCXT 实例使用), 落盘/落库均为密文。
//   - 兼容: 旧明文数据(不以 "enc:" 开头)直接返回原值, 实现平滑升级。
// ===== SaaS API 密钥加密开始 =====

const ENC_PREFIX = "enc:v1:";

function getKey(): Buffer {
  const raw =
    process.env.MASTER_ENCRYPTION_KEY || process.env.API_KEY_ENCRYPTION_KEY;
  if (!raw) {
    throw new Error(
      "MASTER_ENCRYPTION_KEY missing. Set a 32-byte (64 hex char) key for at-rest API-key encryption.",
    );
  }
  // 接受 64 hex 字符或任意字符串(派生为 32 字节)
  const key = Buffer.isHexEncodedString(raw, 64)
    ? Buffer.from(raw, "hex")
    : createHash("sha256").update(raw).digest();
  if (key.length !== 32) {
    throw new Error("MASTER_ENCRYPTION_KEY must derive to 32 bytes");
  }
  return key;
}

/** 加密明文字符串。已是密文或空值原样返回。 */
export function encryptSecret(plain: string | null | undefined): string | null {
  if (plain === null || plain === undefined || plain === "") return plain ?? null;
  if (plain.startsWith(ENC_PREFIX)) return plain; // 幂等
  const key = getKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString("hex")}:${tag.toString("hex")}:${enc.toString("hex")}`;
}

/** 解密密文字符串。非密文(旧明文)原样返回。 */
export function decryptSecret(stored: string | null | undefined): string | null {
  if (stored === null || stored === undefined || stored === "") return stored ?? null;
  if (!stored.startsWith(ENC_PREFIX)) return stored; // 旧明文, 平滑兼容
  const [, ivHex, tagHex, cipherHex] = stored.slice(ENC_PREFIX.length).split(":");
  const key = getKey();
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  const dec = Buffer.concat([decipher.update(Buffer.from(cipherHex, "hex")), decipher.final()]);
  return dec.toString("utf8");
}

// ===== SaaS API 密钥加密结束 =====
