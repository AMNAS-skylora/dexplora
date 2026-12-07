import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { db } from "@/lib/db";
import { getAdminSession } from "@/lib/auth";
import { getBookingBillingRows, calculateBookingBilling, remainingCancellationPayment } from "@/lib/traveller-billing";
import { CancellationManager, type CancellationPerson } from "./CancellationManager";

export const revalidate = 0;

export default async function CancellationsPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ booking?: string; slot?: string }>;
}) {
  const admin = await getAdminSession();
  if (!admin) redirect("/admin/login");
  if (!["ADMIN","SUPER_ADMIN"].includes(admin.role)) notFound();
  const { id } = await params;
  const query = await searchParams;
  const batch = await db.tripBatch.findUnique({ where: { id }, include: { package: true, bookings: true } });
  if (!batch) notFound();
  const people: CancellationPerson[] = [];
  for (const booking of (Array.isArray(batch.bookings) ? batch.bookings : [])) {
    if (String(booking.bookingStatus || booking.status || "").toUpperCase() === "CANCELLED") continue;
    try {
      const rows = getBookingBillingRows(booking, Number(batch.priceOverride ?? batch.package?.price ?? 0));
      const paid = Math.max(Number(booking.paidAmount)||0, (Array.isArray(booking.payments) ? booking.payments : []).reduce((sum:number,p:any)=>sum+(Number(p.amount)||0),0));
      const bill = calculateBookingBilling({ rows, travellerCount: Number(booking.travellerCount)||1, paidAmount: paid });
      for (const row of bill.rows) people.push({
        bookingId: String(booking.id), bookingRef: String(booking.bookingRef || ""), phone: String(booking.phone || ""),
        slot: row.slot, name: row.name, payable: row.totalPayable, groupTotal: bill.totalAmount, paid,
        groupSize: rows.length, availablePaid: remainingCancellationPayment(rows, paid),
        revision: Number(booking.billingRevision ?? 0), cancellation: row.cancellation,
      });
    } catch { /* Invalid legacy billing must be repaired before cancelling. */ }
  }
  return <div className="mx-auto max-w-4xl space-y-4">
    <Link href={`/admin/upcoming-trips/${id}`} className="inline-block text-sm font-bold text-[#3478F6]">‹ Back to Event</Link>
    <h1 className="text-2xl font-extrabold text-[#0B1026]">Traveller Cancellations</h1>
    <p className="text-sm text-gray-500">{batch.package?.title || "Event"} · {batch.batchName || "Departure"}</p>
    <CancellationManager eventId={id} people={people} initialKey={`${query.booking || ""}:${query.slot || ""}`} />
  </div>;
}
