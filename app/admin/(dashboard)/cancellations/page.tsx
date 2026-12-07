import { notFound, redirect } from "next/navigation";
import { getAdminSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { ManualCancellationManager } from "./ManualCancellationManager";

export const revalidate = 0;
export default async function ManualCancellationsPage() {
  const admin = await getAdminSession();
  if (!admin) redirect("/admin/login");
  if (!["ADMIN","SUPER_ADMIN"].includes(admin.role)) notFound();
  const records = await db.manualCancellation.findMany({ orderBy: { createdAt: "desc" } });
  return <ManualCancellationManager records={(records || []).map((row: any) => ({
    id: String(row.id), name: String(row.name || ""), phone: String(row.phone || ""),
    tripName: String(row.tripName || ""), reason: String(row.reason || ""),
    receiptRef: String(row.receiptRef || ""), cancelledOn: String(row.cancelledOn || ""),
    receivedAmount: Number(row.receivedAmount) || 0,
  }))}/>;
}
