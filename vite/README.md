# Website and mint app

React renders three HTML documents during the build. Vite bundles a separate
entry for each page. Only the mint entry loads the wallet code. No server,
function, account, API key or contract compilation is needed at runtime.

## Development and checks

Run in this directory with the latest stable Node 26 LTS patch and npm 11.
Use `npm ci --ignore-scripts` followed by `npm run dev`. Run `npm run check`
for TypeScript, unit tests and static packaging, then `npm run preview -- --host 127.0.0.1`.
To reproduce the complete clean CI build, run `npm run build` **from the repository
root**. The runtime check reads the [official release index](https://nodejs.org/dist/index.json).
It fails if the index is unavailable or the active runtime differs from the newest
stable LTS patch of the major in `.node-version`. The selected major does not
advance automatically.

Use exact dependencies. Retain the seven-day publication delay, strict peers,
disabled installation scripts and committed lockfile. Check resolved sources,
integrity, publication dates and optional peers when changing dependencies.
Do not use npm to maintain the separate Hardhat dependency tree.

For an isolated browser check, use Playwright for Python and a local Chromium
binary. With preview running, execute `python tests/browser.py` from this directory.
Set `CHROMIUM` if the executable is not at `/usr/bin/chromium`. The script uses
fresh contexts, aborts external requests and injects synthetic providers.
It writes full-page PNGs under `coverage/captures` or `CAPTURES`. No extension
or personal profile is needed. These checks do not certify real wallets.

## Static hosting

Use the repository root, no framework preset, Pages build image v3,
`NODE_VERSION=26`, `SKIP_DEPENDENCY_INSTALL=1`, build command `npm run build`
and output directory `vite/dist`. Configure both preview and production.
Do not publish the repository root or the intermediate `.prerender` directory.
Pages supports [selecting a Node version](https://developers.cloudflare.com/pages/configuration/build-image/).
Do not rely on the image default, a codename, package engines or a guarantee
that a cached major resolves to the newest patch. If the runtime check fails,
refresh the builder/cache and verify its selected Node version before retrying.

Set `SITE_ORIGIN` to the public origin without a trailing slash, for example
`https://example.org`. It defaults to `CF_PAGES_URL` on Pages. Without either,
social metadata uses root-relative URLs for local previews. Never place secrets
in frontend settings. Use `SITE_BASE=/` (default) for Pages at the domain root.
For a different static host mounted under a prefix, set e.g. `SITE_BASE=/crew/`
and mount the contents there. Configure prefix-specific caching and fallback
on that host. Changing the asset base alone does not mount a Pages project.

| URL | File |
| --- | --- |
| / | index.html |
| /mint | mint.html |
| /special-mint-event | special-mint-event.html |
| Missing path | 404.html, HTTP 404 |

[Pages serves extensionless URLs](https://developers.cloudflare.com/pages/configuration/serving-pages/)
and redirects matching HTML filenames. Keep the root 404 to avoid SPA fallback.
Serve HTML with default revalidation. Only fingerprinted assets under `/assets/`
receive immutable caching via [the headers file](https://developers.cloudflare.com/pages/configuration/headers/).
Revalidate the unversioned social image. Avoid cache rules that pin old HTML.

With [Git integration](https://developers.cloudflare.com/pages/configuration/branch-build-controls/),
verify the production branch, build filters and preview controls **before pushing**.
A push can publish production or a preview independently of GitHub Actions.
The workflow checks code, it does not authorize a release. Compare the deployed
commit, output directory, runtime, HTML, asset status and cache headers when
diagnosing stale or broken pages. A local build cannot establish the cause of a
live issue. For rollback use a separately authorized known-good deployment
with its matching build settings.

## Wallet and contract boundary

Use [wagmi Core](https://wagmi.sh/core/api/createConfig) discovery for
[EIP-6963](https://eips.ethereum.org/EIPS/eip-6963) announcements and a
generic EIP-1193 injected fallback. Names are wallet-supplied labels, not
proof of identity. MetaMask, Phantom EVM and Coinbase Wallet require a compatible
injected provider. A Ledger device needs a compatible injected wallet managing
its account. There is no direct hardware transport, QR relay, embedded Safe
integration or proprietary wallet SDK. Mobile users need an injecting browser.

The selected wallet handles reads and writes. The frontend checks Ethereum
Mainnet, reads price, token balances, supply and batch size, and simulates
`mint(uint256)` with the same account, quantity and exact wei value before
asking the wallet to send. The displayed price excludes gas. Only a successful
receipt confirms the mint. A submitted hash is not a receipt. Check Etherscan
before retrying when status is uncertain, especially after switching accounts,
leaving the page or disconnecting. Receipt tracking is in memory.

Keep the public ABI subset in `scripts/contract.ts` consistent with
`../hardhat/contracts/extensions/NftToken.sol` and inherited ERC721A reads.
Contract changes require separate review.
