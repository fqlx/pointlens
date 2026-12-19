# PointLens Auto for Seats.aero

See what each point saves you in cash, right next to the award price. PointLens compares a one-way award with an airline offer on Google Flights and deducts confirmed USD award fees. Hover for the breakdown or click the price to open Google Flights.

**[Download PointLens Auto for Chrome](https://github.com/fqlx/pointlens/archive/refs/heads/main.zip)** · [Install](#install-in-chrome) · [How it works](#how-it-works) · [Privacy](#privacy-and-limits)

![Seats.aero results from New York to Tokyo with a tooltip showing a $1,028 American fare and 2.92 cents per point after $5.60 in fees](docs/pointlens.jpg)

In this example, **35,000 points + $5.60** saves **$1,022.40** compared with a $1,028 ticket. That works out to **2.92¢/pt**. The fee is already deducted. An asterisk, as in **2.84¢/pt\***, means the fee is unknown and the value is before fees.

## Install in Chrome

Anyone can download, install and run PointLens. It uses desktop Chrome, English-language results and USD. You don't need an API key, a build step or a paid fare service.

1. [Download the ZIP](https://github.com/fqlx/pointlens/archive/refs/heads/main.zip) and extract it. Inside **pointlens-main**, find **PointLens-Auto**. Keep that inner folder somewhere permanent.
2. Paste `chrome://extensions` into Chrome’s address bar. Turn on **Developer mode**. Disable older copies of PointLens to avoid duplicate badges.
3. Click **Load unpacked** and select the **PointLens-Auto** folder that contains `manifest.json`.
4. Open or refresh your [Seats.aero](https://seats.aero/) Quick Compare or Explore table. Prices appear automatically. Keep the tab in focus while they load.

To upgrade from a version before 1.7, copy the new release into your installed folder, then open **PointLens Auto** from the Chrome toolbar. The header shows the version Chrome is running. If you see **Apply local update**, click it and refresh your Seats.aero results after the popup closes. If the old popup still appears, use the reload icon on the PointLens card at `chrome://extensions` and refresh Seats.aero.

From 1.7 onward, PointLens can reload a completed build in that same folder automatically. Keep a Seats.aero results table in focus. If copying a build by hand, copy `build.json` last. PointLens only checks local files and never downloads code from GitHub.

## Using the table

An ellipsis (**…**) means the fare is queued or loading. The value replaces the dots when the comparison finishes, for example **7.85¢/pt**.

PointLens starts with the cabin you sorted by, from the top of the screen down. With no sort selected, it checks earlier dates first, then lower points prices. Scroll or change the sort and the next check follows the new view. Click the dots to move an award up next. Matching awards share one cash lookup, so several values can appear together. Each program’s fees are still calculated separately.

| Action | What happens |
| --- | --- |
| Load a results table or scroll | PointLens checks visible awards automatically, one cash fare at a time. |
| Hover over an award | Shows the cash price, airline, fee status and available fare details. |
| Click the ¢/pt value or underlined cash price | Opens the comparison in Google Flights. The original points amount still opens Seats.aero details. |
| Press **Shift+Enter** on an award | Checks its price or opens the existing comparison. |
| Choose **Clear prices** in the popup | Discards cached comparisons and checks visible awards again when you return to the results. |

## How it works

**Cents per point = (cash fare in dollars − award fees in dollars) × 100 ÷ points.**

PointLens checks the matching award tooltip for the exact points and USD fee. It leaves an asterisk when a fee is missing, ambiguous, in another currency, or zero without a clear waiver.

For each new comparison, PointLens opens a temporary Google Flights tab for one adult. It checks the airports, departure date, cabin and maximum stops. It ranks eligible visible itineraries by their advertised price, then checks one itinerary for the lowest qualifying USD offer Google marks as sold by a matching airline. For codeshares, it matches the seller to a marketing carrier. PointLens recognizes branded fares such as Delta One and skips offers Google flags as downgrades. When a single airline offer omits the cabin, PointLens can confirm business class by expanding the selected itinerary and checking every leg, the route, the seller and the price.

Google sometimes lists domestic first under Business. PointLens can use an unnamed airline offer in that case only if both the nonstop result and the selected itinerary explicitly say First Class and the airline shows a single offer.

The comparison can have a different airline, departure time, baggage allowance or fare rules. It can also have fewer stops. It may miss a cheaper ticket. Check the itinerary and final price with the airline before transferring points.

## If a badge says Retry

Hover for the reason. PointLens shows **Retry** when it cannot confirm a comparable fare, when the lookup times out or when you take over the temporary tab. Leave the temporary tab in the background and click **Retry** to try again. Failed searches are never repeated automatically.

- **Pause** can mean Google requested verification. PointLens stops lookups for 15 minutes when it detects a challenge.
- If your copy says **Background search stopped**, update to the latest version. Reload both the extension and the Seats.aero page. The new tooltip distinguishes a closed comparison tab from an activated one.

## Privacy and limits

PointLens is an independent, experimental extension. Google restricts automated access to flight search and booking pages. Review [Google’s terms](https://policies.google.com/terms?hl=en-US) and [robots instructions](https://www.google.com/robots.txt) before use. Google may block checks or change its page. PointLens stops before checkout and does not attempt to solve challenges.

Searches run in your Chrome profile. Google receives the airports, date, cabin and any nonstop preference. Your browser may keep a history, and Google may associate searches with your account. PointLens does not send points, balances, award fees or loyalty program names to Google. It has no separate fare server.

Page scripts run on Seats.aero and Google Flights. The Flights script checks whether its tab belongs to a pending lookup before inspecting fares. Chrome storage holds session data and local reload information. Alarms clean up stalled lookups. Quotes and itinerary links are reused for 15 minutes per route, date, cabin and stop limit. Fees are calculated separately for each award. Expired quotes can remain in session storage until cleared or the session ends.

## Development

Use Node.js 24.12 or later. Chrome users can skip this section. The installer folder already contains the generated JavaScript, static assets and Manifest V3 configuration.

```sh
npm install --ignore-scripts
npm run check
```

### Local hot reload

Run `npm run dev` while editing `src/` or the extension's HTML, CSS, icons and manifest. The watcher rebuilds the unpacked extension in `PointLens-Auto/`. A one-time `npm run build` also triggers a reload if the output changed. Stop the watcher with Ctrl+C.

While an award table is in focus, PointLens checks its own local `build.json` every four seconds and after a comparison. It waits for an active lookup or verification pause to finish. Once the build changes, PointLens restarts and refreshes the results page. Other open results tabs wait until you return to them. Checks are deferred while an input or dialog is active. Unsaved page state can be lost on refresh. The session price cache starts fresh.

The build marker covers the packaged scripts and static assets. It is written last, so failed builds and unchanged output do not trigger a reload. There is no development server or new host permission. If you loaded a different folder or a refresh did not complete, reload the extension once and refresh the results tab.

| Command | Purpose |
| --- | --- |
| `npm run build` | Bundle the four Chrome entry points using esbuild. |
| `npm run dev` | Watch TypeScript and extension assets and trigger local hot reload. |
| `npm test` | Build and run the offline Node test suite. |
| `npm run format` | Apply Prettier to the source, test files and tooling. |
| `npm run check` | Run strict TypeScript checks, ESLint with typescript-eslint, formatting checks, bundle verification and tests. |

The build plugin checks extension version consistency, verifies the scripts referenced by the manifest and popup, and rejects external imports. Commit the generated files in `PointLens-Auto/` with their source changes so the public download stays ready to install.

The Seats.aero table logic lives in `src/content.ts` and `src/content/`. The Google Flights parser and lookup flow live in `src/fares.ts` and `src/flights.ts`. The worker coordinates tabs, session storage and timeouts. Shared data types and the Chrome API calls used by PointLens are defined in `src/types.ts` and `src/browser.d.ts`.

Tests simulate Chrome APIs, award tables, Google Flights pages and the popup. They make no live searches. After changing page selectors, also check a nonstop and a connecting itinerary in Chrome. Compare the airline seller, cabin, fees and destination link against the live results.
