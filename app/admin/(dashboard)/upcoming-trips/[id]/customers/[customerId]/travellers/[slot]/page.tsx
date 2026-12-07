import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, User } from "lucide-react";
import { db } from "@/lib/db";
import { getAdminSession } from "@/lib/auth";
import { getBookingBillingRows } from "@/lib/traveller-billing";
import { TravellerBillingEditor } from "@/components/admin/TravellerBillingEditor";

export const revalidate = 0;

export default async function IndividualTravellerPage({ params }: {
  params: Promise<{ id: string; customerId: string; slot: string }>;
}) {
  const session = await getAdminSession();
  if (!session) redirect("/admin/login");
  if (!["ADMIN", "SUPER_ADMIN"].includes(session.role)) notFound();
  const { id, customerId, slot } = await params;
  if (!/^\d+$/.test(slot) || !Number.isSafeInteger(Number(slot)) || Number(slot) < 1) notFound();
  const selectedSlot = Number(slot);
  const [batch, booking] = await Promise.all([
    db.tripBatch.findUnique({ where: { id }, include: { package: true } }),
    db.booking.findUnique({ where: { id: customerId } }),
  ]);
  if (!batch || !booking || String(booking.tripBatchId) !== String(batch.id)) notFound();
  const rows = getBookingBillingRows(booking, Number(batch.priceOverride ?? batch.package?.price ?? 0));
  const person = rows.find(row => row.slot === selectedSlot);
  if (!person) notFound();
  return (
    <main className="mx-auto max-w-3xl space-y-4 pb-8">
      <Link href={`/admin/upcoming-trips/${id}/customers/${customerId}`}
        className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-white px-4 text-sm font-bold text-[#3478F6]">
        <ArrowLeft className="h-4 w-4" /> Back to Booking
      </Link>
      <header className="rounded-3xl border border-[#E8ECF3] bg-white p-5">
        <p className="flex items-center gap-2 text-xs font-bold uppercase text-[#3478F6]"><User className="h-4 w-4" /> Person {person.slot} of {rows.length}</p>
        <h1 className="mt-2 break-words text-2xl font-extrabold text-[#0B1026]">{person.name}</h1>
        <p className="mt-1 text-sm text-gray-500">{batch.package?.title || "Trip"} · {booking.bookingRef}</p>
        <p className="mt-2 text-xs text-gray-500">Changes apply only to this person. Package and event prices are unchanged.</p>
      </header>
      <section className="rounded-2xl border border-[#E8ECF3] bg-white p-4">
        <h2 className="font-bold text-[#0B1026]">Cancellation</h2>
        {person.cancellation ? <div className="mt-2 text-sm space-y-1"><p className="font-bold text-red-700">Cancelled</p><p>{person.cancellation.retainedPaid == null ? "Legacy cancellation fee" : "Received payment retained"}: ₹{person.cancellation.fee.toLocaleString("en-IN")}</p><p>Reason: {person.cancellation.reason}</p></div> :
          <Link href={`/admin/upcoming-trips/${id}/cancellations?booking=${customerId}&slot=${selectedSlot}`} className="mt-2 inline-block rounded-xl border border-red-200 px-4 py-2 text-sm font-bold text-red-700">Cancel This Person</Link>}
      </section>
      {!person.cancellation && <TravellerBillingEditor key={`${customerId}:${selectedSlot}:${booking.billingRevision ?? 0}`}
        bookingId={customerId} paidAmount={Number(booking.paidAmount || 0)}
        initialRows={rows} selectedSlot={selectedSlot} billingRevision={Number(booking.billingRevision ?? 0)} />}
    </main>
  );
}
