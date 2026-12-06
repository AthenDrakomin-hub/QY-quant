import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { xprisma } from "@opentrader/db";
import { hashPassword, verifyPassword, signToken } from "../../../utils/auth.js";
import type { Context } from "../../../utils/context.js";

// ===== QY-quant SaaS 认证 handler =====
// 签名遵循本仓 tRPC 约定: ({ ctx, input }) => data;
// 公开入口(register/login) 的 ctx.user 可能为 null, 一律不用 ctx;
// 需登录态的 me/redeem/status 用 NonNullable<Context["user"]>。
// ===== SaaS 认证 handler 开始 =====

// ---------- 注册 ----------

export const registerSchema = z.object({
  email: z.string().email("invalid email").max(120),
  password: z.string().min(8, "password must be at least 8 chars").max(128),
  displayName: z.string().max(64).optional(),
});
export type TRegisterInputSchema = z.infer<typeof registerSchema>;

export async function registerHandler({
  input,
}: {
  ctx: Context;
  input: TRegisterInputSchema;
}) {
  const email = input.email.toLowerCase().trim();

  const existing = await xprisma.user.findUnique({ where: { email } });
  if (existing) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "email already registered",
    });
  }

  const user = await xprisma.user.create({
    data: {
      email,
      displayName: input.displayName ?? email.split("@")[0],
      role: "User",
      passwordHash: hashPassword(input.password),
      maxBots: 3,
      isLifetime: false,
      vipExpireAt: null,
    },
  });

  const token = signToken({ sub: String(user.id), email: user.email });
  return {
    token,
    user: {
      id: user.id,
      email: user.email,
      displayName: user.displayName ?? undefined,
      role: user.role,
      maxBots: user.maxBots,
      vipExpireAt: user.vipExpireAt,
      isLifetime: user.isLifetime,
    },
  };
}

// ---------- 登录 ----------

export const loginSchema = z.object({
  email: z.string().email().max(120),
  password: z.string().min(1).max(128),
});
export type TLoginInputSchema = z.infer<typeof loginSchema>;

export async function loginHandler({
  input,
}: {
  ctx: Context;
  input: TLoginInputSchema;
}) {
  const email = input.email.toLowerCase().trim();
  const user = await xprisma.user.findUnique({ where: { email } });
  if (!user || !user.passwordHash) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "invalid credentials" });
  }
  if (!verifyPassword(input.password, user.passwordHash)) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "invalid credentials" });
  }
  const token = signToken({ sub: String(user.id), email: user.email });
  return {
    token,
    user: {
      id: user.id,
      email: user.email,
      displayName: user.displayName ?? undefined,
      role: user.role,
      maxBots: user.maxBots,
      vipExpireAt: user.vipExpireAt,
      isLifetime: user.isLifetime,
    },
  };
}

// ---------- 我的信息 ----------

export async function meHandler({
  ctx,
}: {
  ctx: { user: NonNullable<Context["user"]> };
}) {
  const user = ctx.user;
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName ?? undefined,
    role: user.role,
    maxBots: user.maxBots,
    vipExpireAt: user.vipExpireAt,
    isLifetime: user.isLifetime,
  };
}

// ---------- 兑换卡密 ----------

export const redeemSchema = z.object({
  code: z.string().min(4).max(64),
});
export type TRedeemInputSchema = z.infer<typeof redeemSchema>;

export async function redeemHandler({
  ctx,
  input,
}: {
  ctx: { user: NonNullable<Context["user"]> };
  input: TRedeemInputSchema;
}) {
  const code = input.code.trim().toUpperCase();
  const userId = ctx.user.id;

  const result = await xprisma.$transaction(async (tx) => {
    const act = await tx.activationCode.findUnique({ where: { code } });
    if (!act) {
      throw new TRPCError({ code: "NOT_FOUND", message: "invalid code" });
    }
    if (act.status === "USED") {
      throw new TRPCError({ code: "BAD_REQUEST", message: "code already redeemed" });
    }

    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });

    // 叠加算法: 终身卡 → isLifetime=true; 否则在有效期内累加天数
    const now = new Date();
    let vipExpireAt: Date | null;
    let isLifetime: boolean;
    let maxBots: number;

    if (act.planType === "lifetime") {
      isLifetime = true;
      vipExpireAt = null;
      maxBots = Math.max(user.maxBots, act.maxBots);
    } else {
      isLifetime = false;
      const base =
        user.vipExpireAt && user.vipExpireAt > now ? user.vipExpireAt : now;
      vipExpireAt = new Date(base.getTime() + act.durationDays * 86_400_000);
      maxBots = Math.max(user.maxBots, act.maxBots);
    }

    await tx.activationCode.update({
      where: { id: act.id },
      data: { status: "USED", usedByUserId: userId, usedAt: now },
    });

    const updatedUser = await tx.user.update({
      where: { id: userId },
      data: { vipExpireAt, isLifetime, maxBots },
    });

    return { user: updatedUser, code: act };
  });

  return {
    planType: result.code.planType,
    vipExpireAt: result.user.vipExpireAt,
    isLifetime: result.user.isLifetime,
    maxBots: result.user.maxBots,
  };
}

// ---------- 会员状态 ----------

export async function statusHandler({
  ctx,
}: {
  ctx: { user: NonNullable<Context["user"]> };
}) {
  const user = ctx.user;
  const now = new Date();
  const active =
    user.isLifetime === true ||
    (user.vipExpireAt !== null && user.vipExpireAt > now);
  const enabledBots = await xprisma.bot.count({
    where: { ownerId: user.id, enabled: true },
  });
  return {
    active,
    isLifetime: user.isLifetime,
    vipExpireAt: user.vipExpireAt,
    maxBots: user.maxBots,
    enabledBots,
    isCloseOnly: !active && enabledBots > 0,
  };
}

// ---------- 管理员：批量生成卡密 + CSV 导出 ----------

import { randomBytes } from "node:crypto";

// 套餐预设
const PLAN_PRESETS: Record<
  string,
  { planType: string; durationDays: number; maxBots: number }
> = {
  MONTHLY: { planType: "MONTHLY", durationDays: 30, maxBots: 3 },
  QUARTERLY: { planType: "QUARTERLY", durationDays: 90, maxBots: 5 },
  YEARLY: { planType: "YEARLY", durationDays: 365, maxBots: 10 },
  LIFETIME: { planType: "lifetime", durationDays: 0, maxBots: 20 },
};

export const generateCodesSchema = z.object({
  plan: z.enum(["MONTHLY", "QUARTERLY", "YEARLY", "LIFETIME"]),
  count: z.number().int().min(1).max(1000),
  prefix: z.string().max(8).optional(),
});
export type TGenerateCodesInputSchema = z.infer<typeof generateCodesSchema>;

function makeCode(prefix: string): string {
  const rand = randomBytes(4).toString("hex").toUpperCase().slice(0, 8);
  return `${prefix}-${rand}`;
}

export async function generateCodesHandler({
  ctx,
  input,
}: {
  ctx: { user: NonNullable<Context["user"]> };
  input: TGenerateCodesInputSchema;
}) {
  // 仅管理员可生成
  if (ctx.user.role !== "Admin") {
    throw new TRPCError({ code: "FORBIDDEN", message: "admin only" });
  }

  const preset = PLAN_PRESETS[input.plan];
  const prefix = (input.prefix ?? input.plan).toUpperCase().slice(0, 8);

  const codes: string[] = [];
  for (let i = 0; i < input.count; i++) {
    codes.push(makeCode(prefix));
  }

  // 批量插入（幂等：已存在的 code 跳过）
  const existing = new Set(
    (await xprisma.activationCode.findMany({ where: { code: { in: codes } }, select: { code: true } })).map(
      (c) => c.code,
    ),
  );
  const toInsert = codes.filter((c) => !existing.has(c));

  if (toInsert.length > 0) {
    await xprisma.activationCode.createMany({
      data: toInsert.map((code) => ({
        code,
        planType: preset.planType,
        durationDays: preset.durationDays,
        maxBots: preset.maxBots,
        status: "UNUSED",
      })),
    });
  }

  // CSV 导出
  const csvLines = [
    "code,planType,durationDays,maxBots",
    ...codes.map(
      (code) =>
        `${code},${preset.planType},${preset.durationDays},${preset.maxBots}`,
    ),
  ];
  const csv = csvLines.join("\n");

  return {
    plan: input.plan,
    generated: codes.length,
    codes,
    csv,
  };
}

// ---------- 管理员：用户/会员列表（后台可视化）----------
// 仅管理员可调用。返回所有注册用户及其会员状态、卡密兑换数、机器人统计。
// 无输入（GET query，与 auth.status 一致）。

export async function userListHandler({
  ctx,
}: {
  ctx: { user: NonNullable<Context["user"]> };
}) {
  if (ctx.user.role !== "Admin") {
    throw new TRPCError({ code: "FORBIDDEN", message: "admin only" });
  }

  const users = await xprisma.user.findMany({
    select: {
      id: true,
      email: true,
      displayName: true,
      role: true,
      maxBots: true,
      vipExpireAt: true,
      isLifetime: true,
      registeredAt: true,
      _count: { select: { bots: true } },
    },
    orderBy: { id: "asc" },
  });

  // 每个用户的机器人（总数 / 运行中）
  const botStats = new Map<number, { total: number; enabled: number }>();
  for (const u of users) {
    const total = await xprisma.bot.count({ where: { ownerId: u.id } });
    const enabled = await xprisma.bot.count({
      where: { ownerId: u.id, enabled: true },
    });
    botStats.set(u.id, { total, enabled });
  }

  // 每个用户已兑换的卡密数（RedeemedCodes 关联 status=USED）
  const redeemedCounts = new Map<number, number>();
  for (const u of users) {
    const n = await xprisma.activationCode.count({
      where: { usedByUserId: u.id, status: "USED" },
    });
    if (n > 0) redeemedCounts.set(u.id, n);
  }

  // 全站未使用的卡密（供后台掌握库存）
  const now = new Date();
  const unusedCodes = await xprisma.activationCode.count({
    where: { status: "UNUSED" },
  });

  return {
    totalUsers: users.length,
    unusedCodes,
    users: users.map((u) => {
      const active =
        u.isLifetime === true ||
        (u.vipExpireAt !== null && u.vipExpireAt > now);
      const stats = botStats.get(u.id) ?? { total: 0, enabled: 0 };
      return {
        id: u.id,
        email: u.email,
        displayName: u.displayName ?? undefined,
        role: u.role,
        maxBots: u.maxBots,
        vipExpireAt: u.vipExpireAt,
        isLifetime: u.isLifetime,
        active,
        registeredAt: u.registeredAt,
        redeemedCodes: redeemedCounts.get(u.id) ?? 0,
        botTotal: stats.total,
        botEnabled: stats.enabled,
      };
    }),
  };
}

// ===== SaaS 认证 handler 结束 =====
