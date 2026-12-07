"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { XCircle, Plus, Search, WalletCards } from "lucide-react";
import { createManualCancellation } from "@/actions/manual-cancellation";
import { manualCancellationIncome, type ManualCancellationRecord } from "@/lib/manual-cancellation";
import { formatPrice } from "@/lib/utils";

const todayIndia = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0,10);
const empty = () => ({ name:"", phone:"", tripName:"", cancelledOn:todayIndia(), reason:"", amount:"", receiptRef:"", confirmedIndependent:false });
const field = "mt-1 block w-full min-h-11 rounded-xl border border-[#DCE5F4] bg-white px-3 py-2 text-sm font-normal";

export function ManualCancellationManager({ records }: { records: ManualCancellationRecord[] }) {
  const router = useRouter();
  const [form,setForm] = useState(empty);
  const [query,setQuery] = useState("");
  const [saving,setSaving] = useState(false);
  const [message,setMessage] = useState("");
  const [ok,setOk] = useState(false);
  const amount = Number(form.amount);
  const canSave = !saving && !!form.name.trim() && !!form.reason.trim() && !!form.receiptRef.trim() && !!form.cancelledOn && form.amount.trim() !== "" && Number.isFinite(amount) && amount >= 0 && form.confirmedIndependent;
  const filtered = records.filter(r => [r.name,r.phone,r.tripName,r.reason,r.receiptRef].some(value => value.toLowerCase().includes(query.trim().toLowerCase())));
  function change<K extends keyof ReturnType<typeof empty>>(key: K, value: ReturnType<typeof empty>[K]) { setForm(current=>({...current,[key]:value})); }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!canSave) return;
    setSaving(true);setMessage("");setOk(false);
    try {
      const result = await createManualCancellation({
        name:form.name,phone:form.phone,tripName:form.tripName,cancelledOn:form.cancelledOn,
        reason:form.reason,receivedAmount:amount,receiptRef:form.receiptRef,confirmedIndependent:form.confirmedIndependent,
      });
      if (result.error) setMessage(result.error);
      else { setOk(true);setMessage("Cancellation saved. Received income added to total profit calculation.");setForm(empty());router.refresh(); }
    } catch { setMessage("Unable to confirm save. Check the register before retrying."); }
    finally { setSaving(false); }
  }
  return <div className="mx-auto max-w-5xl space-y-5 pb-10">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="flex items-center gap-2 text-2xl font-extrabold text-[#0B1026]"><XCircle className="h-6 w-6 text-[#3478F6]"/> Cancellations</h1>
      <p className="mt-1 text-sm text-gray-500">Record cancellations directly, without selecting a booking or event.</p></div>
      <Link href="/admin/expenses" className="rounded-xl border border-[#DCE5F4] bg-white px-4 py-3 text-sm font-bold text-[#3478F6]">View Profit</Link>
    </header>
    <div className="grid grid-cols-2 gap-3">
      <div className="rounded-2xl bg-white border border-[#E8ECF3] p-4"><p className="text-xs font-bold text-gray-500">Manual cancellations</p><p className="mt-1 text-2xl font-extrabold">{records.length}</p></div>
      <div className="rounded-2xl bg-white border border-[#E8ECF3] p-4"><p className="text-xs font-bold text-gray-500">Income retained</p><p className="mt-1 text-xl font-extrabold text-emerald-700 break-words">{formatPrice(manualCancellationIncome(records))}</p></div>
    </div>
    <form onSubmit={save} className="rounded-3xl border border-[#E8ECF3] bg-white p-4 sm:p-6 space-y-4">
      <h2 className="flex items-center gap-2 font-extrabold"><Plus className="w-5 h-5 text-[#3478F6]"/> Add Manual Cancellation</h2>
      <fieldset disabled={saving} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs font-bold">Customer name *<input required maxLength={120} value={form.name} onChange={e=>change("name",e.target.value)} className={field} placeholder="Full name"/></label>
          <label className="text-xs font-bold">Phone (optional)<input type="tel" maxLength={40} value={form.phone} onChange={e=>change("phone",e.target.value)} className={field} placeholder="Phone number"/></label>
          <label className="text-xs font-bold">Trip / package (optional)<input maxLength={160} value={form.tripName} onChange={e=>change("tripName",e.target.value)} className={field} placeholder="Type trip name manually"/></label>
          <label className="text-xs font-bold">Cancellation date *<input required type="date" value={form.cancelledOn} onChange={e=>change("cancelledOn",e.target.value)} className={field}/></label>
          <label className="text-xs font-bold">Actual amount received (₹) *<input required type="number" min="0" max="100000000" step="0.01" value={form.amount} onChange={e=>change("amount",e.target.value)} className={field} placeholder="Advance already received"/></label>
          <label className="text-xs font-bold">Receipt / office reference *<input required maxLength={120} value={form.receiptRef} onChange={e=>change("receiptRef",e.target.value)} className={field} placeholder="Unique receipt or office record ID"/></label>
        </div>
        <label className="block text-xs font-bold">Cancellation reason *<textarea required maxLength={500} rows={3} value={form.reason} onChange={e=>change("reason",e.target.value)} className={field} placeholder="Enter the reason directly"/></label>
        <div className="rounded-xl bg-[#F3F7FF] border border-[#DCE5F4] p-3 text-sm">
          <div className="flex items-center justify-between gap-2"><span className="flex items-center gap-2 font-bold"><WalletCards className="w-4 h-4"/> Cancellation income</span><strong>{formatPrice(Number.isFinite(amount)&&amount>=0?amount:0)}</strong></div>
          <p className="mt-2 text-xs text-gray-600">Only received money is added to profit calculation. No new due amount or seat change.</p>
        </div>
        <label className="flex items-start gap-2 text-xs leading-relaxed font-semibold"><input type="checkbox" required checked={form.confirmedIndependent} onChange={e=>change("confirmedIndependent",e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0"/> I have checked the receipt and confirm this amount is not already recorded in a booking or cancellation.</label>
        <button type="submit" disabled={!canSave} className="w-full sm:w-auto min-h-12 rounded-xl bg-[#3478F6] px-6 text-sm font-bold text-white disabled:opacity-50">{saving?"Saving...":"Save Cancellation"}</button>
      </fieldset>
      {message && <p role="status" className={`text-sm font-bold ${ok?"text-emerald-700":"text-red-700"}`}>{message}</p>}
    </form>
    <section className="rounded-3xl border border-[#E8ECF3] bg-white p-4 sm:p-6 space-y-3">
      <h2 className="font-extrabold">Cancellation History ({records.length})</h2>
      <label className="flex items-center gap-2 rounded-xl border px-3"><Search className="w-4 h-4 text-gray-500"/><input aria-label="Search cancellation history" value={query} onChange={e=>setQuery(e.target.value)} className="w-full min-h-11 text-sm outline-none" placeholder="Search name, trip or receipt"/></label>
      {filtered.map(row=><article key={row.id} className="rounded-xl border border-[#E8ECF3] p-3 space-y-2">
        <div className="flex flex-wrap justify-between gap-2"><strong className="break-words">{row.name}</strong><strong className="text-emerald-700">{formatPrice(row.receivedAmount)}</strong></div>
        <p className="text-xs text-gray-500 break-words">{row.cancelledOn} · {row.receiptRef}{row.tripName?" · "+row.tripName:""}{row.phone?" · "+row.phone:""}</p>
        <p className="text-sm break-words">{row.reason}</p>
      </article>)}
      {!filtered.length && <p className="text-sm text-gray-500">No matching manual cancellations.</p>}
      <p className="text-xs text-gray-500">Existing booking-linked cancellations remain in individual traveller history. Never duplicate their received payments here.</p>
    </section>
  </div>;
}
