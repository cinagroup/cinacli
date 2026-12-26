# CinaCLI 命令参考

由 `pnpm generate` 生成。列出已接入的命令。使用 `cina schema <命令路径>` 查询详细契约。

## auth

| 命令及示例 | 功能 | 凭据 | 影响 | 启用条件 |
| --- | --- | --- | --- | --- |
| `cina auth capabilities` | 查看当前环境开放的登录方式 | `none` | `read` | — |
| `cina auth discover` | 查看并校验身份服务的 OIDC 元数据 | `none` | `read` | — |
| `cina auth login` | 使用浏览器和 PKCE 登录身份服务 | `none` | `session` | — |
| `cina auth logout --revoke` | 退出本地身份服务会话，按需申请撤销 | `auth-oidc` | `session` | — |
| `cina auth whoami` | 核对当前已授权的用户身份 | `auth-oidc` | `read` | openid |

## seek

| 命令及示例 | 功能 | 凭据 | 影响 | 启用条件 |
| --- | --- | --- | --- | --- |
| `cina seek files list --workspace aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa --workpiece 0` | 列出应用文本文件及基线版本 | `seek-mcp` | `private-read` | seekMcp、catalog:read、source:read |
| `cina seek files read --workspace aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa --workpiece 0 --base bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb --path README.md` | 按路径与基线读取指定行的源码 | `seek-mcp` | `private-read` | seekMcp、catalog:read、source:read |
| `cina seek login --access source` | 向试点实例单独申请工作区访问权限 | `none` | `session` | seekMcp |
| `cina seek outputs find --query 笔记` | 按应用标题搜索获准的工作区应用 | `seek-mcp` | `read` | seekMcp、catalog:read |
| `cina seek proposals create --workspace aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa --workpiece 0 --base bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb --request-id 8f707b9a-ac73-484d-91ea-913eead29b90 --file edits.json --profile sandbox --dry-run` | 提交现有文本文件的精确替换提案，等待站内审阅 | `seek-mcp` | `proposal` | seekMcp、seekProposals、catalog:read、source:read、draft:propose、确认 |
| `cina seek proposals get 8f707b9a-ac73-484d-91ea-913eead29b90 --workspace aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa --workpiece 0` | 查询同一工作区授权连接提交的提案 | `seek-mcp` | `private-read` | seekMcp、seekProposals、catalog:read、source:read、draft:propose |
| `cina seek status` | 诊断站点访问状态和外部 MCP 能力 | `none` | `probe` | — |
| `cina seek workspaces list` | 列出当前连接获准的工作区 | `seek-mcp` | `read` | seekMcp、catalog:read |

## shop

| 命令及示例 | 功能 | 凭据 | 影响 | 启用条件 |
| --- | --- | --- | --- | --- |
| `cina shop admin admins list` | 后台管理员状态 | `shop-admin` | `private-read` | — |
| `cina shop admin agents list` | 后台客服状态 | `shop-admin` | `private-read` | — |
| `cina shop admin assignments commit 123 --store 12 --kind grant --operation-id 8f707b9a-ac73-484d-91ea-913eead29b90 --file grant.json --profile sandbox --dry-run` | 确认授予或撤销一张根订单的门店履约权 | `shop-admin` | `mutation` | shopAssignments、确认、交互 |
| `cina shop admin assignments receipt 8f707b9a-ac73-484d-91ea-913eead29b90` | 凭后台操作编号核对分配回执 | `shop-admin` | `private-read` | — |
| `cina shop admin assignments review 123` | 核对根订单和授权前驱 | `shop-admin` | `private-read` | — |
| `cina shop admin assignments stores` | 按游标浏览可分配门店 | `shop-admin` | `private-read` | — |
| `cina shop admin categories list` | 后台商品分类 | `shop-admin` | `private-read` | — |
| `cina shop admin coupons list` | 后台优惠券模板列表 | `shop-admin` | `private-read` | — |
| `cina shop admin dashboard` | 后台经营概览 | `shop-admin` | `private-read` | — |
| `cina shop admin invoices list` | 后台开票状态 | `shop-admin` | `private-read` | — |
| `cina shop admin ledger list` | 后台资金流水摘要 | `shop-admin` | `private-read` | — |
| `cina shop admin login` | 交互登录商城后台 | `none` | `session` | — |
| `cina shop admin logout` | 退出商城后台并移除本地凭据 | `shop-admin` | `session` | — |
| `cina shop admin members list` | 后台会员状态 | `shop-admin` | `private-read` | — |
| `cina shop admin orders get 12` | 后台平台订单详情摘要 | `shop-admin` | `private-read` | — |
| `cina shop admin orders history 12` | 后台订单状态历史 | `shop-admin` | `private-read` | — |
| `cina shop admin orders list` | 后台平台订单列表 | `shop-admin` | `private-read` | — |
| `cina shop admin orders remark 12 --input - --profile sandbox --dry-run` | 按内部订单 ID 保存备注，正文从文件或管道输入 | `shop-admin` | `mutation` | shopAdminWrites、确认 |
| `cina shop admin products get 12` | 后台商品和规格摘要 | `shop-admin` | `private-read` | — |
| `cina shop admin products list` | 后台平台商品和上下架状态 | `shop-admin` | `private-read` | — |
| `cina shop admin products set-visibility 12 --visible false --profile sandbox --dry-run` | 变更单件商品上下架状态，可能影响购物车 | `shop-admin` | `mutation` | shopAdminWrites、确认 |
| `cina shop admin refunds get 12` | 后台售后单详情摘要 | `shop-admin` | `private-read` | — |
| `cina shop admin refunds list --limit 20` | 后台售后队列 | `shop-admin` | `private-read` | — |
| `cina shop admin reviews list` | 后台商品评价状态 | `shop-admin` | `private-read` | — |
| `cina shop admin roles list` | 后台角色目录 | `shop-admin` | `private-read` | — |
| `cina shop admin stores list` | 后台门店目录 | `shop-admin` | `private-read` | — |
| `cina shop admin supplier-orders list` | 后台供应商订单列表 | `shop-admin` | `private-read` | — |
| `cina shop admin suppliers get 12` | 后台供应商资料摘要 | `shop-admin` | `private-read` | — |
| `cina shop admin suppliers list` | 后台供应商目录 | `shop-admin` | `private-read` | — |
| `cina shop admin whoami` | 核对当前管理员编号 | `shop-admin` | `private-read` | — |
| `cina shop admin withdrawals list` | 后台提现状态 | `shop-admin` | `private-read` | — |
| `cina shop buyer cart list` | 查看本人购物车商品、数量和有效状态 | `shop-user` | `private-read` | — |
| `cina shop buyer orders get O1001` | 按买家订单号查看本人订单摘要 | `shop-user` | `private-read` | — |
| `cina shop buyer orders list` | 查看本人的订单 | `shop-user` | `private-read` | — |
| `cina shop buyer orders tracking O1001` | 按买家订单号查看物流承运方及轨迹时间 | `shop-user` | `private-read` | — |
| `cina shop categories list` | 浏览公开商品分类树 | `none` | `read` | — |
| `cina shop delivery context` | 查看配送员身份和可选配送范围 | `shop-user` | `private-read` | — |
| `cina shop delivery orders get 123 --scope-kind store --delivery-id 7 --store 12` | 按内部 ID 查询本人配送订单 | `shop-user` | `private-read` | — |
| `cina shop delivery orders list --scope-kind store --delivery-id 7 --store 12` | 查询本人配送订单 | `shop-user` | `private-read` | — |
| `cina shop delivery writeoffs list --scope-kind store --delivery-id 7 --store 12 --order 123` | 查询本人负责订单的核销记录 | `shop-user` | `private-read` | — |
| `cina shop kefu agents list` | 查询可接收转接的客服和绑定 UID | `shop-kefu` | `private-read` | — |
| `cina shop kefu chat history --uid 42 --peer-type member` | 读取指定会话的历史消息摘要 | `shop-kefu` | `private-read` | — |
| `cina shop kefu chat send --uid 12 --peer-type member --input - --profile sandbox --dry-run` | 向指定会话发送一条纯文本消息 | `shop-kefu` | `message` | shopKefuLive、确认、交互 |
| `cina shop kefu chat watch --uid 12 --peer-type member --profile sandbox --dry-run` | 进入客服实时会话，可能影响在线与已读状态 | `shop-kefu` | `realtime` | shopKefuLive、确认、交互 |
| `cina shop kefu customers get 12` | 查看获准会员的编号和等级 | `shop-kefu` | `private-read` | — |
| `cina shop kefu login` | 交互登录客服 | `none` | `session` | — |
| `cina shop kefu logout` | 退出客服并移除本地凭据 | `shop-kefu` | `session` | — |
| `cina shop kefu notifications get 12` | 读取单条通知，保留原已读状态 | `shop-kefu` | `private-read` | — |
| `cina shop kefu notifications list --unread` | 查询客服站内通知和未读数 | `shop-kefu` | `private-read` | — |
| `cina shop kefu notifications mark-read 12 --profile sandbox --dry-run` | 标记当前客服的一条通知为已读 | `shop-kefu` | `mutation` | shopKefuWrites、确认 |
| `cina shop kefu orders get 12` | 按内部 ID 查看客服订单摘要 | `shop-kefu` | `private-read` | — |
| `cina shop kefu orders list 42` | 查询当前客服获准会员的订单 | `shop-kefu` | `private-read` | — |
| `cina shop kefu products get 12` | 查看客服商品卡片 | `shop-kefu` | `private-read` | — |
| `cina shop kefu refunds get 12` | 查看客服售后单摘要 | `shop-kefu` | `private-read` | — |
| `cina shop kefu refunds list` | 查询客服可见的售后队列 | `shop-kefu` | `private-read` | — |
| `cina shop kefu replies list --scope personal` | 查询共享或个人快捷话术 | `shop-kefu` | `private-read` | — |
| `cina shop kefu reply-categories list --scope shared` | 查询快捷话术分类 | `shop-kefu` | `private-read` | — |
| `cina shop kefu sessions list --peer-type member` | 按会员或访客查看当前客服会话 | `shop-kefu` | `private-read` | — |
| `cina shop kefu sessions transfer --uid 42 --peer-type member --to-agent-uid 7 --request-id 8f707b9a-ac73-484d-91ea-913eead29b90 --profile sandbox --dry-run` | 按访客类型将指定会话转给另一名客服 | `shop-kefu` | `mutation` | shopKefuWrites、确认 |
| `cina shop kefu whoami` | 核对客服编号和绑定的会员 UID | `shop-kefu` | `private-read` | — |
| `cina shop manager assignments commit 123 --store 12 --request-key 19f66c83-88b3-49e4-a4b1-5008a9d7b0cb --file shipment.json --profile sandbox --dry-run` | 确认本店分配单整单快递发货 | `shop-user` | `mutation` | shopAssignments、确认、交互 |
| `cina shop manager assignments inbox --store 12` | 查看本店待复核的履约分配 | `shop-user` | `private-read` | — |
| `cina shop manager assignments receipt 19f66c83-88b3-49e4-a4b1-5008a9d7b0cb` | 凭门店请求键核对发货回执 | `shop-user` | `private-read` | — |
| `cina shop manager assignments review 123 --store 12` | 复核本店分配单、授权版本与承运商 | `shop-user` | `private-read` | — |
| `cina shop manager context` | 检查门店管理身份和门店范围 | `shop-user` | `private-read` | — |
| `cina shop manager orders get O1001 --store 12` | 按业务订单号查看门店订单 | `shop-user` | `private-read` | — |
| `cina shop manager orders list --store 12` | 查询指定门店订单 | `shop-user` | `private-read` | — |
| `cina shop partner login --profile sandbox` | 使用独立应用凭据登录商城 OutAPI | `shop-app` | `session` | — |
| `cina shop partner orders list --paid 1` | 按支付和订单状态查询第三方订单 | `shop-out` | `private-read` | GET /order/list |
| `cina shop partner products get 12` | 核对合作方商品与上下架状态 | `shop-out` | `read` | GET /product/{id} |
| `cina shop partner products list --page 1` | 查询第三方应用有权访问的商品 | `shop-out` | `read` | GET /product/list |
| `cina shop partner products set-visibility 12 --visible false --request-id 8f707b9a-ac73-484d-91ea-913eead29b90 --profile sandbox --dry-run` | 变更单件商品上下架状态，可能影响购物车 | `shop-out` | `mutation` | shopVisibility、PUT /product/set_show/{id}/{is_show}、确认 |
| `cina shop partner refresh --profile sandbox` | 显式轮换本地合作方票据，旧票据将失效 | `shop-out` | `session` | — |
| `cina shop products get 123` | 按商品 ID 查看详情与规格 | `none` | `observed-read` | — |
| `cina shop products list --keyword 扳手 --page 1 --limit 10` | 搜索商城商品与价格 | `none` | `observed-read` | — |
| `cina shop supplier admins list` | 供应商操作员状态 | `shop-supplier` | `private-read` | supplier.admin.view |
| `cina shop supplier categories list` | 供应商商品分类 | `shop-supplier` | `private-read` | supplier.product.view |
| `cina shop supplier dashboard` | 供应商经营汇总 | `shop-supplier` | `private-read` | supplier.dashboard.view |
| `cina shop supplier finance summary` | 供应商财务汇总与可用余额 | `shop-supplier` | `private-read` | supplier.finance.view |
| `cina shop supplier invoices list` | 供应商开票状态 | `shop-supplier` | `private-read` | supplier.order.view |
| `cina shop supplier ledger list` | 供应商资金流水 | `shop-supplier` | `private-read` | supplier.finance.view |
| `cina shop supplier login` | 交互登录供应商 | `none` | `session` | — |
| `cina shop supplier logout` | 退出供应商并移除本地凭据 | `shop-supplier` | `session` | — |
| `cina shop supplier menus list` | 查看当前供应商账号的菜单和权限标识 | `shop-supplier` | `private-read` | — |
| `cina shop supplier orders get 12` | 供应商订单详情摘要 | `shop-supplier` | `private-read` | supplier.order.view |
| `cina shop supplier orders history 12` | 供应商订单状态历史 | `shop-supplier` | `private-read` | supplier.order.view |
| `cina shop supplier orders list` | 供应商订单列表 | `shop-supplier` | `private-read` | supplier.order.view |
| `cina shop supplier orders remark 12 --input - --profile sandbox --dry-run` | 按内部订单 ID 保存备注，正文从文件或管道输入 | `shop-supplier` | `mutation` | shopSupplierWrites、supplier.order.manage、确认 |
| `cina shop supplier orders tracking 12` | 供应商物流承运方和轨迹时间 | `shop-supplier` | `private-read` | supplier.order.view |
| `cina shop supplier products get 12` | 查看本店商品与规格 | `shop-supplier` | `private-read` | supplier.product.view |
| `cina shop supplier products list` | 供应商商品列表与上下架状态 | `shop-supplier` | `private-read` | supplier.product.view |
| `cina shop supplier products set-visibility 12 --visible false --profile sandbox --dry-run` | 变更单件商品上下架状态，可能影响购物车 | `shop-supplier` | `mutation` | shopSupplierWrites、supplier.product.manage、确认 |
| `cina shop supplier profile get` | 供应商店铺资料 | `shop-supplier` | `private-read` | supplier.profile.view |
| `cina shop supplier refunds get 12` | 供应商售后单详情摘要 | `shop-supplier` | `private-read` | supplier.refund.view |
| `cina shop supplier refunds list` | 供应商售后列表 | `shop-supplier` | `private-read` | supplier.refund.view |
| `cina shop supplier reviews list` | 供应商评价状态 | `shop-supplier` | `private-read` | supplier.product.view |
| `cina shop supplier roles list` | 供应商角色目录 | `shop-supplier` | `private-read` | supplier.admin.view |
| `cina shop supplier settlements list` | 供应商结算账单 | `shop-supplier` | `private-read` | supplier.finance.view |
| `cina shop supplier withdrawals list` | 供应商提现状态 | `shop-supplier` | `private-read` | supplier.finance.view |
| `cina shop user login` | 交互登录普通用户 | `none` | `session` | — |
| `cina shop user logout` | 退出普通用户并移除本地凭据 | `shop-user` | `session` | — |
| `cina shop work context` | 检查移动工作台身份和权限 | `shop-user` | `private-read` | — |
| `cina shop work orders get O1001` | 按业务订单号查询移动工作台订单 | `shop-user` | `private-read` | — |
| `cina shop work orders list` | 移动工作台订单列表 | `shop-user` | `private-read` | — |
| `cina shop work products list` | 移动工作台商品列表 | `shop-user` | `private-read` | — |
| `cina shop work refunds list` | 移动工作台售后队列 | `shop-user` | `private-read` | — |

## token

| 命令及示例 | 功能 | 凭据 | 影响 | 启用条件 |
| --- | --- | --- | --- | --- |
| `cina token admin models list` | 使用管理密钥查询模型状态和路由数量 | `token-admin` | `read` | models.read |
| `cina token catalog get example demo-model` | 按供应商和 slug 获取公开模型详情 | `none` | `read` | — |
| `cina token catalog list --route-groups default,free` | 查询公开模型目录、能力和价格 | `none` | `read` | — |
| `cina token chat --model example/chat --input - --max-tokens 128 --profile sandbox --dry-run` | 发送一条可能计费的模型推理请求 | `token-user` | `billable` | tokenInference、确认 |
| `cina token me` | 查看工作区预算、钱包余额和剩余额度 | `token-user` | `read` | — |
| `cina token models list --kind all` | 查看用户可见模型和入口，默认 LLM 及 default,free 分组 | `token-user` | `read` | — |
| `cina token providers list` | 查看公开模型供应商及模型数量 | `none` | `read` | — |
