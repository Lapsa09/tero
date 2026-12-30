/**
 * WhatsApp needs the full international number, digits only. Reception usually
 * types a local one, and "11 5555-5555" sent as is would reach another country.
 * Anything ambiguous returns null: falling back to the screen beats messaging a
 * stranger.
 */
export function toWhatsAppNumber(phone: string): string | null {
  let digits = phone.replace(/\D/g, '');
  let international = phone.trim().startsWith('+');
  if (!international && digits.startsWith('00')) {
    digits = digits.slice(2);
    international = true;
  }
  if (international && !digits.startsWith('54')) {
    return digits.length >= 8 && digits.length <= 15 ? digits : null;
  }

  let national: string;
  if (international || (digits.startsWith('54') && digits.length >= 12)) {
    national = digits.slice(2);
    // Argentine mobiles carry a 9 after the country code.
    if (national.length === 11 && national.startsWith('9')) national = national.slice(1);
  } else {
    national = digits.replace(/^0/, '');
  }
  // Area codes start with 11, 2 or 3; a leading 15 means the area code is missing.
  return /^(11\d{8}|[23]\d{9})$/.test(national) ? `549${national}` : null;
}
