import { findStrategy } from "@opentrader/bot-templates/server";
import { TRPCError } from "@trpc/server";
import { xprisma } from "@opentrader/db";
import { eventBus } from "@opentrader/event-bus";
import { XBotType } from "@opentrader/types";
import type { Context } from "../../../../utils/context.js";
import type { TCreateBotInputSchema } from "./schema.js";

type Options = {
  ctx: {
    user: NonNullable<Context["user"]>;
  };
  input: TCreateBotInputSchema;
};

export async function createBot({ ctx, input }: Options) {
  const { exchangeAccountId, data } = input;

  const exchangeAccount = await xprisma.exchangeAccount.findUnique({
    where: {
      id: exchangeAccountId,
      owner: {
        id: ctx.user.id,
      },
    },
  });

  if (!exchangeAccount) {
    throw new TRPCError({
      message: "Exchange Account doesn't exists",
      code: "NOT_FOUND",
    });
  }

  let strategy: ReturnType<typeof findStrategy>;
  try {
    strategy = findStrategy(data.template);
  } catch (err) {
    throw new TRPCError({
      message: `Strategy ${data.template} not found`,
      code: "NOT_FOUND",
    });
  }

  const parsed = strategy.strategyFn.schema.safeParse(data.settings);
  if (!parsed.success) {
    throw new TRPCError({
      message: `Invalid strategy params: ${parsed.error.message}`,
      code: "PARSE_ERROR",
    });
  }

  const botType = strategy.strategyFn.botType || XBotType.Bot;

  // ===== QY-quant SaaS：并发上限校验 =====
  // 会员未激活（无终身且 vipExpireAt 已过/为空）时禁止新建机器人；
  // 已激活时, 运行中机器人数量不得超过该套餐 maxBots 配额。
  {
    const now = new Date();
    const active =
      ctx.user.isLifetime === true ||
      (ctx.user.vipExpireAt !== null && ctx.user.vipExpireAt > now);
    if (!active) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "membership inactive: redeem a valid code first",
      });
    }
    const running = await xprisma.bot.count({
      where: { ownerId: ctx.user.id, enabled: true },
    });
    if (running >= ctx.user.maxBots) {
      throw new TRPCError({
        code: "TOO_MANY_BOTS",
        message: `bot limit reached (${ctx.user.maxBots}). Stop a bot or upgrade your plan.`,
      });
    }
  }
  // ===== SaaS 并发上限校验结束 =====

  const bot = await xprisma.bot.custom.create({
    data: {
      ...data,
      settings: JSON.stringify(data.settings),
      type: botType in XBotType ? botType : XBotType.Bot,
      exchangeAccount: {
        connect: {
          id: exchangeAccount.id,
        },
      },
      owner: {
        connect: {
          id: ctx.user.id,
        },
      },
    },
    include: { exchangeAccount: true },
  });

  await eventBus.emit("onBotCreated", bot);

  return bot;
}
