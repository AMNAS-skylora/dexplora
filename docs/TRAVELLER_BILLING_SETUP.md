# Dexplora — Individual Traveller Billing / Complimentary Services

## Admin screens

- **New bookings:** Admin → Upcoming Trips → Manage Event → Add Traveller. Choose a billing mode, optionally waive an included ticket, add AC upgrades or other charge lines and enter the advance received. These initial settings are applied **per traveller** in the new booking.
- **Existing bookings and individual differences:** Admin → Upcoming Trips → Manage Event → Open Customer → **Traveller Billing & Free Services**. Each traveller has a separate named row. Edit the mode, ticket class, included ticket value, custom package amount, free reason and any extra charges, then press **Save Traveller Billing**.

## Billing modes per traveller

| Mode | Base package charge | Extras |
| --- | --- | --- |
| Regular | Original price snapshot | Charged unless individually marked Free |
| Fully Complimentary | ₹0 | ₹0 |
| Package Free | ₹0 | Charged unless individually marked Free |
| Included Sleeper Ticket Free | Base package price minus the explicitly entered included ticket value | Charged unless individually marked Free |
| Custom Package Amount | Admin-entered base charge | Charged unless individually marked Free |

**Do not subtract the included ticket if it is not part of the base price.** A separately added ticket can instead be entered as an additional `TICKET` service and individually marked **Free**.

## Example: ₹14,000 sleeper-inclusive package

- Regular sleeper = ₹14,000.
- AC upgrade difference ₹2,000 (additional charge) = ₹16,000.
- Package complimentary, AC upgrade ₹2,000 payable = ₹2,000.
- Full complimentary with AC upgrade = ₹0.
- Included sleeper ticket complimentary (ticket value ₹1,000) plus AC upgrade ₹2,000 = ₹15,000.
- Custom base ₹12,000 plus visa ₹1,500 = ₹13,500.

Charges belong to individual travellers. Booking total = sum of all traveller package charges plus chargeable extras. Staff-entered supplier/operating ticket cost is **not** treated as the traveller's sale price.

## Existing payments and historical bookings

Payment records are not erased or rewritten when a discount is applied. If prior payments exceed the new total, the excess is stored as `creditAmount` and displayed as **Refund/Credit reconciliation required**. This is a bookkeeping indicator, **not an automatic refund**. An administrator must handle actual refunds through the payment channel.

The initial package rate is saved per traveller at booking creation. Changing a departure's public rate later does not retroactively change historical customer bills. A past booking without new billing rows is loaded with an existing-price-compatible default, including previously free bookings.

Customer totals, balance and payment status are saved in MongoDB with `billingRows`. The admin billing action writes a separate `TravellerBillingAudit` record showing the before and after values.

## Important scope and limitations

- User permissions: individual billing adjustments require ADMIN or SUPER_ADMIN.
- New booking form presets apply to everyone in that booking; individual variations are edited on the customer page after creation.
- An admin-created enquiry is not a confirmed booking and does not consume seats.
- Live production deployment and real-MongoDB end-to-end checks are separate from GitHub commits. Check Vercel build limits and deployment status before calling this fully live.
- Refund processing, supplier ticket expenses and automatic payment collection require separate reconciliation workflows.

## Individual price increase / decrease

On the existing customer page, choose Increase Package Price or Decrease Package Price for each traveller separately, enter the positive difference from their original fare and a required reason. For example, a ₹10,499 original rate less ₹1,500 for a traveller joining directly in Delhi is ₹8,999; another traveller with a ₹2,000 increase pays ₹12,499. The original fare remains unchanged. The server validates the difference and reason, recalculates booking totals/balance/credit, and retains existing payments. A new or changed custom package charge also requires a reason. Previous custom rows remain compatible.

## Package itinerary dates

The public package defaults to the latest-created non-cancelled, non-completed event whose departure date is today or later (India calendar date). A valid explicitly selected departure overrides the default. All itinerary day dates use that event's start date; no active event means no itinerary dates. Calendar selection updates the package departure query.

### Open an individual profile (mobile or desktop)

Event Manifest → View Profile → Individual Traveller Profiles → Open Profile. Each reserved person has their own route and only that person's billing controls are editable. Save This Person updates just the selected billing slot on the server and recomputes the group balance without changing payments or other persons' fares. Unnamed reserved slots remain accessible and can be named in their profile. The shared package and event rates are never edited here.

## Individual cancellations

Event → Manage Cancellations, or Individual Profile → Cancel This Person. Search by name, booking reference or phone and select a person. Enter a manually approved cancellation fee (including zero), and a reason. The individual's former payable amount is retained in history; only the fee remains payable. Other persons and group payment records are untouched. The system releases one seat per cancellation and computes the group balance or credit. Credit is not an actual refund; confirm payment ownership and settle externally. Individual cancellation records are retained even if all people in the booking cancel; the booking remains a financial ledger with zero active seats. Public cancellation policy is unchanged; staff must verify any fee exception before recording it.

### Updated cancellation accounting (received money only)
For new individual cancellations, retain the entire actual received amount belonging to the selected person. A single-person booking uses its recorded payments automatically, including zero. Group bookings require the administrator to confirm the person's actual payment from receipts; the server caps the amount at remaining recorded payments after prior cancellations. No new charge or cancelled-person balance is created. Revenue already includes retained income once; actual incurred expenses still reduce net profit. Old cancellation records without retainedPaid are historical and must be reviewed against receipts rather than silently rewritten. Public policy is unchanged.

## Manual cancellation register
The new global route /admin/cancellations is independent of bookings. Enter the name, optional phone/trip, date, reason, amount actually received, and unique receipt/reference. Confirm it is not already recorded in any booking or cancellation. The amount enters global revenue and profit once, with no new receivable, automatic refund or seat change. Manual entries are not allocated to an event because the trip label is free text. Existing individual cancellation records and profile-linked flow are retained for payments already in bookings; do not enter the same funds again. The mobile bottom bar has a Cancel tab and Gallery moves into More. Existing receipt identifiers are checked and manual reference duplicates are rejected atomically. Cash payments need an office receipt/reference; cross-check receipts before saving.
