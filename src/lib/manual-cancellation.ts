export interface ManualCancellationInput {
  name: string;
  phone: string;
  tripName: string;
  cancelledOn: string;
  reason: string;
  receivedAmount: number;
  receiptRef: string;
  confirmedIndependent: boolean;
}

export interface ManualCancellationRecord extends Omit<ManualCancellationInput, "confirmedIndependent"> {
  id: string;
}

export function validateManualCancellation(input: ManualCancellationInput) {
  const name = String(input.name || "").trim();
  const phone = String(input.phone || "").trim();
  const tripName = String(input.tripName || "").trim();
  const reason = String(input.reason || "").trim();
  const receiptRef = String(input.receiptRef || "").trim();
  const cancelledOn = String(input.cancelledOn || "").trim();
  const receivedAmount = input.receivedAmount;
  if (!name || name.length > 120) throw new Error("Enter a valid customer name.");
  if (phone.length > 40 || tripName.length > 160) throw new Error("Phone or trip name is too long.");
  if (!reason || reason.length > 500) throw new Error("Enter a cancellation reason (up to 500 characters).");
  if (!receiptRef || receiptRef.length > 120) throw new Error("Enter a unique receipt or office reference.");
  const date = new Date(cancelledOn + "T00:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cancelledOn) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== cancelledOn)
    throw new Error("Enter a valid cancellation date.");
  if (typeof receivedAmount !== "number" || !Number.isFinite(receivedAmount) || receivedAmount < 0 || receivedAmount > 100000000)
    throw new Error("Enter a valid non-negative received amount.");
  if (input.confirmedIndependent !== true) throw new Error("Confirm this payment is not already recorded in booking revenue.");
  return { name, phone, tripName, reason, receiptRef, cancelledOn, receivedAmount: Math.round(receivedAmount * 100) / 100 };
}

export function manualCancellationIncome(rows: { receivedAmount?: number }[]): number {
  return rows.reduce((sum, row) => sum + (Number.isFinite(row.receivedAmount) && Number(row.receivedAmount) >= 0 ? Math.round(Number(row.receivedAmount)*100) : 0), 0) / 100;
}
