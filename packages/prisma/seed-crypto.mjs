// ===== QY-quant SaaS：seed 专用密码哈希（与 packages/trpc/src/utils/auth.ts 的 s2: 格式一致）=====
import { scryptSync, randomBytes } from "node:crypto";

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, keyLen: 64 };

export function hashPassword(plain) {
  const salt = randomBytes(16);
  const derived = scryptSync(plain, salt, SCRYPT_PARAMS.keyLen, SCRYPT_PARAMS);
  return `s2:${salt.toString("hex")}:${derived.toString("hex")}`;
}
