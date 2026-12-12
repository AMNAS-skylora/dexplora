"use server";

import { db, getDb } from "@/lib/db";
import { normalizeOfficeAddress } from "@/lib/office-address";
import { ObjectId } from "mongodb";
import { normalizeDepartureInput } from "@/lib/departure-rules";
import { notifyBookingEvent } from "@/lib/email/booking-notifications";
import { buildPackageEmbeddedRelations } from "@/lib/package-relations";
import { validatePriceCards, type PriceCard } from "@/lib/package-price-cards";
import { parseCancellationCharges, validateCancellationSettings, resolveCancellationPolicy } from "@/lib/cancellation-policy";
import { getSiteSettings } from "@/lib/settings";
import { getPaymentSettings } from "@/lib/payment-settings";
import { calculateAdvanceQuote, type AdvanceQuote } from "@/lib/payment-details";
import { activeTravellerCount, calculateBookingBilling, createInitialBillingRows, createIndividualBookingRows, getBookingBillingRows, type InitialTravellerPrice, type TravellerBenefit, type TravellerExtraCharge } from "@/lib/traveller-billing";
import { setAdminSessionCookie, clearAdminSessionCookie, getAdminSession } from "@/lib/auth";
import { generateBookingRef, slugify } from "@/lib/utils";
import { revalidatePath } from "next/cache";
import { contactSchema } from "@/lib/validations";
import bcrypt from "bcryptjs";

export type AdminRole = "SUPER_ADMIN" | "ADMIN" | "EDITOR";
export type PackageStatus = "DRAFT" | "PUBLISHED" | "HIDDEN" | "SOLD_OUT" | "ARCHIVED";
export type BatchStatus = "UPCOMING" | "OPEN" | "FILLING_FAST" | "ALMOST_FULL" | "SOLD_OUT" | "COMPLETED" | "CANCELLED";
export type ReviewStatus = "PENDING" | "APPROVED" | "REJECTED" | "HIDDEN";
export type BookingStatus = "NEW" | "READ" | "CONTACTED" | "CONFIRMED" | "CANCELLED";
export type ContactStatus = "NEW" | "READ" | "REPLIED" | "RESOLVED" | "SPAM";


// ================= AUTH ACTIONS =================
export async function loginAdmin(formData: FormData) {
  const email = formData.get("email") as string;
  const password = formData.get("password") as string;

  if (!email || !password) {
    return { error: "Email and password are required" };
  }

  const user = await db.user.findUnique({
    where: { email },
  });

  if (!user) {
    return { error: "Invalid email or password" };
  }

  const isPasswordValid = await bcrypt.compare(password, user.password);
  if (!isPasswordValid) {
    return { error: "Invalid email or password" };
  }

  await setAdminSessionCookie({
    userId: user.id,
    name: user.name,
    email: user.email,
    role: user.role as AdminRole,
  });


  return { success: true };
}

export async function logoutAdmin() {
  await clearAdminSessionCookie();
  revalidatePath("/");
  return { success: true };
}

// ================= BOOKING ACTIONS =================
export async function createBookingEnquiry(data: {
  fullName: string;
  phone: string;
  whatsappNumber?: string;
  email?: string;
  packageId: string;
  batchId?: string;
  numberOfTravellers: number;
  adults: number;
  children: number;
  preferredDate?: string;
  boardingLocation?: string;
  message?: string;
}) {
  try {
    const travellerCount = Number(data.numberOfTravellers);
    if (!Number.isSafeInteger(travellerCount) || travellerCount < 1) {
      return { error: "Select a valid number of travellers." };
    }
    let paymentQuote: AdvanceQuote | null = null;
    if (data.batchId) {
      const departure = await db.tripBatch.findUnique({ where: { id: data.batchId } });
      if (!departure || departure.packageId !== data.packageId) {
        return { error: "Selected departure does not belong to this package." };
      }
      if (["SOLD_OUT", "CANCELLED", "COMPLETED"].includes(String(departure.status)) ||
          Number(departure.availableSeats) < travellerCount) {
        return { error: "Not enough seats in the selected departure. Choose another departure." };
      }
      const today = new Date(Date.now()+330*60_000).toISOString().slice(0,10);
      const departureDate = new Date(departure.startDate);
      if (!Number.isFinite(departureDate.getTime()) || departureDate.toISOString().slice(0,10)<today) return {error:"This departure has already passed."};
      const pkg = await db.package.findUnique({where:{id:data.packageId}});
      if (!pkg || !["PUBLISHED","SOLD_OUT"].includes(String(pkg.status))) return {error:"Package is not available."};
      const [site,payment] = await Promise.all([getSiteSettings(),getPaymentSettings()]);
      paymentQuote = calculateAdvanceQuote(payment,Number(departure.priceOverride ?? pkg.price),resolveCancellationPolicy(site,pkg).advancePercent,travellerCount);
    }
    const referenceCode = generateBookingRef();
    const booking = await db.bookingEnquiry.create({
      data: {
        referenceCode,
        fullName: data.fullName,
        phone: data.phone,
        whatsappNumber: data.whatsappNumber || data.phone,
        email: data.email || null,
        packageId: data.packageId,
        batchId: data.batchId || null,
        numberOfTravellers: Number(data.numberOfTravellers) || 1,
        adults: Number(data.adults) || 1,
        children: Number(data.children) || 0,
        preferredDate: data.preferredDate || null,
        boardingLocation: data.boardingLocation || null,
        message: data.message || null,
        status: "NEW",
        ...(paymentQuote ? { quotedAdvance: paymentQuote.advance, quotedTotal: paymentQuote.total, paymentVerificationStatus: "UNVERIFIED" } : {}),
      },
      include: {
        package: true,
        batch: true,
      },
    });

    revalidatePath("/admin/bookings");
    return { success: true, booking, paymentQuote };
  } catch (error) {
    console.error("Create package error:", error);
    return { error: "Failed to create package." };
  }

}

export async function updateBookingStatus(id: string, status: BookingStatus) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  await db.bookingEnquiry.update({
    where: { id },
    data: { status },
  });
  revalidatePath("/admin/bookings");
  return { success: true };
}

export async function deleteBooking(id: string) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  await db.bookingEnquiry.delete({ where: { id } });
  revalidatePath("/admin/bookings");
  return { success: true };
}

// ================= CONTACT ACTIONS =================
export async function createContactEnquiry(data: {
  name: string;
  phone: string;
  email?: string;
  subject?: string;
  message: string;
}) {
  try {
    const parsed = contactSchema.safeParse(data);
    if (!parsed.success) return { error: "Please enter valid contact details and a message." };
    const { name, phone, email, subject, message } = parsed.data;
    if (name.length > 200 || phone.length > 40 || (email?.length || 0) > 254 ||
        (subject?.length || 0) > 300 || message.length > 10000 ||
        !/^[+0-9\s().-]+$/.test(phone) || phone.replace(/\D/g, "").length < 10 ||
        phone.replace(/\D/g, "").length > 15 || name.trim().length < 2 || message.trim().length < 5) {
      return { error: "Please check the phone number and message length." };
    }
    const enquiry = await db.contactEnquiry.create({
      data: {
        name: name.trim(), phone: phone.trim(), email: email?.trim() || null,
        subject: subject?.trim() || null, message: message.trim(),
        status: "NEW", deletedAt: null,
      },
    });
    if (!enquiry?.id) return { error: "Could not save your message. Please try again." };
    revalidatePath("/admin/enquiries");
    revalidatePath("/admin/dashboard");
    return { success: true };
  } catch {
    return { error: "Failed to submit message. Please try again." };
  }
}

async function changeContact(id: string, operation: "status" | "trash" | "restore", status?: ContactStatus) {
  const session = await getAdminSession();
  if (!session || !["SUPER_ADMIN", "ADMIN", "EDITOR"].includes(session.role)) return { error: "Unauthorized" };
  if (typeof id !== "string" || !id || id.length > 128) return { error: "Invalid enquiry." };
  const statuses: ContactStatus[] = ["NEW", "READ", "REPLIED", "RESOLVED", "SPAM"];
  if (operation === "status" && (!status || !statuses.includes(status))) return { error: "Invalid status." };

  try {
    const deletedFilter = operation === "restore"
      ? { deletedAt: { not: null } }
      : { deletedAt: null };
    const data = operation === "trash"
      ? { deletedAt: new Date(), deletedBy: session.userId }
      : operation === "restore"
        ? { deletedAt: null, deletedBy: null }
        : { status };
    const updated = await db.contactEnquiry.update({ where: { id, ...deletedFilter }, data });
    if (!updated) return { error: "Enquiry not found or already changed. Refresh and try again." };
    revalidatePath("/admin/enquiries");
    revalidatePath("/admin/enquiries/" + id);
    revalidatePath("/admin/dashboard");
    return { success: true };
  } catch {
    return { error: "Unable to update the enquiry. Please try again." };
  }
}

export async function updateContactStatus(id: string, status: ContactStatus) {
  return changeContact(id, "status", status);
}

export async function deleteContact(id: string) {
  return changeContact(id, "trash");
}

export async function restoreContact(id: string) {
  return changeContact(id, "restore");
}

// ================= REVIEW / TESTIMONIAL ACTIONS =================
export async function submitPublicReview(data: {
  customerName: string;
  customerEmail?: string;
  customerPhone?: string;
  tripName: string;
  rating: number;
  review: string;
  travelDate?: string;
  customerPhoto?: string;
}) {
  try {
    const testimonial = await db.testimonial.create({
      data: {
        customerName: data.customerName,
        customerEmail: data.customerEmail || null,
        customerPhone: data.customerPhone || null,
        tripName: data.tripName,
        rating: Number(data.rating) || 5,
        review: data.review,
        travelDate: data.travelDate || null,
        customerPhoto: data.customerPhoto || null,
        status: "PENDING", // MUST BE PENDING UNTIL ADMIN APPROVES
        featured: false,
      },
    });

    revalidatePath("/reviews");
    revalidatePath("/admin/testimonials");
    return { success: true, testimonial };
  } catch (error) {
    return { error: "Failed to submit review. Please try again." };
  }
}

export async function updateReviewStatus(id: string, status: ReviewStatus, featured?: boolean) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  await db.testimonial.update({
    where: { id },
    data: {
      status,
      ...(featured !== undefined ? { featured } : {}),
    },
  });
  revalidatePath("/");
  revalidatePath("/reviews");
  revalidatePath("/admin/testimonials");
  return { success: true };
}

export async function deleteReview(id: string) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  await db.testimonial.delete({ where: { id } });
  revalidatePath("/");
  revalidatePath("/reviews");
  revalidatePath("/admin/testimonials");
  return { success: true };
}

export interface PackageInputData {
  title: string;
  slug?: string;
  shortDescription: string;
  fullDescription: string;
  destinationId: string;
  tripType?: string;
  coverImage: string;
  duration: string;
  price: number;
  priceCards?: PriceCard[];
  originalPrice?: number | null;
  expensePerPerson?: number;
  departureLocation: string;
  arrivalLocation: string;
  accommodation: string;
  transportation: string;
  guideInfo: string;
  meals: string;
  featured?: boolean;
  popular?: boolean;
  status: PackageStatus;
  displayOrder?: number;
  seoTitle?: string;
  seoDescription?: string;
  bookingAdvancePercentOverride?: number | null;
  cancellationChargesOverride?: string | null;
  cancellationNotesOverride?: string | null;
  importantNoticeOverride?: string | null;
  images?: Array<{ url: string; caption?: string }>;
  itineraries?: Array<{ dayNumber?: number; title: string; description: string; image?: string | null; imageUrl?: string | null; meals?: string | null; accommodation?: string | null; stopName?: string | null; transportMode?: string | null; transportNote?: string | null }>;
  inclusions?: Array<string | { text: string }>;
  exclusions?: Array<string | { text: string }>;
  faqs?: Array<{ question: string; answer: string }>;
}

export interface TripBatchInputData {
  packageId: string;
  batchName?: string;
  startDate: string | Date;
  endDate: string | Date;
  priceOverride?: number | null;
  totalSeats?: number;
  bookedSeats?: number;
  status: BatchStatus;
  boardingPoint?: string;
  notes?: string;
}

export interface HeroSlideInputData {
  title: string;
  badgeTag?: string;
  badge?: string;
  subtitle?: string;
  destination?: string;
  startingPrice?: number | null;
  realPrice?: number | null;
  imageUrl?: string;
  imagePublicId?: string;
  desktopImage?: string;
  mobileImage?: string;
  primaryBtnText?: string;
  primaryBtnUrl?: string;
  secondaryBtnText?: string;
  secondaryBtnUrl?: string;
  sortOrder?: number;
  displayOrder?: number;
  isActive?: boolean;
  active?: boolean;
}

export interface DestinationInputData {
  name: string;
  slug?: string;
  state: string;
  country?: string;
  shortDescription?: string;
  coverImage?: string;
  imageUrl?: string;
  imagePublicId?: string;
  featured?: boolean;
  active?: boolean;
  isActive?: boolean;
  displayOrder?: number;
}

export interface GalleryImageInputData {
  title?: string;
  caption?: string;
  url?: string;
  imageUrl?: string;
  imagePublicId?: string;
  altText?: string;
  category?: string;
  categoryId?: string;
  destinationId?: string;
  albumId?: string;
  featured?: boolean;
  published?: boolean;
  displayOrder?: number;
}

// Helper for unique slug generation
export async function checkPackageSlugExists(slug: string, currentPackageId?: string): Promise<boolean> {
  const normalized = slugify(slug);
  if (!normalized) return false;

  const where: any = { slug: normalized };
  if (currentPackageId) {
    where.id = { ne: currentPackageId };
  }
  const existing = await db.package.findFirst({ where });
  return Boolean(existing);
}

export async function generateUniquePackageSlug(baseTitleOrSlug: string, currentPackageId?: string): Promise<string> {
  const baseSlug = slugify(baseTitleOrSlug) || "tour-package";
  let candidate = baseSlug;
  let count = 2;

  while (await checkPackageSlugExists(candidate, currentPackageId)) {
    candidate = `${baseSlug}-${count}`;
    count++;
  }
  return candidate;
}

export async function checkSlugAvailability(slug: string, currentPackageId?: string) {
  const normalized = slugify(slug);
  if (!normalized) return { available: false, error: "Slug cannot be empty" };
  const inUse = await checkPackageSlugExists(normalized, currentPackageId);
  return { available: !inUse, slug: normalized };
}

// ================= PACKAGE ACTIONS =================
export async function createPackage(data: PackageInputData) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  try {
    const chart = validatePriceCards(data.priceCards === undefined ? [] : data.priceCards);
    if (chart.error !== undefined) return { error: chart.error };
    if (data.bookingAdvancePercentOverride != null) {
      const percent = Number(data.bookingAdvancePercentOverride);
      if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
        return { error: "Package booking advance must be between 0 and 100%." };
      }
    }
    if (data.cancellationChargesOverride?.trim()) {
      parseCancellationCharges(data.cancellationChargesOverride);
    }
    if ((data.cancellationNotesOverride?.length ?? 0) > 2000
      || (data.importantNoticeOverride?.length ?? 0) > 3000) {
      return { error: "Package cancellation notes or notice is too long." };
    }
    const rawTitle = data.title?.trim() || "";
    if (!rawTitle) {
      return { error: "Package title is required." };
    }

    const normalizedSlug = slugify(data.slug || rawTitle);
    if (!normalizedSlug) {
      return { error: "Package slug is required." };
    }

    const slugInUse = await checkPackageSlugExists(normalizedSlug);
    let packageSlug = normalizedSlug;
    if (slugInUse) {
      if (data.slug && data.slug.trim() !== "") {
        return { error: "This slug is already being used by another package." };
      } else {
        packageSlug = await generateUniquePackageSlug(normalizedSlug);
      }
    }

    const newPkg = await db.package.create({
      data: {
        title: data.title,
        slug: packageSlug,
        shortDescription: data.shortDescription,
        fullDescription: data.fullDescription,
        destinationId: data.destinationId,
        tripType: data.tripType || "Group Trip",
        coverImage: data.coverImage,
        duration: data.duration,
        price: Number(data.price),
        ...(data.priceCards !== undefined ? { priceCards: chart.cards } : {}),
        originalPrice: data.originalPrice ? Number(data.originalPrice) : null,
        expensePerPerson: Math.max(0, Number(data.expensePerPerson) || 0),
        departureLocation: data.departureLocation,
        arrivalLocation: data.arrivalLocation,
        accommodation: data.accommodation,
        transportation: data.transportation,
 guideInfo: data.guideInfo,
        meals: data.meals,
        featured: Boolean(data.featured),
        popular: Boolean(data.popular),
        status: data.status as PackageStatus,
        displayOrder: Number(data.displayOrder) || 0,
        seoTitle: data.seoTitle || data.title,
        seoDescription: data.seoDescription || data.shortDescription,
        bookingAdvancePercentOverride: data.bookingAdvancePercentOverride ?? null,
        cancellationChargesOverride: data.cancellationChargesOverride?.trim() || null,
        cancellationNotesOverride: data.cancellationNotesOverride?.trim() || null,
        importantNoticeOverride: data.importantNoticeOverride?.trim() || null,
        ...buildPackageEmbeddedRelations(data),
      },
    });

    if (!newPkg || !Array.isArray(newPkg.itineraries) || newPkg.itineraries.length !== (data.itineraries ?? []).length) {
      throw new Error("Itinerary persistence verification failed");
    }

    revalidatePath("/");
    revalidatePath("/packages");
    revalidatePath("/cancellation-policy");
    revalidatePath("/admin/packages");
    return { success: true, package: newPkg };
  } catch (error: any) {
    console.error("Create package error:", error);
    return { error: "Failed to create package." };
  }
}

export async function updatePackage(id: string, data: PackageInputData) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  try {
    const chart = validatePriceCards(data.priceCards === undefined ? [] : data.priceCards);
    if (chart.error !== undefined) return { error: chart.error };
    if (data.bookingAdvancePercentOverride != null) {
      const percent = Number(data.bookingAdvancePercentOverride);
      if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
        return { error: "Package booking advance must be between 0 and 100%." };
      }
    }
    if (data.cancellationChargesOverride?.trim()) {
      parseCancellationCharges(data.cancellationChargesOverride);
    }
    if ((data.cancellationNotesOverride?.length ?? 0) > 2000
      || (data.importantNoticeOverride?.length ?? 0) > 3000) {
      return { error: "Package cancellation notes or notice is too long." };
    }
    const existingPkg = await db.package.findUnique({ where: { id } });
    if (!existingPkg) return { error: "Package not found." };

    const rawTitle = data.title?.trim() || existingPkg.title;
    const normalizedSlug = slugify(data.slug || rawTitle);
    if (!normalizedSlug) {
      return { error: "Package slug is required." };
    }

    const slugInUse = await checkPackageSlugExists(normalizedSlug, id);
    if (slugInUse) {
      return { error: "This slug is already being used by another package." };
    }
    const packageSlug = normalizedSlug;

    const updatedPkg = await db.package.update({
      where: { id },
      data: {
        title: data.title,
        slug: packageSlug,
        shortDescription: data.shortDescription,
        fullDescription: data.fullDescription,
        destinationId: data.destinationId,
        tripType: data.tripType || "Group Trip",
        coverImage: data.coverImage,
        duration: data.duration,
        price: Number(data.price),
        ...(data.priceCards !== undefined ? { priceCards: chart.cards } : {}),
        originalPrice: data.originalPrice ? Number(data.originalPrice) : null,
        expensePerPerson: Math.max(0, Number(data.expensePerPerson) || 0),
        departureLocation: data.departureLocation,
        arrivalLocation: data.arrivalLocation,
        accommodation: data.accommodation,
        transportation: data.transportation,
        guideInfo: data.guideInfo,
        meals: data.meals,
        featured: Boolean(data.featured),
        popular: Boolean(data.popular),
        status: data.status as PackageStatus,
        displayOrder: Number(data.displayOrder) || 0,
        seoTitle: data.seoTitle || data.title,
        seoDescription: data.seoDescription || data.shortDescription,
        bookingAdvancePercentOverride: data.bookingAdvancePercentOverride ?? null,
        cancellationChargesOverride: data.cancellationChargesOverride?.trim() || null,
        cancellationNotesOverride: data.cancellationNotesOverride?.trim() || null,
        importantNoticeOverride: data.importantNoticeOverride?.trim() || null,
        ...buildPackageEmbeddedRelations(data),
      },
    });

    if (!updatedPkg || !Array.isArray(updatedPkg.itineraries) || updatedPkg.itineraries.length !== (data.itineraries ?? []).length) {
      throw new Error("Itinerary persistence verification failed");
    }

    revalidatePath("/");
    revalidatePath("/packages");
    revalidatePath("/cancellation-policy");
    revalidatePath(`/packages/${packageSlug}`);
    revalidatePath("/admin/packages");
    return { success: true, package: updatedPkg };
  } catch (error) {
    console.error("Update package error:", error);
    return { error: "Failed to update package." };
  }
}

export async function deletePackage(id: string) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  await db.package.delete({ where: { id } });
  revalidatePath("/");
  revalidatePath("/packages");
  revalidatePath("/admin/packages");
  return { success: true };
}

// ================= BATCH ACTIONS =================
export async function createTripBatch(data: TripBatchInputData) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  try {
    if (!data.packageId?.trim()) return { error: "Select a valid package." };
    const pkg = await db.package.findUnique({ where: { id: data.packageId } });
    if (!pkg) return { error: "Selected package was not found." };

    // Each call creates an independent TripBatch. Same dates and packages are allowed.
    const departure = normalizeDepartureInput({
      startDate: data.startDate,
      endDate: data.endDate,
      totalSeats: data.totalSeats ?? 30,
      priceOverride: data.priceOverride,
      status: data.status || "OPEN",
    }, Number(pkg.price || 0));

    const batch = await db.tripBatch.create({
      data: {
        packageId: data.packageId,
        batchName: data.batchName?.trim() || null,
        startDate: departure.startDate,
        endDate: departure.endDate,
        priceOverride: departure.priceOverride,
        totalSeats: departure.totalSeats,
        bookedSeats: 0,
        availableSeats: departure.availableSeats,
        status: departure.status as BatchStatus,
        boardingPoint: data.boardingPoint?.trim() || null,
        notes: data.notes?.trim() || null,
      },
    });

    revalidatePath("/upcoming-trips");
    revalidatePath("/admin/upcoming-trips");
    revalidatePath("/packages");
    revalidatePath(`/packages/${pkg.slug}`);
    return { success: true, batch };
  } catch (error: any) {
    console.error("Create departure failed:", error);
    return { error: error instanceof Error ? error.message : "Failed to create departure." };
  }
}

export async function deleteTripBatch(id: string) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  try {
    const existing = await db.tripBatch.findUnique({ where: { id } });
    if (!existing) return { error: "Departure not found." };
    const bookingCount = await db.booking.count({ where: { tripBatchId: id } });
    if (bookingCount > 0) return { error: "Cannot delete a departure with traveller bookings. Cancel or close it instead." };
    await db.tripBatch.delete({ where: { id } });
    revalidatePath("/upcoming-trips");
    revalidatePath("/admin/upcoming-trips");
    revalidatePath("/packages");
    return { success: true };
  } catch (error: any) {
    return { error: error?.message || "Could not delete departure." };
  }
}

export async function updateTripBatch(id: string, data: Partial<TripBatchInputData>) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  try {
    const existing = await db.tripBatch.findUnique({ where: { id }, include: { package: true } });
    if (!existing) return { error: "Departure not found." };

    const allBookings = await db.booking.findMany({ where: { tripBatchId: id } });
    const bookedSeats = allBookings
      .filter((b: any) => String(b.bookingStatus || b.status || "").toUpperCase() !== "CANCELLED")
      .reduce((sum: number, b: any) => sum + activeTravellerCount(b), 0);

    const packageId = data.packageId || existing.packageId;
    if (packageId !== existing.packageId && allBookings.length > 0) {
      return { error: "Cannot move a departure with existing bookings to another package." };
    }
    const pkg = await db.package.findUnique({ where: { id: packageId } });
    if (!pkg) return { error: "Selected package was not found." };

    const departure = normalizeDepartureInput({
      startDate: data.startDate ?? existing.startDate,
      endDate: data.endDate ?? existing.endDate,
      totalSeats: data.totalSeats ?? existing.totalSeats,
      priceOverride: data.priceOverride === undefined ? existing.priceOverride : data.priceOverride,
      status: data.status ?? existing.status ?? "OPEN",
    }, Number(pkg.price || 0), bookedSeats);

    // Guard against a concurrent reservation or edit replacing the seat counters.
    if (Number(existing.bookedSeats) !== bookedSeats) {
      return { error: "Seat totals are being reconciled or a booking is in progress. Refresh before changing capacity." };
    }
    const updated = await getDb().collection("TripBatch").findOneAndUpdate({
      _id: new ObjectId(id),
      bookedSeats: existing.bookedSeats,
      availableSeats: existing.availableSeats,
      totalSeats: existing.totalSeats,
      updatedAt: existing.updatedAt === undefined ? { $exists: false } : existing.updatedAt,
    }, {
      $set: {
        packageId,
        ...(data.batchName !== undefined ? { batchName: data.batchName?.trim() || null } : {}),
        startDate: departure.startDate,
        endDate: departure.endDate,
        priceOverride: departure.priceOverride,
        totalSeats: departure.totalSeats,
        bookedSeats: departure.bookedSeats,
        availableSeats: departure.availableSeats,
        status: departure.status as BatchStatus,
        ...(data.boardingPoint !== undefined ? { boardingPoint: data.boardingPoint?.trim() || null } : {}),
        ...(data.notes !== undefined ? { notes: data.notes?.trim() || null } : {}),
        updatedAt: new Date(),
      },
    }, { returnDocument: "after" });
    if (!updated) return { error: "Event changed while saving. Refresh and try again." };

    revalidatePath("/");
    revalidatePath("/upcoming-trips");
    revalidatePath("/admin/upcoming-trips");
    revalidatePath(`/admin/upcoming-trips/${id}`);
    revalidatePath("/packages");
    revalidatePath(`/packages/${pkg.slug}`);
    if (packageId !== existing.packageId && existing.package?.slug) revalidatePath(`/packages/${existing.package.slug}`);
    return { success: true, batch: { ...updated, id: String(updated._id), _id: undefined } };
  } catch (error: any) {
    console.error("Update departure failed:", error);
    return { error: error instanceof Error ? error.message : "Failed to update departure." };
  }
}

export interface BookingInputData {
  initialTravellerPrices?: InitialTravellerPrice[];
  initialBenefit?: TravellerBenefit;
  initialTicketWaiver?: number;
  initialCustomPackageAmount?: number | null;
  initialExtraCharges?: TravellerExtraCharge[];
  initialBillingReason?: string;
  tripBatchId: string;
  packageId?: string;
  customerName: string;
  phone: string;
  whatsappNumber?: string;
  email?: string;
  gender?: string;
  age?: number;
  address?: string;
  city?: string;
  state?: string;
  pincode?: string;
  emergencyName?: string;
  emergencyPhone?: string;
  travellerCount?: number;
  totalAmount: number;
  paidAmount?: number;
  paymentMethod?: string;
  paymentReceiver?: "Rishal" | "Nihas" | string;
  transactionId?: string;
  paymentStatus?: string;
  bookingStatus?: string;
  boardingPoint?: string;
  pickupLocation?: string;
  transportType?: string;
  trainName?: string;
  trainNumber?: string;
  coach?: string;
  seatNumber?: string;
  boardingTime?: string;
  airportName?: string;
  flightNumber?: string;
  busOperator?: string;
  checkInStatus?: string;
  notes?: string;
}

export async function createBatchBooking(data: BookingInputData) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };
  if (
    session.role === "EDITOR" &&
    ((data.initialBenefit && data.initialBenefit !== "STANDARD") ||
      (data.initialExtraCharges || []).some((extra) => extra.complimentary) ||
      (data.initialTravellerPrices || []).some(row => (row.benefit && row.benefit !== "STANDARD") || (row.extras || []).length > 0))
  ) {
    return { error: "Only an Admin may grant complimentary packages, tickets or discounts." };
  }

  try {
    if (!data.tripBatchId) return { error: "Trip batch is required." };
    if (!data.customerName || !data.customerName.trim()) return { error: "Full Name is required." };
    if (!data.phone || !data.phone.trim()) return { error: "Phone Number is required." };

    const batch = await db.tripBatch.findUnique({
      where: { id: data.tripBatchId },
      include: { package: true },
    });
    if (!batch) return { error: "Associated trip batch not found." };

    const pkg = batch.package || (batch.packageId ? await db.package.findUnique({ where: { id: batch.packageId } }) : null);
    const unitPrice = batch.priceOverride != null ? Number(batch.priceOverride) : Number(pkg?.price || 0);
    const travellerCount = Number(data.travellerCount ?? 1);
    if (!Number.isSafeInteger(travellerCount) || travellerCount < 1) {
      return { error: "Traveller count must be a positive whole number." };
    }
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
      return { error: "This departure has no valid rate per person." };
    }
    const billingRows = data.initialTravellerPrices !== undefined ? createIndividualBookingRows(travellerCount,unitPrice,data.customerName,data.initialTravellerPrices) : createInitialBillingRows(
      travellerCount, unitPrice,
      [data.customerName.trim()],
      {
        benefit: data.initialBenefit ?? "STANDARD",
        includedTicketValue: Number(data.initialTicketWaiver || 0),
        customPackageAmount: data.initialCustomPackageAmount ?? null,
        extras: data.initialExtraCharges || [],
        reason: data.initialBillingReason || "",
      }
    );
    const bill = calculateBookingBilling({
      rows: billingRows, travellerCount, paidAmount: Number(data.paidAmount || 0),
    });
    if (bill.creditAmount > 0) {
      return { error: "Initial payment exceeds the traveller bill. Enter the exact advance or adjust the free services." };
    }
    const { totalAmount, paidAmount, balanceAmount, paymentStatus } = bill;

    const activeBooking = String(data.bookingStatus || "Confirmed").toUpperCase() !== "CANCELLED";
    let reserved: any = null;
    const batchObjectId = ObjectId.isValid(data.tripBatchId) ? new ObjectId(data.tripBatchId) : null;
    if (!batchObjectId) return { error: "Invalid departure ID." };
    if (activeBooking) {
      // Atomic seat reservation prevents two concurrent bookings from consuming the same seat.
      reserved = await getDb().collection("TripBatch").findOneAndUpdate(
        {
          _id: batchObjectId,
          status: { $nin: ["CANCELLED", "COMPLETED", "SOLD_OUT"] },
          availableSeats: { $gte: travellerCount },
        },
        {
          $inc: { bookedSeats: travellerCount, availableSeats: -travellerCount },
          $set: { updatedAt: new Date() },
        },
        { returnDocument: "after" }
      );
      if (!reserved) {
        return { error: "This departure is full, closed, or has fewer available seats than requested. Select another departure." };
      }
    }

    const bookingRef = generateBookingRef();
    const payments = paidAmount > 0 ? [{
      amount: paidAmount,
      method: data.paymentMethod || "Cash",
      receivedBy: data.paymentReceiver || null,
      transactionId: data.transactionId || null,
      paidAt: new Date(),
      notes: "Initial payment during booking creation",
    }] : [];

    let booking: any;
    try {
    booking = await db.booking.create({
      data: {
        bookingRef,
        tripBatchId: data.tripBatchId,
        packageId: data.packageId || batch.packageId || null,
        customerName: data.customerName.trim(),
        name: data.customerName.trim(),
        phone: data.phone.trim(),
        whatsappNumber: data.whatsappNumber || data.phone.trim(),
        email: data.email || null,
        gender: data.gender || null,
        age: data.age ? Number(data.age) : null,
        address: data.address || null,
        city: data.city || null,
        state: data.state || null,
        pincode: data.pincode || null,
        emergencyName: data.emergencyName || null,
        emergencyPhone: data.emergencyPhone || null,
        travellerCount,
        totalAmount,
        unitPrice,
        billingRows: bill.rows,
        billingVersion: 1,
        creditAmount: 0,
        paidAmount,
        balanceAmount,
        paymentStatus,
        bookingStatus: data.bookingStatus || "Confirmed",
        status: data.bookingStatus || "Confirmed",
        boardingPoint: data.boardingPoint || batch.boardingPoint || null,
        pickupLocation: data.pickupLocation || null,
        transportType: data.transportType || "Train",
        trainName: data.trainName || null,
        trainNumber: data.trainNumber || null,
        coach: data.coach || null,
        seatNumber: data.seatNumber || null,
        boardingTime: data.boardingTime || null,
        airportName: data.airportName || null,
        flightNumber: data.flightNumber || null,
        busOperator: data.busOperator || null,
        checkInStatus: data.checkInStatus || "Not Checked In",
        notes: data.notes || null,
        payments,
      },
    });
    } catch (bookingError) {
      if (activeBooking && reserved) {
        await getDb().collection("TripBatch").updateOne(
          { _id: batchObjectId },
          { $inc: { bookedSeats: -travellerCount, availableSeats: travellerCount } }
        ).catch((rollbackError) => console.error("Seat reservation rollback failed:", rollbackError));
      }
      throw bookingError;
    }

    if (activeBooking && reserved.availableSeats <= 0) {
      await getDb().collection("TripBatch").updateOne(
        { _id: batchObjectId, availableSeats: { $lte: 0 }, status: { $nin: ["CANCELLED", "COMPLETED"] } },
        { $set: { status: "SOLD_OUT", updatedAt: new Date() } }
      ).catch((statusError) => console.error("Departure status update failed:", statusError));
    }

    await notifyBookingEvent("BOOKING_CONFIRMATION", booking, batch, "created");

    revalidatePath("/admin/upcoming-trips");
    revalidatePath(`/admin/upcoming-trips/${data.tripBatchId}`);
    return { success: true, booking };
  } catch (error: any) {
    console.error("Error creating batch booking:", error);
    return { error: error?.message || "Failed to create traveller booking." };
  }
}

export async function updateBatchBooking(id: string, data: Partial<BookingInputData>) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  try {
    const existing = await db.booking.findUnique({ where: { id } });
    if (!existing) return { error: "Booking not found" };

    const tripBatchId = data.tripBatchId || existing.tripBatchId;
    const batch = tripBatchId
      ? await db.tripBatch.findUnique({ where: { id: tripBatchId }, include: { package: true } })
      : null;
    const pkg = batch?.package || (batch?.packageId ? await db.package.findUnique({ where: { id: batch.packageId } }) : null);

    if (data.tripBatchId && data.tripBatchId !== existing.tripBatchId) {
      return { error: "Moving a booking to another departure is not supported. Cancel and create a new booking in the correct departure." };
    }
    // Preserve each booking's original rate when an administrator changes the departure rate.
    const unitPrice = Number(existing.unitPrice) || (Number(existing.totalAmount || 0) / Math.max(1, Number(existing.travellerCount) || 1)) || Number(batch?.priceOverride ?? pkg?.price ?? 0);
    const travellerCount = data.travellerCount !== undefined ? Number(data.travellerCount) : Number(existing.travellerCount || 1);
    if (!Number.isSafeInteger(travellerCount) || travellerCount < 1) return { error: "Traveller count must be a positive whole number." };
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) return { error: "Booking unit price is invalid." };

    if (!batch) return { error: "Associated departure not found." };
    const otherBookings = await db.booking.findMany({ where: { tripBatchId: existing.tripBatchId } });
    const otherBookedSeats = otherBookings
      .filter((bk: any) => bk.id !== id && String(bk.bookingStatus || bk.status || "").toUpperCase() !== "CANCELLED")
      .reduce((sum: number, bk: any) => sum + activeTravellerCount(bk), 0);
    const nextBookingStatus = String(data.bookingStatus || existing.bookingStatus || existing.status || "Confirmed").toUpperCase();
    const cancelledSlots = Array.isArray(existing.billingRows) ? existing.billingRows.filter((row: any) => row.cancellation).length : 0;
    if (cancelledSlots && (travellerCount !== Number(existing.travellerCount) || nextBookingStatus !== String(existing.bookingStatus || existing.status || "").toUpperCase()))
      return { error: "This booking has individual cancellations. Do not change its group size or status." };
    const requiredSeats = nextBookingStatus === "CANCELLED" ? 0 : travellerCount - cancelledSlots;
    if (otherBookedSeats + requiredSeats > Number(batch.totalSeats)) {
      return { error: "This departure does not have enough free seats for the requested traveller count." };
    }
    if (nextBookingStatus !== "CANCELLED" && String(batch.status || "").toUpperCase() === "CANCELLED") {
      return { error: "Cannot confirm a booking in a cancelled departure." };
    }

    const payments = Array.isArray(existing.payments) ? existing.payments : [];
    const paymentSum = payments.reduce((sum: number, p: any) => sum + (Number(p.amount) || 0), 0);
    const previouslyPaid = Math.max(paymentSum, Number(existing.paidAmount) || 0);
    if (data.paidAmount !== undefined && Math.abs(Number(data.paidAmount) - previouslyPaid) > 0.009) {
      return { error: "Use Add Payment to record payments. Editing a profile cannot change payment records." };
    }
    const rows = getBookingBillingRows(existing, unitPrice).slice(0, travellerCount);
    while (rows.length < travellerCount) {
      rows.push({ ...createInitialBillingRows(1, unitPrice)[0], slot: rows.length + 1 });
    }
    const bill = calculateBookingBilling({ rows, travellerCount, paidAmount: previouslyPaid });
    const { totalAmount, paidAmount, balanceAmount, paymentStatus, creditAmount } = bill;

    const updated = await db.booking.update({
      where: { id },
      data: {
        ...(data.customerName && { customerName: data.customerName, name: data.customerName }),
        ...(data.phone && { phone: data.phone }),
        ...(data.whatsappNumber !== undefined && { whatsappNumber: data.whatsappNumber }),
        ...(data.email !== undefined && { email: data.email }),
        ...(data.gender !== undefined && { gender: data.gender }),
        ...(data.age !== undefined && { age: data.age ? Number(data.age) : null }),
        ...(data.address !== undefined && { address: data.address }),
        ...(data.city !== undefined && { city: data.city }),
        ...(data.state !== undefined && { state: data.state }),
        ...(data.pincode !== undefined && { pincode: data.pincode }),
        ...(data.emergencyName !== undefined && { emergencyName: data.emergencyName }),
        ...(data.emergencyPhone !== undefined && { emergencyPhone: data.emergencyPhone }),
        ...(data.travellerCount !== undefined && { travellerCount: Number(data.travellerCount) }),
        totalAmount,
        unitPrice,
        billingRows: bill.rows,
        billingVersion: 1,
        creditAmount,
        paidAmount,
        balanceAmount,
        paymentStatus,
        ...(data.bookingStatus && { bookingStatus: data.bookingStatus, status: data.bookingStatus }),
        ...(data.boardingPoint !== undefined && { boardingPoint: data.boardingPoint }),
        ...(data.pickupLocation !== undefined && { pickupLocation: data.pickupLocation }),
        ...(data.transportType !== undefined && { transportType: data.transportType }),
        ...(data.trainName !== undefined && { trainName: data.trainName }),
        ...(data.trainNumber !== undefined && { trainNumber: data.trainNumber }),
        ...(data.coach !== undefined && { coach: data.coach }),
        ...(data.seatNumber !== undefined && { seatNumber: data.seatNumber }),
        ...(data.boardingTime !== undefined && { boardingTime: data.boardingTime }),
        ...(data.airportName !== undefined && { airportName: data.airportName }),
        ...(data.flightNumber !== undefined && { flightNumber: data.flightNumber }),
        ...(data.busOperator !== undefined && { busOperator: data.busOperator }),
        ...(data.checkInStatus !== undefined && { checkInStatus: data.checkInStatus }),
        ...(data.notes !== undefined && { notes: data.notes }),
      },
    });

    if (existing.tripBatchId) {
      const batch = await db.tripBatch.findUnique({ where: { id: existing.tripBatchId } });
      if (batch) {
        const allBookings = await db.booking.findMany({ where: { tripBatchId: existing.tripBatchId } });
        const totalBookedSeats = allBookings
          .filter((b: any) => b.bookingStatus !== "Cancelled" && b.status !== "CANCELLED")
          .reduce((sum: number, b: any) => sum + activeTravellerCount(b), 0);

        const availableSeats = Math.max(0, batch.totalSeats - totalBookedSeats);
        const newBatchStatus = ["CANCELLED", "COMPLETED"].includes(String(batch.status))
          ? batch.status : (availableSeats === 0 ? "SOLD_OUT" : (availableSeats <= 5 ? "FILLING_FAST" : "OPEN"));

        await db.tripBatch.update({
          where: { id: existing.tripBatchId },
          data: {
            bookedSeats: totalBookedSeats,
            availableSeats,
            status: newBatchStatus,
          },
        });
      }
    }

    revalidatePath("/admin/upcoming-trips");
    if (existing.tripBatchId) {
      revalidatePath(`/admin/upcoming-trips/${existing.tripBatchId}`);
    }
    return { success: true, booking: updated };
  } catch (error: any) {
    console.error("Error updating batch booking:", error);
    return { error: error?.message || "Failed to update traveller booking." };
  }
}

export async function addPaymentToBooking(
  bookingId: string,
  paymentData: { amount: number; method: string; receivedBy?: "Rishal" | "Nihas" | string; transactionId?: string; notes?: string }
) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  try {
    const booking = await db.booking.findUnique({ where: { id: bookingId } });
    if (!booking) return { error: "Booking not found" };

    const newPayment = {
      amount: Number(paymentData.amount) || 0,
      method: paymentData.method || "Cash",
      receivedBy: paymentData.receivedBy || null,
      transactionId: paymentData.transactionId || null,
      paidAt: new Date(),
      notes: paymentData.notes || null,
    };

    if (!Number.isFinite(Number(paymentData.amount)) || Number(paymentData.amount) <= 0) {
      return { error: "Payment must be greater than zero." };
    }
    const existingPayments = Array.isArray(booking.payments) ? booking.payments : [];
    const previouslyPaid = Math.max(
      Number(booking.paidAmount) || 0,
      existingPayments.reduce((sum: number, p: any) => sum + (Number(p.amount) || 0), 0)
    );
    const totalAmount = Number(booking.totalAmount) || 0;
    if (previouslyPaid >= totalAmount) {
      return { error: "This booking has no outstanding balance. Use refund/credit reconciliation for overpayments." };
    }
    if (Number(paymentData.amount) > totalAmount - previouslyPaid + 0.009) {
      return { error: "Payment is greater than the outstanding balance." };
    }
    const updatedPayments = [...existingPayments, newPayment];
    const totalPaid = Math.round((previouslyPaid + Number(newPayment.amount)) * 100) / 100;
    const balanceAmount = Math.max(0, Math.round((totalAmount - totalPaid) * 100) / 100);
    const paymentStatus = totalPaid >= totalAmount ? "Paid" : "Partially Paid";

    const paymentUpdate = await getDb().collection("Booking").updateOne({
      _id: new ObjectId(bookingId),
      updatedAt: booking.updatedAt === undefined ? { $exists: false } : booking.updatedAt,
      billingRevision: booking.billingRevision === undefined ? { $exists: false } : booking.billingRevision,
      paidAmount: booking.paidAmount === undefined ? { $exists: false } : booking.paidAmount,
    }, { $set: {
      payments: updatedPayments, paidAmount: totalPaid, balanceAmount,
      creditAmount: Math.max(0, totalPaid - totalAmount), paymentStatus, updatedAt: new Date(),
    } });
    if (!paymentUpdate.matchedCount) return { error: "Booking changed. Reload before recording payment." };
    const updated = await db.booking.findUnique({ where: { id: bookingId } });

    if (Number(newPayment.amount) > 0 && booking.tripBatchId) {
      const trip = await db.tripBatch.findUnique({
        where: { id: booking.tripBatchId },
        include: { package: true },
      });
      if (trip) await notifyBookingEvent(
        "PAYMENT_RECEIPT", updated, trip, "payment-" + String(newPayment.paidAt.getTime())
      );
    }

    revalidatePath("/admin/upcoming-trips");
    if (booking.tripBatchId) {
      revalidatePath(`/admin/upcoming-trips/${booking.tripBatchId}`);
    }
    return { success: true, booking: updated };
  } catch (error: any) {
    console.error("Error adding payment:", error);
    return { error: error?.message || "Failed to record payment." };
  }
}

export async function deleteBatchBooking(id: string) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  try {
    const booking = await db.booking.findUnique({ where: { id } });
    if (Array.isArray(booking?.billingRows) && booking.billingRows.some((row: any) => row.cancellation)) return { error: "Keep bookings with cancellation records for financial reconciliation." };
    await db.booking.delete({ where: { id } });

    if (booking?.tripBatchId) {
      const batch = await db.tripBatch.findUnique({ where: { id: booking.tripBatchId } });
      if (batch) {
        const allBookings = await db.booking.findMany({ where: { tripBatchId: booking.tripBatchId } });
        const totalBookedSeats = allBookings
          .filter((b: any) => b.bookingStatus !== "Cancelled" && b.status !== "CANCELLED")
          .reduce((sum: number, b: any) => sum + activeTravellerCount(b), 0);

        const availableSeats = Math.max(0, batch.totalSeats - totalBookedSeats);
        const newBatchStatus = availableSeats === 0 ? "SOLD_OUT" : (availableSeats <= 5 ? "FILLING_FAST" : "OPEN");

        await db.tripBatch.update({
          where: { id: booking.tripBatchId },
          data: {
            bookedSeats: totalBookedSeats,
            availableSeats,
            status: newBatchStatus,
          },
        });
      }
      revalidatePath(`/admin/upcoming-trips/${booking.tripBatchId}`);
    }

    revalidatePath("/admin/upcoming-trips");
    return { success: true };
  } catch (error: any) {
    console.error("Error deleting booking:", error);
    return { error: error?.message || "Failed to delete booking." };
  }
}

export async function addTravellerToBookingList(
  bookingId: string,
  travellerData: { name: string; age?: number; gender?: string; phone?: string; boardingPoint?: string; transportType?: string; seatNumber?: string }
) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  try {
    const booking = await db.booking.findUnique({ where: { id: bookingId } });
    if (!booking) return { error: "Booking not found" };

    const newTraveller = {
      id: `TRV-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      name: travellerData.name.trim(),
      age: travellerData.age ? Number(travellerData.age) : null,
      gender: travellerData.gender || "Male",
      phone: travellerData.phone ? travellerData.phone.trim() : null,
      boardingPoint: travellerData.boardingPoint || booking.boardingPoint || null,
      transportType: travellerData.transportType || booking.transportType || "Train",
      seatNumber: travellerData.seatNumber || null,
      checkInStatus: "Not Checked In",
    };

    const existingTravellers = Array.isArray(booking.travellers) ? booking.travellers : [];
    const updatedTravellers = [...existingTravellers, newTraveller];
    // Existing bookings may have reserved multiple seats before traveller names were entered.
    const newTravellerCount = Math.max(Number(booking.travellerCount) || 1, updatedTravellers.length);
    const batch = booking.tripBatchId
      ? await db.tripBatch.findUnique({ where: { id: booking.tripBatchId }, include: { package: true } })
      : null;
    if (!batch) return { error: "Departure not found." };
    const previousBookings = await db.booking.findMany({ where: { tripBatchId: booking.tripBatchId } });
    const others = previousBookings
      .filter((other: any) => other.id !== bookingId && String(other.bookingStatus || other.status || "").toUpperCase() !== "CANCELLED")
      .reduce((sum: number, other: any) => sum + activeTravellerCount(other), 0);
    if (String(booking.bookingStatus || booking.status).toUpperCase() !== "CANCELLED" &&
        others + newTravellerCount - (Array.isArray(booking.billingRows) ? booking.billingRows.filter((row: any) => row.cancellation).length : 0) > Number(batch.totalSeats || 0)) {
      return { error: "This departure does not have enough seats for another traveller." };
    }
    const base = Number(booking.unitPrice) || Number(batch.priceOverride ?? batch.package?.price ?? 0);
    const rows = getBookingBillingRows(booking, base).slice(0, newTravellerCount);
    while (rows.length < newTravellerCount) {
      rows.push({ ...createInitialBillingRows(1, base, [newTraveller.name])[0], slot: rows.length + 1 });
    }
    const history = Array.isArray(booking.payments) ? booking.payments : [];
    const paid = Math.max(Number(booking.paidAmount) || 0,
      history.reduce((sum: number, p: any) => sum + (Number(p.amount) || 0), 0));
    const bill = calculateBookingBilling({ rows, travellerCount: newTravellerCount, paidAmount: paid });

    const updated = await db.booking.update({
      where: { id: bookingId },
      data: {
        travellers: updatedTravellers,
        travellerCount: newTravellerCount,
        billingRows: bill.rows,
        billingVersion: 1,
        totalAmount: bill.totalAmount,
        paidAmount: bill.paidAmount,
        balanceAmount: bill.balanceAmount,
        creditAmount: bill.creditAmount,
        paymentStatus: bill.paymentStatus,
      },
    });

    if (booking.tripBatchId) {
      const batch = await db.tripBatch.findUnique({ where: { id: booking.tripBatchId } });
      if (batch) {
        const allBookings = await db.booking.findMany({ where: { tripBatchId: booking.tripBatchId } });
        const totalBookedSeats = allBookings
          .filter((b: any) => String(b.bookingStatus || b.status || "").toUpperCase() !== "CANCELLED")
          .reduce((sum: number, b: any) => sum + activeTravellerCount(b), 0);

        const availableSeats = Math.max(0, batch.totalSeats - totalBookedSeats);
        const newBatchStatus = availableSeats === 0 ? "SOLD_OUT" : (availableSeats <= 5 ? "FILLING_FAST" : "OPEN");

        await db.tripBatch.update({
          where: { id: booking.tripBatchId },
          data: {
            bookedSeats: totalBookedSeats,
            availableSeats,
            status: newBatchStatus,
          },
        });
      }
      revalidatePath(`/admin/upcoming-trips/${booking.tripBatchId}`);
      revalidatePath(`/admin/upcoming-trips/${booking.tripBatchId}/customers/${bookingId}`);
    }

    return { success: true, booking: updated };
  } catch (error: any) {
    console.error("Error adding traveller to booking:", error);
    return { error: error?.message || "Failed to add traveller." };
  }
}

export async function toggleCheckInStatus(bookingId: string, checkInStatus: string, travellerId?: string) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  try {
    const booking = await db.booking.findUnique({ where: { id: bookingId } });
    if (!booking) return { error: "Booking not found" };

    let updatedTravellers = Array.isArray(booking.travellers) ? [...booking.travellers] : [];

    if (travellerId && updatedTravellers.length > 0) {
      updatedTravellers = updatedTravellers.map((t: any) =>
        t.id === travellerId ? { ...t, checkInStatus } : t
      );
    }

    const updated = await db.booking.update({
      where: { id: bookingId },
      data: {
        checkInStatus,
        ...(updatedTravellers.length > 0 && { travellers: updatedTravellers }),
      },
    });

    if (booking.tripBatchId) {
      revalidatePath(`/admin/upcoming-trips/${booking.tripBatchId}`);
      revalidatePath(`/admin/upcoming-trips/${booking.tripBatchId}/customers/${bookingId}`);
    }
    return { success: true, booking: updated };
  } catch (error: any) {
    console.error("Error updating check-in status:", error);
    return { error: error?.message || "Failed to update check-in status." };
  }
}

// ================= HERO SLIDE ACTIONS =================
export async function createHeroSlide(data: HeroSlideInputData) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  const image = data.imageUrl || data.desktopImage || "";
  const bTag = data.badgeTag || data.badge || null;
  const order = data.sortOrder !== undefined ? data.sortOrder : (data.displayOrder || 0);
  const isAct = data.isActive !== undefined ? data.isActive : (data.active !== undefined ? data.active : true);

  const slide = await db.heroSlide.create({
    data: {
      title: data.title,
      badgeTag: bTag,
      badge: bTag,
      subtitle: data.subtitle || null,
      destination: data.destination || null,
      startingPrice: data.startingPrice !== undefined && data.startingPrice !== null ? Number(data.startingPrice) : null,
      realPrice: data.realPrice !== undefined && data.realPrice !== null ? Number(data.realPrice) : null,
      imageUrl: image,
      imagePublicId: data.imagePublicId || null,
      desktopImage: image,
      mobileImage: data.mobileImage || null,
      primaryBtnText: data.primaryBtnText || "Explore Package",
      primaryBtnUrl: data.primaryBtnUrl || "/packages",
      secondaryBtnText: data.secondaryBtnText || null,
      secondaryBtnUrl: data.secondaryBtnUrl || null,
      sortOrder: Number(order) || 0,
      displayOrder: Number(order) || 0,
      isActive: Boolean(isAct),
      active: Boolean(isAct),
    },
  });

  revalidatePath("/");
  revalidatePath("/admin/hero-slides");
  return { success: true, slide };
}

export async function deleteHeroSlide(id: string) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  await db.heroSlide.delete({ where: { id } });
  revalidatePath("/");
  revalidatePath("/admin/hero-slides");
  return { success: true };
}

// (Destination Actions defined below)

// ================= SITE SETTINGS ACTIONS =================
export async function updateSiteSettings(settings: Record<string, string>) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };
  if (!["ADMIN", "SUPER_ADMIN"].includes(session.role)) return { error: "Admin access required." };

  try {
    validateCancellationSettings(settings);
    for (const [key, value] of Object.entries(settings)) {
      if (typeof value !== "string") return { error: "Invalid settings value." };
      const normalizedValue = key === "address" ? normalizeOfficeAddress(value) : value;
      await db.siteSetting.upsert({
        where: { key },
        update: { value: normalizedValue },
        create: { key, value: normalizedValue, group: "general" },
      });
    }
    revalidatePath("/", "layout");
    revalidatePath("/admin/settings");
    revalidatePath("/cancellation-policy");
    revalidatePath("/packages");
    return { success: true };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Unable to save site settings." };
  }
}

// ================= GALLERY ACTIONS =================
export async function quickCreateGalleryCategory(rawName: string) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized access" };

  const name = rawName.trim();
  if (!name) return { error: "Category name is required." };

  const slug = slugify(name);

  try {
    const allCategories = await db.galleryCategory.findMany();
    const existing = allCategories.find(
      (c: any) =>
        c.name?.trim().toLowerCase() === name.toLowerCase() ||
        c.slug?.trim().toLowerCase() === slug.toLowerCase()
    );

    if (existing) {
      return { category: existing };
    }

    const newCat = await db.galleryCategory.create({
      data: {
        name,
        slug,
      },
    });

    revalidatePath("/gallery");
    revalidatePath("/admin/gallery");
    return { category: newCat };
  } catch (err: any) {
    console.error("Error quick-creating category:", err);
    return { error: err?.message || "Failed to create category." };
  }
}

export async function createGalleryImage(data: GalleryImageInputData) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  const imgUrl = data.imageUrl || data.url;
  if (!imgUrl || !imgUrl.trim()) {
    return { error: "Gallery image is required." };
  }

  const categoryName = data.category ? data.category.trim() : "General";

  try {
    const altText = data.altText?.trim() || data.title?.trim() || data.caption?.trim() || "Gallery Photo";

    const img = await db.galleryImage.create({
      data: {
        title: data.title?.trim() || null,
        caption: data.caption?.trim() || null,
        url: imgUrl.trim(),
        imageUrl: imgUrl.trim(),
        imagePublicId: data.imagePublicId ? data.imagePublicId.trim() : null,
        altText,
        category: categoryName,
        categoryId: data.categoryId || null,
        destinationId: data.destinationId || null,
        albumId: data.albumId || null,
        featured: Boolean(data.featured),
        published: Boolean(data.published ?? true),
        displayOrder: Number(data.displayOrder) || 0,
      },
    });

    revalidatePath("/");
    revalidatePath("/gallery");
    revalidatePath("/admin/gallery");
    return { success: true, image: img };
  } catch (error: any) {
    console.error("Create gallery image error:", error);
    return { error: error?.message || "Failed to create gallery photo." };
  }
}

export async function updateGalleryImage(id: string, data: Partial<GalleryImageInputData>) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  try {
    const existing = await db.galleryImage.findUnique({ where: { id } });
    if (!existing) return { error: "Gallery image not found" };

    const imgUrl = data.imageUrl || data.url || existing.imageUrl || existing.url;
    if (!imgUrl) return { error: "Gallery image is required." };

    const categoryName = data.category !== undefined ? data.category.trim() : existing.category;

    const updated = await db.galleryImage.update({
      where: { id },
      data: {
        ...(data.title !== undefined && { title: data.title.trim() || null }),
        ...(data.caption !== undefined && { caption: data.caption.trim() || null }),
        url: imgUrl,
        imageUrl: imgUrl,
        ...(data.imagePublicId !== undefined && { imagePublicId: data.imagePublicId || null }),
        ...(data.altText !== undefined && { altText: data.altText.trim() || null }),
        category: categoryName,
        ...(data.categoryId !== undefined && { categoryId: data.categoryId || null }),
        ...(data.destinationId !== undefined && { destinationId: data.destinationId || null }),
        ...(data.featured !== undefined && { featured: Boolean(data.featured) }),
        ...(data.published !== undefined && { published: Boolean(data.published) }),
      },
    });

    revalidatePath("/");
    revalidatePath("/gallery");
    revalidatePath("/admin/gallery");
    return { success: true, image: updated };
  } catch (error: any) {
    console.error("Update gallery image error:", error);
    return { error: error?.message || "Failed to update gallery photo." };
  }
}

export async function deleteGalleryImage(id: string) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  try {
    const existing = await db.galleryImage.findUnique({ where: { id } });
    if (!existing) return { error: "Gallery image not found" };

    await db.galleryImage.delete({ where: { id } });

    // Clean up Cloudinary asset if publicId is present
    if (existing.imagePublicId) {
      try {
        const { cloudinary } = await import("@/lib/cloudinary");
        await cloudinary.uploader.destroy(existing.imagePublicId);
      } catch (cloudErr) {
        console.error("Failed to delete Cloudinary gallery image:", cloudErr);
      }
    }

    revalidatePath("/gallery");
    revalidatePath("/admin/gallery");
    return { success: true };
  } catch (error: any) {
    console.error("Delete gallery image error:", error);
    return { error: error?.message || "Failed to delete gallery photo." };
  }
}

export async function createDestination(data: DestinationInputData) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  const name = (data.name || "").trim();
  if (!name) return { error: "Destination name is required." };

  const slug = data.slug ? slugify(data.slug) : slugify(name);

  try {
    const allDestinations = await db.destination.findMany();
    const existing = allDestinations.find(
      (d: any) =>
        d.name?.trim().toLowerCase() === name.toLowerCase() ||
        d.slug?.trim().toLowerCase() === slug.toLowerCase()
    );

    if (existing) {
      return { error: "Destination already exists." };
    }

    const image = data.imageUrl || data.coverImage || null;
    const isAct = data.active !== undefined ? data.active : (data.isActive !== undefined ? data.isActive : true);

    const newDest = await db.destination.create({
      data: {
        name,
        slug,
        state: (data.state || "").trim(),
        country: (data.country || "India").trim(),
        shortDescription: data.shortDescription || null,
        coverImage: image,
        imageUrl: image,
        imagePublicId: data.imagePublicId || null,
        featured: Boolean(data.featured),
        active: isAct,
        isActive: isAct,
        displayOrder: Number(data.displayOrder) || 0,
      },
    });

    revalidatePath("/admin/destinations");
    revalidatePath("/admin/packages");
    revalidatePath("/destinations");
    return { success: true, destination: newDest };
  } catch (error: any) {
    console.error("Create destination error:", error);
    return { error: error?.message || "Failed to create destination." };
  }
}

export async function updateDestination(id: string, data: Partial<DestinationInputData>) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  try {
    const existingDest = await db.destination.findUnique({ where: { id } });
    if (!existingDest) return { error: "Destination not found" };

    const name = data.name !== undefined ? data.name.trim() : existingDest.name;
    if (!name) return { error: "Destination name is required." };

    const slug = data.slug ? slugify(data.slug) : slugify(name);

    const allDestinations = await db.destination.findMany();
    const duplicate = allDestinations.find(
      (d: any) =>
        d.id !== id &&
        (d.name?.trim().toLowerCase() === name.toLowerCase() ||
          d.slug?.trim().toLowerCase() === slug.toLowerCase())
    );

    if (duplicate) {
      return { error: "Destination already exists." };
    }

    const image = data.imageUrl !== undefined ? data.imageUrl : (data.coverImage !== undefined ? data.coverImage : existingDest.imageUrl);
    const isAct = data.active !== undefined ? data.active : (data.isActive !== undefined ? data.isActive : existingDest.active);

    const updated = await db.destination.update({
      where: { id },
      data: {
        name,
        slug,
        ...(data.state !== undefined && { state: data.state.trim() }),
        ...(data.country !== undefined && { country: data.country.trim() }),
        ...(data.shortDescription !== undefined && { shortDescription: data.shortDescription || null }),
        coverImage: image,
        imageUrl: image,
        ...(data.imagePublicId !== undefined && { imagePublicId: data.imagePublicId || null }),
        ...(data.featured !== undefined && { featured: Boolean(data.featured) }),
        active: isAct,
        isActive: isAct,
        ...(data.displayOrder !== undefined && { displayOrder: Number(data.displayOrder) }),
      },
    });

    revalidatePath("/admin/destinations");
    revalidatePath("/admin/packages");
    revalidatePath("/destinations");
    return { success: true, destination: updated };
  } catch (error: any) {
    console.error("Update destination error:", error);
    return { error: error?.message || "Failed to update destination." };
  }
}

export async function deleteDestination(id: string) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  try {
    const linkedPackagesCount = await db.package.count({ where: { destinationId: id } });
    if (linkedPackagesCount > 0) {
      return {
        error: `This destination is used by ${linkedPackagesCount} package${linkedPackagesCount === 1 ? "" : "s"}. Please reassign or delete linked packages first.`,
      };
    }

    await db.destination.delete({ where: { id } });
    revalidatePath("/admin/destinations");
    revalidatePath("/admin/packages");
    revalidatePath("/destinations");
    return { success: true };
  } catch (error: any) {
    console.error("Delete destination error:", error);
    return { error: error?.message || "Failed to delete destination." };
  }
}

export async function quickCreateDestination(rawName: string) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized access" };

  const name = rawName.trim();
  if (!name) return { error: "Destination name is required." };

  const slug = slugify(name);

  try {
    const allDestinations = await db.destination.findMany();
    const existing = allDestinations.find(
      (d: any) =>
        d.name?.trim().toLowerCase() === name.toLowerCase() ||
        d.slug?.trim().toLowerCase() === slug.toLowerCase()
    );

    if (existing) {
      return { destination: existing };
    }

    const newDest = await db.destination.create({
      data: {
        name,
        slug,
        active: true,
      },
    });

    revalidatePath("/admin/destinations");
    revalidatePath("/admin/packages");
    return { destination: newDest };
  } catch (err: any) {
    console.error("Error quick-creating destination:", err);
    return { error: err?.message || "Failed to create destination." };
  }
}

export interface InstagramPostInputData {
  instagramUrl: string;
  thumbnailUrl?: string;
  title?: string;
  isActive?: boolean;
  displayOrder?: number;
}

export async function validateInstagramUrl(url: string): Promise<boolean> {
  const { parseInstagramUrl } = await import("@/lib/instagram");
  return parseInstagramUrl(url) !== null;
}

export async function fetchInstagramPreview(url: string) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  const { parseInstagramUrl, fetchInstagramThumbnail } = await import("@/lib/instagram");
  const parsed = parseInstagramUrl(url);
  if (!parsed) {
    return { error: "Invalid Instagram URL format. Please provide a valid post or reel URL." };
  }

  // Check duplicate in database
  const existing = await db.instagramPost.findFirst({
    where: {
      OR: [
        { normalizedUrl: parsed.normalizedUrl },
        { shortcode: parsed.shortcode },
        { instagramUrl: parsed.normalizedUrl },
        { instagramUrl: url.trim() },
      ],
    },
  });

  const thumbnail = await fetchInstagramThumbnail(parsed.normalizedUrl);

  return {
    success: true,
    isDuplicate: Boolean(existing),
    duplicateId: existing?.id || null,
    parsed,
    thumbnailUrl: thumbnail,
  };
}

// ================= INSTAGRAM POST ACTIONS =================
export async function createInstagramPost(data: InstagramPostInputData) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  const rawUrl = data.instagramUrl?.trim() || "";
  if (!rawUrl) {
    return { error: "Instagram URL is required." };
  }

  const { parseInstagramUrl, fetchInstagramThumbnail } = await import("@/lib/instagram");
  const parsed = parseInstagramUrl(rawUrl);

  if (!parsed) {
    return {
      error:
        "Invalid Instagram URL. Please enter a valid Instagram post or reel link (e.g. https://www.instagram.com/p/POST_ID/ or https://www.instagram.com/reel/REEL_ID/).",
    };
  }

  try {
    // Duplicate URL check
    const existing = await db.instagramPost.findFirst({
      where: {
        OR: [
          { normalizedUrl: parsed.normalizedUrl },
          { shortcode: parsed.shortcode },
          { instagramUrl: parsed.normalizedUrl },
          { instagramUrl: rawUrl },
        ],
      },
    });

    if (existing) {
      return { error: "This Instagram post or reel has already been added." };
    }

    // Auto-fetch thumbnail details
    const { fetchInstagramThumbnailDetails } = await import("@/lib/instagram");
    let thumbnailDetails = await fetchInstagramThumbnailDetails(parsed.normalizedUrl);

    if (data.thumbnailUrl?.trim()) {
      thumbnailDetails.cloudinary_thumbnail_url = data.thumbnailUrl.trim();
      thumbnailDetails.thumbnail_status = "READY";
    }

    const isAct = data.isActive !== undefined ? Boolean(data.isActive) : true;
    const order = Number(data.displayOrder) || 0;

    const post = await db.instagramPost.create({
      data: {
        instagramUrl: parsed.normalizedUrl,
        rawUrl: rawUrl,
        normalizedUrl: parsed.normalizedUrl,
        shortcode: parsed.shortcode,
        mediaType: parsed.mediaType,
        thumbnailUrl: thumbnailDetails.cloudinary_thumbnail_url || thumbnailDetails.thumbnail_url,
        cloudinary_thumbnail_url: thumbnailDetails.cloudinary_thumbnail_url,
        thumbnail_url: thumbnailDetails.thumbnail_url,
        thumbnail_source_url: thumbnailDetails.thumbnail_source_url,
        thumbnail_status: thumbnailDetails.thumbnail_status,
        title: data.title?.trim() || null,
        isActive: isAct,
        displayOrder: order,
        order: order,
      },
    });

    revalidatePath("/");
    revalidatePath("/admin/instagram");
    return { success: true, post };
  } catch (error: any) {
    console.error("Create instagram post error:", error);
    return { error: error?.message || "Failed to create Instagram post." };
  }
}

export async function updateInstagramPost(id: string, data: Partial<InstagramPostInputData>) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  try {
    const existing = await db.instagramPost.findUnique({ where: { id } });
    if (!existing) return { error: "Instagram post item not found" };

    const { parseInstagramUrl, fetchInstagramThumbnailDetails } = await import("@/lib/instagram");
    let parsed = existing.shortcode ? { shortcode: existing.shortcode, mediaType: existing.mediaType || "post", normalizedUrl: existing.normalizedUrl || existing.instagramUrl } : null;

    if (data.instagramUrl !== undefined) {
      const rawUrl = data.instagramUrl.trim();
      if (!rawUrl) {
        return { error: "Instagram URL cannot be empty." };
      }
      const newParsed = parseInstagramUrl(rawUrl);
      if (!newParsed) {
        return { error: "Invalid Instagram URL. Please enter a valid Instagram post or reel link." };
      }

      // Check duplicate
      const dup = await db.instagramPost.findFirst({
        where: {
          id: { ne: id },
          OR: [
            { normalizedUrl: newParsed.normalizedUrl },
            { shortcode: newParsed.shortcode },
            { instagramUrl: newParsed.normalizedUrl },
            { instagramUrl: rawUrl },
          ],
        },
      });

      if (dup) {
        return { error: "This Instagram post or reel has already been added." };
      }
      parsed = newParsed;
    }

    let thumbnailDetails = null;
    if (parsed) {
      thumbnailDetails = await fetchInstagramThumbnailDetails(parsed.normalizedUrl);
    }
    if (data.thumbnailUrl?.trim()) {
      thumbnailDetails = {
        cloudinary_thumbnail_url: data.thumbnailUrl.trim(),
        thumbnail_url: data.thumbnailUrl.trim(),
        thumbnail_source_url: data.thumbnailUrl.trim(),
        thumbnail_status: "READY" as const,
      };
    }

    const order = data.displayOrder !== undefined ? Number(data.displayOrder) : existing.displayOrder;

    const updated = await db.instagramPost.update({
      where: { id },
      data: {
        ...(parsed && {
          instagramUrl: parsed.normalizedUrl,
          normalizedUrl: parsed.normalizedUrl,
          shortcode: parsed.shortcode,
          mediaType: parsed.mediaType,
        }),
        ...(thumbnailDetails && {
          thumbnailUrl: thumbnailDetails.cloudinary_thumbnail_url || thumbnailDetails.thumbnail_url,
          cloudinary_thumbnail_url: thumbnailDetails.cloudinary_thumbnail_url,
          thumbnail_url: thumbnailDetails.thumbnail_url,
          thumbnail_source_url: thumbnailDetails.thumbnail_source_url,
          thumbnail_status: thumbnailDetails.thumbnail_status,
        }),
        ...(data.title !== undefined && { title: data.title ? data.title.trim() : null }),
        ...(data.isActive !== undefined && { isActive: Boolean(data.isActive) }),
        ...(data.displayOrder !== undefined && { displayOrder: order, order: order }),
      },
    });

    revalidatePath("/");
    revalidatePath("/admin/instagram");
    return { success: true, post: updated };
  } catch (error: any) {
    console.error("Update instagram post error:", error);
    return { error: error?.message || "Failed to update Instagram post." };
  }
}

export async function retryInstagramPostThumbnail(id: string) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  try {
    const existing = await db.instagramPost.findUnique({ where: { id } });
    if (!existing) return { error: "Instagram post not found" };

    const { fetchInstagramThumbnailDetails } = await import("@/lib/instagram");
    const details = await fetchInstagramThumbnailDetails(existing.normalizedUrl || existing.instagramUrl);

    const finalThumbnail = details.cloudinary_thumbnail_url || details.thumbnail_url;
    if (!finalThumbnail) {
      return { error: "Could not fetch Instagram thumbnail. Please check internet connection or retry later." };
    }

    const updated = await db.instagramPost.update({
      where: { id },
      data: {
        thumbnailUrl: finalThumbnail,
        cloudinary_thumbnail_url: details.cloudinary_thumbnail_url,
        thumbnail_url: details.thumbnail_url,
        thumbnail_source_url: details.thumbnail_source_url,
        thumbnail_status: details.thumbnail_status,
      },
    });

    revalidatePath("/");
    revalidatePath("/admin/instagram");
    return { success: true, thumbnailUrl: finalThumbnail, post: updated };
  } catch (error: any) {
    return { error: error?.message || "Failed to fetch thumbnail." };
  }
}

export async function refreshAllInstagramThumbnails() {
  try {
    const { fetchInstagramThumbnailDetails } = await import("@/lib/instagram");
    const posts = await db.instagramPost.findMany();

    let updatedCount = 0;
    for (const post of posts) {
      const url = post.normalizedUrl || post.instagramUrl || post.rawUrl;
      if (!url) continue;

      // If no valid Cloudinary thumbnail exists or status is not READY
      if (!post.cloudinary_thumbnail_url || post.thumbnail_status !== "READY" || post.cloudinary_thumbnail_url.includes("cdninstagram.com")) {
        const details = await fetchInstagramThumbnailDetails(url);
        if (details.cloudinary_thumbnail_url || details.thumbnail_url) {
          const finalUrl = details.cloudinary_thumbnail_url || details.thumbnail_url;
          await db.instagramPost.update({
            where: { id: post.id },
            data: {
              thumbnailUrl: finalUrl,
              cloudinary_thumbnail_url: details.cloudinary_thumbnail_url,
              thumbnail_url: details.thumbnail_url,
              thumbnail_source_url: details.thumbnail_source_url,
              thumbnail_status: details.thumbnail_status,
            },
          });
          updatedCount++;
        }
      }
    }

    revalidatePath("/");
    revalidatePath("/admin/instagram");
    return { success: true, count: updatedCount };
  } catch (error: any) {
    console.error("refreshAllInstagramThumbnails error:", error);
    return { error: error?.message || "Failed to refresh Instagram thumbnails." };
  }
}

export async function deleteInstagramPost(id: string) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  try {
    const existing = await db.instagramPost.findUnique({ where: { id } });
    if (!existing) return { error: "Instagram post not found" };

    await db.instagramPost.delete({ where: { id } });

    revalidatePath("/");
    revalidatePath("/admin/instagram");
    return { success: true };
  } catch (error: any) {
    console.error("Delete instagram post error:", error);
    return { error: error?.message || "Failed to delete Instagram post." };
  }
}

export async function toggleInstagramPostActive(id: string, isActive: boolean) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  try {
    const updated = await db.instagramPost.update({
      where: { id },
      data: { isActive: Boolean(isActive) },
    });

    revalidatePath("/");
    revalidatePath("/admin/instagram");
    return { success: true, post: updated };
  } catch (error: any) {
    return { error: error?.message || "Failed to toggle status." };
  }
}

export async function reorderInstagramPosts(orderedIds: string[]) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
    return { error: "Invalid order payload." };
  }

  try {
    const updates = orderedIds.map((id, index) =>
      db.instagramPost.update({
        where: { id },
        data: { displayOrder: index, order: index },
      })
    );

    await Promise.all(updates);

    revalidatePath("/");
    revalidatePath("/admin/instagram");
    return { success: true };
  } catch (error: any) {
    console.error("Reorder instagram posts error:", error);
    return { error: error?.message || "Failed to save post order." };
  }
}

// ================= DATA ARCHIVE & CLEANUP ACTIONS =================
export async function getArchiveStatusSummary() {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  try {
    const { getSiteSettings } = await import("@/lib/settings");
    const { calculateArchiveMetrics } = await import("@/lib/archive");

    const settings = await getSiteSettings();
    const autoCleanupEnabled = settings.booking_auto_cleanup_enabled === "true";
    const retentionDays = Math.max(1, parseInt(settings.booking_retention_days || "30", 10));

    const now = new Date();

    // Fetch batches whose endDate has passed
    const pastBatches = await db.tripBatch.findMany({
      where: {
        endDate: { lte: now },
      },
      include: { package: true, bookings: true },
      orderBy: { endDate: "desc" },
    });

    const activeArchives: any[] = [];
    let expiringWithin7DaysCount = 0;
    let totalArchivedBookings = 0;

    for (const b of pastBatches) {
      const bookings = Array.isArray(b.bookings) ? b.bookings : [];
      if (bookings.length === 0) continue;

      const metrics = calculateArchiveMetrics(b.endDate, retentionDays);
      totalArchivedBookings += bookings.length;

      if (metrics.daysRemaining <= 7) {
        expiringWithin7DaysCount++;
      }

      activeArchives.push({
        id: b.id,
        batchName: b.batchName || "Standard Batch",
        packageId: b.packageId,
        packageTitle: b.package?.title || b.packageTitle || "Tour Package",
        packageCoverImage: b.package?.coverImage || "/placeholder.jpg",
        startDate: b.startDate,
        endDate: b.endDate,
        bookingsCount: bookings.length,
        metrics,
      });
    }

    // Fetch audit history logs
    let auditLogs: any[] = [];
    try {
      auditLogs = await db.archiveAuditLog.findMany({
        take: 20,
        orderBy: { exportedAt: "desc" },
      });
    } catch (e) {
      // Ignore if collection empty
    }

    return {
      success: true,
      pendingArchivesCount: activeArchives.length,
      expiringWithin7DaysCount,
      totalArchivedBookings,
      autoCleanupEnabled,
      retentionDays,
      activeArchives,
      auditLogs,
    };
  } catch (error: any) {
    console.error("Get archive status summary error:", error);
    return { error: error?.message || "Failed to fetch archive status." };
  }
}

export async function deleteArchivedBatchBookingsAction(batchId: string) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  if (!batchId) return { error: "Batch ID is required." };

  try {
    const batch = await db.tripBatch.findUnique({
      where: { id: batchId },
      include: { package: true, bookings: true },
    });

    if (!batch) {
      return { error: "Trip batch event not found." };
    }

    const bookings = Array.isArray(batch.bookings) ? batch.bookings : [];

    // Delete booking records for this batch
    const deleteResult = await db.booking.deleteMany({
      where: { tripBatchId: batch.id },
    });

    await db.bookingEnquiry.deleteMany({
      where: { tripBatchId: batch.id },
    });

    const deletedCount = deleteResult.count || bookings.length;

    // Log deletion audit record
    try {
      await db.archiveAuditLog.create({
        data: {
          batchId: batch.id,
          packageTitle: batch.package?.title || batch.packageTitle || "Unknown Package",
          startDate: batch.startDate,
          endDate: batch.endDate,
          recordCount: deletedCount,
          deletedAt: new Date(),
          exportedBy: session.email || "Admin",
          status: "DELETED",
        },
      });
    } catch (logErr) {
      console.warn("Write audit log error:", logErr);
    }

    revalidatePath("/");
    revalidatePath("/admin/dashboard");
    revalidatePath("/admin/archives");
    revalidatePath("/admin/bookings");

    return {
      success: true,
      deletedCount,
      message: `Successfully deleted ${deletedCount} booking records for ${batch.package?.title || "this event"}.`,
    };
  } catch (error: any) {
    console.error("Delete archived batch bookings error:", error);
    return { error: error?.message || "Failed to delete archived booking records." };
  }
}

export async function updateArchiveSettingsAction(data: {
  autoCleanupEnabled: boolean;
  retentionDays: number;
}) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  const retention = Math.max(1, Number(data.retentionDays) || 30);
  const enabledStr = Boolean(data.autoCleanupEnabled) ? "true" : "false";

  try {
    await Promise.all([
      db.siteSetting.upsert({
        where: { key: "booking_auto_cleanup_enabled" },
        update: { value: enabledStr, updatedAt: new Date() },
        create: { key: "booking_auto_cleanup_enabled", value: enabledStr },
      }),
      db.siteSetting.upsert({
        where: { key: "booking_retention_days" },
        update: { value: String(retention), updatedAt: new Date() },
        create: { key: "booking_retention_days", value: String(retention) },
      }),
    ]);

    revalidatePath("/");
    revalidatePath("/admin/dashboard");
    revalidatePath("/admin/archives");
    revalidatePath("/admin/settings");

    return { success: true };
  } catch (error: any) {
    console.error("Update archive settings error:", error);
    return { error: error?.message || "Failed to save archive settings." };
  }
}






// ================= FINANCE / EXPENSE ACTIONS =================
export interface ExpenseInputData {
  title: string;
  amount: number;
  category?: string;
  tripBatchId?: string | null;
  packageId?: string | null;
  expenseDate?: string | Date;
  notes?: string;
}

export async function addExpense(data: ExpenseInputData) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  try {
    const amount = Math.max(0, Number(data.amount) || 0);
    if (!data.title?.trim()) return { error: "Expense title is required." };
    if (amount <= 0) return { error: "Expense amount must be greater than 0." };

    let packageId = data.packageId || null;
    if (data.tripBatchId && !packageId) {
      const batch = await db.tripBatch.findUnique({ where: { id: data.tripBatchId } });
      packageId = batch?.packageId || null;
    }

    const expense = await db.expense.create({
      data: {
        title: data.title.trim(),
        amount,
        category: data.category || "Miscellaneous",
        tripBatchId: data.tripBatchId || null,
        packageId,
        expenseDate: data.expenseDate ? new Date(data.expenseDate) : new Date(),
        notes: data.notes?.trim() || null,
        createdBy: session.email || "Admin",
      },
    });

    revalidatePath("/admin/expenses");
    revalidatePath("/admin/dashboard");
    if (data.tripBatchId) revalidatePath(`/admin/upcoming-trips/${data.tripBatchId}`);
    return { success: true, expense };
  } catch (error: any) {
    console.error("Add expense error:", error);
    return { error: error?.message || "Failed to add expense." };
  }
}

export async function deleteExpense(id: string) {
  const session = await getAdminSession();
  if (!session) return { error: "Unauthorized" };

  try {
    const existing = await db.expense.findUnique({ where: { id } });
    if (!existing) return { error: "Expense not found." };
    await db.expense.delete({ where: { id } });
    revalidatePath("/admin/expenses");
    revalidatePath("/admin/dashboard");
    if (existing.tripBatchId) revalidatePath(`/admin/upcoming-trips/${existing.tripBatchId}`);
    return { success: true };
  } catch (error: any) {
    return { error: error?.message || "Failed to delete expense." };
  }
}
