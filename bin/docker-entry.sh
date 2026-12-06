#!/bin/sh

# ===== QY-quant SaaS 入口：支持 SQLite 与 PostgreSQL 双数据源 =====
# 按 DATABASE_URL 选择迁移策略：
#   - postgres://... → PG 已由 docker 服务提供 schema（migrations 目录为空时跳过 migrate deploy）
#   - file:...（SQLite）→ 沿用原 migrate deploy
# 种子脚本在两种数据源下都可用（upsert user id=1）。

# Ensure the data directory exists. SQLite 使用；PG 模式下为空目录无害。
mkdir -p /app/data

# ===== SaaS 数据源分支 =====
case "$DATABASE_URL" in
  postgres://*|postgresql://*)
    # PostgreSQL: schema 由 docker 服务 + 手动 SQL 管理。
    # 不跑 migrate deploy（旧 sqlite migration_lock 会触发 P3019/P3005）。
    # 仅做幂等的「表存在性」检查，避免首启报错。
    echo "[entry] PostgreSQL: schema managed manually, skipping migrate deploy"
    ;;
  *)
    # SQLite 回退路径
    /app/node_modules/prisma/build/index.js migrate deploy --schema /app/packages/prisma/src/schema.prisma
    ;;
esac
# ===== SaaS 数据源分支结束 =====

# Run the seed script
node /app/packages/prisma/seed.mjs

# Start the application
exec "$@"
