// web/lib/db.ts
// web 侧 PG 连接池（单例，Next.js 进程内共享）
// 懒加载：build 时不创建连接池，运行时首次访问才创建

import pg from "pg";

declare global {
  // eslint-disable-next-line no-var
  var __pgPool: pg.Pool | undefined;
}

function createPool(): pg.Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL 未设置");
  }
  return new pg.Pool({ connectionString, max: 10 });
}

// Proxy 懒加载：build 时不触发连接池创建，运行时首次访问 pool.query() 才创建
export const pool: pg.Pool = new Proxy({} as pg.Pool, {
  get(_target, prop) {
    if (!globalThis.__pgPool) {
      globalThis.__pgPool = createPool();
    }
    const value = (globalThis.__pgPool as any)[prop];
    return typeof value === "function" ? value.bind(globalThis.__pgPool) : value;
  },
});
