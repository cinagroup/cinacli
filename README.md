# CinaCLI

用 `cina` 或 `cinacli` 在终端访问 CinaAuth、CinaSeek、CinaToken 和 CinaShop。当前版本 `0.1.0-alpha.1` 可在本机安装，提供 **126 条平台命令**。帮助、搜索、Schema 和工具清单均可离线使用。业务写入、实时客服、计费请求和 Seek MCP 默认关闭。

## 先试用

运行环境为 Node.js 24.15+ 的 24.x 系列或 26.x 系列。已拿到本地安装包时，在自己的空项目中安装。

```sh
pnpm add ./cinagroup-cli-0.1.0-alpha.1.tgz
pnpm exec cina --version
pnpm exec cina cli search "查看供应商订单"
pnpm exec cina shop kefu --help
pnpm exec cina schema shop admin assignments commit
```

从源码运行时，先执行 `pnpm install --frozen-lockfile`，然后用 `pnpm dev --help`。以下示例省略 `pnpm exec` 前缀。没有全局安装时，在本地安装目录使用 `pnpm exec cina`，或在源码目录使用 `pnpm dev`。

复制[配置模板](docs/examples/sandbox.json)，只保留要使用的平台，换成自己的 HTTPS 地址。配置中不放密码或令牌。下面的预览只验证本地参数。

```sh
cina profile add sandbox --file ./sandbox.json
cina profile use sandbox
cina shop admin products set-visibility 12 --visible false --profile sandbox --dry-run
```

当 `data.blocked` 列出 `shopAdminWrites`，表示预览已成功，执行受开关限制。`verifiedOnline` 为 `false`，商品、价格、账号和权限还需在线核实。

## 命令范围

| 入口 | 数量 | 主要能力 |
| --- | ---: | --- |
| `auth` | 5 | OIDC 发现、登录能力、浏览器授权、身份核对和退出 |
| `seek` | 8 | 实例诊断，试点 MCP 上的工作区、应用、文件和变更提案 |
| `token` | 7 | 公开目录、供应商、模型、账户额度、管理目录和流式推理 |
| `shop admin` | 31 | 后台概览、账号与角色、商品、订单、售后、财务和履约授权 |
| `shop supplier` | 24 | 店铺资料、子账号权限、商品、订单物流、结算和余额 |
| `shop kefu` | 20 | 客服身份、会话、历史、转接、消息、会员订单、话术和通知 |
| `shop user / buyer / work` | 11 | 用户登录、本人购物车与订单、移动工作台 |
| `shop manager / delivery` | 11 | 门店管理、已分配订单的整单快递、本人配送和核销记录 |
| `shop partner` 和公开商城 | 9 | OutAPI 应用授权、商品、订单、分类和公开目录 |

商城共 106 条。管理员、供应商、客服和普通用户分别登录。即使使用同一个域名，CLI 也会分别保存和读取各角色的凭据。

```sh
cina shop admin login --profile sandbox
cina shop admin orders list --profile sandbox
cina shop supplier login --profile sandbox
cina shop supplier finance summary --profile sandbox
cina shop kefu login --profile sandbox
cina shop kefu sessions list --peer-type member --profile sandbox
```

[操作指南](docs/workflows.zh-CN.md)包含权限、门店发货示例、回执核查与错误恢复。[完整命令参考](docs/commands.md)列出每条命令的示例、凭据和开关。[配置 Schema](docs/profile.schema.json)供编辑器使用。

## 开发与验收

```sh
pnpm generate
pnpm check
```

`pnpm check` 依次校验生成结果、代码规范、类型、构建、单元与契约测试，再在临时空目录安装并运行打包文件。设置 `CINA_SAVE_PACKAGE=1` 可将通过检查的安装包及 SHA-256 校验文件保存到 `artifacts/`。本工作区按父目录的资源约定使用 `bash ../tools/validate-serial.sh pnpm check`。在四个后端仓库位于同级目录且包含对应提交时，可另运行 `pnpm check:sources` 核对源码引用。

[验收记录](docs/verification.zh-CN.md)列出各阶段的本地测试与部署验证情况。本地包尚未发布到 npm。仓库的 `docs/` 目录还提供实施方案、四平台接口基线、商城多角色设计和命令策略表。
