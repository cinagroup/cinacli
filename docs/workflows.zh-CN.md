# CinaCLI 操作指南

命令的完整拼写和权限见[命令参考](commands.md)。本文的示例编号、订单、应用、摘要和快递信息全部为演示数据。所有含 `--dry-run` 的命令都可以在关闭开关的情况下预览。示例文件路径相对于源码目录，安装包内也可在 `node_modules/@cinagroup/cli/docs/examples` 找到。

## 1. 配置与诊断

将[模板](examples/sandbox.json)复制为个人文件。删除不用的端点，替换示例域名和应用 ID。每个地址只含协议、主机和可选端口，末尾不加斜杠。只有 `environment=test` 的本机回环地址可用 HTTP，测试时只使用合成数据。`profile update` 会替换整份 profile。配置放在 Linux 的 `$XDG_CONFIG_HOME/cina` 或 `~/.config/cina`、macOS 的 `~/Library/Application Support/Cina`、Windows 的 `%APPDATA%\Cina`。

```sh
cina profile add sandbox --file ./sandbox.json
cina profile show sandbox
cina profile use sandbox
cina doctor --profile sandbox
cina credentials status --profile sandbox
cina doctor --profile sandbox --online
```

最后一条会访问已配置的公开诊断接口，逐项检查 `data.checks`。默认的 `doctor` 只检查配置和系统密钥库。`--profile` 优先于 `CINA_PROFILE`，后者优先于 `profile use` 保存的环境。CI 预置可信配置并显式选用 profile。CI 不接受从当前项目导入新配置。

| 使用场景 | 配置端点 | 取得凭据 |
| --- | --- | --- |
| 身份 | `auth` | `auth.clientId` 对应允许本机随机端口回调的原生公共客户端，`auth login` 登录 |
| 工作区 | `seek` | 试点实例启用 `seekMcp` 后单独用 `seek login` 授权 |
| 推理网关 | `tokenProxy` | `token-user` 或 `CINA_TOKEN_USER_KEY` |
| 模型管理 | `tokenAdmin` | `token-admin` 或 `CINA_TOKEN_ADMIN_KEY` |
| 公开商城、会员与门店 | `shopStore` | 目录匿名，其他使用 `shop user login` 后的 `shop-user` |
| 第三方应用 | `shopPartner` | `shop.appId` 配合 `shop-app` 或 `CINA_SHOP_APP_SECRET`，登录后使用 `shop-out`。作业也可直接注入 `CINA_SHOP_OUT_TOKEN` |
| 后台、供应商、客服 | `shopAdmin`、`shopSupplier`、`shopKefu` | 各角色交互登录到 `shop-admin`、`shop-supplier`、`shop-kefu` |

从可信密钥工具经标准输入导入，例如 `cina credentials set token-user --stdin --profile sandbox < /path/to/private-key-file`。只接受 `token-user`、`token-admin` 和 `shop-app`。密钥保存在系统凭据库，配置文件不含密钥。环境变量只在当前进程覆盖对应槽位，使用时显式指定 profile。`credentials forget` 只能清除本地记录。需要服务端撤销时使用对应退出流程并核对 `remoteRevocation`。换号或更换地址前先处理旧授权。

## 2. 后台、供应商、客服

分别执行需要的命令。密码、短信验证码只在本机交互提示中填写。若后台使用短信二次验证，设置 `shop.adminLogin` 为 `sms`。服务要求额外网页挑战时按提示在平台完成验证。

```sh
cina shop admin login --profile sandbox
cina shop admin whoami --profile sandbox
cina shop admin dashboard --profile sandbox
cina shop admin orders get 123 --profile sandbox
cina shop admin orders history 123 --profile sandbox

cina shop supplier login --profile sandbox
cina shop supplier menus list --profile sandbox
cina shop supplier orders list --page 1 --limit 10 --profile sandbox
cina shop supplier settlements list --profile sandbox

cina shop kefu login --profile sandbox
cina shop kefu whoami --profile sandbox
cina shop kefu sessions list --peer-type member --profile sandbox
cina shop kefu chat history --uid 42 --peer-type member --profile sandbox
cina shop kefu orders list 42 --profile sandbox
```

后台订单详情及备注用订单内部 ID。供应商必须有本店权限。受限子账号以当前菜单和服务端授权为准。客服的 `member` 与 `tourist` 分开处理，相同 UID 不能跨类型复用。历史消息默认隐藏正文，获准时可使用 `--include-text`。客服的会员订单列表使用客户 UID。后台人员目录不能代替客服登录。

以下只作预览。`shopAdminWrites`、`shopSupplierWrites`、`shopKefuWrites` 和 `shopKefuLive` 分别控制后台写入、供应商写入、客服常规操作和实时通信。合作方上下架另用 `shopVisibility`。生产上下架同时要求 `--confirm-product` 匹配商品 ID 和终端手工确认。

```sh
cina shop supplier products set-visibility 12 --visible false --profile sandbox --dry-run
printf '%s' '核对包裹数量' | cina shop admin orders remark 123 --input - --profile sandbox --dry-run
cina shop kefu sessions transfer --uid 42 --peer-type member --to-agent-uid 7 --request-id 8f707b9a-ac73-484d-91ea-913eead29b90 --profile sandbox --dry-run
printf '%s' '您好，正在为您查询。' | cina shop kefu chat send --uid 42 --peer-type member --input - --profile sandbox --dry-run
```

转接前用 `shop kefu agents list` 核对接手人。进入会话可能改变在线与已读状态。`chat watch` 和 `chat send` 需要本地终端确认。`saved=true` 表示服务端记录了消息，`delivery=unconfirmed` 时客户是否收到仍未知。断线或转出后先核对权限和历史，不自动重发。

## 3. 买家、移动工作台、门店与配送

```sh
cina shop user login --profile sandbox
cina shop buyer orders list --profile sandbox
cina shop work context --profile sandbox
cina shop work orders get O1001 --profile sandbox
cina shop manager context --profile sandbox
cina shop manager orders get O1001 --store 12 --profile sandbox
cina shop delivery context --profile sandbox
cina shop delivery orders get 123 --scope-kind store --delivery-id 7 --store 12 --profile sandbox
```

买家、移动工作台和门店普通订单详情使用业务订单号。配送详情用内部 ID，平台配送指定 `--scope-kind platform --store 0` 和配送身份编号。工作台、门店和配送业务查询先读取当前上下文。范围变化时停止并重新选择。一个账号有多种身份时，命令不会自动改用其他身份。

### 后台分配与门店发货

这是两项独立业务，提交均需要 `shopAssignments` 和终端再次输入目标订单 ID。建议两个操作员使用各自的 profile。示例中的门店为 12，订单内部 ID 为 123。

1. 后台查 `shop admin assignments review 123` 和 `shop admin assignments stores`。候选门店按 `--after` 续页。核对 `can_append` 和 `expected_head`，只从对应的 `grant` 或 `revoke` 分支取版本和来源摘要。撤销须使用原目标门店和原批准的摘要。授权或撤销使用新的小写 UUID v4。
2. 按[授权示例](examples/grant.json)填写独立的 UTF-8 JSON 文件，最大 4096 字节。`expected_head` 必须与复核结果一致，首条授权的序号为 0，前驱为空。提交文件和命令中的门店、订单、操作类型和操作编号必须相同。
3. 门店用 `shop manager assignments inbox --store 12` 查待办，再用 `shop manager assignments review 123 --store 12` 复核授权、商品、门店和可选承运商。待办摘要不能替代复核。收件人信息不输出到 CLI。
4. 按[整单快递示例](examples/shipment.json)填写最多 8192 字节的 JSON。使用门店复核结果中的 `scope_key`、`order_revision` 和 `grant` 内的操作编号、序号、授权摘要及来源摘要。承运商名称和代码必须配对。只支持整单快递，门店另建 UUID v4 请求键。

```sh
cina shop admin assignments commit 123 --store 12 --kind grant --operation-id 8f707b9a-ac73-484d-91ea-913eead29b90 --file docs/examples/grant.json --profile sandbox --dry-run
cina shop manager assignments commit 123 --store 12 --request-key 19f66c83-88b3-49e4-a4b1-5008a9d7b0cb --file docs/examples/shipment.json --profile sandbox --dry-run
```

仅在获准的实例中使用实际复核值、正式业务输入和各自的身份执行。锁定订单并判断能否提交由服务端完成。授权回执只证明分配状态。门店回执中的 `delivery-recorded` 表示已登记发货。超时、断网或回执不匹配时按原键查询。

```sh
cina shop admin assignments receipt 8f707b9a-ac73-484d-91ea-913eead29b90 --profile sandbox
cina shop manager assignments receipt 19f66c83-88b3-49e4-a4b1-5008a9d7b0cb --profile sandbox
```

查不到记录时返回 `OUTCOME_UNKNOWN`。保留原请求，核对服务器审计与业务状态，避免更换请求键后再发或自动撤销。若返回 `replayed=true`，服务端识别了之前的请求。服务端还需分别启用 `ADMIN_FULFILLMENT_ASSIGNMENT_RUNTIME` 与 `MANAGER_FULFILLMENT_ASSIGNMENT_RUNTIME`。

## 4. 身份、工作区与模型

```sh
cina auth discover --profile sandbox
cina auth login --profile sandbox
cina auth whoami --profile sandbox
cina auth logout --revoke --profile sandbox
cina seek status --profile sandbox
cina token catalog list --profile sandbox
cina token models list --kind all --profile sandbox
cina token me --profile sandbox
```

CinaAuth 采用浏览器、PKCE 和 `http://127.0.0.1:<随机端口>/oauth/callback`。需要邮箱或离线续期时按授权范围申请 `--email` 或 `--offline`。不要把身份令牌发给另外三个服务。

Seek 先核对实例的外部 MCP 支持。`seek login --access catalog` 用于工作区和应用列表，`source` 增加源码读取，`propose` 增加提案权限。开关 `seekProposals` 依赖 `seekMcp`。`files list` 后保留 `meta.baseCommit`，文件发生变化时重新检查基线。提案最多涉及 5 个文件和 50 次精确替换，文件格式见[提案示例](examples/edits.json)。提交只创建待审草稿。用原连接的 `seek proposals get` 查询，不能自动合并。

计费推理要求 `tokenInference`、字面模型 ID、`--max-tokens` 和明确确认。先查用户模型列表。下例从管道读入正文并离线预览。真实管道执行时必须另行明确确认，禁止在中断后自动补发。

```sh
printf '%s' '请概括以下内容' | cina token chat --model example/chat --max-tokens 128 --input - --profile sandbox --dry-run
```

## 5. 自动化和错误恢复

- `cina schema <命令路径>` 返回 `inputSchema`、`successSchema`、`errorSchema`。适用时另有 `dryRunSchema`、`fileSchema`、`streamSchema`。`cina tools` 只列出 6 项公开只读工具。`--format table` 仅用于有列定义的查询。
- 成功时 stdout 为一份 JSON，常规失败时 stderr 为错误 JSON。交互提示走 stderr。脚本应使用 `--no-input`，仅对明确支持非交互且已经授权的业务使用 `--yes`。授权、支付风险和生产操作限制始终生效。
- `token chat --stream` 逐行输出 `start / delta / done` 或终止错误。`shop kefu chat watch` 逐行输出 `connected / message / closed` 或错误。检查序号、终止事件与进程退出码。已输出的流发生错误时错误事件仍在 stdout。
- 一次取一页。一般商城列表按 `page/limit`，会话按 `nextCursor`，历史消息按 `--before`，履约待办按 `next_after`，Seek 文件按基线和行号继续。ID 和金额保留返回契约中的精度，不把订单号当数值计算。

| 退出码 | 下一步 |
| --- | --- |
| 0 | 读取数据，预览时另检查阻断项，诊断时逐项检查结果 |
| 1、2 | 检查安装、参数、配置及文件权限 |
| 3、4 | 核对账号、授权范围、门店、会话和是否明确确认 |
| 5 | 核对资源、钥匙串、实例支持和功能开关 |
| 6 | 重新读取状态，检查请求版本、业务限制与幂等键 |
| 7 | 按服务端提示等待 |
| 8、9 | 检查网络或接口契约，停止消费异常结果 |
| 10、130 | 结果未知、部分结果或用户中断。检查 `outcomeUnknown` 和原操作记录，先对账再决定后续步骤 |
