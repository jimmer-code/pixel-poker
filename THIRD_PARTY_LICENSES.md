# 第三方许可证

本项目以 AGPL-3.0-only 发布。引入的每个运行时依赖都在这里登记：名称、版本、许可证、用途、来源链接。

| 依赖 | 版本 | 许可证 | 用途 | 来源 |
|---|---|---|---|---|
| @pokertools/evaluator | 2.1.0 | MIT | 牌力评估（5/6/7 张查表，适配层 `packages/evaluator/src/evaluate.ts` 内唯一调用点） | https://github.com/aaurelions/pokertools/tree/main/packages/evaluator |
| zod | 4.6.7 | MIT | 联机协议消息的运行时校验（`packages/protocol`） | https://github.com/colinhacks/zod |
| fastify | 5.12.8 | MIT | 房间服务器 HTTP 框架（`apps/server`） | https://github.com/fastify/fastify |
| ws | 8.22.1 | MIT | WebSocket 服务器（`apps/server`） | https://github.com/websockets/ws |
| tsx | 4.23.15 | MIT | 直接运行 TS（`apps/server` 的 start 命令；仓库内 TS 包不经构建直接导出） | https://github.com/privatenumber/tsx |
