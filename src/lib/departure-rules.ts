/**
 * Each TripBatch is an independent departure, including batches with the
 * SAME start date and package. Never use (packageId, startDate) as a unique key.
 */
export const DEPARTURE_STATUSES = [
  "UPCOMING", "OPEN", "FILLING_FAST", "ALMOST_FULL", "SOLD_OUT", "COMPLETED", "CANCELLED",
] as const;

export function parseDepartureDate(input: string | Date): Date {
  const value = input instanceof Date ? input.toISOString().slice(0, 10) : String(input).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error("Select a valid departure date (YYYY-MM-DD).");
  }
  const parsed = new Date(value + "T00:00:00.000Z");
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new Error("Departure date is invalid.");
  }
  return parsed;
}

/** SOLD_OUT is capacity-derived, not a permanent manual lock. */
export function resolveDepartureCapacityStatus(status: string, availableSeats: number): string {
  if (status === "CANCELLED" || status === "COMPLETED") return status;
  if (availableSeats <= 0) return "SOLD_OUT";
  return status === "SOLD_OUT" ? "OPEN" : status;
}

export function normalizeDepartureInput(input: {
  startDate: string | Date;
  endDate: string | Date;
  totalSeats: number;
  priceOverride?: number | null;
  status: string;
}, packagePrice: number, bookedSeats = 0) {
  const startDate = parseDepartureDate(input.startDate);
  const endDate = parseDepartureDate(input.endDate);
  if (endDate < startDate) throw new Error("End date must be on or after the departure date.");

  const totalSeats = Number(input.totalSeats);
  if (!Number.isSafeInteger(totalSeats) || totalSeats < 1) {
    throw new Error("Total seats must be a positive whole number.");
  }
  if (totalSeats < bookedSeats) {
    throw new Error("Cannot set fewer seats than currently booked travellers.");
  }

  const hasCustomPrice = input.priceOverride !== null && input.priceOverride !== undefined;
  const priceOverride = hasCustomPrice ? Number(input.priceOverride) : null;
  if (hasCustomPrice && (!Number.isFinite(priceOverride) || Number(priceOverride) <= 0)) {
    throw new Error("Departure rate must be greater than zero, or leave blank to use package rate.");
  }
  const effectivePrice = priceOverride ?? Number(packagePrice);
  if (!Number.isFinite(effectivePrice) || effectivePrice <= 0) {
    throw new Error("Set a valid package rate or a departure-specific rate.");
  }
  if (!DEPARTURE_STATUSES.includes(input.status as (typeof DEPARTURE_STATUSES)[number])) {
    throw new Error("Invalid departure status.");
  }

  const availableSeats = totalSeats - bookedSeats;
  const status = resolveDepartureCapacityStatus(input.status, availableSeats);

  return { startDate, endDate, totalSeats, bookedSeats, availableSeats, priceOverride, effectivePrice, status };
}

/** Latest-created active event is the package default; an explicit valid event wins. */
export function selectPackageDeparture<T extends {
  id: string; startDate: string | Date; createdAt?: string | Date | null; status?: string | null;
}>(batches: T[], requestedId?: string, now = new Date()): T | null {
  // Departures are stored as UTC-midnight calendar dates for India.
  const today = new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  const time = (value?: string | Date | null) => value ? new Date(value).getTime() : NaN;
  const active = batches.filter(batch => {
    const start = time(batch.startDate);
    return Number.isFinite(start) && new Date(start).toISOString().slice(0, 10) >= today &&
      !["CANCELLED", "COMPLETED"].includes(String(batch.status || "").toUpperCase());
  });
  const requested = active.find(batch => batch.id === requestedId);
  if (requested) return requested;
  const created = (batch: T) => {
    const timestamp = time(batch.createdAt);
    return Number.isFinite(timestamp) ? timestamp : 0;
  };
  return active.sort((a, b) => created(b) - created(a) ||
    time(b.startDate) - time(a.startDate) || b.id.localeCompare(a.id))[0] ?? null;
}
