import { CronJob } from "cron";
import { xprisma } from "@opentrader/db";
import { logger } from "@opentrader/logger";

// ===== QY-quant SaaS：到期会员「仅平仓」定时巡检 =====
//
// 每 5 分钟扫描一次：找出 vipExpireAt < now 且 isLifetime=false 的用户，
// 把他们所有 enabled 的机器人置为「仅平仓」状态（closeOnly）。
// 不强制市价平仓——机器人照常挂单/撤单，但只接受卖出/平仓方向，
// 不再开新仓，等自然成交后自动停止。
//
// 这是软停机（close-only），不是 stopEnabledBots() 的硬停机。
// ===== SaaS 到期巡检开始 =====

export interface CloseOnlyJobOptions {
  /** 是否立即跑一次（默认 false，等第一个 5 分钟周期） */
  runOnBoot?: boolean;
}

/**
 * 把指定用户的所有启用机器人切到 closeOnly 模式。
 * 实现：Bot.state JSON 里写 { closeOnly: true }，bot 模板据此拒绝开仓、只平仓。
 * 这里不做市价全平，由模板在 nextCandle 时识别 closeOnly 后逐步撤买单、保留卖单。
 */
async function enforceCloseOnlyForUser(userId: number): Promise<void> {
  const bots = await xprisma.bot.custom.findMany({
    where: { ownerId: userId, enabled: true },
  });
  if (bots.length === 0) return;

  for (const bot of bots) {
    let state: Record<string, unknown> = {};
    try {
      state = bot.state ? JSON.parse(bot.state) : {};
    } catch {
      state = {};
    }
    state.closeOnly = true;
    state.closeOnlyReason = "membership-expired";
    state.closeOnlySince = new Date().toISOString();

    await xprisma.bot.custom.update({
      where: { id: bot.id },
      data: { state: JSON.stringify(state) },
    });
    logger.warn(
      `[SaaS] Bot [id=${bot.id} name=${bot.name}] owner=${userId} switched to close-only (membership expired)`,
    );
  }
}

/**
 * 找出所有「已到期」用户（非终身且 vipExpireAt < now 或为 null 且有启用机器人），
 * 对其执行仅平仓。
 */
export async function sweepExpiredMembers(): Promise<number> {
  const now = new Date();

  // 到期条件：isLifetime=false 且 (vipExpireAt 为空 或 已过期)。
  // 注意：注册用户默认 vipExpireAt=null 且 isLifetime=false——
  // 这类用户从未兑换卡密，本就不该有启用机器人；若真有，也按到期处理。
  const expiredUsers = await xprisma.user.findMany({
    where: {
      isLifetime: false,
      OR: [{ vipExpireAt: null }, { vipExpireAt: { lt: now } }],
    },
    select: { id: true, email: true },
  });

  let affected = 0;
  for (const user of expiredUsers) {
    const hasEnabled = await xprisma.bot.count({
      where: { ownerId: user.id, enabled: true },
    });
    if (hasEnabled === 0) continue;
    await enforceCloseOnlyForUser(user.id);
    affected += 1;
    logger.warn(
      `[SaaS] Member ${user.email} (id=${user.id}) expired — ${hasEnabled} bot(s) set to close-only`,
    );
  }

  if (affected > 0) {
    logger.info(`[SaaS] Expired-member sweep: ${affected} account(s) switched to close-only`);
  }
  return affected;
}

/**
 * 启动 5 分钟周期巡检。返回停止函数（shutdown 时调用，避免泄漏 timer）。
 */
export function startExpiredMemberSweeper(
  options: CloseOnlyJobOptions = {},
): () => void {
  const job = new CronJob("*/5 * * * *", async () => {
    try {
      await sweepExpiredMembers();
    } catch (err) {
      logger.error(`[SaaS] Expired-member sweep failed: ${String(err)}`);
    }
  });
  job.start();

  // runOnBoot: 启动时立即扫一次（fire-and-forget，不阻塞 boot）
  if (options.runOnBoot) {
    void (async () => {
      try {
        await sweepExpiredMembers();
      } catch (err) {
        logger.error(`[SaaS] Boot sweep failed: ${String(err)}`);
      }
    })();
  }

  logger.info("[SaaS] Expired-member sweeper started (every 5 min, close-only mode)");

  return () => {
    job.stop();
    logger.info("[SaaS] Expired-member sweeper stopped");
  };
}

// ===== SaaS 到期巡检结束 =====
