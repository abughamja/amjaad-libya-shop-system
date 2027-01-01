/**
 * How a receipt fits its paper. The page is the printer's own (desktop-app/receipts.js): an "80 mm" printer
 * prints 72 mm, and 58 mm paper 48 mm. So a receipt takes the width there is, up to 70 mm, in the middle.
 * A driver left on A4 still prints with the same narrow head, which starts at the left of that page.
 */
export const RECEIPT_FIT_CSS =
  "body{margin:0 auto;width:100%;max-width:70mm;}svg{max-width:100%;height:auto;}@media (min-width:110mm){body{margin:0 auto 0 4mm;}}";

/** The browser's own print window: no page margins, a receipt has its own. */
export const RECEIPT_PAGE_CSS = "@page{margin:0;}";
