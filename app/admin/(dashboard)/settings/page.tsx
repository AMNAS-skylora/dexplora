import { getSiteSettings } from "@/lib/settings";
import { updateSiteSettings } from "@/actions";
import { Save, Settings, WalletCards } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";

export const revalidate = 0;

export default async function AdminSettingsPage({
  searchParams,
}: { searchParams?: Promise<{ saved?: string; error?: string }> }) {
  const settings = await getSiteSettings();
  const feedback = searchParams ? await searchParams : {};

  return (
    <div className="space-y-8 max-w-4xl mx-auto pb-12">
      <div>
        <h1 className="text-2xl font-extrabold text-[#0B1026]">Website Settings & Configuration</h1>
        <p className="text-xs text-[#667085]">
          Manage company contact numbers, WhatsApp integration, social media profiles, and SEO defaults.
        </p>
      </div>

      <Link href="/admin/settings/payment" className="flex items-center justify-between gap-3 rounded-2xl border border-[#DBE6FF] bg-white p-4 text-sm font-extrabold text-[#3478F6]"><span className="flex items-center gap-2"><WalletCards className="h-5 w-5"/> Payment Settings — UPI & Bank Account</span><span>›</span></Link>
      {feedback.saved === "1" && (
        <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
          Website settings, cancellation policy and notices saved successfully.
        </p>
      )}
      {feedback.error && (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">
          {feedback.error}
        </p>
      )}

      <form action={async (formData: FormData) => {
        "use server";
        const newSettings: Record<string, string> = {
          company_name: formData.get("company_name") as string,
          tagline: formData.get("tagline") as string,
          phone_1: formData.get("phone_1") as string,
          phone_2: formData.get("phone_2") as string,
          whatsapp_number: formData.get("whatsapp_number") as string,
          email: formData.get("email") as string,
          address: formData.get("address") as string,
          instagram_url: formData.get("instagram_url") as string,
          facebook_url: formData.get("facebook_url") as string,
          youtube_url: formData.get("youtube_url") as string,
          seo_title: formData.get("seo_title") as string,
          seo_description: formData.get("seo_description") as string,
          footer_text: formData.get("footer_text") as string,
          booking_advance_percent: String(formData.get("booking_advance_percent") ?? "30"),
          cancellation_charges: String(formData.get("cancellation_charges") ?? ""),
          cancellation_notes: String(formData.get("cancellation_notes") ?? ""),
          important_notice: String(formData.get("important_notice") ?? ""),
        };
        const result = await updateSiteSettings(newSettings);
        if (result.error) redirect("/admin/settings?error=" + encodeURIComponent(result.error.slice(0, 220)));
        redirect("/admin/settings?saved=1");
      }} className="space-y-6">

        {/* 1. Contact Information */}
        <div className="bg-white rounded-3xl p-6 border border-[#E8ECF3] shadow-sm space-y-4">
          <h2 className="font-extrabold text-base text-[#0B1026]">1. Contact & WhatsApp Information</h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-[#0B1026] mb-1">Primary Phone (Phone 1) *</label>
              <input
                type="text"
                name="phone_1"
                defaultValue={settings.phone_1}
                required
                placeholder="+91 70342 67985"
                className="w-full bg-[#F3F7FF] border border-[#E8ECF3] rounded-xl px-3.5 py-2.5 text-xs font-bold text-[#3478F6]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#0B1026] mb-1">Secondary Phone (Phone 2)</label>
              <input
                type="text"
                name="phone_2"
                defaultValue={settings.phone_2}
                placeholder="+91 70342 67986"
                className="w-full bg-[#F3F7FF] border border-[#E8ECF3] rounded-xl px-3.5 py-2.5 text-xs font-bold text-[#3478F6]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-[#0B1026] mb-1">WhatsApp Number (Digits with country code) *</label>
              <input
                type="text"
                name="whatsapp_number"
                defaultValue={settings.whatsapp_number}
                required
                placeholder="917034267985"
                className="w-full bg-[#F3F7FF] border border-[#E8ECF3] rounded-xl px-3.5 py-2.5 text-xs font-bold text-[#16A36A]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#0B1026] mb-1">Support Email Address *</label>
              <input
                type="email"
                name="email"
                defaultValue={settings.email}
                required
                placeholder="dexploraindia@gmail.com"
                className="w-full bg-[#F3F7FF] border border-[#E8ECF3] rounded-xl px-3.5 py-2.5 text-xs font-medium"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-[#0B1026] mb-1">Office Address *</label>
            <input
              type="text"
              name="address"
              defaultValue={settings.address}
              required
              placeholder="Dexplora Tour Planners, MG Road, Kochi, Kerala"
              className="w-full bg-[#F3F7FF] border border-[#E8ECF3] rounded-xl px-3.5 py-2.5 text-xs font-medium"
            />
          </div>
        </div>

        {/* 2. Brand Identity */}
        <div className="bg-white rounded-3xl p-6 border border-[#E8ECF3] shadow-sm space-y-4">
          <h2 className="font-extrabold text-base text-[#0B1026]">2. Branding & Footer</h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-[#0B1026] mb-1">Company Name</label>
              <input
                type="text"
                name="company_name"
                defaultValue={settings.company_name}
                className="w-full bg-[#F3F7FF] border border-[#E8ECF3] rounded-xl px-3.5 py-2.5 text-xs font-bold"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#0B1026] mb-1">Company Tagline</label>
              <input
                type="text"
                name="tagline"
                defaultValue={settings.tagline}
                className="w-full bg-[#F3F7FF] border border-[#E8ECF3] rounded-xl px-3.5 py-2.5 text-xs font-medium"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-[#0B1026] mb-1">Footer About Text</label>
            <textarea
              name="footer_text"
              defaultValue={settings.footer_text}
              rows={3}
              className="w-full bg-[#F3F7FF] border border-[#E8ECF3] rounded-xl px-3.5 py-2.5 text-xs font-medium"
            />
          </div>
        </div>

        {/* 3. Social Media & SEO */}
        <div className="bg-white rounded-3xl p-6 border border-[#E8ECF3] shadow-sm space-y-4">
          <h2 className="font-extrabold text-base text-[#0B1026]">3. Social Media Links & SEO</h2>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-bold text-[#0B1026] mb-1">Instagram URL</label>
              <input
                type="url"
                name="instagram_url"
                defaultValue={settings.instagram_url}
                className="w-full bg-[#F3F7FF] border border-[#E8ECF3] rounded-xl px-3.5 py-2.5 text-xs font-medium"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#0B1026] mb-1">Facebook URL</label>
              <input
                type="url"
                name="facebook_url"
                defaultValue={settings.facebook_url}
                className="w-full bg-[#F3F7FF] border border-[#E8ECF3] rounded-xl px-3.5 py-2.5 text-xs font-medium"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#0B1026] mb-1">YouTube URL</label>
              <input
                type="url"
                name="youtube_url"
                defaultValue={settings.youtube_url}
                className="w-full bg-[#F3F7FF] border border-[#E8ECF3] rounded-xl px-3.5 py-2.5 text-xs font-medium"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-[#0B1026] mb-1">Default SEO Meta Title</label>
            <input
              type="text"
              name="seo_title"
              defaultValue={settings.seo_title}
              className="w-full bg-[#F3F7FF] border border-[#E8ECF3] rounded-xl px-3.5 py-2.5 text-xs font-medium"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-[#0B1026] mb-1">Default SEO Meta Description</label>
            <textarea
              name="seo_description"
              defaultValue={settings.seo_description}
              rows={2}
              className="w-full bg-[#F3F7FF] border border-[#E8ECF3] rounded-xl px-3.5 py-2.5 text-xs font-medium"
            />
          </div>
        </div>

        {/* 4. Cancellation & Refund Policy — global defaults for every package */}
        <section className="rounded-3xl border border-[#D8E5F6] bg-white p-5 shadow-sm space-y-5 sm:p-6">
          <div className="space-y-1">
            <h2 className="text-base font-extrabold text-[#0B1026]">4. Cancellation & Refund Policy</h2>
            <p className="text-xs leading-relaxed text-[#667085]">
              Default policy shown on all tour package pages and the public policy page.
              Individual packages can override these values in Edit Package.
            </p>
          </div>
          <label className="block space-y-1">
            <span className="text-xs font-bold text-[#0B1026]">Booking Advance (% per person)</span>
            <input type="number" name="booking_advance_percent" min="0" max="100" step="0.01" required
              defaultValue={settings.booking_advance_percent}
              className="min-h-11 w-full rounded-xl border border-[#D8E5F6] bg-[#F3F7FF] px-3.5 py-2.5 text-sm font-bold text-[#0B1026]" />
            <span className="block text-xs text-[#64748B]">The advance is marked non-refundable in the public policy.</span>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-bold text-[#0B1026]">Cancellation Charges (one period per line)</span>
            <textarea name="cancellation_charges" rows={7} required defaultValue={settings.cancellation_charges}
              placeholder={"30 days or more before departure|10\n15–29 days before departure|25"}
              className="w-full rounded-xl border border-[#D8E5F6] bg-[#F3F7FF] px-3.5 py-3 font-mono text-xs leading-relaxed text-[#0B1026] sm:text-sm" />
            <span className="block text-xs text-[#64748B]">Format: Cancellation Period|Percentage (for example: Within 7 days of departure|100). The website displays a two-column table.</span>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-bold text-[#0B1026]">Cancellation Notes</span>
            <textarea name="cancellation_notes" rows={3} maxLength={2000} defaultValue={settings.cancellation_notes}
              className="w-full rounded-xl border border-[#D8E5F6] bg-[#F3F7FF] px-3.5 py-3 text-sm leading-relaxed text-[#0B1026]" />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-bold text-[#0B1026]">Important Notice (all packages)</span>
            <textarea name="important_notice" rows={4} maxLength={3000} defaultValue={settings.important_notice}
              className="w-full rounded-xl border border-[#D8E5F6] bg-[#F3F7FF] px-3.5 py-3 text-sm leading-relaxed text-[#0B1026]" />
          </label>
        </section>

        <button
          type="submit"
          className="w-full bg-[#3478F6] hover:bg-[#2563EB] text-white font-bold py-4 rounded-xl text-sm shadow-xl transition-all flex items-center justify-center gap-2 min-h-[48px]"
        >
          <Save className="w-4 h-4" />
          <span>Save Website Settings</span>
        </button>
      </form>
    </div>
  );
}
