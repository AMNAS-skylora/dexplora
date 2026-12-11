/** Normalize the office locality only; preserve the rest of the configured address. */
export function normalizeOfficeAddress(address: string): string {
  return address
    .replace(/\b(?:vaniyambalam|vaniambalam|waniyambalam|waniambalam|van iyambalam)\b/gi, "Wandoor")
    .replace(/വാണിയമ്പലം|വാണമ്പലം/g, "വണ്ടൂർ");
}
