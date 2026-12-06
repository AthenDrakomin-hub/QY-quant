import { xprisma, encryptSecret } from "@opentrader/db";
import { checkExchangeCredentials } from "../../../../utils/exchange-account.js";
import type { Context } from "../../../../utils/context.js";
import type { TUpdateExchangeAccountInputSchema } from "./schema.js";
import { eventBus } from "@opentrader/event-bus";

type Options = {
  ctx: {
    user: NonNullable<Context["user"]>;
  };
  input: TUpdateExchangeAccountInputSchema;
};

export async function updateExchangeAccount({ input, ctx }: Options) {
  // ===== QY-quant SaaS：更新时 API 密钥落库前加密 =====
  const { apiKey, secretKey, password, ...restBody } = input.body as Record<
    string,
    unknown
  >;
  const data: Record<string, unknown> = {
    ...restBody,
    apiKey: apiKey !== undefined ? encryptSecret(apiKey as string) ?? apiKey : undefined,
    secretKey:
      secretKey !== undefined
        ? encryptSecret(secretKey as string) ?? secretKey
        : undefined,
    password:
      password !== undefined ? encryptSecret(password as string) ?? password : undefined,
  };
  let exchangeAccount = await xprisma.exchangeAccount.update({
    where: {
      id: input.id,
      ownerId: ctx.user.id,
    },
    data: data as never,
  });

  // It's important to trigger the event before checking the credentials
  // to invalidate the cache of ExchangeProvider.
  await eventBus.emit("onExchangeAccountUpdated", exchangeAccount);

  const { valid } = await checkExchangeCredentials(exchangeAccount);
  exchangeAccount = await xprisma.exchangeAccount.update({
    where: {
      id: exchangeAccount.id,
    },
    data: {
      expired: !valid,
    },
  });

  return exchangeAccount;
}
