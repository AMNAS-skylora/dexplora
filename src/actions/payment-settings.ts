"use server";
import { getDb } from "@/lib/db";
import { getAdminSession } from "@/lib/auth";
import { validatePaymentDetails, type PaymentDetails } from "@/lib/payment-details";
import { revalidatePath } from "next/cache";
export async function savePaymentSettings(input: PaymentDetails, publishConfirmed: boolean) {
  const admin = await getAdminSession();
  if (!admin || !["ADMIN","SUPER_ADMIN"].includes(admin.role)) return {error:"Administrator access required."};
  try {
    const details = validatePaymentDetails(input);
    if ((details.upiId || details.accountNumber) && publishConfirmed !== true) return {error:"Confirm these receiving details can be shown publicly."};
    await getDb().collection<{_id:string;details:PaymentDetails;updatedAt:Date;updatedBy:string}>("PublicPaymentSettings").updateOne(
      {_id:"public"},{$set:{details,updatedAt:new Date(),updatedBy:admin.userId}},{upsert:true}
    );
    revalidatePath("/","layout");
    revalidatePath("/admin/settings/payment");
    revalidatePath("/packages/[slug]","page");
    revalidatePath("/book-now");
    return {success:true};
  } catch(error) { return {error:error instanceof Error ? error.message : "Could not save payment settings."}; }
}
