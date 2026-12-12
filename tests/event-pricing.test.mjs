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

import { cancelTravellerRow, activeTravellerCount } from "../src/lib/traveller-billing.ts";
test("cancel only one traveller, retain fee and payments, release one seat", () => {
  const rows = createInitialBillingRows(2, 10499, ["A", "B"]);
  const cancelled = cancelTravellerRow(rows, 1, 500, "Unable to travel", "2026-12-07T00:00:00Z");
  const bill = calculateBookingBilling({ rows: cancelled, travellerCount: 2, paidAmount: 12000 });
  assert.equal(bill.rows[0].totalPayable, 500);
  assert.equal(bill.rows[1].totalPayable, 10499);
  assert.equal(bill.totalAmount, 10999);
  assert.equal(bill.creditAmount, 1001);
  assert.equal(bill.cancellationFeeTotal, 500);
  assert.equal(activeTravellerCount({ travellerCount: 2, billingRows: bill.rows }), 1);
  assert.throws(() => cancelTravellerRow(cancelled, 1, 0, "Again", ""), /already cancelled/);
  assert.throws(() => cancelTravellerRow(rows, 1, 10500, "Too much", ""), /cannot exceed/);
});

import { bookingCancellationFees } from "../src/lib/traveller-billing.ts";
test("cancellation fee contributes once to revenue and only active travellers incur estimated base cost", () => {
  const rows = createInitialBillingRows(2, 10499, ["A", "B"]);
  const cancelled = cancelTravellerRow(rows, 1, 500, "Unable to travel", "2026-12-07T00:00:00Z");
  const bill = calculateBookingBilling({ rows: cancelled, travellerCount: 2, paidAmount: 12000 });
  const booking = { travellerCount: 2, billingRows: bill.rows };
  assert.equal(bookingCancellationFees(booking), 500);
  assert.equal(bill.totalAmount - activeTravellerCount(booking) * 8000, 2999);
  const allCancelled = cancelTravellerRow(cancelled, 2, 500, "Unable to travel", "2026-12-07T00:00:00Z");
  const lastBill = calculateBookingBilling({ rows: allCancelled, travellerCount: 2, paidAmount: 12000 });
  assert.equal(activeTravellerCount({ travellerCount: 2, billingRows: lastBill.rows }), 0);
  assert.equal(lastBill.totalAmount, 1000);
  assert.equal(bookingCancellationFees({ billingRows: lastBill.rows }), 1000);
});

import { cancelTravellerRetainingPaid, remainingCancellationPayment } from "../src/lib/traveller-billing.ts";
test("single person cancellation retains actual advance only, never unpaid balance", () => {
  const rows = createInitialBillingRows(1, 10499, ["A"]);
  for (const paid of [0, 2000, 10499, 11000]) {
    const cancelled = cancelTravellerRetainingPaid(rows, 1, paid, null, "Unable to travel", "2026-12-07T00:00:00Z");
    const bill = calculateBookingBilling({ rows: cancelled, travellerCount: 1, paidAmount: paid });
    assert.equal(bill.totalAmount, paid);
    assert.equal(bill.cancellationFeeTotal, paid);
    assert.equal(bill.balanceAmount, 0);
    assert.equal(bill.creditAmount, 0);
    assert.equal(bill.rows[0].cancellation.retainedPaid, paid);
  }
});
test("group cancellation requires actual payment attribution and prevents double allocation", () => {
  const rows = createInitialBillingRows(2, 10499, ["A","B"]);
  assert.throws(() => cancelTravellerRetainingPaid(rows, 1, 3000, null, "Cancelled", ""), /Confirm/);
  const first = cancelTravellerRetainingPaid(rows, 1, 3000, 2000, "Cancelled", "");
  assert.equal(remainingCancellationPayment(first, 3000), 1000);
  assert.throws(() => cancelTravellerRetainingPaid(first, 2, 3000, 1001, "Cancelled", ""), /exceeds/);
  const bill = calculateBookingBilling({ rows: first, travellerCount: 2, paidAmount: 3000 });
  assert.equal(bill.rows[1].totalPayable, 10499);
  assert.equal(bill.balanceAmount, 9499);
  const second = cancelTravellerRetainingPaid(first, 2, 3000, 1000, "Cancelled", "");
  const final = calculateBookingBilling({ rows: second, travellerCount: 2, paidAmount: 3000 });
  assert.equal(final.totalAmount, 3000);
  assert.equal(final.balanceAmount, 0);
  assert.equal(final.creditAmount, 0);
});

import { validateManualCancellation, manualCancellationIncome } from "../src/lib/manual-cancellation.ts";
test("manual cancellation retains only entered received cash and rejects invalid records", () => {
  const input = { name:"Guest", phone:"", tripName:"Delhi", cancelledOn:"2026-12-07", reason:"Unable to travel", receivedAmount:2000, receiptRef:"R-001", confirmedIndependent:true };
  const row = validateManualCancellation(input);
  assert.equal(row.receivedAmount, 2000);
  assert.equal(manualCancellationIncome([row]), 2000);
  assert.equal(manualCancellationIncome([row, {...row, receivedAmount:500}]), 2500);
  assert.throws(() => validateManualCancellation({...input, receivedAmount:-1}), /amount/);
  assert.throws(() => validateManualCancellation({...input, confirmedIndependent:false}), /already recorded/);
  assert.throws(() => validateManualCancellation({...input, receiptRef:""}), /reference/);
  assert.throws(() => validateManualCancellation({...input, cancelledOn:"2026-02-30"}), /date/);
});

import { normalizeDepartureInput, resolveDepartureCapacityStatus } from "../src/lib/departure-rules.ts";
test("full event automatically reopens after capacity increase and closes when full again", () => {
  const input = { startDate:"2027-01-15", endDate:"2027-01-20", totalSeats:20, status:"OPEN" };
  const full = normalizeDepartureInput(input, 10499, 20);
  assert.equal(full.status, "SOLD_OUT");
  const expanded = normalizeDepartureInput({...input,totalSeats:24,status:full.status},10499,20);
  assert.equal(expanded.availableSeats,4);
  assert.equal(expanded.bookedSeats,20);
  assert.equal(expanded.status,"OPEN");
  assert.equal(normalizeDepartureInput({...input,totalSeats:24,status:expanded.status},10499,24).status,"SOLD_OUT");
  assert.throws(()=>normalizeDepartureInput({...input,totalSeats:19},10499,20),/fewer seats/);
  for (const status of ["CANCELLED","COMPLETED"]) assert.equal(normalizeDepartureInput({...input,totalSeats:24,status},10499,20).status,status);
  assert.equal(resolveDepartureCapacityStatus("SOLD_OUT",4),"OPEN");
});

import { normalizeOfficeAddress } from "../src/lib/office-address.ts";
test("office locality displays Wandoor without changing other address details", () => {
  assert.equal(normalizeOfficeAddress("Dexplora, Vaniyambalam, Malappuram, Kerala"), "Dexplora, Wandoor, Malappuram, Kerala");
  assert.equal(normalizeOfficeAddress("വാണിയമ്പലം, മലപ്പുറം"), "വണ്ടൂർ, മലപ്പുറം");
  assert.equal(normalizeOfficeAddress("MG Road, Kochi"), "MG Road, Kochi");
  assert.equal(normalizeOfficeAddress("Wandoor, Kerala"), "Wandoor, Kerala");
});

import { validatePaymentDetails, calculateAdvanceQuote, buildUpiIntent, emptyPaymentDetails } from "../src/lib/payment-details.ts";
test("advance follows event rate and traveller count; blank settings hide payment", () => {
  assert.equal(calculateAdvanceQuote(emptyPaymentDetails,10499,30),null);
  const p=validatePaymentDetails({upiId:"merchant@bank",upiPayee:"Dexplora"});
  const q=calculateAdvanceQuote(p,10499,30,2);
  assert.equal(q.advance,6299.4);
  assert.equal(q.remaining,14698.6);
  assert.equal(q.total,20998);
  const url=new URL(buildUpiIntent(q,"DEX-TEST"));
  assert.equal(url.searchParams.get("am"),"6299.40");
  assert.equal(url.searchParams.get("pa"),"merchant@bank");
  assert.equal(url.searchParams.get("tr"),"DEX-TEST");
  assert.equal(buildUpiIntent(q,""),null);
  assert.equal(calculateAdvanceQuote(p,10499,0),null);
  assert.throws(()=>validatePaymentDetails({upiId:"bad"}),/UPI/);
  assert.throws(()=>validatePaymentDetails({accountNumber:"123456789"}),/bank fields/);
  const bank=validatePaymentDetails({accountHolder:"Dexplora",accountNumber:"00123456789",ifsc:"ABCD0123456",bankName:"Example Bank"});
  assert.equal(calculateAdvanceQuote(bank,10000,30).advance,3000);
  assert.equal(buildUpiIntent(calculateAdvanceQuote(bank,10000,30),"DEX-TEST"),null);
});

import { createIndividualBookingRows } from "../src/lib/traveller-billing.ts";
test("initial booking supports different prices for every traveller without changing event rate",()=>{
  const rows=createIndividualBookingRows(3,13999,"A",[{benefit:"PRICE_DECREASE",priceAdjustmentAmount:1000,reason:"Joins locally"},{name:"B",benefit:"PRICE_INCREASE",priceAdjustmentAmount:2000,reason:"Upgrade"},{name:"C"}]);
  const bill=calculateBookingBilling({rows,travellerCount:3,paidAmount:2000});
  assert.deepEqual(bill.rows.map(r=>r.totalPayable),[12999,15999,13999]);
  assert.equal(bill.totalAmount,42997);
  assert.equal(bill.balanceAmount,40997);
  assert.ok(bill.rows.every(r=>r.baseFare===13999));
  assert.throws(()=>createIndividualBookingRows(2,13999,"A",[{}]),/one price/);
  assert.throws(()=>createIndividualBookingRows(1,13999,"A",[{benefit:"PRICE_INCREASE",priceAdjustmentAmount:1}]),/reason/);
});
