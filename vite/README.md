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
its account. Direct USB and QR relays
are outside this integration. Standalone mobile users need an injecting browser.

The selected wallet handles reads and writes. The frontend checks Ethereum
Mainnet, reads price, token balances, supply and batch size, and simulates
`mint(uint256)` with the same account, quantity and exact wei value before
asking the wallet to send. The displayed price excludes gas. Only a successful
receipt confirms the mint. A submitted hash is not a receipt. Check Etherscan
before retrying when status is uncertain, especially after switching accounts,
leaving the page or disconnecting. Receipt tracking is in memory.
For browser wallets, a gas repricing follows the replacement receipt. A cancellation
or different operation ends mint tracking. The page remembers the nonce observed
for the original hash and can look up a replacement by sender and nonce, or
scan new blocks if the provider lacks that method. If the original transaction
was never visible, the pending nonce is only a hint. The original receipt
takes priority throughout the three-minute check, including the independent
read in the last five seconds. If only a possible replacement remains at the
deadline, verify it in the wallet. Check again only retries tracking and
never sends another mint.

Keep the public ABI subset in `scripts/contract.ts` consistent with
`../hardhat/contracts/extensions/NftToken.sol` and inherited ERC721A reads.
Contract changes require separate review.

## Safe multisig

In [Safe Wallet](https://app.safe.global/) on Ethereum Mainnet, go to
[Apps → Add Custom App](https://help.safe.global/articles/1436723729-add-a-custom-safe-app)
and paste the full HTTPS URL ending in `/mint`. Use the domain root for hosting.
Serve the public manifest, icon, redirects and headers with the site. Allow
Safe to frame the mint page and avoid a conflicting X-Frame-Options header.

The embedded page loads the [Safe Apps SDK](https://github.com/safe-global/safe-apps-sdk)
and accepts replies only from its parent at `https://app.safe.global`.
The SDK uses Safe Wallet for reads, proposals and status. Safe infrastructure
must be available for this flow. The site operator needs no project ID,
API key, RPC endpoint or server. Standalone wallets work independently.

Verify the Safe address, amount and ETH value before proposing. Simulation
checks the current mint call from the Safe address. Supply can change before
execution. Collect signatures and execute in Safe. The Safe pays the mint
price and receives the NFTs. The proposal hash tracks the queue entry.
Only the Ethereum transaction hash links to Etherscan. A successful Safe
status, receipt and matching ERC-721 mint transfers are required for confirmation.
While the iframe stays open, switching Safes pauses tracking for the previous
address. Returning to that Safe resumes the proposal with its original quantity.
The app refreshes the network, signer permissions and threshold every six seconds. Check the Safe queue and history
before trying again after a reload, account change or ambiguous result.

After building, run `npm run test:browser` with `CHROMIUM` set to the path of a
local Chrome or Chromium executable. CI uses the runner’s Chrome installation.
The tests intercept the parent and app requests and use synthetic wallets.
They run without a server or a real Safe.
