# Topshelf Merch Production Board (proof of concept)

A branded production board for Topshelf Merch that runs on Netlify from this GitHub repo.
Today it reads static data (`data/orders.json`). Later it switches to a live ManageOrders API
or OnSite ODBC feed without changing the screens.

## What's in it

| Section | What it shows | Who it's for |
|---|---|---|
| Overview | KPIs, role focus notes, 10-day capacity heatmap, backlog vs. capacity, blockers, needs-attention list | Everyone |
| Production plan | Departments down the side, workdays across, A/B shift load bars, -/+ staffing per day, auto-planned jobs | Production manager |
| Suggested runs | Run sheet per department and shift for any day, same-customer batching, open capacity and which blocked orders would fill it, printable | Department leads |
| Queue | Searchable, sortable, filterable order list with CSV export | Production, CSR |
| Ship dates | Past due plus the next 10 workdays by requested ship date | Sales / CSR |
| Departments | Every open order per department grouped by stage | Leads |
| Reports | Late and at-risk, backlog vs. capacity, blockers, rep book, top customers, ship-date aging (each exports CSV) | Leadership |
| Capacity | Usual staffing, hours per machine, rush reserve, finish-by lead, planning window, days off | Production manager |

Also included:
- **View as** role switcher (Leadership, Production manager, Department lead, Sales / CSR, Floor TV) and a rep filter.
- **Presentation mode**: press `P` or click Present. Auto-advances every 15 seconds. Arrow keys move, Esc exits. Floor TV role opens it automatically.
- **Ask the board** chat: answers from board data out of the box. Add a Gemini key and it upgrades to an AI assistant grounded in the same data.

Deep links: `?role=tv` (TV mode), `?role=dept&dept=Embroidery`, `?present`.

## Planning rules (same as the current board)
- Finish-by = ship date minus 2 workdays.
- Auto-plan fills each shift to 85% (15% rush reserve).
- Not-ready orders start 2 workdays out and show striped.
- Dec 24 is a half day and Dec 25 is closed.
- Capacity is machine-hours: machines running x hours per machine per shift.

## Files
```
index.html                    page layout
styles.css                    Topshelf branding and layout
app.js                        all board logic (planner, views, reports, presentation, chat)
data/orders.json              static seed data (80 orders from the Dec 17 ManageOrders pull)
assets/tsm-logo.svg           Topshelf blue/white logo
netlify.toml                  Netlify settings and /api/* routing
netlify/functions/chat.js     AI chat (Gemini), optional
netlify/functions/orders.js   placeholder for the live order feed
```

## Set up (browser only)
1. GitHub: create a new repo (for example `tsm-production-board`). Upload every file above, keeping the folder paths.
2. Netlify: Add new site > Import an existing project > GitHub > pick the repo. Leave the build command empty. Publish directory is `.` (already set in `netlify.toml`). Deploy.
3. Optional AI chat: Netlify > Site configuration > Environment variables > add `GEMINI_API_KEY` with your Google AI key. Redeploy. The chat header changes to "AI assistant".

## Going live later
1. Fill in `fetchLiveOrders()` in `netlify/functions/orders.js` so it returns the same shape as `data/orders.json`.
2. In `app.js`, change `dataSource: "static"` to `dataSource: "api"`.
3. Keep all credentials in Netlify environment variables. Never put sign-ins or passwords in this repo.
4. Follow the ShopWorks ODBC rules: filtered queries only and pulls spaced several minutes apart.

## Data notes
Order #, customer, department, pieces, hours, stage and waiting-on come from the board's Dec 17 pull.
Ship dates are finish-by + 2 workdays (estimated where the board didn't show a finish-by).
Rep and ordered date are demo values until the live feed is connected.
