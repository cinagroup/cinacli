# CinaShop 多角色实施方案

[返回实施方案](implementation-plan.zh-CN.md) · [公开商城和 OutAPI](platform-contracts.zh-CN.md) · [完整命令清单](operations.plan.json)

**目标**　运营人员在后台管理全平台业务，供应商处理本店商品与订单，客服处理自己获准的会话，门店根据授权履约。每种角色都有独立命令入口。相同的订单标识在不同入口下仍由各自的服务端权限规则解释。

本章以 [CinaShop 主线 201b7f28](https://github.com/cinagroup/cinashop/tree/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src) 为准。已核对路由注册和关键业务流程，尚未验证部署、真实账号、挑战流程和写入结果。当前实现覆盖本章选定的 106 条操作。参数以[命令参考](commands.md)为准，授权和履约示例见[操作指南](workflows.zh-CN.md)。

| 入口 | 命令数 | 使用场景 | 凭据 |
| --- | ---: | --- | --- |
| `shop categories`、`shop products` | 3 | 匿名浏览 | 无 |
| `shop partner` | 6 | 第三方系统按 OutAPI 授权访问 | shop-app、shop-out |
| `shop admin` | 31 | 平台运营、人员、商品、订单、售后、财务摘要和履约分配 | shop-admin |
| `shop supplier` | 24 | 供应商主账号、子账号、本店商品订单和结算 | shop-supplier |
| `shop kefu` | 20 | 客服会话、客户订单、话术、转接和站内通知 | shop-kefu |
| `shop user`、`shop buyer` | 2 + 4 | 商城用户登录、本人购物车和订单 | shop-user |
| `shop work` | 5 | 移动工作台授权范围内的商品、订单和售后 | shop-user + 工作台资格 |
| `shop manager` | 7 | 门店管理、分配待办、复核、整单快递与回执 | shop-user + 门店管理资格 |
| `shop delivery` | 4 | 配送员工作台、任务和核销记录 | shop-user + 配送资格 |

合计 **106 条商城命令**。原 M1、M2、M4 的 9 条保持不变。新增 97 条按 S1、S2、S3 发布。每个角色表使用相对命令名，完整调用在前面加 `cina shop <角色>`。接口列中花括号代表路径参数，WS 代表 WebSocket 升级。

## 1. 同一台电脑如何切换身份

```sh
cina shop admin login --profile operations
cina shop admin whoami --profile operations
cina shop admin supplier-orders list --profile operations

cina shop supplier login --profile supplier-a
cina shop supplier menus list --profile supplier-a
cina shop supplier orders list --profile supplier-a

cina shop kefu login --profile support
cina shop kefu sessions list --peer-type member --profile support
cina shop kefu chat history --uid "$CUSTOMER_UID" --peer-type member --profile support
```

每个 profile 都能独立配置地址。示例使用不同 profile 以便单独核对工作环境。也允许同一 profile 分别登录三种角色。若一个供应商操作员负责多家店，每家店使用单独 profile。命令路径决定凭据类型，profile 决定部署和账号。两个地址恰好相同时仍隔离凭据，禁止 `--as-admin`、`--supplier-id` 或任意请求头改变身份。业务查询中的供应商过滤条件仅缩小已获准结果。

### 登录、存储和退出

| 身份 | 登录契约与处理 | 会话失效 |
| --- | --- | --- |
| Admin | 由部署策略确定是否需要短信。普通路径 POST `/adminapi/login` 使用 account、pwd。短信路径先以 account、pwd 调用 login/secure，取得 secure_key 后经用户确认调用 verify 发送验证码，再以 account、secure_key、code 调用 login | 从结果读取 token、expires_time。退出只允许精确 GET `/adminapi/setting/admin/logout`，无查询无请求体，使用专用确认头 `X-Admin-Confirmed: logout-current-admin`。服务端无法撤销时明确报告 |
| Supplier | POST `/supplierapi/login` 使用 account、pwd。处理服务端要求的验证挑战。校验 user_info.id、supplier_id、is_primary、expires_time，unique_auth 用于提示 | GET `/supplierapi/logout` 有副作用。不预取、不重试。本次登录与已有租户不符时不得静默覆盖 |
| Kefu | POST `/kefuapi/login` 使用 account、password。检查 token、exp_time、kefuInfo，区分客服主键和绑定用户 UID | POST `/kefuapi/user/logout`，关闭当前聊天和通知连接，清空当前会话的游标和内存消息 |
| User | POST `/api/login` 使用 account、password。新会话先在目标业务域确认有效身份 | GET `/api/logout` 影响该普通用户的所有本地业务视图，不注销后台、供应商和客服 |

1. 登录时只在交互终端询问账号、隐藏输入密码和一次性验证码。登录操作的 `credential=none` 表示发送前不附加既有 Bearer，登录请求本身含有敏感数据。禁止将敏感值放在命令行、历史、调试输出、预览或明文配置。各角色不共用响应解析器。
2. 不自动试探密码路径或重复发送短信。若平台要求网页验证码、同源确认、跳转目标或设备验证且没有正式的 CLI 交接协议，返回 `INTERACTIVE_AUTH_REQUIRED`，按退出码 3 处理。该部署只能在提供受支持的交接方式并完成联调后发布对应登录，不复制浏览器会话、不代答挑战、不伪造来源。账号中心登录和管理员跳转入口均不能直接签发其他角色的 CLI 权限。
3. 每次登录前确认目标角色与 origin，登录后按 profile、origin、角色、主体 ID 和适用的租户 ID 写入系统凭据库。使用标准 Authorization Bearer，拒绝重复认证头。业务请求始终由服务端检查账号是否有效、当前权限和对象归属。403 或业务拒绝不切换到其他槽位。CI 不保存员工密码，若缺少专用机器授权则不运行员工端任务。
4. 显式 logout 尝试服务端退出并删除本地凭据，返回 `localRemoved` 和 `remoteRevocation`。失败或结果未知时保留警告与非零退出码。若只希望清除本机，可用 `cina credentials forget shop-supplier --profile supplier-a` 等命令。所有 GET 退出接口禁止放入健康检查、链接预览、自动重试和工具导出。

登录依据见[管理员控制器](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/controllers/api/v1/AdminController.ts)、[管理员退出](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/controllers/api/v1/AdminLegacyLogoutController.ts)、[供应商登录](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/controllers/supplier/SupplierController.ts)、[供应商会话](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/services/supplier/SupplierService.ts)、[客服身份](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/services/kefu/KefuAuthService.ts)与[普通用户入口](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/controllers/api/v1/LoginController.ts)。

## 2. Admin 平台运营

[后台路由](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/routes/adminapi.ts)使用 [管理员鉴权](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/middleware/admin-auth.ts)与[路由权限服务](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/services/admin/AdminPermissionService.ts)。管理员账号需有效且符合后台身份要求。普通管理员由服务端按方法与路由授权。首批测试使用受限角色，避免只在超级管理员账号下验证。

| 阶段 | 子命令 | 方法和路径 | 业务要求 |
| --- | --- | --- | --- |
| S1 | `login` | `POST /adminapi/login/secure`、`POST /adminapi/verify`、`POST /adminapi/login` | 按部署选择短信验证或直接登录 |
| S1 | `whoami` | `GET /adminapi/setting/info` | 当前管理员摘要，不附加查询参数 |
| S1 | `logout` | `GET /adminapi/setting/admin/logout` | 当前会话退出，必须带精确确认头 |
| S1 | `dashboard` | `GET /adminapi/home/header` | 平台经营汇总 |
| S1 | `products list` | `GET /adminapi/product/product` | 平台商品目录与状态 |
| S1 | `products get` | `GET /adminapi/product/product/{id}` | 商品详情与 SKU 摘要 |
| S1 | `categories list` | `GET /adminapi/product/category` | 平台分类 |
| S1 | `reviews list` | `GET /adminapi/product/reply` | 商品评价队列，默认隐藏正文 |
| S1 | `orders list` | `GET /adminapi/order/list` | 平台订单列表与状态 |
| S1 | `orders get` | `GET /adminapi/order/info/{id}` | 按内部订单 ID 获取详情 |
| S1 | `orders history` | `GET /adminapi/order/status/{id}` | 状态历史，隐藏操作者和备注 |
| S1 | `refunds list` | `GET /adminapi/refund/list` | 售后队列 |
| S1 | `refunds get` | `GET /adminapi/refund/detail/{id}` | 售后单详情，不返回凭证图片 |
| S1 | `invoices list` | `GET /adminapi/order/invoice/list` | 开票状态，不返回抬头与税号 |
| S1 | `members list` | `GET /adminapi/user/user` | 会员编号和状态，隐藏个人信息 |
| S1 | `suppliers list` | `GET /adminapi/supplier/supplier` | 供应商目录 |
| S1 | `suppliers get` | `GET /adminapi/supplier/supplier/{id}` | 平台侧供应商详情 |
| S1 | `supplier-orders list` | `GET /adminapi/supplier/order/list` | 平台侧供应商订单 |
| S1 | `stores list` | `GET /adminapi/store/store` | 门店目录 |
| S1 | `agents list` | `GET /adminapi/app/wechat/kefu` | 客服人员目录，排除账号凭据 |
| S1 | `admins list` | `GET /adminapi/setting/admin` | 管理员目录，仅保留 ID 和状态 |
| S1 | `roles list` | `GET /adminapi/setting/role` | 平台角色目录 |
| S1 | `coupons list` | `GET /adminapi/marketing/coupon/list` | 优惠券模板目录 |
| S1 | `ledger list` | `GET /adminapi/finance/finance/list` | 资金记录摘要 |
| S1 | `withdrawals list` | `GET /adminapi/finance/extract` | 提现状态，屏蔽收款信息 |
| S2 | `products set-visibility` | `POST /adminapi/product/set_show/{id}` | 显式提供 is_show，不默认上架 |
| S2 | `orders remark` | `PUT /adminapi/order/remark/{id}` | 只接受内部主键及 remark |
| S3 | `assignments review` | `GET /adminapi/order/fulfillment_assignment/review/{id}` | 复核付款根订单和当前授权版本 |
| S3 | `assignments stores` | `GET /adminapi/order/fulfillment_assignment/stores` | 候选门店，after 分页 |
| S3 | `assignments commit` | `POST /adminapi/order/fulfillment_assignment/commit` | 明确 grant 或 revoke 和 operation_id |
| S3 | `assignments receipt` | `GET /adminapi/order/fulfillment_assignment/receipt/{operationId}` | 原操作人的分配回执 |

**商品上下架**　`products set-visibility <id> --visible true|false` 必须显式给出目标。Admin 使用 JSON 字段 `is_show`，不传时控制器可能默认上架。参数缺失时本地报错且零请求。Supplier 使用路径参数。Partner 另有 Idempotency-Key 契约，三者不能复用同一个请求模板。

**订单标识**　`orders remark <id> --input -` 仅绑定 PUT 的内部主键。后台同一路径的 POST 使用公开订单号，禁止失败后自动更换方法或把纯数字订单号当内部 ID。[控制器的两种备注语义](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/controllers/api/v1/AdminCrudController.ts#L409)及[字段规则](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/services/admin/AdminOrderRemarkInput.ts)要求单独测试。后台备注不能空、不能是单个 0，最多 512 个字符。写入后仅返回目标和状态，不打印备注。

**只读边界**　员工资质、角色、会员、提现和资金记录只提供白名单摘要。禁止将账号代理登录、提权、重置密码、批量导出、原始支付信息或提现审批包装为普通查询。后台供应商订单查询继续使用 Admin 凭据，不能借该查询取得供应商会话。

## 3. Supplier 供应商与子账号

[供应商路由](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/routes/supplierapi.ts)先经[供应商会话校验](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/middleware/supplier-auth.ts)，再经[权限校验](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/middleware/supplier-permission.ts)。服务端从有效账号关系中确定供应商。表中权限来自[权限映射](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/services/supplier/SupplierPermissionService.ts)，是客户端提示，仍需满足服务端资源归属与实时状态检查。标为自助的操作也要求有效会话。

| 阶段 | 子命令 | 方法和路径 | 业务要求 |
| --- | --- | --- | --- |
| S1 | `login` | `POST /supplierapi/login` | 登录并记录返回的 supplier_id |
| S1 | `menus list` | `GET /supplierapi/menusList` | 当前主体菜单提示，不作授权依据 |
| S1 | `logout` | `GET /supplierapi/logout` | 退出供应商会话，禁止预取 |
| S1 | `profile get` | `GET /supplierapi/supplier` | 当前供应商资料摘要 · `supplier.profile.view` |
| S1 | `dashboard` | `GET /supplierapi/home/dashboard` | 本店经营看板 · `supplier.dashboard.view` |
| S1 | `products list` | `GET /supplierapi/product/product` | 本店商品和状态 · `supplier.product.view` |
| S1 | `products get` | `GET /supplierapi/product/product/{id}/view` | 只读详情，避免误用编辑表单 · `supplier.product.view` |
| S1 | `categories list` | `GET /supplierapi/product/category` | 本店分类 · `supplier.product.view` |
| S1 | `reviews list` | `GET /supplierapi/product/reply` | 本店评价队列 · `supplier.product.view` |
| S1 | `orders list` | `GET /supplierapi/order/list` | 本店订单列表 · `supplier.order.view` |
| S1 | `orders get` | `GET /supplierapi/order/info/{id}` | 内部 ID，禁止透传 action · `supplier.order.view` |
| S1 | `orders history` | `GET /supplierapi/order/status/{id}` | 本店订单状态 · `supplier.order.view` |
| S1 | `orders tracking` | `GET /supplierapi/order/express/{id}` | 物流轨迹，隐藏收件信息 · `supplier.order.view` |
| S1 | `refunds list` | `GET /supplierapi/refund/list` | 本店售后队列 · `supplier.refund.view` |
| S1 | `refunds get` | `GET /supplierapi/refund/detail/{id}` | 本店售后单详情 · `supplier.refund.view` |
| S1 | `invoices list` | `GET /supplierapi/order/invoice/list` | 开票状态摘要 · `supplier.order.view` |
| S1 | `finance summary` | `GET /supplierapi/finance/summary` | 结算汇总 · `supplier.finance.view` |
| S1 | `ledger list` | `GET /supplierapi/finance/supplier_flowing_water/list` | 本店流水 · `supplier.finance.view` |
| S1 | `settlements list` | `GET /supplierapi/finance/supplier_flowing_water/fund_record` | 账单列表 · `supplier.finance.view` |
| S1 | `withdrawals list` | `GET /supplierapi/finance/supplier_extract/list` | 本店提现记录 · `supplier.finance.view` |
| S1 | `admins list` | `GET /supplierapi/admin` | 供应商子账号目录 · `supplier.admin.view` |
| S1 | `roles list` | `GET /supplierapi/admin/roles` | 本店角色列表 · `supplier.admin.view` |
| S2 | `products set-visibility` | `PUT /supplierapi/product/product/set_show/{id}/{is_show}` | 限定本店单品，显式传 0 或 1 · `supplier.product.manage` |
| S2 | `orders remark` | `PUT /supplierapi/order/remark/{id}` | 内部主键和本店备注 · `supplier.order.manage` |

- 登录后显示主体、供应商名称与编号，主账号和子账号分开验证。子账号缺少资料权限时仍可用获准的订单功能，不以 `profile get` 作为每次调用的前提。菜单和登录时的权限快照不能替代当前请求授权。
- 商品详情使用专用 [view 路由](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/controllers/supplier/SupplierProductDetailReadController.ts)。订单详情只接受内部主键，禁止透传 `action` 切换到归档预览。管理员可见的商品或订单不会因此进入本店范围。
- 上下架和订单备注按各自的 manage 权限确认，禁止把第三方接口的 UUID 保证套用到供应商接口。超时先查看实际状态，不自动重复。订单物流、发票查询、财务汇总和结算分别定义返回字段，默认不输出地址、发票抬头、银行卡、收款二维码和下载凭证。
- 后续商品编辑、运费模板、素材、打印、面单、批量发货、开票和供应商提现各自评审。尤其要区分订单读取与 `supplier.invoice.manage`、`supplier.manual_dispatch.manage` 等复合权限，不能按菜单名称自动生成写命令。

## 4. Kefu 客服工作台

[客服路由](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/routes/kefuapi.ts)区分客服、游客、普通用户和签名附件。[客服身份中间件](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/middleware/kefu-auth.ts)同时核对客服状态与绑定用户状态。员工登录后只使用客服接口。客户 UID、客服主键、客服绑定 UID 和会话游标分别校验，禁止互换。

| 阶段 | 子命令 | 方法和路径 | 业务要求 |
| --- | --- | --- | --- |
| S1 | `login` | `POST /kefuapi/login` | 独立客服账号登录 |
| S1 | `whoami` | `GET /kefuapi/service/info` | 客服 ID 和绑定用户身份 |
| S1 | `logout` | `POST /kefuapi/user/logout` | 退出并结束当前令牌的聊天连接 |
| S1 | `sessions list` | `GET /kefuapi/user/record` | 按访客标识和 cursor 取当前会话 |
| S1 | `chat history` | `GET /kefuapi/service/list` | 按 uid、is_tourist、upperId 读历史 |
| S1 | `agents list` | `GET /kefuapi/service/transfer_list` | 当前可转接客服，使用绑定 UID |
| S1 | `customers get` | `GET /kefuapi/user/info/{uid}` | 仅当前客服获准的已登录客户 |
| S1 | `products get` | `GET /kefuapi/product/info/{id}` | 客服视角商品卡片 |
| S1 | `orders list` | `GET /kefuapi/order/list/{uid}` | 按获准客户 UID 读取订单 |
| S1 | `orders get` | `GET /kefuapi/order/info/{id}` | 按内部订单 ID 核对会话归属 |
| S1 | `refunds list` | `GET /kefuapi/refund/list` | 当前权限内售后队列 |
| S1 | `refunds get` | `GET /kefuapi/order/refund/detail/{id}` | 售后单详情 |
| S1 | `replies list` | `GET /kefuapi/service/speechcraft` | 当前可用快捷话术 |
| S1 | `reply-categories list` | `GET /kefuapi/service/cate` | 话术分类 |
| S1 | `notifications list` | `GET /kefuapi/messages` | 站内通知和未读总数 |
| S1 | `notifications get` | `GET /kefuapi/messages/{id}` | 查看通知，不自动标记已读 |
| S2 | `notifications mark-read` | `POST /kefuapi/messages/{id}/read` | 仅标记本人的一条通知 |
| S2 | `sessions transfer` | `POST /kefuapi/service/transfer` | 转接指定会话，绑定 request_key |
| S2 | `chat watch` | `WS /kefuapi/ws` | 显式进入实时会话，可能影响在线状态 |
| S2 | `chat send` | `WS /kefuapi/ws` | 逐条确认对外发送，禁止断线重发 |

### 会话和通知

- 会话列表用 `--peer-type member|tourist` 映射 `is_tourist=0|1`，以服务端 next_cursor 续页，不重建游标。会话和历史消息每页默认 20 条，最多 100 条。历史消息另用 `--uid` 与 `--before` 映射 uid 和 upperId，按服务端顺序展示。默认只给出会话摘要和消息类型。显式 `--include-text` 才输出获准正文。禁止把原始消息、头像、签名媒体链接或客户资料写进日志、搜索索引和缓存。
- 游客和会员即使 UID 相同也属于不同会话。游客路径不得访问会员订单。客服订单详情按内部主键并绑定当前获准客户。暂不开放统一客服订单备注，因为当前服务按公开编号查找订单，未匹配时还会查找售后单。需要先能明确限定写入对象。[会话查询](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/services/kefu/KefuCoreService.ts)与[备注解析](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/services/kefu/KefuOrderManagementService.ts#L383)应分别测试。
- 话术按 `--scope shared|personal` 映射 type 为 0 或 1。读取话术不发送消息。通知使用独立的 [KefuInbox](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/services/kefu/KefuInboxService.ts)，按 cursor、limit 和 unread 翻页，每次最多 50 条。查看通知不改变已读状态。只有 `notifications mark-read` 可修改该客服本人的通知。

### 转接与发消息

```sh
cina shop kefu agents list --profile support
cina shop kefu sessions transfer --uid "$CUSTOMER_UID" --peer-type member \
  --to-agent-uid "$AGENT_UID" --request-id "$UUID" --profile support --dry-run
```

转接以 uid、is_tourist、kefuToUid、request_key 构造请求，目标为客服绑定 UID。每次显式提供 UUID，原请求重试必须保留同一目标、参数和键。转接成功后清除原会话数据并重新读取列表。收到转出事件的连接停止发送。原客服不得继续读取已移交客户的历史与订单。参见[转接服务](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/services/kefu/KefuTransferService.ts)。

实时聊天通过 [WebSocket 入口](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/services/kefu/KefuSocketGateway.ts)与[聊天事件处理](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/do/ChatRoomDO.ts#L242)实现。只连接配置的客服 origin 对应的 WSS 地址，使用受支持的握手认证，令牌不得出现在 URL。要求明确选择对话对象和游客标记。

- `chat watch` 可能影响在线、当前会话和已读状态，须在进入前提示并确认，不能作为后台无感轮询。仅在启用实时功能时提供。输出为带序号的 NDJSON 事件，默认隐藏正文。断线重新检查身份、会话范围和漏读区间，无法确认连续性时提示用历史查询补齐。
- `chat send` 首批只发单条文本，通过标准输入读取。明确显示环境、接收方、访客标记与消息摘要，在本机交互确认后发送。以 `chat` 事件和 to_uid、msn、msn_type 组装数据。每个连接同一时间仅有一条待确认发送，校验回包的方向、目标和服务端消息标识。持久化回包不代表对方已收到或已读。断线、回包不明或撤权时禁止自动重发。Agent 不能自动回复客户。

## 5. 其他业务身份

以下入口均使用商城普通用户会话。[用户路由](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/routes/v1/index.ts)与[门店鉴权](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/middleware/manager-runtime-auth.ts)决定访问方式。客户端必须让服务端核实当前用户是否具备工作台、门店或配送资格，不能凭同一令牌自动解锁所有菜单。

### User 会话与 Buyer 买家

下列两表分别使用 `cina shop user` 和 `cina shop buyer`。

| 阶段 | 子命令 | 方法和路径 | 业务要求 |
| --- | --- | --- | --- |
| S3 | `login` | `POST /api/login` | 商城普通用户登录，单独验证各项业务身份 |
| S3 | `logout` | `GET /api/logout` | 只退出商城普通用户会话 |

| 阶段 | 子命令 | 方法和路径 | 业务要求 |
| --- | --- | --- | --- |
| S3 | `cart list` | `GET /api/cart/list` | 当前买家购物车 |
| S3 | `orders list` | `GET /api/order/list` | 本人订单 |
| S3 | `orders get` | `GET /api/order/detail/{uni}` | 使用买家端订单标识 |
| S3 | `orders tracking` | `GET /api/order/express/{orderId}` | 本人订单物流 |

买家读取仅限当前用户。保留买家端原始订单标识，不将内部主键、第三方订单号或其他角色返回的 ID 自动代入。购物车与物流摘要不得暴露手机号、收货地址、配送员电话或签名图片。

### Work 移动工作台

| 阶段 | 子命令 | 方法和路径 | 业务要求 |
| --- | --- | --- | --- |
| S3 | `context` | `GET /api/mobile/work/context` | 查询移动工作台身份范围 |
| S3 | `products list` | `GET /api/mobile/work/products` | 工作台商品 |
| S3 | `orders list` | `GET /api/mobile/work/orders` | 工作台订单 |
| S3 | `orders get` | `GET /api/mobile/work/orders/{id}` | 工作台订单详情 |
| S3 | `refunds list` | `GET /api/mobile/work/refunds` | 工作台售后队列 |

先取可用身份和范围。移动工作台的客户、店员、商品和售后权限根据[当前工作台上下文](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/controllers/api/v1/CustomerWorkController.ts)核对。禁止用 `shop admin`、`shop supplier` 或 `shop kefu` 令牌替代。

### Manager 门店管理

| 阶段 | 子命令 | 方法和路径 | 业务要求 |
| --- | --- | --- | --- |
| S3 | `context` | `GET /api/store/manager/context` | 门店和管理身份上下文 |
| S3 | `orders list` | `GET /api/store/manager/order/list` | 门店订单 |
| S3 | `orders get` | `GET /api/store/manager/order/detail/{id}` | 门店订单详情 |
| S3 | `assignments inbox` | `GET /api/store/manager/assigned-order/inbox` | 必填 store_id，可选 after |
| S3 | `assignments review` | `GET /api/store/manager/assigned-order/review/{id}` | 指定门店复核分配和整单快递条件 |
| S3 | `assignments commit` | `POST /api/store/manager/assigned-order/commit` | 只处理已分配的整单快递，需独立幂等键 |
| S3 | `assignments receipt` | `GET /api/store/manager/assigned-order/receipt/{requestKey}` | 原操作人的履约回执 |

### Delivery 配送员

| 阶段 | 子命令 | 方法和路径 | 业务要求 |
| --- | --- | --- | --- |
| S3 | `context` | `GET /api/delivery/workbench/context` | 配送员资格和当前上下文 |
| S3 | `orders list` | `GET /api/delivery/workbench/orders` | 本人配送任务 |
| S3 | `orders get` | `GET /api/delivery/workbench/orders/{id}` | 配送详情摘要 |
| S3 | `writeoffs list` | `GET /api/delivery/workbench/writeoff/records` | 核销记录，隐藏核销码 |

配送工作台必须复核营业状态和配送身份，查询范围仅限当事人。核销记录只展示业务结果，不开放代客核销、自动接单、订单改价和收款。

### ERP 对接

[ERP 入口](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/routes/erpapi.ts)包含管理授权、令牌获取、同步和服务端回调。ERP 连接的管理身份与供应商、OutAPI 应用分开。后台与客服存在 ERP 能力查询，先确认各自部署是否允许 CLI 访问、是否只返回安全摘要，再考虑加状态命令。禁止把授权回调、库存回调、发货回调和退款回调转换为人工调用命令。同步商品即便使用 GET 也按有副作用操作评审。本批没有向终端开放 ERP 写接口。

## 6. 跨角色工作流与写入控制

### 后台分配给门店

1. 后台人员以 `shop admin assignments review <id>` 复核付款根订单，`assignments stores` 查询候选门店。新建或撤销授权时固定 kind、operation_id、order_id、target_store_id、expected_head、expected_order_revision 和 expected_source_hash。按[分配请求契约](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/services/order/FulfillmentAssignmentProtocol.ts)校验版本、字段和前驱关系。提交前重新确认目标，绝不自动选择第一家门店。
2. 门店人员以普通用户身份运行 `shop manager assignments inbox --store <id>`，只发送唯一的 store_id 和可选 after。再调用 `assignments review <订单内部ID> --store <id>` 复核授权。待办列表不能用作提交依据。
3. 门店执行 `assignments commit` 时按[整单快递契约](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/services/store/ManagerAssignedFulfillmentInput.ts)绑定当前门店、scope_key、授权操作 ID 和序号、授权摘要、商品来源摘要、订单版本与快递信息。门店的 Idempotency-Key 独立于管理员 operation_id。必须经授权操作员再次确认。此命令只处理已分配订单的整单快递，不支持拆单、其他发货模式或自动发货。
4. 请求超时后，管理员按 operationId、门店按 requestKey 查询各自原操作回执。未找到回执表示结果仍待核实。不得换新键重试、自动反向撤销或把“已分配”显示为“已发货”。失去操作权限后能否查询原操作回执由服务端裁决。

[Admin 分配入口](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/routes/admin-fulfillment-assignments.ts)与[门店履约入口](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/routes/manager-assigned-fulfillment.ts)分别依赖 `ADMIN_FULFILLMENT_ASSIGNMENT_RUNTIME` 和 `MANAGER_FULFILLMENT_ASSIGNMENT_RUNTIME`，缺少声明时停止执行。CLI 不接收也不设置这些服务端参数。任一主体、门店、授权版本或来源变化时必须重新复核。

### 客服协助处理订单

客服从自己的会话列表选择会员，按客户 UID 取订单，再以同一会话权限查详情。需要转接时先核对目标客服，确认后执行一次。接手客服依靠新的授权重新查询，两个账号之间不转交原始令牌、聊天记录文件或已缓存的订单数据。平台管理员仅能访问获准的人员目录。[后台控制器](https://github.com/cinagroup/cinashop/blob/201b7f28267284e45c6647bf1d3f9ba98fbd17f4/workers-ts/src/controllers/api/v1/AdminController.ts)对管理员读取客服私有会话的旧入口明确返回业务拒绝，不在 CLI 中映射成可用命令。

### 开关与确认

| 本地开关 | 适用命令 | 准入和故障处理 |
| --- | --- | --- |
| `shopAdminWrites`、`shopSupplierWrites` | 各自的上下架和订单备注 | 分别启用。页面操作权限、当前租户、目标 ID、显式状态及字段规则都要验证。不提供批量入口 |
| `shopKefuWrites` | 标已读、转接 | 不在读取时顺带修改。转接确认双方和访客标记，超时查归属 |
| `shopKefuLive` | 进入会话、发送消息 | 必须交互确认，不能由 `--yes` 或 CI 自动执行。撤权、转出和退出即断开 |
| `shopAssignments` | 管理员分配和门店履约提交 | 双方独立授权、独立确认。正式环境按实际业务记录审计，保留最小回执信息 |

全部开关默认关闭。读权限独立于写开关，写开关关闭后仍允许按授权核对历史回执。所有 S 阶段请求均禁用自动重放和默认工具导出。与原有 6 个可导出的公开工具分开管理。业务变更支持离线 `--dry-run`，输出角色、目标、影响和待验证条件。实时聊天预览也不得建连。写入时须显式指定 profile。涉及外发、实际履约或生产上下架的操作要求在交互终端再次输入目标标识，禁止无人值守执行。未声明幂等支持的接口不得在本机伪造可重试保证。

### 实现与测试分工

```text
platforms/shop/
  common/       信封、分页、敏感字段投影、金额与标识转换
  store/        匿名商品和分类
  partner/      第三方应用授权、OutAPI
  admin/        后台会话、角色权限、后台订单、履约分配
  supplier/     供应商身份、子账号权限、本店订单与结算
  kefu/         客服会话、通知、转接、实时聊天
  user/         普通用户登录，buyer、work、manager、delivery 分开注册
```

各适配器只接收自己的凭据提供器，禁止共用可变 Authorization 请求头。生成操作时把角色、请求方法和完整路径一起比对，保留专门的输入和结果 Schema。不能按 URL 相似程度合并控制器。Shop 统一检查 HTTP 和业务 status。无法区分角色无权、身份过期和业务拒绝时保留上游安全码，禁止猜测并重新登录。

| 阶段 | 工作内容 | 必须通过的测试 |
| --- | --- | --- |
| S1，63 条 | 先做三类员工登录、退出和各一条业务查询，再分批开放目录、订单、客服和财务读取 | 不同角色共用域名时凭据不串用。后台普通账号无权限被拒绝。两家供应商和受限子账号不能互读。客服换绑或禁用后立即失去访问。客户、账单和聊天样例的敏感值不进日志 |
| S2，8 条 | 三角色分别启用写入和客服实时连接 | 两种上下架请求构造正确。订单号与内部 ID 不混用。未确认时零业务请求。测试游客和会员同号、同键重复转接、转接中撤权、消息已保存却断线、通知阅读权限被撤销 |
| S3，26 条 | 普通用户、买家、工作台、门店、配送和分配流程 | 同一用户缺少门店资格时拒绝门店命令。跨店复核、权限撤销、订单版本变化、缺少运行声明、回执未知和重复提交均按契约处理。验证配送员只能访问本人任务 |

每个阶段依次通过模拟测试、受控沙箱和发布检查。真实短信、对外聊天与发货仅在另行授权的测试环境进行。收款、提现审批、退款执行、批量发货、批量变价、删除、权限授予和代理登录仍需独立设计，不能随本批清单一起启用。
