# CinaCLI

CinaCLI brings CinaAuth, CinaSeek, CinaToken, and CinaShop to the terminal. Use `cina` or `cinacli` to run any of the **126 platform commands**. Help, search, command schemas, and the list of available tools work offline.

Version `0.1.0-alpha.1` is available as a local package. It has not been published to npm. Operations that change business data, live customer support, billable requests, and the CinaSeek MCP integration are disabled by default.

## Quick start

Use Node.js 24.x (24.15.0 or later) or 26.x with pnpm.

### Run from source

From the repository root, install the locked dependencies and open the English help page.

```sh
pnpm install --frozen-lockfile
pnpm dev --help --lang en
```

### Install from a local archive

If you have the package archive, place it in your project directory and run the following commands.

```sh
pnpm add ./cinagroup-cli-0.1.0-alpha.1.tgz
pnpm exec cina --version
pnpm exec cina cli search "supplier orders" --lang en
pnpm exec cina shop kefu --help --lang en
pnpm exec cina schema shop admin assignments commit
```

The remaining examples use `cina` for brevity. Replace it with `pnpm exec cina` in a project with a local installation or `pnpm dev` in the source repository. Use `--lang en` for English help and search results.

### Configure a sandbox and preview a change

Copy the [profile template](docs/examples/sandbox.json) to `./sandbox.json`. Keep only the endpoints you need and replace the example addresses with your HTTPS origins. Keep passwords and tokens out of the file.

```sh
cina profile add sandbox --file ./sandbox.json
cina profile use sandbox
cina shop admin products set-visibility 12 --visible false --profile sandbox --dry-run
```

This previews hiding product `12` without contacting the store or reading credentials. With the default settings, `data.blocked` lists `shopAdminWrites`. The preview succeeded, but the write is disabled. A value of `false` for `data.verifiedOnline` means the CLI has not checked the product, price, account, or permissions against the live service.

## Command coverage

| Command group | Count | Main capabilities |
| --- | ---: | --- |
| `auth` | 5 | OIDC discovery, supported sign-in methods, browser authorization, identity checks, and sign-out |
| `seek` | 8 | Instance diagnostics, plus workspaces, apps, files, and change proposals on deployments running the MCP pilot |
| `token` | 7 | Public catalog, providers, models, account quotas, admin catalog, and streaming inference |
| `shop admin` | 31 | Dashboard, accounts, roles, products, orders, after-sales support, finances, and fulfillment assignments |
| `shop supplier` | 24 | Store profile, subaccount permissions, products, orders, shipment tracking, settlements, and balances |
| `shop kefu` | 20 | Support agent identity, conversations, chat history, transfers, messages, member orders, saved replies, and notifications |
| `shop user`, `shop buyer`, `shop work` | 11 | User sign-in, personal carts and orders, and the mobile staff dashboard |
| `shop manager`, `shop delivery` | 11 | Store management, whole-order shipping for assigned orders, personal delivery tasks, and redemption records |
| `shop partner`, `shop categories`, `shop products` | 9 | OutAPI app authorization, products, orders, categories, and the public storefront |

## CinaShop roles

CinaShop accounts for 106 commands. Administrators, suppliers, customer support agents (`kefu`), and regular users sign in separately. The CLI keeps their credentials separate even when the roles share a domain.

Run the commands for the role you use. Each example signs in and then reads data using that role's permissions.

```sh
cina shop admin login --profile sandbox
cina shop admin orders list --profile sandbox

cina shop supplier login --profile sandbox
cina shop supplier finance summary --profile sandbox

cina shop kefu login --profile sandbox
cina shop kefu sessions list --peer-type member --profile sandbox
```

## Documentation

- [Operator guide](docs/workflows.zh-CN.md) (Chinese) covers permissions, store fulfillment, receipt checks, and error recovery.
- [Command reference](docs/commands.md) (Chinese) lists examples, credentials, and feature flags for every platform command.
- [Profile JSON Schema](docs/profile.schema.json) provides editor validation and completion.
- [Verification report](docs/verification.zh-CN.md) (Chinese) records local test results and identifies checks that still require a deployed environment.

The repository's `docs/` directory also contains the implementation plan, platform API contracts, CinaShop role design, and command policies.

## Development and testing

```sh
pnpm generate
pnpm check
```

`pnpm generate` rebuilds the command catalog, schemas, and reference documentation. `pnpm check` verifies the generated files, runs lint and type checks, builds the CLI, and runs unit and contract tests. It then installs and runs the packaged CLI in a clean temporary directory.

Set `CINA_SAVE_PACKAGE=1` when running `pnpm check` to save the tested archive and its SHA-256 checksum in `artifacts/`.

In the shared CinaGroup workspace, run `bash ../tools/validate-serial.sh pnpm check` to serialize resource-intensive checks. If the four backend repositories are sibling directories and contain the pinned commits, run `pnpm check:sources` to verify the source references.
