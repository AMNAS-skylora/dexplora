import test from "node:test";
import assert from "node:assert/strict";
import { selectPackageDeparture } from "../src/lib/departure-rules.ts";
import { calculateBookingBilling, createInitialBillingRows } from "../src/lib/traveller-billing.ts";

test("latest-created event wins; cancelled and completed events never override", () => {
  const now = new Date("2026-12-07T08:00:00Z");
  const events = [
    { id: "dec", startDate: "2026-12-22", createdAt: "2026-11-01", status: "OPEN" },
    { id: "jan", startDate: "2027-01-15", createdAt: "2026-12-01", status: "OPEN" },
    { id: "cancel", startDate: "2026-12-25", createdAt: "2026-12-05", status: "CANCELLED" },
    { id: "complete", startDate: "2026-12-26", createdAt: "2026-12-06", status: "COMPLETED" },
    { id: "past", startDate: "2026-12-06", createdAt: "2026-12-07", status: "OPEN" },
  ];
  assert.equal(selectPackageDeparture(events, undefined, now)?.id, "jan");
  assert.equal(selectPackageDeparture(events, "dec", now)?.id, "dec");
  assert.equal(selectPackageDeparture(events, "cancel", now)?.id, "jan");
  assert.equal(selectPackageDeparture(events.slice(2), undefined, now), null);
  assert.equal(selectPackageDeparture([{ id: "today", startDate: "2026-12-07", status: "OPEN" }], undefined, now)?.id, "today");
});

test("individual increase and decrease preserve original fare and payment", () => {
  const rows = createInitialBillingRows(3, 10499, ["A", "B", "C"]);
  rows[0] = { ...rows[0], benefit: "PRICE_DECREASE", priceAdjustmentAmount: 1500, reason: "Joins from Delhi" };
  rows[1] = { ...rows[1], benefit: "PRICE_INCREASE", priceAdjustmentAmount: 2000, reason: "Additional service" };
  const bill = calculateBookingBilling({ rows, travellerCount: 3, paidAmount: 10000 });
  assert.deepEqual(bill.rows.map(r => r.totalPayable), [8999, 12499, 10499]);
  assert.equal(bill.totalAmount, 31997);
  assert.equal(bill.balanceAmount, 21997);
  assert.equal(bill.rows[0].baseFare, 10499);
  assert.equal(bill.rows[0].priceAdjustmentAmount, 1500);
  assert.equal(calculateBookingBilling({ rows, travellerCount: 3, paidAmount: 32000 }).creditAmount, 3);
  assert.throws(() => calculateBookingBilling({ rows: [{ ...rows[0], reason: "" }], travellerCount: 1, paidAmount: 0 }), /reason/);
  assert.throws(() => calculateBookingBilling({ rows: [{ ...rows[0], priceAdjustmentAmount: 10500 }], travellerCount: 1, paidAmount: 0 }), /cannot exceed/);
});
