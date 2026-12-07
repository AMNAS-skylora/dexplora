"use server";

import { createHash } from "node:crypto";
import { getDb } from "@/lib/db";
import { getAdminSession } from "@/lib/auth";
import { validateManualCancellation, type ManualCancellationInput } from "@/lib/manual-cancellation";
import { revalidatePath } from "next/cache";

export async function createManualCancellation(input: ManualCancellationInput) {
  const admin = await getAdminSession();
  if (!admin || !["ADMIN","SUPER_ADMIN"].includes(admin.role)) return { error: "Administrator access required." };
  try {
    const row = validateManualCancellation(input);
    const receiptKey = row.receiptRef.normalize("NFKC").trim().toLowerCase();
    const escaped = row.receiptRef.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const exact = new RegExp("^" + escaped + "$", "i");
    const database = getDb();
    const existingBooking = await database.collection("Booking").findOne({ $or: [
      { bookingRef: exact }, { "payments.transactionId": exact }
    ] }, { projection: { _id: 1 } });
    if (existingBooking) return { error: "This reference already belongs to a booking. Use its individual cancellation workflow instead." };
    // The deterministic MongoDB _id prevents double posting even if two requests arrive together.
    const id = "manual-cancel-" + createHash("sha256").update(receiptKey).digest("hex");
    await database.collection<{ _id: string } & typeof row & { createdAt: Date; createdBy: string }>("ManualCancellation").insertOne({
      _id: id, ...row, createdAt: new Date(), createdBy: admin.userId,
    });
    for (const path of ["/admin/cancellations","/admin/dashboard","/admin/expenses"]) revalidatePath(path);
    return { success: true };
  } catch (error) {
    if (typeof error === "object" && error && "code" in error && error.code === 11000)
      return { error: "This receipt/reference is already recorded. No duplicate income was added." };
    return { error: error instanceof Error ? error.message : "Unable to save cancellation." };
  }
}
