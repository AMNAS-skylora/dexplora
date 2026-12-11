import "server-only";
import { getDb } from "@/lib/db";
import { validatePaymentDetails, emptyPaymentDetails, type PaymentDetails } from "@/lib/payment-details";
export async function getPaymentSettings(): Promise<PaymentDetails> {
  try {
    const row = await getDb().collection<{_id:string;details:PaymentDetails}>("PublicPaymentSettings").findOne({_id:"public"});
    return row ? validatePaymentDetails(row.details) : {...emptyPaymentDetails};
  } catch (error) {
    console.error("Payment settings unavailable:",error);
    return {...emptyPaymentDetails};
  }
}
