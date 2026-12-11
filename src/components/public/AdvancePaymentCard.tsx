"use client";
import { useState } from "react";
import Link from "next/link";
import { WalletCards, Copy, Check } from "lucide-react";
import { buildUpiIntent, formatPaymentAmount, type AdvanceQuote } from "@/lib/payment-details";
export function AdvancePaymentCard({quote,bookingHref,reference,whatsappNumber}:{quote:AdvanceQuote;bookingHref?:string;reference?:string;whatsappNumber?:string}) {
  const [copied,setCopied] = useState("");
  async function copy(value:string,key:string) {
    try { await navigator.clipboard.writeText(value);setCopied(key); } catch {setCopied("failed");}
  }
  const p=quote.payment;
  const upi=reference ? buildUpiIntent(quote,reference) : null;
  const copyButton=(value:string,key:string)=><button type="button" aria-label={"Copy "+key} onClick={()=>copy(value,key)} className="shrink-0 rounded-lg border border-[#E5EAF2] p-2 text-[#3478F6]">{copied===key?<Check className="h-4 w-4"/>:<Copy className="h-4 w-4"/>}</button>;
  const digits=(whatsappNumber||"").replace(/\D/g,"");
  const wa=reference && digits ? "https://wa.me/"+digits+"?text="+encodeURIComponent("Hi Dexplora, my booking reference is "+reference+". I would like to confirm my advance payment of "+formatPaymentAmount(quote.advance)+". My UTR / transaction reference: ") : null;
  return <section className="rounded-2xl border border-[#DBE6FF] bg-white p-4 sm:p-5 space-y-4 text-left">
    <h3 className="flex items-center gap-2 text-base font-extrabold text-[#0B1026]"><WalletCards className="h-5 w-5 text-[#3478F6]"/> Booking Advance & Payment</h3>
    <div className="rounded-xl bg-[#F3F7FF] p-3 space-y-2 text-sm">
      <div className="flex justify-between gap-2"><span>Trip price{quote.travellers>1?" ("+quote.travellers+" travellers)":" / person"}</span><strong>{formatPaymentAmount(quote.total)}</strong></div>
      <div className="flex justify-between gap-2 text-[#3478F6]"><span>Advance amount{quote.travellers===1?" / person":""}</span><strong>{formatPaymentAmount(quote.advance)}</strong></div>
      <div className="flex justify-between gap-2"><span>Remaining after advance</span><strong>{formatPaymentAmount(quote.remaining)}</strong></div>
    </div>
    {p.upiId && <div className="rounded-xl border p-3 space-y-2">
      <p className="text-xs font-bold text-gray-500">UPI • {p.upiPayee}</p>
      <div className="flex items-center justify-between gap-2"><span className="min-w-0 break-all font-bold text-sm">{p.upiId}</span>{copyButton(p.upiId,"UPI ID")}</div>
      {upi && <a href={upi} className="flex min-h-12 items-center justify-center rounded-xl bg-[#3478F6] px-4 py-3 text-sm font-bold text-white">Pay {formatPaymentAmount(quote.advance)} by any UPI app</a>}
      <p className="text-xs text-gray-500">If the app does not open, copy the UPI ID and pay manually in your app. Check the payee name before paying.</p>
    </div>}
    {p.accountNumber && <div className="rounded-xl border p-3 space-y-2">
      <h4 className="font-bold text-sm">Bank transfer</h4>
      {[[ "Account holder",p.accountHolder],["Bank",p.bankName],["Account number",p.accountNumber],["IFSC",p.ifsc]].map(([label,value])=><div key={label} className="flex items-center justify-between gap-2"><div className="min-w-0"><p className="text-xs text-gray-500">{label}</p><p className="break-all text-sm font-semibold">{value}</p></div>{copyButton(value,label)}</div>)}
    </div>}
    {copied && <p role="status" className="text-xs text-gray-600">{copied==="failed"?"Copy unavailable. Select and copy the displayed value.":copied+" copied."}</p>}
    {bookingHref && !reference && <Link href={bookingHref} className="block rounded-xl bg-[#3478F6] px-4 py-3 text-center text-sm font-bold text-white">Continue to Pay Advance</Link>}
    {reference && <div className="space-y-2"><p className="text-xs">Booking reference: <strong>{reference}</strong>. Include this reference when paying.</p>{wa && <a href={wa} target="_blank" rel="noopener noreferrer" className="block rounded-xl border border-emerald-200 px-4 py-3 text-center text-sm font-bold text-emerald-700">Share Payment Reference on WhatsApp</a>}</div>}
    <p className="text-xs leading-relaxed text-gray-600">Confirm seat availability and the amount with Dexplora before paying. Payment is not automatically verified or a confirmed booking. Keep your transaction reference and send it to the office.</p>
  </section>;
}
