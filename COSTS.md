# Costs in USD
No purchases or paid API calls in the prototype. The target is under $10 monthly fixed costs excluding usage. Current quotes and hackathon credits are unverified. Official pricing pages were blocked by this environment.

Before purchase record the quote date, number locality and eligibility, monthly number rental, [hosting and volume](https://railway.com/pricing), [inbound and outbound carrier rates, Relay and voice options](https://www.twilio.com/en-us/voice/pricing/au), [model token rates](https://openai.com/api/pricing/), tax, currency and rounding. Compare total monthly minimum plus rental to the target. Approve costs with the founder.

Set RESERVE_CENTS_PER_MINUTE above the more expensive direction including Relay, voice and a conservative model allowance. Example only, 25 cents × 6 minutes reserves $1.50. Default ceilings are 18 minutes per UTC day, $5 per UTC month, two admissions per caller per rolling hour and one simultaneous call. Each admission reserves the full amount even for short or failed calls. SQLite serialises admission. Admin totals are reservations, never invoices. Limits use start time. Model cap is 12 attempts per session, 3,000 bytes of clue history per request and 60 completion tokens each.

Blocked inbound attempts can still incur carrier charges. Configure [Twilio usage triggers](https://www.twilio.com/docs/usage/api/usage-trigger), outbound geographic restrictions and provider budget alerts before activation. Alerts may lag and may not stop usage. Compare actual bills after the first call. Disable calls between tests.
