import type { ContactRow } from "../api/outbox";

/**
 * The message the WhatsApp link opens with. The user attaches the CV themselves.
 * It says the CV was emailed only when an email for that application was actually sent.
 */
export function whatsappMessage(row: ContactRow): string {
  if (row.emailed) {
    if (row.kind === "advert") {
      return `Kia ora, I've emailed ${row.company} my CV for the ${row.title} role. I'd love to talk about it — my CV is attached here too.`;
    }
    return `Kia ora, I've emailed ${row.company} my CV about opportunities there. I'd welcome a chat — my CV is attached here too.`;
  }
  if (row.kind === "advert") {
    return `Kia ora, I'd like to apply for ${row.title} at ${row.company}. I'd love to talk about it — my CV is attached here too.`;
  }
  return `Kia ora, I'm interested in opportunities at ${row.company}. I'd welcome a chat — my CV is attached here too.`;
}
