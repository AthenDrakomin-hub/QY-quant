import {
  publicProcedure,
  authorizedProcedure,
} from "../../../procedures.js";
import { router } from "../../../trpc.js";
import {
  registerHandler,
  loginHandler,
  meHandler,
  redeemHandler,
  statusHandler,
  generateCodesHandler,
} from "./handler.js";
import {
  registerSchema,
  loginSchema,
  redeemSchema,
  generateCodesSchema,
} from "./schema.js";

// ===== QY-quant SaaS 认证路由 =====
// register / login 公开;  me / redeem / status 需登录态。
export const authRouter = router({
  register: publicProcedure.input(registerSchema).mutation(registerHandler),

  login: publicProcedure.input(loginSchema).mutation(loginHandler),

  me: authorizedProcedure.query(meHandler),

  redeem: authorizedProcedure.input(redeemSchema).mutation(redeemHandler),

  status: authorizedProcedure.query(statusHandler),

  // 管理员：批量生成卡密 + CSV
  generateCodes: authorizedProcedure
    .input(generateCodesSchema)
    .mutation(generateCodesHandler),
});

// ===== SaaS 认证路由结束 =====
