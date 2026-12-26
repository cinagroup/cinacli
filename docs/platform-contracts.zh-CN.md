# 四平台接入契约与验证清单

[返回实施方案](implementation-plan.zh-CN.md) · [CinaShop 多角色方案](shop-roles.zh-CN.md) · [查看 126 条平台命令](operations.plan.json)

本文区分三种状态。**主线已核对**表示固定提交中存在对应实现。**试点**表示仅在本地功能分支见到。**拟实现**描述原设计时的客户端目标。当前候选版本见[验收记录](verification.zh-CN.md)，运行时契约可用 `cina schema` 查看。主线存在接口不代表任一具体部署已开放或账号已获授权。本次研究没有借用真实账号，也没有进行生产请求、收费推理或商城写入。

| 来源 | 检查基线 | 本文采用的边界 |
| --- | --- | --- |
| [CinaAuth](https://github.com/cinagroup/cinaauth/tree/ca3879b5680b2af332fe0aaabb52ef354d162575) | `ca3879b5`，远端 HEAD | Auth Worker、OIDC 提供方、开发者控制台、原生应用注册 |
| [CinaSeek](https://github.com/cinagroup/cinaseek/tree/5fd9e816c5a11965c1fd11a363e593cb1a5f7f86) | `5fd9e816`，远端 HEAD | Access 探测与第一方 RPC 的边界 |
| CinaSeek 本地试点 | 分支 `codex/cinaseek-mcp-plugin`，`3c3f68f67d0ad6454e0942eda3e6eddef2195d15` | 仅用该提交的 MCP 授权、工具和提案契约。核对时远端未列出同名分支 |
| [CinaToken](https://github.com/cinagroup/cinatoken/tree/943f12a3c767675dc22559d39eb92c7c31225aeb) | `943f12a3`，远端 HEAD | Proxy、公开目录、管理端分开验证 |
| [CinaShop](https://github.com/cinagroup/cinashop/tree/201b7f28267284e45c6647bf1d3f9ba98fbd17f4) | `201b7f28`，远端 HEAD | 以 workers-ts 的路由、控制器、中间件和业务服务为准 |

Seek 和 Shop 工作目录中另有未提交的买家互通改动。本方案不依赖这些改动，不把站内 Service Binding、浏览器 Cookie 或买家绑定关系授予本机 CLI。下表中的命令统一省略 `cina` 前缀。

## 1. CinaAuth　身份发现与登录

**主线依据**　[发现路由](https://github.com/cinagroup/cinaauth/blob/ca3879b5680b2af332fe0aaabb52ef354d162575/workers/auth-api/src/auth-routing.ts)、[公开能力入口](https://github.com/cinagroup/cinaauth/blob/ca3879b5680b2af332fe0aaabb52ef354d162575/workers/auth-api/src/index.ts#L1404)、[插件与授权配置](https://github.com/cinagroup/cinaauth/blob/ca3879b5680b2af332fe0aaabb52ef354d162575/workers/auth-api/src/plugins.ts#L440)、[OIDC 元数据](https://github.com/cinagroup/cinaauth/blob/ca3879b5680b2af332fe0aaabb52ef354d162575/packages/oauth-provider/src/metadata.ts)、[开发者客户端说明](https://github.com/cinagroup/cinaauth/blob/ca3879b5680b2af332fe0aaabb52ef354d162575/docs/CINAAUTH_DEVELOPER_CONSOLE.md)、[现有验收客户端](https://github.com/cinagroup/cinaauth/blob/ca3879b5680b2af332fe0aaabb52ef354d162575/apps/oidc-client-demo/README.md)。

| 阶段与命令 | 请求或流程 | CLI 结果约束 |
| --- | --- | --- |
| M1 `auth discover` | `GET /.well-known/openid-configuration` | 展示已验证 issuer、授权和令牌端点、UserInfo、JWKS、支持的授权方式。发现值不能覆盖 profile 的信任根 |
| M1 `auth capabilities` | `GET /api/auth/capabilities` | 读取版本、登录方式及可公开的提供方 ID。只显示服务端实际开启的选项 |
| M2 `auth login [--email] [--offline]` | 浏览器授权码 + PKCE S256，通过发现文档找到授权、换票、签名公钥和 UserInfo 端点 | 输出登录状态、issuer、主体标识、获批范围和到期时间。任何票据都不进 stdout |
| M2 `auth whoami [--email]` | 调用发现的 `userinfo_endpoint`，使用 `auth-oidc` | 核验主体匹配，按实际 scope 选择 `sub`、`name`。仅用户明确要求并获批时输出邮箱 |
| M2 `auth logout [--revoke]` | 默认删除本机记录，显式撤销时先尝试已验证且允许公共客户端的撤销端点，再清理本机 | 分列 `localRemoved` 与 `remoteRevocation`。请求撤销却未完成时非零退出。浏览器会话与其他平台不受影响 |

### 登录事务

1. 每个环境登记一个独立 Native/device 公共客户端，`token_endpoint_auth_method=none`，启用授权码和 PKCE，校验所属账号具备 `oauthClients` 权益。不要复用管理台、CinaToken、Demo 的 ID 或密钥。注册在部署准备期间完成。
2. 以 profile 的 Auth origin 为预期发行者，验证发现内容与允许的端点。仓库的示例发行者为 `https://auth.cinaseek.si`，账号中心承担浏览器登录和同意页。CLI 不模拟网页同源代理。默认申请 `openid profile`，按需增加 `email` 和 `offline_access`。若没有刷新授权，过期后要求重新登录。
3. 按 [RFC 8252 的回环回调要求](https://www.rfc-editor.org/rfc/rfc8252.html#section-7.3)和 [OAuth 安全实践](https://www.rfc-editor.org/rfc/rfc9700.html#section-2.1.1)，只在授权期间监听本地回环地址，优先使用 `http://127.0.0.1:<port>/oauth/callback`。按实际客户端登记规则验证端口。生成一次性 state、nonce 和 verifier，系统浏览器发起授权，只接收预期路径、Host、state 和同一事务的回调。拒绝、超时和中断都释放端口。
4. 通过成熟 OIDC 库换票，校验 ID Token 的签名、发行者、受众、期限与 nonce。根据 [OIDC Core §5.3.2](https://openid.net/specs/openid-connect-core-1_0.html#UserInfoResponse)验证 UserInfo 的 `sub` 与 ID Token 一致后才存储。访问令牌可能不透明，禁止仅解码后推导用户或角色。
5. 刷新前按该凭据槽加锁。只刷新明确授权的同一客户端，旧记录不得覆盖新记录。授权失效时停止并提示重新登录。只允许在尚未发出业务请求时处理过期，不通过刷新重放副作用请求。

**容易混淆的接口**　[设备插件](https://github.com/cinagroup/cinaauth/blob/ca3879b5680b2af332fe0aaabb52ef354d162575/packages/cinaauth/src/plugins/device-authorization/routes.ts#L741)的 `/device/token` 返回会话令牌。需单独验证 OAuth 设备授权的签发、受众和撤销，未完成前不提供 `--device`。现有 [Agent Auth 策略](https://github.com/cinagroup/cinaauth/blob/ca3879b5680b2af332fe0aaabb52ef354d162575/workers/auth-api/src/agent-auth-policy.ts)只声明 `identity.profile.read`。不把该授权扩展为后台管理。现有 [@cinaauth/cli](https://github.com/cinagroup/cinaauth/blob/ca3879b5680b2af332fe0aaabb52ef354d162575/packages/cli/package.json)继续负责框架项目工具。

**联调验收**　用独立测试客户端验证拒绝授权、回调重放、错误 issuer、错误 nonce、UserInfo 主体错配、密钥库不可用和并发刷新。确认登录后仍不能凭此令牌访问 Seek、Token 或 Shop。明确验证撤销的客户端支持范围，禁止将只删除本机记录报告成远端注销。

## 2. CinaSeek　主线诊断与外部 MCP 试点

**主线已核对**　[服务器入口](https://github.com/cinagroup/cinaseek/blob/5fd9e816c5a11965c1fd11a363e593cb1a5f7f86/packages/workshop-backend/src/server.ts#L966)提供 `/api/session` 与第一方 `/api`。前者为 [Access 探测](https://github.com/cinagroup/cinaseek/blob/5fd9e816c5a11965c1fd11a363e593cb1a5f7f86/packages/workshop-backend/src/access-http.ts)，后者涉及主站 RPC 和初始化。[原生端说明](https://github.com/cinagroup/cinaseek/blob/5fd9e816c5a11965c1fd11a363e593cb1a5f7f86/docs/native-apps.md)记录了现有同源登录依赖。避免抓取浏览器 Cookie、调用内部 RPC，或假设存在通用的 `/api/search`。

**试点依据**　固定在上表的本地提交，见 `docs/cinaseek-mcp.md`、`packages/workshop-mcp/src/{contracts,oauth,index}.ts` 与 `packages/workshop-backend/src/{external-clients,external-proposals}.ts`。可在持有该提交的 CinaSeek 仓库运行 `git show 3c3f68f:packages/workshop-mcp/src/contracts.ts` 核对。待合入版本可获取后更新来源并重新比对 Schema。

| 阶段与命令 | 实际入口 | 关键参数和响应 |
| --- | --- | --- |
| M1 `seek status` | 无凭据 GET `/api/session` 以及 `/.well-known/oauth-protected-resource/mcp` | 分别报告 `access`、`mcp`、`reason`。诊断结果不包含用户身份 |
| M3 `seek login --access catalog\|source\|propose` | 发现授权服务器，按需注册原生客户端，浏览器授权码和 PKCE 换取资源限定令牌 | 默认 catalog，source 叠加读取，propose 仅 M4 开启。保存实际授权级别和过期时间 |
| M3 `seek workspaces list` | `list_workspaces` | 可选 `--query`、`--cursor`，返回获准的工作区与下一页游标 |
| M3 `seek outputs find` | `find_outputs` | `--workspace` 可选，按应用标题检索，返回 workspaceId、workpieceId、标题、URL 和 catchingUp |
| M3 `seek files list` | `list_gadget_files` | 必填工作区和应用 ID，返回路径、字节数、baseCommit 及 nextCursor |
| M3 `seek files read` | `read_gadget_file` | 另需 `--path` 和 `--base`。可指定 `--start-line`、`--line-count`，保留 nextLine |
| M4 `seek proposals create` | `propose_gadget_change` | 目标、`--base`、`--request-id` 和 `--file` 内的 summary、edits。返回 proposalId、status 与 reviewUrl |
| M4 `seek proposals get <proposal-id>` | `get_proposal` | 同一授权连接、工作区、应用及 proposalId。已导入只表示已有站内草稿 |

### 能力判定和权限收窄

- `/api/session` 返回 204 代表该请求通过 Access，401 代表需要授权，404 在后端契约中可表示未启用 Access，503 表示配置异常。边缘重定向、HTML 登录页面、普通 404 和超时单独处理。不使用一次 204 推断用户有任何工作区权限。诊断可明确判定“未开放”时返回诊断数据，网络错误或无法判定时非零退出。
- 受保护资源元数据必须声明本实例的 `/mcp`，且授权服务器在允许范围。仅在启用 `seekMcp` 后访问 `/.well-known/oauth-authorization-server` 并执行 `/oauth/register`、`/oauth/authorize`、`/oauth/token` 对应流程。`/oauth/complete` 属于站内确认。试点要求 `MCP_ENABLED`、有效的 `PUBLIC_BASE_URL` 和 `OAUTH_KV`，已配置 Access 的部署会关闭此入口。保留现有站点保护，用独立获批实例联调。
- 通过 MCP Streamable HTTP 初始化并执行 `tools/list`。把返回工具、实际获批 scope、CLI 内置允许列表和本地开关取交集。每次新会话重新检查。只调用已知工具，校验 `isError` 和 `structuredContent`，不从文本兜底猜测成功。服务端对每个目标再次校验，不能凭工具可见性认定所有应用都能访问。
- 基础范围为 `catalog:read`。源码在其上增加 `source:read`。提案查询和创建还要求 `draft:propose`、`MCP_PROPOSALS_ENABLED` 及本地 `seekProposals`。工作区 ID 是 64 位小写十六进制，应用 ID 为非负整数且 **0 有效**。基线为 40 位小写十六进制。试点访问令牌最长 600 秒，不发刷新令牌。失效后重新授权，新授权不保证能读取旧提案。使用 `credentials forget seek-mcp` 仅移除本地记录，远端授权由用户在站内“外部客户端”页面撤销。
- 每页最多 20 项，文件默认 200 行、上限 1000 行，每次最多 32 KiB 完整行。同一文件续读必须携带相同基线。相对路径拒绝绝对路径、反斜杠和上跳。`STALE_BASE` 触发重新列文件，不能混合新旧内容。遇到 `catchingUp` 必须保留索引同步提示。
- 提案仅改已有文本文件，每个 `oldText` 唯一匹配且片段互不重叠。最多 5 个文件、50 个替换片段，校验完整序列化 MCP 请求不超过 128 KiB。UUID 与原参数绑定。同一连接遇到 `IDEMPOTENCY_CONFLICT` 必须停止。用户到站内审阅，CLI 无运行、接受或合并操作。

**联调验收**　验证主线无 MCP、Access 登录页、试点只读、权限收窄和撤销五种状态。两个账号分别授权不同应用，测试错误工作区、应用编号 0、跨页版本变化、缺失工具、同键重提和旧授权提案查询。关闭提案后，读取应继续按已有权限工作。

## 3. CinaToken　目录、账户、推理与管理

**主线依据**　[Proxy 路由总表](https://github.com/cinagroup/cinatoken/blob/943f12a3c767675dc22559d39eb92c7c31225aeb/packages/proxy/src/app.ts)、[目录](https://github.com/cinagroup/cinatoken/blob/943f12a3c767675dc22559d39eb92c7c31225aeb/packages/proxy/src/routes/catalog.ts#L216)、[代理鉴权](https://github.com/cinagroup/cinatoken/blob/943f12a3c767675dc22559d39eb92c7c31225aeb/packages/proxy/src/middleware/auth.ts#L180)、[额度](https://github.com/cinagroup/cinatoken/blob/943f12a3c767675dc22559d39eb92c7c31225aeb/packages/proxy/src/routes/v1/me.ts)、[用户模型](https://github.com/cinagroup/cinatoken/blob/943f12a3c767675dc22559d39eb92c7c31225aeb/packages/proxy/src/routes/v1/models.ts)、[聊天](https://github.com/cinagroup/cinatoken/blob/943f12a3c767675dc22559d39eb92c7c31225aeb/packages/proxy/src/routes/v1/chat.ts)、[管理访问规则](https://github.com/cinagroup/cinatoken/blob/943f12a3c767675dc22559d39eb92c7c31225aeb/docs/developers/api/admin.md)、[管理模型响应](https://github.com/cinagroup/cinatoken/blob/943f12a3c767675dc22559d39eb92c7c31225aeb/packages/admin/lib/routes/admin/models.ts#L36)。

| 阶段与命令 | 方法和路径 | 请求与返回 |
| --- | --- | --- |
| M1 `token catalog list` | `GET /catalog/models` | 可选 `--route-groups` 映射为 CSV `route_groups`。提取 data，保留生成时间和计费币种 |
| M1 `token catalog get <vendor> <slug>` | `GET /catalog/models/{vendor}/{slug}` | 按供应商、slug 分段编码，显示公开能力、价格与入口。不能把含斜线的模型 ID 直接拼成路径 |
| M1 `token providers list` | `GET /catalog/providers` | 公开汇总，仅显示允许的供应商和模型能力字段 |
| M2 `token me` | `GET /v1/me` | 用户 Key。读取 workspace_id、budget_max、budget_spent、wallet_balance、total_remaining、预算周期、重置时间及币种 |
| M2 `token models list` | `GET /v1/models` | 用户 Key。可传 `--kind`、`--route-groups`、`--region`，按 `data[].model_info.inbound` 展示请求入口 |
| M2 `token admin models list` | `GET /api/admin/models` | 仅发到 tokenAdmin，要求具名 Admin Key 具备 `models.read`。检查 success 和 data，输出模型 ID、展示名称、状态和数量等限定字段 |
| M4 `token chat --model <id> --input - --max-tokens <n> [--stream]` | `POST /v1/chat/completions` | 用户 Key。将标准输入文本构造成单条 user 消息，传模型、输出上限与 stream。首版不转发任意工具、供应商参数或系统指令 |

### 不同目录的解释

- `tokenProxy` 承载公开目录和用户接口。公开目录始终匿名。用户请求只带对应的 `Authorization: Bearer`。网关自身的 OAuth access token 限用于 MCP 端点。CinaAuth 网页登录不会自动提供推理 Key。
- `tokenAdmin` 承载外部 `/api/admin/*`，仓库中的内部挂载前缀为 `/admin/*`。管理密钥独立存储。不访问会话管理、集成密钥管理、明文密钥、内部成本和未经筛选的请求日志。
- 公开目录未传分组时覆盖活动分组。用户模型列表未指定 kind 时默认以 LLM 为主，未指定分组时默认 `default,free`。保留上游默认行为，帮助中说明 `--kind all` 只扩展类型。模型出现不等于账户获准推理。`region` 仅是目录过滤，不能承诺流量落点。
- 数值按服务端定义显示，`budget_max=null` 和 `total_remaining=null` 在此契约中表示周期不限额，不能转成 0。舍弃不透明 metadata 和未声明字段。不要用本地估算代替服务端最终扣费。

### 推理与异常

先校验模型和所需入口。预览仅检查本地格式，列出将执行的模型能力查询与推理，隐藏输入内容。实际请求前确认并使用 `token-user` 读取匹配目录，确保模型支持所需的 chat 入口。模型不在当前过滤范围时明确告知检查分组，绝不擅自更换模型。输入有大小上限，输出上限必须为正整数。服务端仍负责预算和真实消费判定。

普通响应读取消息与可用的 usage，流式响应按 SSE 边界增量解码，兼容 UTF-8 字符跨块、空行、注释、多段及正常结束标记。流中途出现协议错误或断网，保留已交付片段，输出不完整状态。若服务端未给出 usage，保留未知值。

依据[网关错误契约](https://github.com/cinagroup/cinatoken/blob/943f12a3c767675dc22559d39eb92c7c31225aeb/docs/developers/api/error-codes.md)，优先识别 `gateway.auth_failed`、`gateway.budget_exceeded`、`gateway.rate_limited` 等稳定业务码。额度用尽归入业务拒绝，提示检查额度或等待重置。管理接口缺少 `required_permission` 对应权限时返回权限不足。上游供应商凭据异常不能引导用户反复更换自己的 Key。

**联调验收**　验证匿名目录与用户列表分组差异、受限管理密钥、无限额度、空目录和 429。模拟中文分片、接收首段后断流、服务端已受理但客户端超时。每次计费操作最多发出一次推理请求，任何错误和调试输出都不能泄露 prompt 或 Key。

## 4. CinaShop　公开商城、合作方与角色接口

本节列出 9 条公开商城和合作方命令。其余 97 条见 [CinaShop 多角色实施方案](shop-roles.zh-CN.md)，其中 Admin 31 条、Supplier 24 条、Kefu 20 条。其余 22 条覆盖普通用户、买家、移动工作台、门店管理与配送。各入口独立校验，OutAPI 的权限不能用于后台、供应商和客服。

**主线依据**　[应用挂载](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/app.ts)、[公共路由前缀](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/routes/index.ts)、[商品路由](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/routes/v1/index.ts#L419)、[商品控制器](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/controllers/api/v1/ProductController.ts)、[搜索与商品服务](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/services/product/StoreProductService.ts)、[第三方路由](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/routes/outapi.ts)、[第三方鉴权](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/middleware/out-auth.ts)、[签发和权限](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/services/out/OutApiService.ts)。

| 阶段与命令 | 方法和路径 | 输入映射及输出 |
| --- | --- | --- |
| M1 `shop categories list` | `GET /api/category` | 匿名，保留分类树父子关系 |
| M1 `shop products list` | `GET /api/products` | `--keyword` → keyword，`--page` → page，`--limit` → limit。读取 `data.list` 和 `data.count` |
| M1 `shop products get <id>` | `GET /api/product/detail/{id}` | 普通商品正整数 ID。投影商品名、公开价格、可见规格。兼容顶层与 storeInfo，不读取任意隐藏字段 |
| M2 `shop partner login` | `POST /outapi/get_token` | JSON 体含 appid 与 appsecret。处理 access_token、token 兼容字段和 exp_time，不打印令牌 |
| M2 `shop partner refresh` | `POST /outapi/refresh_token` | 请求体使用现有 access_token，获得新票据并在同一凭据槽内替换 |
| M2 `shop partner products list` | `GET /outapi/product/list` | `--keyword` 在此映射为 store_name。可选 page、limit、cate_id 和 type，经参数校验后传递 |
| M2 `shop partner products get <id>` | `GET /outapi/product/{id}` | 仅第三方主体可见的商品字段，包含用于核对的上架状态 |
| M2 `shop partner orders list` | `GET /outapi/order/list` | 翻页及 paid、status 过滤。仅输出 order_id、paid、status、pay_price、add_time 和分页，不输出姓名、电话、地址、交易号或明细 |
| M4 `shop partner products set-visibility <id>` | `PUT /outapi/product/set_show/{id}/{is_show}` | 必填 `--visible true\|false` 映射到 1 或 0，`--request-id` 作为 UUID v4 格式的 Idempotency-Key。展示 id、is_show 和 idempotent |

### 身份和结果解释

1. `shopStore` 的公开前缀为 `/api`。源码中的 v1 是控制器命名空间，误拼 `/api/v1/products` 会调用错误地址。商品列表默认页码 1、每页 10、上限 100。价格小数原样保留，显示编号不代替路由 ID。搜索词可能进入行为处理，普通详情会记录访问，两者均禁用自动重发和后台探活。
2. `shopPartner` 使用独立 OutAPI 应用。登录和刷新的 JSON 请求体上限为 4 KiB。按[控制器](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/controllers/out/OutApiController.ts)与服务处理 token 别名，两个字段同时存在但不一致时拒绝保存。刷新会先清除原票据。刷新超时后需重新登录，不能并发轮换或反复重放。仅有环境变量票据而无安全持久化时禁止显式刷新，避免丢失结果。
3. 普通第三方操作通过标准 `Authorization: Bearer` 携带 `shop-out`。服务端按 HTTP 方法和接口模板授权。商品列表、详情、订单和上架权限分别申请。第三方商品和订单默认每页 20，最大 100。订单限制页码不超过 100000。禁止借助买家、客服、供应商或后台身份补齐权限。
4. 同时检查 HTTP 状态与[业务信封](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/utils/json.ts)。正常业务响应需要 HTTP 成功、`status === 200` 并通过 data Schema。HTTP 200 携带 `status:400` 返回业务拒绝，404 返回不存在，410001 返回过期，410002 返回账号限制。OutAPI 某些 ACL 拒绝和缺失身份共用 410000，提示核对登录与接口授权，禁止触发自动登录。另按[异常处理器](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/middleware/error.ts)处理真实 403、409、429、503 等 HTTP 错误。HTTP 失败与 body 成功冲突时按失败处理。
5. 单商品上下架调用[商品写服务](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/services/out/OutProductService.ts#L953)，按[幂等键规则](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/services/out/OutIdempotency.ts)校验请求。展示对购物车状态的潜在影响。上架价格检查、商品归属、锁和业务限制交给服务端。相同键不得换商品或目标值。已处于目标状态也可能返回 `idempotent=true`，不能据此判定之前某请求必然成功。

**联调验收**　验证 HTTP 200 包裹失败、订单响应中带隐私字段、无接口权限、匿名请求未带旧票据、刷新后旧票据失效和并发刷新。沙箱用专用商品验证上架、下架、同键重复和同键异参冲突。禁止用生产订单试验。

## 5. 服务端准备与发布阻断项

| 负责范围 | 开发前需要准备 | 缺少条件时仍能交付 |
| --- | --- | --- |
| CinaAuth | 各环境的 issuer、Native 公共客户端、回环地址、所需 scope、刷新与撤销支持情况 | 元数据与登录能力查询 |
| CinaSeek | 试点代码可追溯版本、独立环境、OAuth KV、明确的资源和授权服务器地址、两账号及两项已提交应用 | 主线 Access 与外部能力诊断。暂不发布工作区与源码命令 |
| CinaToken | Proxy 与 Admin 分别登记 origin，准备用户 Key、仅 models.read 的 Admin Key 和限额测试资源 | 公共目录与供应商。缺少计费沙箱时保留已验证的用户读取 |
| CinaShop | 确认 storefront 与 OutAPI 的实际可达地址，登记只读接口 ACL、隐私测试订单、独立可写测试应用和商品 | 公开目录。只读 ACL 可用后开放对应的合作方查询 |
| CinaShop 员工端 | 准备受限 Admin、两家供应商的主子账号、两名客服和会员及游客会话。验证短信、验证码和实时连接条件 | 分角色开放已通过验证的查询，缺少挑战交接能力时不发布对应登录 |
| CinaShop 履约 | 准备普通用户、工作台身份、两家门店、配送员、测试订单和后台与门店运行声明 | 先交付各自的读取，缺少分配或发货验收时关闭提交 |
| CinaCLI | 包名和渠道、版本锁、协议样例、三系统密钥库测试、默认关闭写入的配置 | 本地参考和模拟验证，不把演示数据列作线上结果 |

若目标实例的 API 结构与基线不同，先在对应服务确认兼容范围，再更新契约、样例、发布清单。严禁用未公开的内部路由或关闭站点访问保护来填补缺失能力。
