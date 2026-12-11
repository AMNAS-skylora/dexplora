import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { getAdminSession } from "@/lib/auth";
import { getPaymentSettings } from "@/lib/payment-settings";
import { savePaymentSettings } from "@/actions/payment-settings";
import { WalletCards, ArrowLeft } from "lucide-react";
export const revalidate = 0;
export default async function PaymentSettingsPage({searchParams}:{searchParams:Promise<{saved?:string;error?:string}>}) {
  const admin = await getAdminSession();
  if (!admin) redirect("/admin/login");
  if (!["ADMIN","SUPER_ADMIN"].includes(admin.role)) notFound();
  const settings = await getPaymentSettings();
  const feedback = await searchParams;
  const fields = [
    ["upiId","UPI ID","e.g. business@bank"],["upiPayee","UPI registered payee name","Name shown by UPI app"],
    ["accountHolder","Account holder name","Registered bank account name"],["bankName","Bank name","Bank name"],
    ["accountNumber","Account number","Account number"],["ifsc","IFSC code","11-character IFSC"],
  ] as const;
  return <main className="mx-auto max-w-3xl space-y-5 pb-10">
    <Link href="/admin/settings" className="inline-flex items-center gap-2 text-sm font-bold text-[#3478F6]"><ArrowLeft className="h-4 w-4"/> Website Settings</Link>
    <header><h1 className="flex items-center gap-2 text-2xl font-extrabold text-[#0B1026]"><WalletCards className="h-6 w-6 text-[#3478F6]"/> Payment Settings</h1><p className="mt-1 text-sm text-gray-500">Configure the public receiving account for trip advances. UPI and bank transfer are independently optional.</p></header>
    {feedback.saved && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm font-bold text-emerald-800">Payment settings saved.</p>}
    {feedback.error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm font-bold text-red-800">{feedback.error}</p>}
    <form action={async(formData:FormData)=>{
      "use server";
      const get=(key:string)=>String(formData.get(key)??"");
      const result=await savePaymentSettings({upiId:get("upiId"),upiPayee:get("upiPayee"),accountHolder:get("accountHolder"),bankName:get("bankName"),accountNumber:get("accountNumber"),ifsc:get("ifsc")},get("publish")==="on");
      if(result.error) redirect("/admin/settings/payment?error="+encodeURIComponent(result.error.slice(0,200)));
      redirect("/admin/settings/payment?saved=1");
    }} className="space-y-5">
      <section className="rounded-3xl border border-[#E8ECF3] bg-white p-5 space-y-3">
        <h2 className="font-extrabold">UPI — Pay by any compatible UPI app</h2>
        <div className="grid gap-3 sm:grid-cols-2">{fields.slice(0,2).map(([key,label,placeholder])=><label key={key} className="text-xs font-bold">{label}<input name={key} defaultValue={settings[key]} placeholder={placeholder} maxLength={200} className="mt-1 block w-full rounded-xl border p-3 text-sm font-normal"/></label>)}</div>
        <p className="text-xs text-gray-500">Use the verified receiving merchant UPI ID. Leave both fields blank to disable UPI.</p>
      </section>
      <section className="rounded-3xl border border-[#E8ECF3] bg-white p-5 space-y-3">
        <h2 className="font-extrabold">Bank Transfer</h2>
        <div className="grid gap-3 sm:grid-cols-2">{fields.slice(2).map(([key,label,placeholder])=><label key={key} className="text-xs font-bold">{label}<input name={key} defaultValue={settings[key]} placeholder={placeholder} maxLength={120} inputMode={key==="accountNumber"?"numeric":"text"} className="mt-1 block w-full rounded-xl border p-3 text-sm font-normal"/></label>)}</div>
        <p className="text-xs text-gray-500">Complete all four fields or leave all blank. Never enter bank login, password, card details or UPI PIN.</p>
      </section>
      <section className="rounded-2xl border bg-white p-4 space-y-3">
        <p className="text-sm">Advance is calculated from the selected departure rate and existing package/global advance percentage. <Link href="/admin/settings" className="font-bold text-[#3478F6]">Edit advance percentage</Link></p>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="publish" className="mt-1"/> I confirm these receiving details are correct and may be displayed on public event pages.</label>
        <p className="text-xs text-gray-500">Clear every field and save to hide the payment section. Payments are confirmed manually against the receiving bank; opening an app does not mark a booking paid.</p>
        <button type="submit" className="w-full sm:w-auto rounded-xl bg-[#3478F6] px-6 py-3 text-sm font-bold text-white">Save Payment Settings</button>
      </section>
    </form>
  </main>;
}
