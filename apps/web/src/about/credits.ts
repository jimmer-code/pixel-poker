// 关于页的署名数据。来源只有 THIRD_PARTY_LICENSES.md 和 data/preflop/README.md，
// 不改写上游版本 / 作者 / 许可；仓库公开后只需要替换 SOURCE_URL。

// TODO: 仓库还没公开，先占位；公开后换成实际 GitHub 地址（记得同步 AGENTS.md / PLAN）。
export const SOURCE_URL = "https://github.com/";

export const PREFLOP_DATA = {
  name: "Leakproof Preflop Ranges",
  version: "1.0.0",
  author: "Leakproof（a-hanamoto）",
  repoUrl: "https://github.com/a-hanamoto/leakproof-preflop-ranges",
  license: "CC BY 4.0",
  licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
  changes:
    "本应用对其格式做了转换：上游 nodes.json 机器转换为自己的 PreflopTable JSON，动作名映射为 fold/call/raise/allin，定尺加注记为 raiseSizeBb，频率原样转录。",
} as const;

export const SOLVER = {
  name: "postflop-solver",
  license: "AGPL-3.0-or-later",
  repoUrl: "https://github.com/b-inary/postflop-solver",
  note: "翻后 GTO 求解引擎，vendored 在 solver/vendor/，编进原生批量 CLI 和浏览器 WASM。",
} as const;

export interface RuntimeDependency {
  name: string;
  version: string;
  license: string;
  use: string;
  url: string;
}

/** THIRD_PARTY_LICENSES.md 里除上面两项署名之外的运行时依赖。 */
export const RUNTIME_DEPENDENCIES: readonly RuntimeDependency[] = [
  {
    name: "@pokertools/evaluator",
    version: "2.1.0",
    license: "MIT",
    use: "牌力评估（5/6/7 张查表）",
    url: "https://github.com/aaurelions/pokertools/tree/main/packages/evaluator",
  },
  {
    name: "yaml",
    version: "2.x",
    license: "MIT",
    use: "下注树 YAML 解析（@pp/solver）",
    url: "https://github.com/eemeli/yaml",
  },
  {
    name: "serde / serde_json / serde_yaml / once_cell / regex / rayon / wasm-bindgen",
    version: "见 solver/Cargo.lock",
    license: "MIT / Apache-2.0",
    use: "求解器各 crate 的支撑依赖，编进原生 CLI 与 WASM 产物",
    url: "https://crates.io",
  },
  {
    name: "zod",
    version: "4.6.7",
    license: "MIT",
    use: "联机协议消息的运行时校验（@pp/protocol）",
    url: "https://github.com/colinhacks/zod",
  },
  {
    name: "fastify",
    version: "5.12.8",
    license: "MIT",
    use: "房间服务器 HTTP 框架（apps/server）",
    url: "https://github.com/fastify/fastify",
  },
  {
    name: "ws",
    version: "8.22.1",
    license: "MIT",
    use: "WebSocket 服务器（apps/server）",
    url: "https://github.com/websockets/ws",
  },
  {
    name: "tsx",
    version: "4.23.15",
    license: "MIT",
    use: "直接运行 TS（apps/server 的 start 命令）",
    url: "https://github.com/privatenumber/tsx",
  },
  {
    name: "marked",
    version: "18.2.0",
    license: "MIT",
    use: "把 docs/handbook/*.md 渲染成《扑克手册》阅读页",
    url: "https://github.com/markedjs/marked",
  },
  {
    name: "React",
    version: "19.2.x",
    license: "MIT",
    use: "前端菜单、设置、操作区、结算面板",
    url: "https://react.dev",
  },
  {
    name: "react-dom",
    version: "19.2.x",
    license: "MIT",
    use: "React DOM 渲染",
    url: "https://react.dev",
  },
  {
    name: "PixiJS",
    version: "8.22.x",
    license: "MIT",
    use: "像素牌桌 WebGL 渲染（apps/web）",
    url: "https://pixijs.com",
  },
  {
    name: "Fusion Pixel Font",
    version: "12px（fusion-pixel-12px-zh_hans）",
    license: "SIL OFL 1.1",
    use: "像素字体，随前端分发于 apps/web/public/fonts/",
    url: "https://github.com/TakWolf/fusion-pixel-font",
  },
  {
    name: "half / flate2",
    version: "见 solver/Cargo.lock",
    license: "MIT / Apache-2.0",
    use: "解库 float16 量化与 gzip 压缩（solver/core、solver/batch）",
    url: "https://crates.io",
  },
];
