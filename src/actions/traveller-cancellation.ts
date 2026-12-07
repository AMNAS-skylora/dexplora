"use server";

import { ObjectId } from "mongodb";
import { db, getDb, getClientPromise } from "@/lib/db";
import { getAdminSession } from "@/lib/auth";
import { activeTravellerCount, calculateBookingBilling, cancelTravellerRetainingPaid, getBookingBillingRows } from "@/lib/traveller-billing";
import { revalidatePath } from "next/cache";

export async function cancelIndividualTraveller(eventId: string, bookingId: string, slot: number, confirmedPersonPaid: number | null, reason: string, revision: number, expectedPaid: number) {
  const admin = await getAdminSession();
  if (!admin || !["ADMIN","SUPER_ADMIN"].includes(admin.role)) return { error: "Administrator access required." };
  if (!ObjectId.isValid(eventId) || !ObjectId.isValid(bookingId) || !Number.isSafeInteger(slot) || slot < 1)
    return { error: "Invalid traveller selection." };
  try {
    const batch = await db.tripBatch.findUnique({ where: { id: eventId }, include: { package: true } });
    if (!batch) return { error: "Event not found." };
    const client = await getClientPromise();
    const session = client.startSession();
    try {
      await session.withTransaction(async () => {
        const bookings = getDb().collection("Booking");
        const batches = getDb().collection("TripBatch");
        const booking = await bookings.findOne({ _id: new ObjectId(bookingId) }, { session });
        const event = await batches.findOne({ _id: new ObjectId(eventId) }, { session });
        if (!booking || !event || String(booking.tripBatchId) !== eventId) throw new Error("Traveller not found in this event.");
        if (["CANCELLED","COMPLETED"].includes(String(event.status).toUpperCase())) throw new Error("This event is closed.");
        if (activeTravellerCount(booking as any) < 1) throw new Error("No active traveller in this booking.");
        if (Number(booking.billingRevision ?? 0) !== revision) throw new Error("Booking changed. Reload before cancelling.");
        const rows = getBookingBillingRows(booking as any, Number(batch.priceOverride ?? batch.package?.price ?? 0));
        const paid = Math.max(Number(booking.paidAmount)||0, (Array.isArray(booking.payments) ? booking.payments : []).reduce((sum: number,p: any)=>sum+(Number(p.amount)||0),0));
        if (Math.round(paid * 100) !== Math.round(expectedPaid * 100)) throw new Error("Payments changed. Reload before cancelling.");
        const next = cancelTravellerRetainingPaid(rows, slot, paid, confirmedPersonPaid, reason, new Date().toISOString(), admin.userId);
        const bill = calculateBookingBilling({ rows: next, travellerCount: Number(booking.travellerCount)||1, paidAmount: paid });
        const booked = Number(event.bookedSeats);
        const available = Number(event.availableSeats);
        if (!Number.isFinite(booked) || booked < 1 || !Number.isFinite(available) || available >= Number(event.totalSeats))
          throw new Error("Event seat counts need reconciliation before cancellation.");
        const newAvailable = available + 1;
        const status = event.status === "SOLD_OUT" ? (newAvailable <= 5 ? "FILLING_FAST" : "OPEN") : event.status;
        await bookings.updateOne({ _id: booking._id }, { $set: {
          billingRows: bill.rows, billingVersion: 1, totalAmount: bill.totalAmount, paidAmount: bill.paidAmount,
          balanceAmount: bill.balanceAmount, creditAmount: bill.creditAmount, paymentStatus: bill.paymentStatus, updatedAt: new Date(),
        }, $inc: { billingRevision: 1 } }, { session });
        await batches.updateOne({ _id: event._id }, { $inc: { bookedSeats: -1, availableSeats: 1 }, $set: { status, updatedAt: new Date() } }, { session });
        await getDb().collection("TravellerBillingAudit").insertOne({
          bookingId, tripBatchId: eventId, travellerSlot: slot, action: "CANCEL_TRAVELLER", actorId: admin.userId,
          beforeTotal: Number(booking.totalAmount)||0, afterTotal: bill.totalAmount, previousRows: rows, updatedRows: bill.rows,
          paidAmount: bill.paidAmount, creditAmount: bill.creditAmount, createdAt: new Date(),
        }, { session });
      });
    } finally { await session.endSession(); }
    for (const path of ["/admin/upcoming-trips", "/admin/dashboard", "/admin/expenses", "/admin/bookings", `/admin/upcoming-trips/${eventId}`, `/admin/upcoming-trips/${eventId}/cancellations`, `/admin/upcoming-trips/${eventId}/customers/${bookingId}`, `/admin/upcoming-trips/${eventId}/customers/${bookingId}/travellers/${slot}`, "/packages", "/upcoming-trips", "/"]) revalidatePath(path);
    if (batch.package?.slug) revalidatePath(`/packages/${batch.package.slug}`);
    return { success: true };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Cancellation failed. No changes were confirmed." };
  }
}
