// Run in a second, empty sandbox so that the expected balances are absolute.
import assert from "node:assert/strict";

export async function runReviewCases({ apiFetch, token, creditCustId, parentId, dbQuery }) {
  const call = async (route, body, key, method, status) => {
    const result = await apiFetch("/api/" + route, token, {
      method: method ?? (body ? "POST" : "GET"), body,
      headers: key ? { "Idempotency-Key": key } : {},
    });
    assert(status ? result.status === status : result.ok, route + " " + result.status + " " + JSON.stringify(result.data).slice(0, 300));
    return result.data;
  };
  const cash = async expected => assert.equal((await call("register/preview")).netCash, expected, "register cash");
  const profit = async expected => assert.equal((await call("finance/daily-report")).netProfit, expected, "net profit");
  const open = async openingFloatLyd => (await call("register/sessions/open", { openingFloatLyd, vaultId: 1 })).session.id;
  const close = async (session, countedCashLyd) => {
    const result = await call("register/sessions/" + session + "/close", { countedCashLyd });
    assert.equal(result.session.differenceLyd, 0);
  };
  const pack = await call("products/" + parentId + "/packagings", {
    packageName: "Five", barcode: "6281009988776", containedUnits: 5, salePriceLyd: 500,
  });
  const first = await open(0);
  const body = {
    customerId: creditCustId, type: "Standard", sessionId: first, paidLyd: 500, paymentMethod: "MULTI",
    payments: [{ paymentMethod: "CASH", amountLyd: 300 }, { paymentMethod: "BANK_CARD", amountLyd: 200 }],
    items: [{ productId: parentId, quantity: 1, unitPriceLyd: 500, packagingId: (pack.packaging ?? pack).id }],
  };
  const key = "phone-carton-test-01";
  const sale = await call("invoices", body, key);
  assert.deepEqual(await call("invoices", body, key), sale);
  await call("invoices", { ...body, paidLyd: 100 }, key, "POST", 409);
  assert.equal((await call("invoices")).length, 1);
  assert.equal((await call("products/" + parentId)).stock, 5);
  const day = await call("register/preview");
  assert.equal(day.bankCard, 200);
  await cash(300);
  assert.equal((await call("mobile/overview")).today.cashSalesLyd, 300);
  assert.equal((await call("mobile/report?period=today")).grossProfitLyd, 150);
  assert.equal((await call("reports/daily-summary")).grossProfitLyd, 150);
  await profit(150);
  assert.equal((await call("register/closures", { date: day.date, actualCash: 300 })).difference, 0);
  await close(first, 300);
  const second = await open(500);
  const path = "invoices/" + sale.id;
  const detail = await call(path);
  const ret = { items: [{ itemId: detail.items[0].id, returnQty: 1 }] };
  const sendReturn = () => call(path + "/returns", ret, "phone-return-test-01");
  assert.equal((await sendReturn()).refundedLyd, 500);
  assert.equal((await sendReturn()).refundedLyd, 500);
  assert.equal((await call("products/" + parentId)).stock, 10);
  const metrics = (await call("register/active-session")).liveMetrics;
  assert.equal(metrics.cashRefundsLyd, 500);
  assert.equal(metrics.expectedCashLyd, 0);
  await close(second, 0);
  await cash(-200);
  await profit(0);
  console.log("PASS split cash, cross-shift refund, carton cost and replayed sale/return");

  // Reproduce the old carton representation in a real v1.0 backup.
  const legacy = await call("backup");
  legacy.version = "1.0";
  delete legacy.counts;
  delete legacy.data.writeReceipts;
  for (const line of [...legacy.data.invoiceItems, ...legacy.data.invoiceReturnItems]) {
    delete line.piece_cost_lyd;
    delete line.piece_cost_usd;
    line.unit_cost_lyd = 70;
    line.unit_cost_usd = 10;
  }
  legacy.data.invoiceReturns[0].cost_lyd = 70;
  await call("backup/import", legacy);
  await call("backup/import", await call("backup"));
  assert.equal(dbQuery("SELECT unit_cost_lyd AS cost FROM invoice_items")[0].cost, 350);
  assert.equal(dbQuery("SELECT cost_lyd AS cost FROM invoice_returns")[0].cost, 350);
  await profit(0);
  await call(path, undefined, undefined, "DELETE");
  await cash(0);
  const third = await open(0);
  const cashSale = await call("invoices", {
    ...body, sessionId: third, paymentMethod: "CASH", payments: [{ paymentMethod: "CASH", amountLyd: 500 }],
  });
  await close(third, 500);
  const fourth = await open(500);
  const line = (await call("invoices/" + cashSale.id)).items[0];
  await call("invoices/" + cashSale.id + "/returns", { items: [{ itemId: line.id, returnQty: 1 }] });
  await close(fourth, 0);
  await cash(0);
  await profit(0);
  const expense = await call("finance/expenses", { amountLyd: 25, vaultId: 1, category: "other", description: "expense test" });
  await cash(-25);
  await profit(-25);
  const payment = () => call("customers/" + creditCustId + "/payments", {
    amountLyd: 50, paymentMethod: "CASH", vaultId: 1,
  }, "phone-payment-test-01");
  const [a, b] = await Promise.all([payment(), payment()]);
  assert.equal(a.id, b.id);
  assert.equal((await payment()).id, a.id);
  await cash(25);
  await profit(-25);
  await call("finance/expenses/" + expense.id, undefined, undefined, "DELETE");
  await cash(50);
  await profit(0);
  const small = await call("invoices", { customerId: creditCustId, paidLyd: 98, paymentMethod: "CASH",
    items: [{ productId: parentId, quantity: 1, unitPriceLyd: 98 }] });
  await cash(148);
  await call("invoices/" + small.id, undefined, undefined, "DELETE");
  await cash(50);
  await profit(0);
  console.log("PASS legacy cost upgrade, expense, payment replay, invoice cancellation");

  await call("invoices/" + cashSale.id, undefined, undefined, "DELETE");
  dbQuery("WITH RECURSIVE seq(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM seq WHERE x < 65) " +
    "INSERT INTO invoices(customer_id,type,total_lyd) SELECT ?, CASE WHEN x=65 THEN 'Proforma' ELSE 'Standard' END, 98 FROM seq", [creditCustId]);
  const newest = dbQuery("SELECT MAX(id) AS id FROM invoices")[0].id;
  const page = await call("mobile/invoices");
  assert.equal(page.length, 60);
  assert.equal(page[0].id, newest);
  assert.equal(page.at(-1).id, newest - 59);
  const rest = await call("mobile/invoices?offset=60");
  assert.equal(rest.length, 5);
  assert.equal(rest.at(-1).paidLyd, 50);
  assert.equal((await call("mobile/invoices?salesOnly=1&limit=1"))[0].id, newest - 1);
  assert.equal((await call("mobile/invoices?q=" + (newest - 64)))[0].id, newest - 64);
  await call("mobile/invoices?limit=101", undefined, undefined, "GET", 400);
  console.log("PASS newest-first history, search, limits, quote exclusion and FIFO");

  dbQuery("WITH RECURSIVE seq(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM seq WHERE x < 9935) " +
    "INSERT INTO invoices(customer_id,total_lyd,paid_lyd) SELECT ?,98,98 FROM seq", [creditCustId]);
  const pages = await Promise.all([call("mobile/invoices"), call("mobile/invoices?salesOnly=1")]);
  for (const rows of pages) {
    const bytes = Buffer.byteLength(JSON.stringify(rows));
    assert.equal(rows.length, 60);
    assert(bytes < 65536, "Response should stay bounded with 10,000 headers");
    console.log("PASS 10,000 invoices, 60 recent rows, " + bytes + " response bytes");
  }
}
