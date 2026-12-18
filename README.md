# PointLens Auto for Seats.aero

See what each point saves you in cash, right next to the award price. PointLens compares a one-way award with an airline offer on Google Flights and deducts confirmed USD award fees. Hover for the breakdown or click the price to open Google Flights.

**[Download PointLens Auto for Chrome](https://github.com/fqlx/pointlens/archive/refs/heads/main.zip)** · [Install](#install-in-chrome) · [How it works](#how-it-works) · [Privacy](#privacy-and-limits)

![Seats.aero results from New York to Tokyo with a tooltip showing a $1,028 American fare and 2.92 cents per point after $5.60 in fees](docs/pointlens.jpg)

In this example, **35,000 points + $5.60** saves **$1,022.40** compared with a $1,028 ticket. That works out to **2.92¢ per point**. The fee is already deducted. An asterisk, as in **2.84¢\***, means the fee is unknown and the value is before fees.

## Install in Chrome

Anyone can download, install and run PointLens. It uses desktop Chrome, English-language results and USD. You don't need an API key, a build step or a paid fare service.

1. [Download the ZIP](https://github.com/fqlx/pointlens/archive/refs/heads/main.zip) and extract it. Inside **pointlens-main**, find **PointLens-Auto**. Keep that inner folder somewhere permanent.
2. Paste `chrome://extensions` into Chrome’s address bar. Turn on **Developer mode**. Disable older copies of PointLens to avoid duplicate badges.
3. Click **Load unpacked** and select the **PointLens-Auto** folder that contains `manifest.json`.
4. In Chrome’s Extensions menu, open **PointLens Auto** and choose **Visible awards** for automatic comparisons. New installations start in **Click Check $** mode.
5. Refresh your [Seats.aero](https://seats.aero/) Quick Compare or Explore table. Keep the tab in focus while prices load.

To update, replace the contents of the installed folder with the new version, click the reload icon on the PointLens card at `chrome://extensions`, then refresh Seats.aero.

## Using the table

| Action | What happens |
| --- | --- |
| Choose **Visible awards** | Checks fares and fees on screen, one comparison at a time, as you scroll. |
| Hover over an award | Shows the cash price, airline, fee status and available fare details. |
| Click the ¢ value or underlined cash price | Opens the comparison in Google Flights. The original points amount still opens Seats.aero details. |
| Press **Shift+Enter** on an award | Checks its price or opens the existing comparison. |
| Choose **Click Check $**, **Hover over an award** or **Pause new searches** | Controls when PointLens starts a lookup. |

## How it works

**Cents per point = (cash fare in dollars − award fees in dollars) × 100 ÷ points.**

PointLens checks the matching award tooltip for the exact points and USD fee. It leaves an asterisk when a fee is missing, ambiguous, in another currency, or zero without a clear waiver.

For each new comparison, PointLens opens a temporary Google Flights tab for one adult. It checks the airports, departure date, cabin and maximum stops. It ranks eligible visible itineraries by their advertised price, then checks one itinerary for the lowest qualifying USD offer Google marks as sold by a matching airline. For codeshares, it matches the seller to a marketing carrier. Higher cabins require an explicit cabin label. Google sometimes lists domestic first under Business. PointLens can use an unnamed airline offer in that case only if both the nonstop result and the selected itinerary explicitly say First Class and the airline shows a single offer.

The comparison can have a different airline, departure time, baggage allowance or fare rules. It can also have fewer stops. It may miss a cheaper ticket. Check the itinerary and final price with the airline before transferring points.

## If a badge says Retry

Hover for the reason. PointLens shows **Retry** when it cannot confirm a comparable fare, when the lookup times out or when you take over the temporary tab. Leave the temporary tab in the background and click **Retry** to try again. Failed searches are never repeated automatically.

- **Pause** can mean Google requested verification. PointLens stops lookups for 15 minutes when it detects a challenge.
- **Clear prices** clears session quotes and cancels a pending lookup. In Visible awards mode, eligible rows will be checked again. Pause first to keep the table clear.
- For older copies showing **Background search stopped**, update to 1.5.2 or later. Reload both the extension and the Seats.aero page. The new tooltip distinguishes a closed comparison tab from an activated one.

## Privacy and limits

PointLens is an independent, experimental extension. Google restricts automated access to flight search and booking pages. Review [Google’s terms](https://policies.google.com/terms?hl=en-US) and [robots instructions](https://www.google.com/robots.txt) before use. Google may block checks or change its page. PointLens stops before checkout and does not attempt to solve challenges.

Searches run in your Chrome profile. Google receives the airports, date, cabin and any nonstop preference. Your browser may keep a history, and Google may associate searches with your account. PointLens does not send points, balances, award fees or loyalty program names to Google. It has no separate fare server.

Page scripts run on Seats.aero and Google Flights. The Flights script checks whether its tab belongs to a pending lookup before inspecting fares. Chrome storage holds your mode and session data. Alarms clean up stalled lookups. Quotes and itinerary links are reused for 15 minutes per route, date, cabin and stop limit. Fees are calculated separately for each award. Expired quotes can remain in session storage until cleared or the session ends.

## Development

The extension runs directly from `PointLens-Auto/`. To run all offline tests from the repository root, use Node.js 22 or later.

```sh
npm install --ignore-scripts
npm test
```

The tests simulate Chrome APIs, award tables and Google Flights pages. They make no flight searches.
