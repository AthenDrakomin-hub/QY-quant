/**
 * Copyright 2024 bludnic
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 *
 * Repository URL: https://github.com/bludnic/opentrader
 */
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "./seed-crypto.mjs";

const prisma = new PrismaClient();

async function main() {
  const user = await prisma.user.upsert({
    where: {
      id: 1,
    },
    update: {
      role: "Admin",
    },
    create: {
      email: "onboarding@opentrader.pro",
      displayName: "Open Trader",
      role: "Admin",
      // ===== QY-quant SaaS：管理员默认终身会员 + 强默认密码 =====
      // 默认密码 admin12345，部署后请立即登录修改
      passwordHash: hashPassword(process.env.ADMIN_SEED_PASSWORD || "admin12345"),
      isLifetime: true,
      vipExpireAt: null,
      maxBots: 50,
      registeredAt: new Date(),
      // ===== SaaS 字段结束 =====
    },
  });
  console.log(`👤 Created user "${user.email}"`);
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
