# PointLens Auto for Seats.aero

PointLens shows cents per point beside awards on Seats.aero and deducts known USD fees. It checks fares in the background without opening Google Flights tabs. No API key or local server is needed.

## Install in Chrome

1. **[Download PointLens (ZIP)](https://github.com/fqlx/pointlens/archive/refs/heads/main.zip)** and unzip it.
2. On your computer, paste `chrome://extensions` into Chrome’s address bar and press Enter.
3. Turn on **Developer mode** in the top right, then click **Load unpacked** in the top left.
4. Open **pointlens-main** and select the **PointLens-Auto** folder inside it.
5. Open [Seats.aero](https://seats.aero/search) and search for a flight, or refresh your existing results.

You can switch tabs while prices load. Hover over a value for the cash fare or click it to check the airline offer on Google Flights.

**Keep the PointLens-Auto folder in place.** Chrome loads the extension from that folder. You can delete the ZIP.

## Update PointLens

GitHub installs are manual. PointLens doesn’t check for or download updates.

1. **[Download the latest ZIP](https://github.com/fqlx/pointlens/archive/refs/heads/main.zip)** and unzip it.
2. Open the new **PointLens-Auto** folder. Copy everything inside it into your **existing PointLens-Auto** folder. Choose **Replace** when asked.
3. Go to `chrome://extensions` and click the **Reload** icon ↻ on the PointLens card.
4. Refresh your [Seats.aero](https://seats.aero/search) results.

Chrome may ask you to approve access to www.google.com for background fare checks. You only need **Load unpacked** the first time. To check your installed version, open PointLens from Chrome’s Extensions menu.

<details>
<summary>Troubleshooting</summary>

- **Chrome says the manifest is missing.** Select the inner **PointLens-Auto** folder that contains `manifest.json`.
- **Prices appear twice.** Disable older copies of PointLens at `chrome://extensions`.
- **Still seeing the old version?** Check that the new files went directly into the folder Chrome loads. There should be a single **PointLens-Auto** folder with `manifest.json` inside.

</details>

## What it looks like

![Seats.aero results from New York to Tokyo with a tooltip showing a $1,028 American fare and 2.92 cents per point after $5.60 in fees](docs/pointlens.jpg)

In this example, **35,000 points + $5.60** saves **$1,022.40** compared with a $1,028 ticket. That works out to **2.92¢/pt**. The fee is already deducted. An asterisk, as in **2.84¢/pt\***, means the fee is unknown and the value is before fees.

## Reading the table

| Display | Meaning |
| --- | --- |
| **≈1.40¢/pt** | Estimated value using a comparable one-way USD search price. It may include an agency offer. |
| **1.40¢/pt** | PointLens found a matching airline offer on the Google Flights page you opened. |
| **\*** | Value before fees. The award's USD taxes and fees are missing or uncertain. |
| **…** | Queued or checking. Click to prioritize a particular fare. |
| **Retry** | Three automatic attempts did not return a complete fare. Click to start again. |
| **No fare** | The returned flights did not satisfy the comparison rules. A click checks again. |

Hover over a value for the cash fare, fees, departure time, and comparison details. Click a value to open the specific comparison in a normal Google Flights tab. You can also focus the Seats.aero award button with Tab and press **Shift+Enter**. Clicking the original points still opens the award.

Subtract the award fee from the cash price, multiply by 100 and divide by the number of points. For example, a $730 fare compared with 50,000 points and $30 in fees gives **1.40¢/pt**. A bare dollar amount, non-USD fees, and an unexplained zero are treated as unknown. Each program keeps its own fees.

PointLens matches the airports and departure date and accepts at most the award’s number of stops. It looks for a low fare in the requested cabin. The time, airline, baggage rules, and flexibility may differ from the award. Search pages can omit flights. Verify the itinerary and final price before booking.

For a U.S. Business award, Google sometimes returns only First fares. PointLens prefers an exact Business match. If none qualifies, it can use a **Domestic First** comparison. The tooltip labels this explicitly. Every leg must be First on AA, AS, DL, HA or UA between [U.S. airports](https://ourairports.com/data/) in a bundled list. This exception excludes mixed cabins and international connections.

A fare with fewer stops for the same airports, date and cabin can appear as a **Nonstop comparison** or **1 stop comparison** while PointLens checks for a cheaper fare. It keeps its own booking link and expiry. The tooltip indicates whether another check is underway or the wider search was unavailable.

## Automatic checks

Once the results table comes into view, PointLens prices the visible awards first and then fills the rest of the current page, including rows below the fold. It does not open other pages. Switching tabs lets current fare checks finish. PointLens reads each award’s fees separately while the tab is active. If fees require a pointer over the award, it tries again when you scroll that row into view. Chrome may slow timers or suspend a tab.

Click an estimate to open its comparison. For up to 30 seconds, PointLens looks for a stable matching airline price on that Google Flights booking page. It removes the ≈ only after the offer passes the cabin checks. It never clicks a seller, books a flight or closes your tab.

Each estimate, confirmed airline price or unsuccessful comparison expires after **10 minutes**. A visible page checks for expired quotes every 30 seconds. A hidden page waits until you return before refreshing old prices. A fresh comparison starts as an estimate until you check the airline price again.

Use **Clear prices** in the popup to discard cached quotes immediately. A focused results page starts checking again. Clearing prices preserves provider wait times.

## Loading and recovery

- Clicks take priority. Click a cabin heading to put its visible awards first. PointLens also recognizes a saved Premium sort. On the default view PointLens alternates between routes and gives each available cabin a turn. Sort by **Premium** to bring premium economy awards to the first page. “Not Available” comes from Seats.aero and means that row has no award to compare.
- A single page can cover up to three departure airports or three arrival airports for one day and cabin. Each airport pair gets its own validated fares and exact booking links. Missing airports get an individual check. A grouped price above twice the cheapest qualifying fare in that group also gets a separate search before display. The individual result is used even if the higher price is confirmed. A single response can supply different winning flights for different stop limits.
- After idle time, searches can start half a second apart, with at most two in flight across all tabs. The shared queue can use up to 18 accumulated searches before settling to ten new searches per minute during continuous use. A cache hit uses no network slot. Repeated incomplete pages, network failures and recent provider limits slow the queue.
- Incomplete pages, lost replies and timeouts get up to two automatic retries, shared by awards using the same fare. A shared request counts as one attempt for each airport. If a grouped search returns an incomplete page, the first retry can still cover both airports together. The final attempt checks each missing airport separately. A valid page with no comparable fare shows **No fare** and lets other routes continue. For incomplete pages the row waits at least 1.25 seconds before its first retry and three seconds before the second. The shared queue rechecks an isolated incomplete page after 1.25 seconds, even if an earlier response is still on its way. Repeated failures restore the ten-second gap.
- A confirmed limit, denial, consent requirement, or verification request stops new checks for at least 15 minutes. PointLens honors a longer server wait, keeps valid prices on screen, and shows one dismissible notice with the retry time. Dismissing it leaves recovery active. A normal redirect to the same flight search can continue. An unrelated redirect affects only that search.
- If **Retry** persists, confirm Chrome grants PointLens access to Seats.aero and www.google.com. If Google asks for verification, complete it yourself on Google. The extension neither solves challenges nor sends browser account cookies with automatic searches.

## Privacy and limitations

The extension sends only public flight criteria to Google Flights for one adult, using US English and USD. It does not send programs, balances, award fees, Seats.aero credentials or search page URLs. Automatic requests omit credentials and referrers. A Google Flights page opened by you is a normal browser tab with your own browser settings.

The price cache, itinerary links and recent request timings use Chrome session storage. The cache can disappear on extension reload or browser restart. PointLens saves provider cooldowns and the last cache-clear timestamp in local extension storage. The developer build also uses a local build identifier. No external analytics or third-party proxy is included.

The manifest requests storage and Google host access for the worker. Page scripts are limited to Seats.aero and Google Flights booking URLs. The worker builds the search URL locally and only reads data from expected Flights responses. fli-js relies on an unofficial page format that can change. [Google's terms](https://policies.google.com/terms?hl=en-US) apply.

## Build and test

Use Node.js 24.12 or newer and npm in the source folder. Commit the generated files in `PointLens-Auto/` with their source changes so the public download stays ready to install.

```sh
npm ci
npm run build
npm run check
npm run benchmark
```

The check includes strict TypeScript, ESLint, formatting, generated asset verification, a development build and tests of the bundled scripts. Integration tests simulate Chrome events, time, network responses, and the Seats.aero and Google Flights markup. The benchmark uses a virtual clock and makes no live requests. Live timings vary with network conditions and fare availability.

For local development, run `npm run dev` and load **PointLens-Dev** once. A focused Seats.aero results page checks a local build marker. It waits for edits, dialogs, active network work and any provider cooldown before reloading the unpacked extension and refreshing eligible result pages. In the developer popup, **Reload Dev** applies a complete build even when no results tab is active. A manual reload can clear session prices and interrupt pending work. Provider cooldowns survive the reload. Refresh older results tabs if needed. Edit TypeScript in `src/` and static files in `PointLens-Auto/`. Build scripts generate JavaScript, the bundled license and the development directory.

### Reproduce the fli-js subset

The repository includes a self-contained browser build of the upstream [fli-js 0.0.4](https://github.com/punitarani/fli/tree/f43a92d85fcab34d80ea822c6cb0870aaeb33d90/fli-js) encoder, page extractor and row decoder. The MIT notice is in `vendor/fli-js/LICENSE` and is copied into both extension folders. No npm release of fli-js is needed.

```sh
git clone https://github.com/punitarani/fli.git ../fli
git -C ../fli checkout --detach f43a92d85fcab34d80ea822c6cb0870aaeb33d90
node scripts/vendor-fli.ts ../fli
npm run build
npm run check
```

The generator selects the browser encoding path and the small subset of enums and dictionary keys used by the decoder. It checks the upstream commit and refuses a dirty fli-js checkout.
