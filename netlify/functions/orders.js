// Live order feed placeholder.
// Today the board reads data/orders.json. When ShopWorks turns on the ManageOrders API
// (or the OnSite ODBC sync is in place), fill in fetchLiveOrders() below and set
// CONFIG.dataSource = "api" at the top of app.js. The board falls back to the static
// file whenever this function returns an error.
//
// Keep credentials in Netlify environment variables only. Never commit them to GitHub.
//
// Expected response shape (same as data/orders.json):
// { meta: { source, pulledAt, asOf }, orders: [ { no, cust, dept, units, estHrs, stage,
//   waiting: [..], due: "YYYY-MM-DD", ordered, rep, hold } ] }
//
// ShopWorks guidance to respect (ODBC Integration Guide): always filter queries
// (open orders, date range) and space out automated pulls to every few minutes or longer.

const json = (status, body) => ({ statusCode: status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(body) });

async function fetchLiveOrders() {
  // TODO: call the ManageOrders API or your ODBC sync endpoint here, map the
  // results to the shape above, and return { meta, orders }.
  return null;
}

exports.handler = async () => {
  try {
    const data = await fetchLiveOrders();
    if (!data) return json(501, { error: "Live order feed not connected yet" });
    return json(200, data);
  } catch (e) {
    return json(502, { error: e.message || "Order feed failed" });
  }
};
