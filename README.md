# PointLens Auto for Seats.aero

PointLens shows the value of each point next to award prices on Seats.aero. It compares Google Flights fares and deducts known USD award fees.

## Install in Chrome

1. **[Download PointLens (ZIP)](https://github.com/fqlx/pointlens/archive/refs/heads/main.zip)** and unzip it.
2. On your computer, paste `chrome://extensions` into Chrome’s address bar and press Enter.
3. Turn on **Developer mode** in the top right, then click **Load unpacked** in the top left.
4. Open **pointlens-main** and select the **PointLens-Auto** folder inside it.
5. Open [Seats.aero](https://seats.aero/search) and search for a flight, or refresh your existing results.

Stay on the results tab. You’ll see **…** beside the award being checked, then a value like **7.85¢/pt**. Hover for the cash fare or click the value to open Google Flights.

**Keep the PointLens-Auto folder in place.** Chrome loads the extension from that folder. You can delete the ZIP.

## Update PointLens

GitHub installs are manual. PointLens doesn’t check for or download updates.

1. **[Download the latest ZIP](https://github.com/fqlx/pointlens/archive/refs/heads/main.zip)** and unzip it.
2. Open the new **PointLens-Auto** folder. Copy everything inside it into your **existing PointLens-Auto** folder. Choose **Replace** when asked.
3. Go to `chrome://extensions` and click the **Reload** icon ↻ on the PointLens card.
4. Refresh your [Seats.aero](https://seats.aero/search) results.

You only need **Load unpacked** the first time. To check your installed version, open PointLens from Chrome’s Extensions menu.

<details>
<summary>Troubleshooting</summary>

- **Chrome says the manifest is missing.** Select the inner **PointLens-Auto** folder that contains `manifest.json`.
- **Prices appear twice.** Disable older copies of PointLens at `chrome://extensions`.
- **Still seeing the old version?** Check that the new files went directly into the folder Chrome loads. There should be a single **PointLens-Auto** folder with `manifest.json` inside.

</details>

## What it looks like

![Seats.aero results from New York to Tokyo with a tooltip showing a $1,028 American fare and 2.92 cents per point after $5.60 in fees](docs/pointlens.jpg)

In this example, **35,000 points + $5.60** saves **$1,022.40** compared with a $1,028 ticket. That works out to **2.92¢/pt**. The fee is already deducted. An asterisk, as in **2.84¢/pt\***, means the fee is unknown and the value is before fees.

## Using the table

PointLens works in desktop Chrome with English-language results and USD. No API key or paid fare service is required. Leave the temporary Google Flights tabs in the background while PointLens checks fares.

PointLens works down the visible rows. Within each row it checks the cabin you sorted by first, then the remaining awards from lowest to highest points. Scroll or change the sort and the next check follows the new view.

Only the active check shows **…**. Hover over a waiting award and click **Check** to move it up next. Cached fares can appear immediately, and matching awards can fill in together. Each program’s fees are calculated separately.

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

Hover for the reason. PointLens shows **Retry** when it cannot confirm a comparable fare, when the lookup times out or when you take over the temporary tab. Leave the temporary tab in the background and click **Retry** to try again. A manual retry gives a slow fare more time. Failed searches are never repeated automatically.

- **Pause** can mean Google requested verification. PointLens stops lookups for 15 minutes when it detects a challenge.
- If your copy says **Background search stopped**, [update PointLens](#update-pointlens) for more specific error messages.

## Privacy and limits

PointLens is an independent, experimental extension. Google restricts automated access to flight search and booking pages. Review [Google’s terms](https://policies.google.com/terms?hl=en-US) and [robots instructions](https://www.google.com/robots.txt) before use. Google may block checks or change its page. PointLens stops before checkout and does not attempt to solve challenges.

Searches run in your Chrome profile. Google receives the airports, date, cabin and any nonstop preference. Your browser may keep a history, and Google may associate searches with your account. PointLens does not send points, balances, award fees or loyalty program names to Google. It has no separate fare server.

Page scripts run on Seats.aero and Google Flights. The Flights script checks whether its tab belongs to a pending lookup before inspecting fares. Chrome storage holds session data and the time you last cleared prices. Alarms clean up stalled lookups. Quotes and itinerary links are reused for 15 minutes per route, date and cabin. A fare from a broader search can also serve a tighter stop limit if the itinerary meets it. Nonstop searches stay separate. Expired quotes can remain in session storage until cleared or the session ends.

## Development

Use Node.js 24.12 or later. Chrome users can skip this section. The installer folder already contains the generated JavaScript, static assets and Manifest V3 configuration.

```sh
npm install --ignore-scripts
npm run check
```

### Hot reload for development

1. Run `npm run dev` to create **PointLens-Dev** and watch for edits.
2. In `chrome://extensions`, disable the public copy, then choose **Load unpacked** and select **PointLens-Dev**. Chrome labels this copy **(Dev)**.
3. Keep Seats.aero results in focus. Edit TypeScript in `src/` or the HTML, CSS, icons and manifest in `PointLens-Auto/`. The watcher writes only to `PointLens-Dev/`. Stop it with Ctrl+C.

Only the development copy checks its local `build.json`. It checks every four seconds and after fare comparisons, waits for active lookups and verification pauses to finish, then reloads a changed build and refreshes the results page. A refresh can discard unsaved page state. Failed builds and unchanged output leave the page alone.

| Command | Purpose |
| --- | --- |
| `npm run build` | Build the public extension in `PointLens-Auto/` without hot reload. |
| `npm run build:dev` | Build the development copy in `PointLens-Dev/` once. |
| `npm run dev` | Watch source files and rebuild the development copy with hot reload. |
| `npm test` | Build and run the offline Node test suite. |
| `npm run format` | Apply Prettier to the source, test files and tooling. |
| `npm run check` | Run strict TypeScript checks, ESLint with typescript-eslint, formatting checks, bundle verification and tests. |

The build plugin checks extension version consistency, verifies the scripts referenced by the manifest and popup, and rejects external imports. Commit the generated files in `PointLens-Auto/` with their source changes so the public download stays ready to install.

The Seats.aero table logic lives in `src/content.ts` and `src/content/`. The Google Flights parser and lookup flow live in `src/fares.ts` and `src/flights.ts`. The worker coordinates tabs, session storage and timeouts. Shared data types and the Chrome API calls used by PointLens are defined in `src/types.ts` and `src/browser.d.ts`.

Tests simulate Chrome APIs, award tables, Google Flights pages and the popup. They make no live searches. After changing page selectors, also check a nonstop and a connecting itinerary in Chrome. Compare the airline seller, cabin, fees and destination link against the live results.
