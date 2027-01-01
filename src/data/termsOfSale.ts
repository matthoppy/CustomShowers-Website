/**
 * Custom Showers' terms of sale: the one copy the terms page, the footer's
 * pop-up and its text download all show.
 *
 * Customers tick to accept a shorter version on the order page before paying
 * (SetOut, apps/api/src/lib/terms-of-sale.ts). That version leads. This one
 * explains more and must not contradict it, so change both together.
 */

export interface TermsSection {
  title: string;
  /** Plain paragraphs, shown before the points. */
  text?: string[];
  points?: string[];
  /** Plain paragraphs, shown after the points. */
  after?: string[];
}

export const TERMS_UPDATED = '1st January 2027';

export const TERMS_SECTIONS: readonly TermsSection[] = [
  {
    title: 'Who you are buying from',
    text: [
      'Custom Showers sells made-to-measure glass showers, supply only. You buy from Custom Showers, and our suppliers may deliver straight to you or your fitter. We do not measure or install.',
      'These terms apply to every order. You will be asked to read and accept our terms of sale before you pay.',
    ],
  },
  {
    title: 'Made to measure',
    text: [
      'Your glass is cut and toughened to your measurements. Because it is made to your specification, the usual 14-day right to cancel for online orders does not apply.',
    ],
  },
  {
    title: 'Cancelling',
    text: [
      "You can cancel for a full refund until we place your glass order with our supplier, which is usually within 1 working day of payment. After that the order can't be cancelled or refunded, unless the goods are faulty or not as ordered.",
    ],
  },
  {
    title: 'Your measurements',
    text: [
      "You're responsible for the measurements you've given. We look over your design before we order, but we do not visit, so we cannot confirm your measurements are right. If the glass doesn't fit because a measurement was wrong, a replacement is a new order at your cost.",
      'Before you or your fitter measure, make sure:',
    ],
    points: [
      'tiling and waterproofing are complete',
      'plumbing positions are final',
      'the floor falls to the waste',
    ],
    after: [
      'Record any wall that leans and any floor that slopes, or the glass will be made square and there may be gaps. Toughened glass cannot be cut, drilled or altered after it is made.',
      'Glass is made to an industry tolerance, typically ±3mm.',
    ],
  },
  {
    title: 'Quotes, price and payment',
    points: [
      'Quotes stand for 30 days unless the quote says otherwise.',
      'Full payment is taken upfront by card. We order your glass once you have paid.',
      'The price you accept is the price you pay. No VAT is charged, as Custom Showers is not VAT registered.',
    ],
  },
  {
    title: 'Delivery and damage',
    text: [
      "Delivery is kerbside, so please have help ready to carry the glass in. We'll tell you the expected lead time when you order, and keep you updated if it changes.",
      "Please check the glass when it arrives and tell us within 48 hours, with photos, if anything is damaged or not as ordered. We'll replace it free of charge. Telling us later does not take away your statutory rights.",
      'Please check everything before your fitter starts. The goods are at our risk until they are delivered to you, and your responsibility after that.',
    ],
  },
  {
    title: 'Fitting and care',
    text: [
      'Your own fitter installs the shower. We are not responsible for damage caused after delivery by fitting, other trades, knocks, building movement, alterations or unsuitable cleaning products.',
    ],
  },
  {
    title: 'What to expect from frameless glass',
    text: [
      'Frameless showers are not fully watertight. Small gaps around hinges and fittings are normal, and a little water may escape. Waterproofing, floor falls and drainage are the responsibility of whoever builds the bathroom.',
    ],
  },
  {
    title: 'Faulty goods and your rights',
    text: [
      "Any manufacturer's warranty on the glass or hardware is in addition to your legal rights. It does not cover normal wear and tear or misuse.",
      'Nothing in these terms limits your rights under the Consumer Rights Act 2015, including if the glass or hardware is faulty, not as described, or not made to the measurements you gave.',
    ],
  },
  {
    title: 'Our liability',
    text: [
      'Where the law allows, we are not liable for indirect or consequential loss, and our liability is limited to the value of the goods supplied. We are not liable for delays caused by events beyond our reasonable control.',
    ],
  },
  {
    title: 'Governing law',
    text: ['These terms are governed by the laws of England and Wales.'],
  },
];

/** The same terms as plain text, for the download. */
export const TERMS_TEXT = [
  `TERMS OF SALE\nCustom Showers — Last updated: ${TERMS_UPDATED}`,
  ...TERMS_SECTIONS.map((s, i) =>
    [`${i + 1}. ${s.title}`, ...(s.text ?? []), ...(s.points ?? []).map((p) => `- ${p}`), ...(s.after ?? [])].join('\n')
  ),
].join('\n\n');
