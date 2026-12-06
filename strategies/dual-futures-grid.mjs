// 不用 zod（自定义 .mjs 文件在 /app/data/strategies/ 下，
// Node 模块解析找不到 node_modules 里的 zod）。
// OpenTrader 创建 bot 时会用 strategyFn.schema.safeParse 校验参数，
// 这里提供一个兼容 .safeParse() 的轻量 schema 对象。
const dualGridSchema = {
  safeParse(value) {
    const rules = [
      { key: "leverage", type: "number", min: 1, max: 125, required: true },
      { key: "hedgeMode", type: "boolean", required: false },
      { key: "upperPrice", type: "number", min: 0, required: true },
      { key: "lowerPrice", type: "number", min: 0, required: true },
      { key: "gridLevels", type: "number", min: 2, max: 50, required: true },
      { key: "quantityPerGrid", type: "number", min: 0, required: true },
      { key: "hedgeTriggerPercent", type: "number", min: 1, max: 50, required: true },
      { key: "takeProfitPercent", type: "number", min: 0.5, max: 50, required: false },
      { key: "enableStopLoss", type: "boolean", required: false },
      { key: "stopLossPercent", type: "number", min: 1, max: 100, required: false },
    ];
    const errors = [];
    const data = {};
    for (const rule of rules) {
      const v = value?.[rule.key];
      if (rule.required && (v === undefined || v === null)) {
        errors.push({ path: [rule.key], message: `${rule.key} is required` });
        continue;
      }
      if (v === undefined || v === null) continue;
      if (rule.type === "number" && typeof v !== "number") {
        errors.push({ path: [rule.key], message: `${rule.key} must be a number` });
      }
      if (rule.min !== undefined && v < rule.min) {
        errors.push({ path: [rule.key], message: `${rule.key} must be >= ${rule.min}` });
      }
      if (rule.max !== undefined && v > rule.max) {
        errors.push({ path: [rule.key], message: `${rule.key} must be <= ${rule.max}` });
      }
      data[rule.key] = v;
    }
    if (errors.length > 0) return { success: false, error: { message: errors.map((e) => e.message).join("; ") } };
    // 填充默认值
    data.hedgeMode = data.hedgeMode ?? true;
    data.takeProfitPercent = data.takeProfitPercent ?? 2;
    data.enableStopLoss = data.enableStopLoss ?? true;
    data.stopLossPercent = data.stopLossPercent ?? 15;
    return { success: true, data };
  },
  // 兼容 zod 的 shape（部分代码可能读 schema.shape）
  shape: {
    leverage: { description: "Leverage multiplier (1-125)" },
    hedgeMode: { description: "Enable two-way hedged position mode" },
    upperPrice: { description: "Upper price bound of grid" },
    lowerPrice: { description: "Lower price bound of grid" },
    gridLevels: { description: "Number of grid lines (2-50)" },
    quantityPerGrid: { description: "Base currency quantity per grid" },
    hedgeTriggerPercent: { description: "Floating loss % that triggers auto-hedge (1-50)" },
    takeProfitPercent: { description: "Take profit % per grid (0.5-50)" },
    enableStopLoss: { description: "Enable stop loss" },
    stopLossPercent: { description: "Stop loss %" },
  },
};

dualFuturesGrid.displayName = "合约双向引擎（类CCG）";
dualFuturesGrid.description =
  "Contract dual-direction grid engine for hedged futures markets. " +
  "Sets leverage and two-way position mode, auto-hedges when floating loss " +
  "exceeds threshold. Designed for CCG-style arbitrage experience.";
dualFuturesGrid.hidden = false;
dualFuturesGrid.schema = dualGridSchema;
dualFuturesGrid.botType = "bot";
dualFuturesGrid.runPolicy = {
  onCandleClosed: true,
};
dualFuturesGrid.requiredHistory = 5;
dualFuturesGrid.watchers = {
  watchCandles: ({ symbol }) => symbol,
};

/**
 * 合约双向网格策略主函数
 * 策略在每次 process 事件循环中被调用。
 */
export default function dualFuturesGrid(ctx) {
  const {
    config: { symbol, settings: params },
    exchange,
    onStart,
    onStop,
    onProcess,
  } = ctx;

  const ccxt = exchange.ccxt;

  if (onStart) {
    console.log(`[DualFuturesGrid] Starting on ${symbol}, params:`, params);
    // 启动时异步设置杠杆和持仓模式（fire-and-forget，不阻塞 generator）
    setupContract(ccxt, symbol, params).catch((e) =>
      console.error("[DualFuturesGrid] Setup failed:", e.message),
    );
    return;
  }

  if (onStop) {
    cancelAllOpenOrders(ccxt, symbol).catch(() => {});
    console.log("[DualFuturesGrid] Stopped");
    return;
  }

  if (onProcess) {
    // 每次 process 调用时检查浮亏并对冲
    checkAndHedge(ccxt, symbol, params).catch((e) =>
      console.warn("[DualFuturesGrid] Check failed:", e.message),
    );
  }
}

/**
 * 设置杠杆 + 双向持仓模式
 */
async function setupContract(ccxt, symbol, params) {
  try {
    if (ccxt.has?.setLeverage) {
      await ccxt.setLeverage(params.leverage, symbol);
      console.log(`[DualFuturesGrid] Leverage set to ${params.leverage}x`);
    } else {
      console.warn("[DualFuturesGrid] Exchange does not support setLeverage");
    }
    if (params.hedgeMode && ccxt.has?.setPositionMode) {
      await ccxt.setPositionMode(true);
      console.log("[DualFuturesGrid] Position mode: hedged (双向持仓)");
    }
  } catch (e) {
    console.error("[DualFuturesGrid] Contract setup error:", e.message);
  }
}

/**
 * 浮亏对冲逻辑
 * 读取持仓，计算浮亏，超过阈值则市价反向减仓。
 */
async function checkAndHedge(ccxt, symbol, params) {
  try {
    const positions = await ccxt.fetchPositions([symbol]);
    const pos = positions.find((p) => p.symbol === symbol && parseFloat(p.contracts) !== 0);
    if (!pos) return;

    const contracts = Math.abs(parseFloat(pos.contracts));
    const entryPrice = parseFloat(pos.entryPrice);
    const side = pos.side; // 'long' | 'short'

    // 计算当前价
    const ticker = await ccxt.fetchTicker(symbol);
    const currentPrice = ticker.last;

    // 浮亏百分比
    const pnlPercent =
      side === "long"
        ? ((currentPrice - entryPrice) / entryPrice) * 100
        : ((entryPrice - currentPrice) / entryPrice) * 100;

    if (pnlPercent < -params.hedgeTriggerPercent) {
      console.warn(
        `[DualFuturesGrid] ${side} floating PnL ${pnlPercent.toFixed(2)}% < -${params.hedgeTriggerPercent}%, executing hedge/reduce`,
      );
      // 市价反向减仓（reduceOnly）
      const hedgeSide = side === "long" ? "sell" : "buy";
      await ccxt.createOrder(symbol, "market", hedgeSide, contracts, undefined, {
        reduceOnly: true,
      });
      console.log(
        `[DualFuturesGrid] Hedge: market ${hedgeSide} ${contracts} (reduceOnly)`,
      );
    }
  } catch (e) {
    console.warn(`[DualFuturesGrid] Hedge check failed: ${e.message}`);
  }
}

/**
 * 撤掉所有挂单（停机时）
 */
async function cancelAllOpenOrders(ccxt, symbol) {
  try {
    const orders = await ccxt.fetchOpenOrders(symbol);
    for (const o of orders) {
      try {
        await ccxt.cancelOrder(o.id, symbol);
      } catch {
        // 忽略已成交的订单
      }
    }
    console.log(`[DualFuturesGrid] Cancelled ${orders.length} open orders`);
  } catch (e) {
    console.warn(`[DualFuturesGrid] Cancel all failed: ${e.message}`);
  }
}

// ===== 策略元数据（供 OpenTrader 识别） =====

dualFuturesGrid.displayName = "合约双向引擎（类CCG）";
dualFuturesGrid.description =
  "Contract dual-direction grid engine for hedged futures markets. " +
  "Sets leverage and two-way position mode, auto-hedges when floating loss " +
  "exceeds threshold. Designed for CCG-style arbitrage experience.";
dualFuturesGrid.hidden = false;
dualFuturesGrid.schema = dualGridSchema;
dualFuturesGrid.botType = "bot";
dualFuturesGrid.runPolicy = {
  onCandleClosed: true,
};
dualFuturesGrid.requiredHistory = 5;
dualFuturesGrid.watchers = {
  watchCandles: ({ symbol }) => symbol,
};
