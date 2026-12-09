/**
 * Rupee amounts in model-written prose, written the way the edition's tables write them: "₹3,141.62 crore".
 * Models copy whatever currency wording they last saw ("Rs 300-crore" from a headline, "92.53 INR per USD" from
 * MARKET DATA's unit) despite the prompt, so the writer's text passes through here as well.
 *
 * Only amounts that already name the rupee (Rs, INR, rupees) are rewritten. A bare "1,430.50 crore" is left alone:
 * crore also counts shares and contracts, and a wrong ₹ would be a factual error, not a style slip.
 */

const RUPEE = '₹';
const AMOUNT = String.raw`\d[\d,]*(?:\.\d+)?`;
const SCALE = String.raw`(?:\s(?:lakh crore|crore|lakh|cr))?`;

// "Rs 300", "Rs. 300", "INR 300", "+Rs 300": the marker must not follow a letter, digit or slash (USD/INR 92.53).
const PREFIX = new RegExp(String.raw`(?<![\p{L}\p{N}/])(?:Rs\.?|INR)\s?(?=\d)`, 'gu');
// "300 INR", "3,141.62 crore INR", "2.5 lakh crore rupees", but not "92.53 INR/USD" or an amount already signed.
const SUFFIX = new RegExp(String.raw`(?<![\p{L}\p{N}.,₹])(${AMOUNT})(${SCALE})\s(?:INR|rupees?)\b(?!\s?/)`, 'gu');
// A signed amount, possibly with a space after the sign, for spacing and digit grouping.
const SIGNED = new RegExp(String.raw`₹\s?(\d[\d,]*)(\.\d+)?`, 'g');

/** Indian digit grouping (1,30,192) for a run of digits without commas; anything already grouped is kept. */
function groupIndian(digits) {
  if (digits.includes(',') || digits.length <= 3) return digits;
  const head = digits.slice(0, -3).replace(/\B(?=(\d{2})+$)/g, ',');
  return `${head},${digits.slice(-3)}`;
}

/**
 * `text` with every rupee amount written as ₹ followed by the Indian-grouped number.
 * @param {string} text
 * @returns {string}
 */
export function withRupeeSign(text) {
  return text
    .replace(PREFIX, RUPEE)
    .replace(SUFFIX, (_, amount, scale) => `${RUPEE}${amount}${scale}`)
    .replace(SIGNED, (_, whole, fraction = '') => `${RUPEE}${groupIndian(whole)}${fraction}`);
}
