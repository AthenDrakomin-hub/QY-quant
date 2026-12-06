import { xprisma, encryptSecret } from "@opentrader/db";
import { eventBus } from "@opentrader/event-bus";
import { checkExchangeCredentials } from "../../../../utils/exchange-account.js";
import type { Context } from "../../../../utils/context.js";
import type { TCreateExchangeAccountInputSchema } from "./schema.js";

type Options = {
  ctx: {
    user: NonNullable<Context["user"]>;
  };
  input: TCreateExchangeAccountInputSchema;
};

export async function createExchangeAccount({ input, ctx }: Options) {
  // ===== QY-quant SaaS：API 密钥落库前加密（AES-256-GCM）=====
  const { apiKey, secretKey, password, ...rest } = input;
  let exchangeAccount = await xprisma.exchangeAccount.create({
    data: {
      ...rest,
      apiKey: encryptSecret(apiKey) ?? apiKey,
      secretKey: encryptSecret(secretKey) ?? secretKey,
      password: password ? encryptSecret(password) ?? password : undefined,
      owner: {
        connect: {
          id: ctx.user.id,
        },
      },
    },
  });

  const { valid } = await checkExchangeCredentials(exchangeAccount);
  exchangeAccount = await xprisma.exchangeAccount.update({
    where: {
      id: exchangeAccount.id,
    },
    data: {
      expired: !valid,
    },
  });

  await eventBus.emit("onExchangeAccountCreated", exchangeAccount);

  return exchangeAccount;
}
