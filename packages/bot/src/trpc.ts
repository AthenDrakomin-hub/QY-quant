import { type CreateFastifyContextOptions } from "@trpc/server/adapters/fastify";

import { trpc, appRouter, type Context, verifyToken } from "@opentrader/trpc";
import { xprisma } from "@opentrader/db";

// ===== QY-quant SaaS 真认证 =====
// 解析 Bearer JWT → 按 sub 查库 → 注入 ctx.user。
// 兼容旧 ADMIN_PASSWORD 单管理员模式：若 Authorization 直接等于
// ADMIN_PASSWORD（非 Bearer 格式），回退到内置管理员。
// 这样上线初期老部署无需立刻迁移即可平滑过渡。
async function resolveUserFromAuthorization(
  authorization: string | string[] | undefined,
): Promise<Context["user"]> {
  // Fastify 把重复 header 合并成数组; 取第一个
  const header = Array.isArray(authorization)
    ? authorization[0]
    : authorization;

  if (!header) return null;

  // 1) Bearer JWT 路径（新 SaaS 用户）
  const bearer = header.match(/^Bearer\s+(.+)$/i);
  if (bearer) {
    const token = bearer[1].trim();
    const payload = verifyToken(token);
    if (!payload) return null;
    const user = await xprisma.user.findUnique({
      where: { id: Number(payload.sub) },
    });
    return user;
  }

  // 2) 兼容旧 ADMIN_PASSWORD 明文（单管理员回退）
  if (process.env.ADMIN_PASSWORD && header === process.env.ADMIN_PASSWORD) {
    const admin = await xprisma.user.findUnique({ where: { id: 1 } });
    return admin;
  }

  return null;
}

export const createContext = async ({ req }: CreateFastifyContextOptions): Promise<Context> => {
  const user = await resolveUserFromAuthorization(req.headers.authorization);
  return { user };
};

const createCaller = trpc.createCallerFactory(appRouter);
export const tServer = createCaller; // 保留导出，按需使用

// ===== SaaS 真认证结束 =====
