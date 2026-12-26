# CinaCLI 实施方案

**状态**　2026-12-25 · 设计基线。当前本地候选版本的覆盖范围和验证结果见[验收记录](verification.zh-CN.md)。

建议以仓库名 `cinacli` 为准，产品写作 **CinaCLI**，主命令用 `cina`，同时提供 `cinacli` 同入口别名。本次需求中的 `cinali` 按同一项目处理。npm 包名暂拟 `@cinagroup/cli`，发布前核实组织权限、包名和可执行文件冲突。

**核心决策**　用一个可离线发现命令的 CLI，配合四个独立的平台适配器。共用参数、帮助、输出和错误处理，保留每个平台的授权和业务规则。首版直连各自正式支持的协议，不增设集中转发用户密钥的网关。

| 评审问题 | 建议 |
| --- | --- |
| 第一个版本能做什么 | 在无账号环境下完成 Auth 发现、Seek 访问诊断、Token 模型发现和 Shop 商品浏览，共 9 条平台命令 |
| 用户登录一次能否调用四个平台 | 当前不能。一个 profile 管理多套凭据，调用前只取目标操作允许的那一套 |
| 怎样交付真正可用的 Seek 功能 | 在启用外部 MCP 的试点实例验收工作区、应用和源码读取。主线只有访问诊断时，明确标注支持程度 |
| 怎样控制付费与业务写入 | 按操作和角色独立启用推理、提案、商品变更、客服转接与消息、履约等能力，默认关闭。先预览，显式确认后才发送 |
| 怎样扩展 | 每条业务命令有稳定操作 ID、接口依据、输入输出模型和策略。生成普通命令，单独维护授权、流式和多步工作流 |

**完整范围**　共 126 条平台命令，CinaAuth 5 条，CinaSeek 8 条，CinaToken 7 条，CinaShop 106 条。首个公开版本与全量规划分开验收。商城在 M1 之后可以优先推进 S1 的后台、供应商和客服，独立于 Seek 试点。

配套阅读见[四平台接入契约](platform-contracts.zh-CN.md)、[CinaShop 多角色实施方案](shop-roles.zh-CN.md)与[命令规划清单](operations.plan.json)。本文保留设计过程和分期目标。当前可运行的示例见[命令参考](commands.md)。

## 1. 面向谁，怎样使用

- **终端用户**先按意图检索，再按帮助选择参数。默认中文说明，命令名、字段、错误码不随语言改变。
- **开发者和 CI**固定版本、profile 和输出契约。只为作业注入一个有明确用途的凭据。非交互模式不打开浏览器、不弹出确认、不自动改用其他身份。
- **AI Agent**先读取本地命令说明和输入约束，再由宿主明确授权调用。查询结果、源码、模型文本与商品描述都作为数据处理。
- **运营人员**通过独立命令区分平台管理、供应商、客服、买家、移动工作台、门店、配送和第三方应用。高风险操作只在指定环境、指定主体和指定资源上执行。

### 1.1 一次完整的使用过程

先用第 4 节的无密钥配置模板填入实际测试地址，保存为 `sandbox.json`。通过 `profile add` 导入个人配置目录。后续命令使用已选环境。CI 必须显式选择环境。

```sh
cina profile add sandbox --file ./sandbox.json
cina profile use sandbox
cina doctor
cina cli search "查询公开模型"
cina schema token catalog list
cina auth discover
cina seek status
cina token catalog list --route-groups default,free
cina shop products list --keyword "扳手" --page 1 --limit 10
```

需要账户信息时逐项授权。下面三组操作互不依赖，远端资源均取自各自平台。

```sh
cina auth login
cina auth whoami

# 从密钥管理工具通过标准输入保存用户 Key，或由 CI 直接注入指定环境变量
cina credentials set token-user --stdin < "$TOKEN_USER_KEY_FILE"
cina token me
cina token models list --kind all

# 仅限已开启外部访问的 Seek 实例，个人配置还须启用 seekMcp
cina seek login --access source
cina seek workspaces list
cina seek outputs find --workspace "$WORKSPACE_ID" --query "项目笔记"
cina seek files list --workspace "$WORKSPACE_ID" --workpiece 0
cina seek files read --workspace "$WORKSPACE_ID" --workpiece 0 --base "$COMMIT" --path README.md
```

M4 的商品下架示例要求测试应用具备相应权限，且 `sandbox` 已启用 `shopVisibility` 并注入 `CINA_SHOP_APP_SECRET`。运营人员先登录并核对商品 ID 与环境，再预览下架操作。执行时保留相同参数和 UUID。若服务端结果不明确，按第 5 节核对，禁止换一个 UUID 盲目重发。

```sh
cina shop partner login --profile sandbox
cina shop partner products get 123 --profile sandbox
cina shop partner products set-visibility 123 --visible false --request-id "$UUID_V4" --profile sandbox --dry-run
cina shop partner products set-visibility 123 --visible false --request-id "$UUID_V4" --profile sandbox --yes
```

### 1.2 命令约定

业务路径采用 `cina <平台> [身份域] <资源> <动作> [标识] [选项]`。标识唯一时用位置参数，复合标识始终保留名字。单一工作流可用短动词，如 `auth login`、`token chat`。拒绝未知参数、重复标量、互斥参数和多余位置参数。禁止根据拼写相近程度自动执行建议。

| 通用命令 | 行为 |
| --- | --- |
| `cina --help`、`cina <路径> --help`、`cina --version` | 离线展示入口、命令示例、需要的凭据、风险、分页和退出码 |
| `cina cli search "<描述>" [--platform shop]` | 本地按路径、中文别名、摘要、参数排序，最多 5 项。返回命令、简介、风险和所需能力 |
| `cina schema <路径...>` | 输出稳定 ID、版本、参数、JSON Schema、结果结构、所需权限、是否可预览、风险和示例 |
| `cina tools [--platform token]` | 导出本版本允许的 MCP 工具定义。仅产生清单，不启动服务器，不向远端注册工具 |
| `cina completion <bash\|zsh\|fish\|powershell>` | 从元数据生成补全脚本到标准输出，不改 shell 配置 |
| `cina profile add <名称> --file <路径>`、`update <名称> --file <路径>`、`list`、`show [名称]`、`use <名称>` | 管理非敏感配置，校验 origin 和功能开关。添加重名配置失败。更新时展示差异并确认，变更身份边界后原凭据失效。切换不复制凭据 |
| `cina credentials set <槽位> --stdin`、`status`、`forget <槽位>` | 导入指定类型的密钥、查看来源和有效期、删除本机记录。不可读取明文。OAuth 令牌由授权流程写入 |
| `cina doctor [--platform <名称>] [--online]` | 默认检查配置、密钥存储可用性和版本。在线模式只调用公开发现或诊断接口，不访问订单、源码、推理或会产生浏览记录的接口 |

通用选项包括 `--profile`、`--format json|table`、`--quiet`、`--no-input`、`--timeout-ms`、`--lang zh-CN|en`。仅支持相应行为的命令接受 `--dry-run`、`--yes`、`--stream` 和分页参数。`--quiet` 只关掉进度和提示。表格仅用于声明列定义的结果。帮助、版本和补全是纯文本接口。会话类命令与本地凭据操作不接受通用请求预览。

## 2. 从 cf 借鉴什么

研究对象为 [cinagroup/cf 固定提交](https://github.com/cinagroup/cf/tree/b4ac18de3f62baedd6a0ea10c8aed5508f6addea)。下表根据源码、架构说明和测试用例整理，右列为本项目决策。

| cf 中的实现依据 | CinaCLI 取舍 |
| --- | --- |
| [构建管线](https://github.com/cinagroup/cf/blob/b4ac18de3f62baedd6a0ea10c8aed5508f6addea/docs/architecture.md)用固定 OpenAPI 快照与 Forge 插件生成命令、操作定义和元数据 | 接受多种契约来源。先维护少量经过审查的本地定义与示例，未来有稳定 OpenAPI 时加导入器。避免引入 Cloudflare 产品语义和专用生成工具链 |
| [命令入口](https://github.com/cinagroup/cf/blob/b4ac18de3f62baedd6a0ea10c8aed5508f6addea/packages/cli/src/index.ts)延迟加载根命令，[手写注册表](https://github.com/cinagroup/cf/blob/b4ac18de3f62baedd6a0ea10c8aed5508f6addea/packages/cli/src/commands/hand-written.ts)集中声明覆盖项 | 启动只读轻量索引。选中平台后再载入适配器，登录、MCP 和流解析依赖继续按需加载。手写命令也要有完整的元数据 |
| [搜索实现](https://github.com/cinagroup/cf/blob/b4ac18de3f62baedd6a0ea10c8aed5508f6addea/packages/cli/src/commands/cli/search.ts)用 MiniSearch 返回前五项，[工具定义](https://github.com/cinagroup/cf/blob/b4ac18de3f62baedd6a0ea10c8aed5508f6addea/packages/cli/src/commands/tools.ts)读取命令元数据 | 本地索引加中文分词和同义词，对路径精确匹配加权。帮助、搜索、补全、Schema 和工具导出使用同一个目录，按用途筛选。搜索词不外发 |
| [输出约定](https://github.com/cinagroup/cf/blob/b4ac18de3f62baedd6a0ea10c8aed5508f6addea/packages/cli/src/lib/output.ts)区分脚本和交互显示，并将分页信息另行输出 | 保留 JSON 优先，四个平台的分页全部放在同一结果的 `meta` 中。脚本无需同时解析两个输出流 |
| [请求预览](https://github.com/cinagroup/cf/blob/b4ac18de3f62baedd6a0ea10c8aed5508f6addea/packages/cli/src/lib/dry-run.ts)与[脱敏测试](https://github.com/cinagroup/cf/blob/b4ac18de3f62baedd6a0ea10c8aed5508f6addea/packages/cli/src/__tests__/commands/dry-run-redaction.test.ts)覆盖结构化请求 | 预览走真实参数构造器，只展示安全字段。断言零网络、零密钥读取、零业务副作用 |
| [配置和开发约定](https://github.com/cinagroup/cf/blob/b4ac18de3f62baedd6a0ea10c8aed5508f6addea/AGENTS.md)强调生成物、类型和跨系统一致性 | 使用 JSON Schema 提供编辑器提示，首版不自动执行工作目录里的 TypeScript，不载入项目脚本、插件和 .env。暂不做打包部署、开发服务器、自更新和遥测 |

## 3. 实现结构

建议使用 pnpm workspace、TypeScript 严格模式、Node.js 24 与 26 测试矩阵、ESM 分块构建。采用 yargs 严格解析，Zod 校验输入和响应并输出 JSON Schema，MiniSearch 做检索，原生 fetch 与 AbortSignal 管理 HTTP。OIDC 用 oauth4webapi，MCP 用官方 TypeScript 客户端。密钥存储通过可替换接口接入系统凭据库。依赖在 M0 按三系统安装测试结果锁版，先只发布一个 CLI 包。

```text
packages/
  cli/          bin 入口、命令树、内置命令、帮助、交互、补全
  core/         profile、凭据接口、请求计划、超时、重试、错误和输出
  contracts/    操作定义、输入输出 Schema、来源版本、脱敏与权限策略
  platforms/
    auth/       OIDC 发现、登录事务、身份绑定
    seek/       Access 诊断、MCP OAuth、工具调用
    token/      公开目录、Proxy、Admin、SSE
    shop/       公开商城、OutAPI、后台、供应商、客服和普通用户各业务身份
  generator/    定义校验、命令与元数据生成、差异检查
fixtures/       合成请求与响应、协议服务、CLI 端到端样例
docs/           设计、生成的命令参考、兼容矩阵、发布记录
```

以上是拟建目录。平台模块可以依赖契约和核心，核心不能导入具体平台。CLI 在组合时把适配器注入核心。仓库之间只交换版本化契约和脱敏样例，已安装的 CLI 不依赖相邻仓库路径或线上下载的代码。

### 3.1 操作定义与生成

[规划清单](operations.plan.json)为拆解任务的输入。每个 `id` 对应一个不可复用的业务操作。共 91 条采用生成方式，35 条采用手写流程。清单的 `source` 表示目标协议或主要调用步骤，`featureGates` 表示需要启用的本地开关，`serverFlags` 是试点服务端前提，`requiredScopes` 是累计需要的 OAuth 范围。落地时将记录补全为类型化契约，指定来源提交与文件、请求与结果 Schema、字段映射、错误映射、分页、可预览字段、超时和契约测试。当前清单不具备直接发送请求的能力。

1. 固定上游版本。普通 HTTP 用明确方法和路径模板，OIDC 使用经过验证的发现文档，Seek 用已审查的工具名和 Schema。仅引入批准的操作，不能因服务新增路由就自动获得新命令。
2. 生成器验证命令路径、别名、ID、工具名和选项无冲突。路径占位符必须有输入映射，敏感字段必须声明投影规则。未标明认证、风险或重试策略时拒绝构建。
3. 用 `generated` 生成单步参数绑定和调用模块。用 `manual` 注册特殊工作流，按相同 ID 关联 Schema。手写逻辑仍走统一网络、权限和输出边界。注册项缺失、重复或覆盖失效均报错。
4. 输出 `_generated/`、`commands.json`、搜索词、分组 Schema 和参考文档。按 ID 固定顺序，无时间戳。生成到临时目录，校验通过才替换。产物纳入版本控制，CI 在无网络状态二次生成并检查差异，包括新增未跟踪文件。
5. 扩展平台时新增独立契约、凭据槽和适配器。以合成样例通过测试后再登记根命令。禁止用运行时远程工具描述直接改写本机命令目录。

### 3.2 一次调用经过的步骤

```text
argv → 严格解析 → 定位操作 → 读取指定 profile → 校验输入与功能开关
     → 构造请求计划 → dry-run 在此返回脱敏预览
     → 检查确认策略 → 取指定凭据 → 验证能力 → 发出请求
     → 校验 HTTP / MCP 与业务响应 → 挑选字段 → 格式化 → 退出码
```

`help/search/schema/tools/completion` 在读取 profile 前结束。请求计划分开记录目标来源、路径段、查询参数、请求体、作用范围和副作用。手写多步流程列出每一步，只在实际执行时解析动态目标。在线能力检查只能收窄静态权限。错误响应、异常、超时和 Ctrl+C 统一经顶层清理处理，适配器不能直接打印或退出进程。

## 4. 配置、认证与数据边界

### 4.1 环境配置

以下为 `sandbox.json` 的示意内容，使用保留示例域名。可只配一个平台。缺少某平台时，仅对应命令返回配置错误。示例关闭所有业务写入，开启前必须在个人配置中显式启用并完成对应服务端准入。

```json
{
  "version": 1,
  "environment": "sandbox",
  "endpoints": {
    "auth": "https://auth.example.com",
    "seek": "https://seek.example.com",
    "tokenProxy": "https://gateway.example.com",
    "tokenAdmin": "https://console.example.com",
    "shopStore": "https://store.example.com",
    "shopPartner": "https://partner.example.com",
    "shopAdmin": "https://admin.example.com",
    "shopSupplier": "https://supplier.example.com",
    "shopKefu": "https://support.example.com"
  },
  "auth": { "clientId": "registered-public-client-id" },
  "shop": { "appId": "registered-partner-app-id" },
  "features": {
    "seekMcp": false,
    "seekProposals": false,
    "tokenInference": false,
    "shopVisibility": false,
    "shopAdminWrites": false,
    "shopSupplierWrites": false,
    "shopKefuWrites": false,
    "shopKefuLive": false,
    "shopAssignments": false
  }
}
```

- profile 取值顺序为 `--profile` → `CINA_PROFILE` → 用户已选环境。CI 中的远端操作、计费、提案与商品写入要求显式 `--profile`。运行开始后冻结配置，禁止在一次任务里更换主体。未指定时绝不猜测生产环境。
- 个人目录采用 Linux 的 `$XDG_CONFIG_HOME/cina`（缺省 `~/.config/cina`）、macOS 的 `~/Library/Application Support/Cina` 和 Windows 的 `%APPDATA%\Cina`。配置文件原子写入，仅当前用户可写。在 POSIX 下目录 0700、文件 0600，在 Windows 下限制为当前用户 ACL。拒绝未知版本，迁移前备份非敏感配置。
- `profile add` 和 `profile update` 只接受显式提供的配置文件，显示目标和差异并要求确认。CI 由受信作业预置只读配置，不能从待测项目中导入凭据目标。只允许 HTTPS origin，拒绝用户信息、路径前缀、查询、片段及未知键。测试模式仅给显式回环地址放行 HTTP，不携带正式凭据。热切换目标地址需要重新绑定凭据。无任意 `--url`、`--header`、跳过 TLS 校验或透传 Cookie 的入口。
- 构造路径时逐段编码并拒绝点段、分隔符及双重编码歧义。网络层按操作限制 origin 和路径。带凭据的 HTTP 请求不跟随重定向。客服 WebSocket 只允许从已配置的 HTTPS origin 派生同主机同端口的 WSS 入口。OIDC 和 MCP 浏览器授权单独校验发行者、回调和资源，不把终端请求头带进浏览器。

### 4.2 凭据分区

| 槽位 | 来源 | 唯一允许的用途 |
| --- | --- | --- |
| `auth-oidc` | 浏览器授权并用 PKCE 换票 | 经确认的 CinaAuth UserInfo、令牌撤销等 OIDC 端点 |
| `seek-mcp` | 目标实例自己的 OAuth 授权 | 该实例的 `/mcp`，按授权应用和 scope 验证 |
| `token-user` | `credentials set` 或 `CINA_TOKEN_USER_KEY` | Token Proxy 的 `/v1/me`、`/v1/models`、已启用的推理 |
| `token-admin` | `credentials set` 或 `CINA_TOKEN_ADMIN_KEY` | 指定 Token Admin 的只读管理接口 |
| `shop-app` | `credentials set` 或 `CINA_SHOP_APP_SECRET` | 与 profile 内 appId 配对，仅用于 `/outapi/get_token` |
| `shop-out` | Shop 合作方登录或显式刷新，CI 可用 `CINA_SHOP_OUT_TOKEN` | 指定应用获准的 OutAPI 路由和刷新接口 |
| `shop-admin` | `shop admin login` | shopAdmin 的后台路由，包含管理员履约分配 |
| `shop-supplier` | `shop supplier login` | shopSupplier 的本店授权接口，绑定供应商和操作账号 |
| `shop-kefu` | `shop kefu login` | shopKefu 的客服路由与受支持的 WSS 握手，绑定客服主键和用户 UID |
| `shop-user` | `shop user login` | shopStore 的本人买家、移动工作台、门店及配送接口，各自复核资格。匿名目录仍不带凭据 |
| `none` | 不附加已有令牌 | 公开目录、匿名诊断、授权前发现或首次交互登录。首次登录的密码与验证码仅用于本次认证 |

在个人机器上使用系统钥匙串或凭据管理器，索引绑定 profile、环境、服务、精确 origin、凭据类型、客户端或应用 ID、主体或授权连接。换号时旧记录不继续使用。CI 中环境变量按槽位显式注入，覆盖仅在本进程生效，必须指定匹配的受信 profile。隔离不受信 PR 与生产密钥。不同部署的作业分开注入，不设通用 `CINA_TOKEN`。环境变量不可被 `forget` 删除，退出时说明来源仍然有效。

没有可用系统存储时，支持仅在当前进程使用已注入的密钥。需要跨命令保存会话的登录提前失败并给出恢复说明，不回退到明文文件。多个进程刷新同一记录时加锁、重新检查有效期、原子替换。持久化失败或刷新结果不明时标记需重新登录，不循环尝试。仅本地删除与远端撤销分别汇报。

### 4.3 隐私、授权和 Agent

- 默认零遥测，无自动更新探测。诊断仅含命令 ID、版本、耗时、阶段、结果码和安全追踪号。禁止记录原始参数、查询词、授权 URL、请求头、正文、Cookie、用户资料、订单详情、源码、提示词、补丁和堆栈中的敏感值。
- 输出采用字段白名单，分别定义业务结果、诊断和预览。用户显式要求的源码和模型文本仅进入对应结果流。终端表格和提示过滤控制字符。JSON 保留经过转义的数据，不把响应中的文本当指令、URL 跳转或 shell 代码执行。
- `tools` 初始只导出清单中 `exportByDefault=true` 的 6 项。名称由稳定 ID 转成 `cina_*`，仅附输入 Schema、摘要和只读提示。工具定义不接受主机、profile、凭据和确认参数。私有读取、登录、计费、订单和写入不可通过这个入口静默授权。若以后提供 MCP 服务端，另设宿主权限并对每次调用重新执行相同策略。
- 发布开关是附加限制。任何角色、ACL、工作区归属和计费校验都由上游最终裁决。禁止在四个平台间自动传递文件、订单、提示词或授权结果。首次跨平台协作只提供可审阅的数据投影与显式管道。

## 5. 请求执行与故障恢复

| 操作类别 | 执行规则 | 遇到失败 |
| --- | --- | --- |
| `read` 且标明 `bounded-read` | 公开发现、部分公开目录及少数无业务写入的读取 | 网络瞬断、408、429、502、503、504 最多另试两次，受总截止时间约束 |
| `probe`、`observed-read`、`private-read` 与其余读取 | 逐次调用。商品搜索可能产生历史记录，详情会记录访问，Seek 工具消耗配额 | 无自动重放。告知用户原因和剩余分页位置 |
| `session` | 仅显式登录、刷新或退出，限定目标槽位 | 不重放授权码，不把刷新超时当作旧会话仍有效 |
| `proposal` | 核对工作区、应用、基线版本、文件数与 requestId | 保持原授权、原参数、原 UUID 才可手工重试。基线改变须重新阅读 |
| `billable` | 展示模型、输出上限、目标和可能计费的提示。禁止自动回退到其他模型 | 流中断或请求已发出后超时，返回结果未知并提示查用量。禁止自动重发 |
| `mutation` | 逐条校验角色、单一业务目标和预期变化。上下架需显示可能受影响的购物车，转接与履约核对双方身份 | 先核对实际状态、回执或审计，仅在上游声明幂等时考虑同键手动重放。拒绝自动反向修改 |
| `realtime`、`message` | 客服进入实时会话或向指定对象发送单条文本。必须在本机交互确认 | 断线检查会话权限和历史，禁止自动重发。服务端保存与客户已读分别处理 |

**预览和确认**　已声明可预览的 HTTP、MCP 和 WebSocket 业务操作共用 `--dry-run`，输出操作 ID、环境、目标 origin、方法和路径模板或工具名、非敏感标识、影响类别、所需授权及尚未验证的条件。允许读取显式指定的本地输入并验证长度与结构。无联网、无读钥匙串、无刷新、无状态变更。关闭的业务开关允许离线预览并报告阻断原因。预览不能承诺价格、库存、归属和执行成功。

**执行门槛**　M4 与 S2、S3 的提案创建、计费和写入都要求功能开关、显式 profile、有效凭据与明确目标。TTY 显示操作摘要并确认。允许非交互执行的操作需要 `--yes`。S 阶段的实时会话、对外发消息、分配与履约提交及生产上下架要求交互确认，非交互模式直接拒绝。生产商品写入另要求 `--confirm-product <同一ID>`，不支持通配符或批量。`--yes` 不能绕过 ACL、缺失的幂等键或平台功能开关。会触发外部效果的参数修改后必须重新确认。

**请求预算**　建议一般操作总超时 15 秒，认证交互上限 5 分钟且不超过服务端期限，推理使用独立首包、空闲和总时限。重试加入指数退避与抖动，尊重 `Retry-After`。超过剩余预算时直接报告。401、403、冲突、业务拒绝、无效响应和输出开始后的流不自动重试。默认 JSON 响应按解压后 8 MiB 限制，特殊接口采用更窄预算并测试边界。中断时关闭监听端口、网络流、文件与锁，已经发出的写请求不能宣称已撤销。

**分页**　每次只取一页。Shop 常规列表使用 `page/limit/count`，客服会话、聊天、通知和履约待办分别按 cursor、upperId、通知游标和 after 续页，Seek 保留 `nextCursor` 或 `nextLine` 与基线，Token 全量列表不伪造服务端分页。后续若提供 `--all`，需限定页数、字节数与耗时，遇到重复游标、资源版本变化或中途失败须返回非零并保存恢复位置。首版不给订单或源码做自动批量拉取。

## 6. 输出与脚本契约

一般业务成功默认只在 stdout 写一个 UTF-8 JSON 文档。交互终端缩进，管道紧凑，不含 ANSI 控制码。空集合为成功。单次命令失败时 stdout 为空，stderr 在机器模式写一个错误文档，进度只在交互终端显示。机器模式用 `--no-input` 或 CI 环境启用。下例是合成验收样例。

```json
{
  "version": 1,
  "ok": true,
  "command": "shop.products.list",
  "data": [],
  "meta": { "profile": "sandbox", "page": 1, "limit": 10, "total": 0, "hasMore": false }
}
```

```json
{
  "version": 1,
  "ok": false,
  "command": "token.admin.models.list",
  "error": {
    "code": "PERMISSION_DENIED",
    "message": "当前管理密钥缺少 models.read 权限",
    "retryable": false,
    "httpStatus": 403,
    "requiredPermission": "models.read"
  }
}
```

`data` 为操作级稳定投影。`meta` 只保留必要分页、币种、基线、服务端安全追踪号和警告。金额保留精度与原币种，未知预算和无限额度按源契约保留空值。订单号、外部 ID 与游标按字符串处理，Seek 的 `workpieceId` 依契约为非负整数。未知附加字段可忽略，关键字段缺失或类型变化必须报错。Schema 同时描述业务结果和错误。主版本内只增可选字段，删除、改义或改类型须升级大版本并给迁移示例。

| 退出码 | 机器码示例 | 脚本处理 |
| --- | --- | --- |
| 0 | 成功 | 读取结果，空列表正常 |
| 1 | `INTERNAL` | 保留脱敏追踪号 |
| 2 | `INVALID_ARGUMENT`、`CONFIG_INVALID` | 修正参数或 profile |
| 3 | `AUTH_REQUIRED`、`AUTH_EXPIRED` | 用原平台重新授权 |
| 4 | `PERMISSION_DENIED`、`CONFIRMATION_REQUIRED` | 校验权限与明确授权，禁止换身份重试 |
| 5 | `NOT_FOUND`、`CAPABILITY_UNAVAILABLE` | 检查资源、环境或实例支持程度 |
| 6 | `CONFLICT`、`STALE_BASE`、`BUSINESS_REJECTED` | 重读状态并修正输入 |
| 7 | `RATE_LIMITED` | 尊重等待时间 |
| 8 | `TIMEOUT`、`NETWORK`、`UPSTREAM` | 按策略检查是否可以重试 |
| 9 | `CONTRACT_MISMATCH` | 停止消费，核对版本 |
| 10 | `OUTCOME_UNKNOWN`、`PARTIAL_RESULT` | 先核对回执、用量或已收到的片段 |
| 130 | `INTERRUPTED` | 用户中断，若请求已发出则附 `outcomeUnknown` |

`token chat --stream` 是独立的 NDJSON 契约。逐行输出带序号的 `start`、`delta` 与唯一终止事件 `done` 或 `error`。模型返回的文本保持为 JSON 字符串。上游流异常中断不得补造 `done`，已有输出时以错误事件和非零退出码结束。流开始前的错误使用一般 stderr 契约。信号强制中断或管道断开可能没有终止事件，消费端须检查退出码。

`shop kefu chat watch` 同样使用 NDJSON，事件包含会话类型、服务端标识、连接状态和本地序号，默认不含正文。断线后不能假设中间事件已全部收到。

## 7. 分期交付与工作量

按一名熟悉 TypeScript 和 OAuth 的工程师估算，包含实现、自动化测试和文档，外部客户端登记、环境审批、服务端改造与等待时间另计。阶段编号用于拆任务，实际发行版本以验收结果为准。

| 里程碑 | 新增平台命令 | 开发量 | 依赖和完成条件 |
| --- | ---: | ---: | --- |
| M0 基础设施 | 0 | 4–6 人日 | 安装包骨架、配置、策略、生成器、离线帮助、诊断、测试替身。用一个模拟操作验证从定义到执行的完整流程 |
| M1 公开接口，计划 0.1 | 9 | 4–6 人日 | 依赖 M0。四个根命令均可用，公开请求无凭据，Seek 能区分 Access 与 MCP。独立机器装包后能完成第 1 节首组示例 |
| M2 授权读取，计划 0.2 | 11 | 8–12 人日 | 依赖 M1 和各自测试账号。完成 Auth 登录与身份验证、Token 用户与管理读取、Shop 第三方会话与读取。跨环境及跨凭据误用测试全部通过 |
| M3 Seek 试点，计划 0.3 | 5 | 5–8 人日 | 依赖 M1、可复用 OAuth 组件和已开放的测试实例。两账号隔离、工具动态收窄、基线一致和撤销测试通过 |
| M4 分项启用，计划 0.4 | 4 | 6–10 人日 | 推理和商品上下架各依赖 M2，提案创建与查询依赖 M3。分别通过付费中断、同键重放、拒绝导入与回滚验收 |
| S1 商城员工登录与读取 | 63 | 14–20 人日 | 复用 M1 基础和 M2 的密钥库接口。后台、供应商、客服各自通过身份和数据隔离测试，可分批发布 |
| S2 商城运营与客服交互 | 8 | 8–12 人日 | 依赖对应 S1 身份。按角色启用商品与备注写入、通知已读、客服转接、实时会话和消息发送 |
| S3 商城工作台与分配履约 | 26 | 10–16 人日 | 普通用户、买家、移动工作台、配送和门店查询可单独交付。跨角色分配需 S1 后台和两端运行声明，整单快递提交另行验收 |
| 稳定版 1.0 | 0 | 3–5 人日 | 三系统安装包、升级和兼容性验证，发布命令参考、迁移指南、已知限制和服务支持矩阵 |

**完整方案估算 62–95 人日，其中 M0 到 M1 为 8–12 人日。** 原有四平台基础范围与稳定版合计 30–47 人日，商城 S1 至 S3 新增 32–48 人日。S 与 M 使用独立编号，优先交付 S1 的三种身份及各一条实际查询。 试点受阻时单独推迟 Seek 对应能力，其他平台照常交付。若只能完成 `seek status`，版本说明必须标为“仅诊断”。只有工作区和应用读取通过指定实例验收后，才能对外声明支持四个平台的业务查询。未达成的能力保持未发布状态，不发布空命令。

### 7.1 建议的首批变更

| 顺序 | 实施内容 | 如何独立验收 |
| --- | --- | --- |
| PR 1 | workspace、打包、两个 bin、顶层参数和跨平台 CI | 安装本地包，两个入口版本一致。无网络运行 help 和 version |
| PR 2 | 操作定义、生成器和离线搜索。以 `token catalog list` 作为首个完整样例 | 通过中文搜索找到命令。Schema、帮助、预览和模拟 HTTP 请求一致。二次生成无差异 |
| PR 3 | profile、密钥存储接口、执行策略、错误映射、JSON 和超时 | 共享主机的不同槽位不串用。预览无请求无密钥读取。失败时 stdout 为空 |
| PR 4 | 补齐公开 Auth、Token、Shop 和 Seek 诊断，接入协议样例 | M1 共 9 个操作完成正反例。HTTP 200 业务错误、Access 页面、空列表和脱敏均符合约定 |
| PR 5 | 安装包冒烟、参考手册、兼容矩阵和 0.1 候选版 | 在干净系统通过第 1 节示例，记录每个环境的实测支持级别 |

M0 期间同步准备独立的 Auth 原生客户端、Seek 试点实例、Token 两类低权限测试密钥和 Shop 只读 OutAPI 应用。商城 S1 同时准备受限后台账号、两家供应商测试账号、两名客服与隔离的访客及会员会话。它们均不阻塞离线基础设施开发。更详细的服务端分工见[平台接入契约](platform-contracts.zh-CN.md)。

### 7.2 预计扩展范围

- **Auth** 后续按用户委托能力设计组织、成员、OAuth 应用和同意记录查询。先由服务端提供面向原生客户端的最小范围和再认证规则。保留原有框架 CLI 的项目初始化与数据库迁移职责。
- **Seek** 后续可研究受授权的搜索、应用导出和其他工作区操作。必须先有对外版本化接口与配额。保持站内人工审阅和 Gatekeeper 权限边界。
- **Token** 后续按协议分别增加 Responses、向量、用量和路由诊断。先核实每个模型的入口、预算和凭据，新增协议各有独立样例。
- **Shop** 按[多角色方案](shop-roles.zh-CN.md)交付 S1 至 S3。财务和售后仅开放获准查询。发货只规划已分配门店的整单快递。支付、提现审批、退款执行、删除、批量变价、通用发货和 ERP 同步另行定义审批、回执与对账流程。

## 8. 测试、发布与回滚

| 层次 | 要验证的行为 | 上线门槛 |
| --- | --- | --- |
| 静态契约 | 重复 ID、错误路径、缺少凭据策略、未绑定的手写命令、生成产物差异 | 全部拒绝。每个发布命令均有来源、帮助、Schema、成功与失败样例 |
| 单元和模拟服务 | 参数解析、URL 编码、公开路由零凭据、超时、取消、重试、字段投影、MCP 工具错误、SSE 分片 | 每个远端操作至少一个成功和一个失败测试。每个副作用入口检查请求次数和确认策略 |
| 子进程端到端 | 退出码、标准流分离、中文与空格路径、管道、中断、无 TTY、密钥库不可用、并发刷新 | Linux、macOS、Windows 通过。固定合成秘密不得出现在 stdout、stderr、预览、配置、测试报告和异常消息 |
| 受控联调 | 不同主体、失效凭据、权限收窄、不可用功能、版本变化与上游业务错误 | 每个平台以指定测试环境和最小权限凭据运行，保存无敏感信息的版本、操作 ID 和结果。缺环境的项目标明未验证 |
| 有副作用的验收 | 模拟扣费超时、重复提案、商品状态冲突、客服转接中撤权、消息保存后断线、分配回执未知 | 常规 CI 只用模拟服务。真实试验仅在单独授权的沙箱、限额账号和测试商品上运行。每一项能单独停用 |
| 性能与分发 | 离线启动、分块加载、安装内容、可复现生成 | 干净包不含夹具、密钥和本机路径。在固定 CI 环境记录 20 次冷启动，帮助命令 p95 目标低于 500 毫秒。未实测前仅作为目标 |

建议在实施后配置 `pnpm generate:check`、`pnpm lint`、`pnpm typecheck`、`pnpm test:unit`、`pnpm test:contract`、`pnpm test:package`。本工作区的类型检查、Vitest 和构建使用父目录的串行验证脚本，Vitest 单 worker。文档提交阶段不引入运行时依赖。

**发布路径**　先用打包文件在空目录验证，再发布内部候选版本，按平台记录已验证的契约版本、实例配置和测试日期。功能验收后才提升稳定渠道。固定锁文件，复核包内容、依赖许可和发布来源。实现以独立代码为主，今后若复用 cf 源码，保留适用许可证及归属说明。

**撤回路径**　先停用对应功能开关或收回服务端授权，再将分发标签指回上一个已验证版本。已安装的客户端不会自动降级，必要时发布修复版本并通知固定版本用户。配置版本不兼容时使用非敏感备份，旧凭据不能跨环境迁移。回滚 CLI 无法撤销已经发生的扣费、提案、上下架、客服外发和履约变更，需按原操作 ID 和目标在平台核对后处置。

**完成定义**　每项能力以“已实现、模拟验证、指定环境验证、已发布”分栏记录。到 1.0 时，所有已宣布的命令必须有可安装制品、使用示例、最小权限说明、稳定输出、失败恢复指引和实测证据。设计清单上的条目本身不构成上线承诺。
