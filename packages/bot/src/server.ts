import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import fastifyCors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import { fastifyTRPCPlugin } from "@trpc/server/adapters/fastify";
import { appRouter } from "@opentrader/trpc";
import { createContext } from "./trpc.js";
// ===== QY-quant SaaS 独立页面 =====
import { registerSaasPages } from "./saas-pages.js";
// ===== SaaS 独立页面导入结束 =====

// Path to the current file
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export type CreateServerOptions = {
  frontendDistPath: string;
  port: number;
  host: string;
};

/**
 * Creates and configures a Fastify server instance with specified options.
 *
 * @param params - The options for creating the server.
 */
export const createServer = (params: CreateServerOptions) => {
  const fastify = Fastify({
    logger: false, // Set to true to enable logging
    maxParamLength: 1000,
  });
  const staticDir = path.join(__dirname, params.frontendDistPath);

  fastify.register(fastifyCors, {
    origin: true,
  });

  // ===== QY-quant SaaS：注册 /login /register /admin 独立页（先于静态兜底）=====
  registerSaasPages(fastify);
  // ===== SaaS 独立页注册结束 =====

  fastify.register(fastifyStatic, {
    root: staticDir,
    prefix: "/", // optional: default '/'
  });

  fastify.register(fastifyTRPCPlugin, {
    prefix: "/api/trpc",
    trpcOptions: {
      router: appRouter,
      createContext,
    },
  });

  return {
    app: fastify,
    server: fastify.server,
    listen: async () => {
      await fastify.listen({ port: params.port, host: params.host });
    },
    close: async () => {
      await fastify.close();
    },
  };
};
