"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { cancelIndividualTraveller } from "@/actions/traveller-cancellation";
import type { TravellerCancellation } from "@/lib/traveller-billing";
import { formatPrice } from "@/lib/utils";

export interface CancellationPerson {
  bookingId: string; bookingRef: string; phone: string; slot: number; name: string;
  payable: number; groupTotal: number; paid: number; groupSize: number; availablePaid: number; revision: number; cancellation?: TravellerCancellation | null;
}
const keyOf = (p: CancellationPerson) => p.bookingId + ":" + p.slot;
export function CancellationManager({ eventId, people, initialKey }: {eventId:string; people:CancellationPerson[]; initialKey:string}) {
  const router = useRouter();
  const [query,setQuery] = useState("");
  const [selected,setSelected] = useState(initialKey);
  const [personPaid,setPersonPaid] = useState("");
  const [reason,setReason] = useState("");
  const [saving,setSaving] = useState(false);
  const [message,setMessage] = useState("");
  const person = people.find(p => keyOf(p) === selected && !p.cancellation);
  const candidates = people.filter(p => !p.cancellation && [p.name,p.bookingRef,p.phone].some(v=>v.toLowerCase().includes(query.toLowerCase().trim())));
  const history = people.filter(p => p.cancellation);
  const amount = person?.groupSize === 1 ? person.availablePaid : Number(personPaid);
  const valid = !!person && (person.groupSize === 1 || personPaid.trim() !== "") && Number.isFinite(amount) && amount >= 0 && amount <= person.availablePaid && !!reason.trim();
  const total = person ? person.groupTotal - person.payable + (Number.isFinite(amount)?amount:0) : 0;
  async function save() {
    if (!valid || !person || saving) return;
    if (!window.confirm("Cancel " + person.name + " and retain " + formatPrice(amount) + " already received as cancellation income?")) return;
    setSaving(true); setMessage("");
    try {
      const result = await cancelIndividualTraveller(eventId, person.bookingId, person.slot, person.groupSize === 1 ? null : amount, reason, person.revision, person.paid);
      if (result.error) setMessage(result.error);
      else { setMessage("Cancellation saved. Recorded payment retained as income; no new charge for this person. One seat released."); setSelected("");setPersonPaid("");setReason("");router.refresh(); }
    } catch { setMessage("Could not confirm cancellation. Refresh and check history before retrying."); }
    finally { setSaving(false); }
  }
  return <div className="space-y-4">
    <section className="rounded-3xl border border-[#E8ECF3] bg-white p-4 sm:p-6 space-y-4">
      <h2 className="font-extrabold">Search & select traveller</h2>
      <input aria-label="Search traveller" placeholder="Search name, phone or booking reference" value={query} onChange={e=>setQuery(e.target.value)} className="w-full rounded-xl border p-3 text-sm"/>
      <div className="max-h-64 overflow-y-auto space-y-2">
        {candidates.map(p=><button type="button" disabled={saving} key={keyOf(p)} onClick={()=>{setSelected(keyOf(p));setPersonPaid("");setReason("");setMessage("");}} className={`w-full rounded-xl border p-3 flex items-center justify-between gap-2 text-left text-sm ${selected===keyOf(p)?"border-blue-500 bg-blue-50":"border-gray-200"}`}><span><strong>{p.name}</strong><span className="block text-xs text-gray-500">{p.bookingRef} · Person {p.slot} · {p.phone}</span></span><span className="font-bold">{formatPrice(p.payable)}</span></button>)}
        {!candidates.length && <p className="text-sm text-gray-500">No matching active travellers. Invalid billing records must be corrected first.</p>}
      </div>
      {person && <div className="border-t pt-4 space-y-3">
        <h3 className="font-bold">{person.name} · Person {person.slot}</h3>
        <p className="text-sm">Current individual price: <strong>{formatPrice(person.payable)}</strong></p>
        {person.groupSize === 1 ? <div className="rounded-xl bg-emerald-50 p-3 text-sm">
          <p>Actual advance/payment received: <strong>{formatPrice(person.availablePaid)}</strong></p>
          <p className="mt-1 font-bold">Full received amount retained as cancellation income.</p>
        </div> : <label className="block text-sm font-bold">Actual amount paid by this person (₹)
          <input disabled={saving} type="number" min="0" max={person.availablePaid} step="0.01" value={personPaid} onChange={e=>setPersonPaid(e.target.value)} placeholder="Confirm actual paid amount, including 0" className="block w-full rounded-xl border p-3 mt-1 font-normal"/>
          <span className="block mt-1 text-xs font-normal text-gray-500">Group payments are shared. Check receipts before allocating this person's payment. Maximum unallocated received amount: {formatPrice(person.availablePaid)}.</span>
        </label>}
        <label className="block text-sm font-bold">Cancellation reason (required)
          <textarea disabled={saving} value={reason} onChange={e=>setReason(e.target.value)} maxLength={250} className="block w-full rounded-xl border p-3 mt-1 font-normal" placeholder="Reason for cancellation"/>
        </label>
        <p className="text-xs text-gray-500">Only money already received is retained. No new cancellation charge, no outstanding amount for this person, and no automatic refund. Verify the applicable booking terms before confirming.</p>
        {valid && <div className="rounded-xl bg-slate-50 p-3 space-y-2 text-sm">
          <p>Cancellation income retained: <strong>{formatPrice(amount)}</strong></p>
          <p>Cancelled person balance due: <strong>{formatPrice(0)}</strong></p>
          <p>Revised group total: <strong>{formatPrice(total)}</strong></p>
          <p>Group paid (unchanged): <strong>{formatPrice(person.paid)}</strong></p>
          <p>Group balance: <strong>{formatPrice(Math.max(0,total-person.paid))}</strong></p>
          <p>Group refundable credit: <strong>{formatPrice(Math.max(0,person.paid-total))}</strong></p>
          <p className="text-xs text-gray-500">Credit is not an automatic refund or a person-specific payment allocation.</p>
        </div>}
        <button disabled={!valid||saving} onClick={save} className="rounded-xl bg-red-700 text-white font-bold px-4 py-3 text-sm disabled:opacity-50">{saving?"Saving...":"Confirm Cancellation"}</button>
      </div>}
      {message && <p role="status" className="text-sm font-bold">{message}</p>}
    </section>
    <section className="rounded-3xl border border-[#E8ECF3] bg-white p-4 sm:p-6 space-y-3">
      <h2 className="font-extrabold">Cancellation History ({history.length})</h2>
      {history.map(p=><article key={keyOf(p)} className="rounded-xl border p-3 text-sm space-y-1">
        <Link className="font-bold text-blue-700" href={`/admin/upcoming-trips/${eventId}/customers/${p.bookingId}/travellers/${p.slot}`}>{p.name} · {p.bookingRef}</Link>
        <p>Cancelled · {p.cancellation!.retainedPaid == null ? "Legacy fee (review payment)" : "Received payment retained"}: <strong>{formatPrice(p.cancellation!.fee)}</strong> · Previous: {formatPrice(p.cancellation!.previousPayable)}</p>
        <p>{p.cancellation!.reason}</p><p className="text-xs text-gray-500">{p.cancellation!.cancelledAt.slice(0,10)}</p>
      </article>)}
      {!history.length && <p className="text-sm text-gray-500">No individual cancellations recorded.</p>}
    </section>
  </div>;
}
