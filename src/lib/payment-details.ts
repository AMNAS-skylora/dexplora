export interface PaymentDetails {
  upiId: string;
  upiPayee: string;
  accountHolder: string;
  accountNumber: string;
  ifsc: string;
  bankName: string;
}
export interface AdvanceQuote {
  payment: PaymentDetails;
  perPerson: number;
  advancePerPerson: number;
  travellers: number;
  total: number;
  advance: number;
  remaining: number;
}
export const emptyPaymentDetails: PaymentDetails = { upiId:"",upiPayee:"",accountHolder:"",accountNumber:"",ifsc:"",bankName:"" };
export function validatePaymentDetails(input: Partial<PaymentDetails>): PaymentDetails {
  const value = (k: keyof PaymentDetails) => String(input[k] ?? "").trim();
  const upiId = value("upiId");
  const upiPayee = value("upiPayee");
  const accountHolder = value("accountHolder");
  const accountNumber = value("accountNumber").replace(/\s/g,"");
  const ifsc = value("ifsc").toUpperCase();
  const bankName = value("bankName");
  if (upiId && (!/^[a-zA-Z0-9._-]{2,128}@[a-zA-Z0-9.-]{2,64}$/.test(upiId) || !upiPayee)) throw new Error("Enter a valid UPI ID and registered payee name.");
  if (!upiId && upiPayee) throw new Error("Enter the UPI ID or clear the UPI payee name.");
  if ([accountHolder,accountNumber,ifsc,bankName].some(Boolean) &&
      (!accountHolder || !bankName || !/^\d{6,20}$/.test(accountNumber) || !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)))
    throw new Error("Complete all bank fields: holder, account number, bank name and valid IFSC.");
  if ([upiPayee,accountHolder,bankName].some(v=>v.length>120 || /[\x00-\x1f]/.test(v))) throw new Error("Invalid payee or bank name.");
  return {upiId,upiPayee,accountHolder,accountNumber,ifsc,bankName};
}
export function hasPaymentDetails(p: PaymentDetails | null | undefined): p is PaymentDetails {
  return !!p && (!!p.upiId && !!p.upiPayee || !!p.accountNumber && !!p.accountHolder && !!p.bankName && !!p.ifsc);
}
export function calculateAdvanceQuote(payment: PaymentDetails | null, rate: number, percent: number, travellers = 1): AdvanceQuote | null {
  if (!hasPaymentDetails(payment) || !Number.isFinite(rate) || rate <= 0 ||
      !Number.isFinite(percent) || percent <= 0 || percent > 100 ||
      !Number.isSafeInteger(travellers) || travellers < 1 || travellers > 200) return null;
  const cents = Math.round(rate*100);
  const perAdvance = Math.round(cents*percent/100);
  if (perAdvance <= 0 || !Number.isSafeInteger(cents*travellers)) return null;
  const total = cents*travellers;
  const advance = perAdvance*travellers;
  return {payment,perPerson:cents/100,advancePerPerson:perAdvance/100,travellers,total:total/100,advance:advance/100,remaining:(total-advance)/100};
}
export function buildUpiIntent(quote: AdvanceQuote, reference: string): string | null {
  const p = quote.payment;
  if (!p.upiId || !p.upiPayee || !reference.trim() || !Number.isFinite(quote.advance) || quote.advance <= 0) return null;
  const params = new URLSearchParams({pa:p.upiId,pn:p.upiPayee,am:quote.advance.toFixed(2),cu:"INR",tr:reference,tn:"Dexplora advance "+reference});
  return "upi://pay?"+params.toString();
}
export function formatPaymentAmount(value: number) {
  return new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",minimumFractionDigits:0,maximumFractionDigits:2}).format(value);
}
