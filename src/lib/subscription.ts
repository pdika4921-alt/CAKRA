export type SubscriptionStatus = "unlimited" | "trial" | "active" | "grace" | "expired";

export interface SubscriptionState {
  companyId: number;
  status: SubscriptionStatus;
  plan: "trial" | "paid" | "unlimited";
  expiresAt: string | null;
  graceEndsAt: string | null;
  daysLeft: number | null;
  locked: boolean;
  warning: boolean;
  activeGuards: number;
  pricePerGuard: number;
  hasPendingInvoice: boolean;
}

export interface SubscriptionPublicSettings {
  pricePerGuard: number;
  trialDays: number;
  graceDays: number;
  bankName: string;
  bankAccount: string;
  bankHolder: string;
  contactWhatsapp: string;
}

export interface SubscriptionInvoice {
  id: number;
  company_id?: number;
  company_name?: string;
  months: number;
  guard_count: number;
  price_per_guard: number;
  amount: number;
  status: "pending" | "approved" | "rejected";
  proof_url: string | null;
  note: string | null;
  requested_by_name: string | null;
  reviewed_by_name: string | null;
  review_note: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export const SUBSCRIPTION_STATUS_LABEL: Record<SubscriptionStatus, string> = {
  unlimited: "Tanpa batas",
  trial: "Masa trial",
  active: "Aktif",
  grace: "Masa tenggang",
  expired: "Berakhir (terkunci)",
};

export const BILLING_ROLES = ["owner", "company_admin"];
export const SUBSCRIPTION_PATH = "/dashboard/subscription";

export function formatSubDate(iso: string | null): string {
  if (!iso) return "-";
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(iso));
}

/** Teks singkat untuk banner peringatan. */
export function subscriptionBannerText(state: SubscriptionState): string | null {
  if (!state.warning) return null;
  if (state.status === "expired") return "Langganan perusahaan telah berakhir. Aplikasi dikunci.";
  if (state.status === "grace") {
    return `Langganan sudah berakhir. Masa tenggang sampai ${formatSubDate(state.graceEndsAt)}, setelah itu aplikasi terkunci.`;
  }
  const label = state.status === "trial" ? "Masa trial" : "Langganan";
  const days = state.daysLeft ?? 0;
  return `${label} berakhir ${days <= 0 ? "hari ini" : `dalam ${days} hari`} (${formatSubDate(state.expiresAt)}).`;
}
