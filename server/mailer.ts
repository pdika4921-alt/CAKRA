// Pengiriman email OTP tanpa menambah dependency baru.
//
// Prioritas transport:
//   1. RESEND_API_KEY  -> HTTP API Resend (https://resend.com)
//   2. OTP_DEV_MODE    -> kode hanya dicetak di log server (untuk uji lokal)
//
// Untuk produksi, set RESEND_API_KEY dan MAIL_FROM di environment server.
// Tidak ada API key yang ditulis di kode.

interface SendResult {
  delivered: boolean;
  devMode: boolean;
}

function otpEmailHtml(code: string): string {
  return `
  <div style="font-family:Arial,Helvetica,sans-serif;background:#0f0b0b;padding:32px;color:#f6e9e9">
    <div style="max-width:420px;margin:0 auto;background:#1c1212;border:1px solid #3a2222;border-radius:18px;padding:28px">
      <p style="margin:0 0 6px;font-size:13px;letter-spacing:.16em;text-transform:uppercase;color:#c98a8a">Cakra Guard</p>
      <h1 style="margin:0 0 14px;font-size:22px;color:#ffffff">Kode verifikasi login</h1>
      <p style="margin:0 0 18px;font-size:14px;color:#d8c4c4">Gunakan kode berikut untuk masuk ke aplikasi. Kode berlaku 5 menit dan hanya dapat dipakai sekali.</p>
      <div style="font-size:34px;font-weight:700;letter-spacing:.32em;text-align:center;padding:16px;background:#2a1717;border-radius:14px;color:#ffd7d7">${code}</div>
      <p style="margin:18px 0 0;font-size:12px;color:#9c8585">Jika Anda tidak meminta kode ini, abaikan email ini. Jangan bagikan kode kepada siapa pun.</p>
    </div>
  </div>`;
}

export async function sendOtpEmail(email: string, code: string): Promise<SendResult> {
  const apiKey = (process.env.RESEND_API_KEY || "").trim();
  const from = (process.env.MAIL_FROM || "Cakra Guard <no-reply@teamcakra.com>").trim();

  if (apiKey) {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [email],
        subject: "Kode OTP login Cakra Guard",
        html: otpEmailHtml(code),
        text: `Kode OTP Cakra Guard Anda: ${code}. Berlaku 5 menit, sekali pakai.`,
      }),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(
        `Gagal mengirim email OTP (Resend ${response.status}). ${detail.slice(0, 180)}`,
      );
    }
    return { delivered: true, devMode: false };
  }

  // Tanpa transport email: kode tetap dicetak agar alur bisa diuji di lokal.
  // Di produksi, aktifkan RESEND_API_KEY supaya kode benar-benar terkirim.
  console.warn(
    `[OTP] RESEND_API_KEY belum diatur. Kode OTP untuk ${email}: ${code} (berlaku 5 menit).`,
  );
  return { delivered: false, devMode: true };
}

export function isOtpDevModeEnabled(): boolean {
  return (
    process.env.OTP_DEV_MODE === "true" ||
    (!process.env.RESEND_API_KEY && process.env.NODE_ENV !== "production")
  );
}
