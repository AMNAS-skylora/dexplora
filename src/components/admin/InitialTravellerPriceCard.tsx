"use client";
import { formatPrice } from "@/lib/utils";
import type { InitialTravellerPrice, TravellerBenefit, TravellerExtraCharge } from "@/lib/traveller-billing";
const field="mt-1 w-full rounded-xl border border-[#DCE5F4] bg-white px-3 py-2 text-sm";
export function InitialTravellerPriceCard({index,row,primaryName,rate,canAdjust,payable,onChange}:{index:number;row:InitialTravellerPrice;primaryName:string;rate:number;canAdjust:boolean;payable?:number;onChange:(row:InitialTravellerPrice)=>void}) {
  const mode=row.benefit||"STANDARD";
  const patch=(next:Partial<InitialTravellerPrice>)=>onChange({...row,...next});
  const extras=row.extras||[];
  return <article className="rounded-2xl border border-[#DBE6FF] bg-[#F8FAFF] p-3 space-y-3">
    <div className="flex justify-between gap-2"><strong className="text-sm">Person {index+1}</strong><span className="font-bold text-sm text-[#3478F6]">{payable===undefined?"Check price":formatPrice(payable)}</span></div>
    {index===0 ? <p className="text-xs font-semibold">{primaryName||"Primary traveller"}</p> : <label className="block text-xs font-bold">Traveller name<input value={row.name||""} maxLength={120} onChange={e=>patch({name:e.target.value})} placeholder={`Traveller ${index+1}`} className={field}/></label>}
    <p className="text-xs text-gray-500">Event rate: {formatPrice(rate)}</p>
    {canAdjust && <>
      <div className="grid grid-cols-2 gap-2">{(["PRICE_INCREASE","PRICE_DECREASE"] as const).map(v=><button type="button" key={v} onClick={()=>patch({benefit:v,priceAdjustmentAmount:mode===v?row.priceAdjustmentAmount:null})} className={`min-h-11 rounded-xl border px-2 text-xs font-bold ${mode===v?"bg-[#3478F6] text-white border-[#3478F6]":"bg-white text-[#3478F6] border-[#DBE6FF]"}`}>{v==="PRICE_INCREASE"?"+ Increase Price":"− Decrease Price"}</button>)}</div>
      <label className="block text-xs font-bold">Price type<select value={mode} onChange={e=>patch({benefit:e.target.value as TravellerBenefit,priceAdjustmentAmount:null})} className={field}>
        <option value="STANDARD">Regular price</option><option value="PRICE_INCREASE">Increase price</option><option value="PRICE_DECREASE">Decrease price</option><option value="CUSTOM">Custom price</option><option value="FULL_FREE">Fully free</option><option value="PACKAGE_FREE">Package free</option><option value="TICKET_FREE">Included ticket free</option>
      </select></label>
      {["PRICE_INCREASE","PRICE_DECREASE","CUSTOM","TICKET_FREE"].includes(mode) && <label className="block text-xs font-bold">{mode==="CUSTOM"?"New package price":mode==="TICKET_FREE"?"Ticket value to waive":"Adjustment amount"} (₹)<input type="number" min="0" step="0.01" required value={(mode==="CUSTOM"?row.customPackageAmount:mode==="TICKET_FREE"?row.includedTicketValue:row.priceAdjustmentAmount)??""} onChange={e=>{const n=e.target.value===""?null:Number(e.target.value);patch(mode==="CUSTOM"?{customPackageAmount:n}:mode==="TICKET_FREE"?{includedTicketValue:n??0}:{priceAdjustmentAmount:n});}} className={field}/></label>}
      {mode!=="STANDARD" && <label className="block text-xs font-bold">Reason *<input required maxLength={250} value={row.reason||""} onChange={e=>patch({reason:e.target.value})} className={field} placeholder="Reason for this person's price"/></label>}
      <details className="text-xs"><summary className="cursor-pointer font-bold text-[#3478F6]">Additional charges ({extras.length})</summary>
        {extras.map(extra=><div key={extra.id} className="mt-2 rounded-xl border bg-white p-2 space-y-2">
          <select aria-label="Charge type" value={extra.category} onChange={e=>patch({extras:extras.map(x=>x.id===extra.id?{...x,category:e.target.value as TravellerExtraCharge["category"]}:x)})} className={field}>{["AC_UPGRADE","TICKET","VISA","ACCOMMODATION","TRANSPORT","OTHER"].map(x=><option key={x}>{x}</option>)}</select>
          <input aria-label="Charge description" value={extra.description} onChange={e=>patch({extras:extras.map(x=>x.id===extra.id?{...x,description:e.target.value}:x)})} className={field}/>
          <input aria-label="Charge amount" type="number" min="0" step="0.01" value={extra.amount} onChange={e=>patch({extras:extras.map(x=>x.id===extra.id?{...x,amount:Number(e.target.value)}:x)})} className={field}/>
          <div className="flex justify-between"><label><input type="checkbox" checked={!!extra.complimentary} onChange={e=>patch({extras:extras.map(x=>x.id===extra.id?{...x,complimentary:e.target.checked}:x)})}/> Free</label><button type="button" className="text-red-600" onClick={()=>patch({extras:extras.filter(x=>x.id!==extra.id)})}>Remove</button></div>
        </div>)}
        <button type="button" onClick={()=>patch({extras:[...extras,{id:crypto.randomUUID(),category:"AC_UPGRADE",description:"AC upgrade",amount:0}]})} className="mt-2 rounded-lg border bg-white p-2 font-bold text-[#3478F6]">+ Add Charge</button>
      </details>
    </>}
  </article>;
}
