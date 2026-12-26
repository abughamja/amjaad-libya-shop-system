// The invoice header stores MULTI. Its component payments are the source of
// truth for tender totals, even after a later cash refund. Older sales with no
// tender rows fall back to the gross paid amount frozen on the invoice.
export const tenders = `(
  SELECT i.id, i.created_at, i.session_id, i.exchange_rate,
    COALESCE(p.payment_method, i.payment_method) AS payment_method,
    COALESCE(p.amount_lyd, i.paid_lyd+i.refunded_lyd) AS paid_lyd,
    COALESCE(p.amount_lyd, i.paid_lyd+i.refunded_lyd) / COALESCE(NULLIF(i.exchange_rate,0),7.0) AS paid_usd,
    CASE WHEN p.id IS NULL OR p.id=(SELECT MIN(id) FROM invoice_payments WHERE invoice_id=i.id)
      THEN 1 ELSE 0 END AS first_line,
    (i.total_lyd+i.returned_lyd-i.paid_lyd-i.refunded_lyd) AS unpaid
  FROM invoices i LEFT JOIN invoice_payments p ON p.invoice_id=i.id
  WHERE i.type != 'Proforma'
)`;

// Expenses, debt collections and cancelled invoices already change the source
// totals. Their vault audit rows must never be posted a second time.
export const independentCash = `(source_kind IS NULL OR source_kind != 'document')`;
