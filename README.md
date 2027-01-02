# os-sanya

OS database for professional salons – overdue reminders, full OS statements and WhatsApp send queue for Sanya Pharma (O3 Plus, Wella) and Shivit Corporation (Defab).

Live at https://os.sanyapharma.com

- Single-file app (`index.html`), no build step.
- Data is stored in Firebase Realtime Database under `salonos/v1` (reports, sent, settings). No party data is kept in this repo.
- Upload the SwilERP "Agewise/Partywise/Billwise Outstanding" PDFs from the Update data tab; each upload replaces that brand's data.

## v1.2 (04 Dec 2026) – Marico budget
- New users: Rahul Raj sees only the **Marico budget** and **NOC** tabs; Nihit sees all tabs; Manish sees the salon tabs.
- Marico budget ledger (Firebase `marico/v1`): add/edit/delete income (Marico CN, CN no. required) and expenses, attach documents (stored in the database, up to 1.5 MB each), running balance, year/type filters, Excel download.
- Upload the Marico CSNG CN/DN dump: new Manual / Other Service Claim CNs are listed to add as income or as not-in-budget; pending, no-CN-number and amount-mismatch lines are shown; other claim types are summarised.
- One-time import of the opening ledger Excel. No ledger data is kept in this repo.

## v1.3 (04 Dec 2026) – NOC tracker, 500 KB documents, CN date
- NOC tab: CFA shortage / damage / saleable & low-shelf-life returns / L&D / invoice-cancellation claims with status, Marico CN no. & date, follow-up date, documents and Excel download (Firebase `marico/v1/noc`). Opening draft built from depot mails since Apr-25.
- Documents are kept under 500 KB: photos are re-compressed, larger PDFs are rebuilt from page images; other files over 500 KB are refused.
- Marico budget entries carry a CN date (shown in the list and in the Excel download).

## v1.9 (06 Dec 2026) – Mail follow-ups (Nihit only)
- New **Mail follow-ups** tab: Gmail threads labelled `FollowUp` in rb@sanyapharma.com and sanya.pharma@gmail.com, one section per account (Firebase `mailfu/v1`).
- Each thread must be assigned **Manual** (flagged Due after 7 days, you send) or **Auto** (sent after 7 days of silence, weekdays 10am–6pm IST, max 5, pauses if the party replies). Nothing is sent before assignment.
- *Prepare reminder* reads the trail + attachments (PDF, images, Excel) with Gemini and drafts the mail; falls back to a standard reminder. Sent as reply-all in the same thread with the account's Gmail signature, re-attaching our last attachments.
- Mark closed (with note) moves the thread to the `FollowUp-Closed` label; reopen available. WhatsApp PNG of open follow-ups.
- Sending works through `mail-bridge/Code.gs` (Google Apps Script web app, one per Gmail account). Bridge URL + secret are saved per device (Setup), never in this repo.

## v1.34–1.35 (24 Dec 2026) – Airplaza OS register
- New **Airplaza** group: **OS – Bihar** (vendor 217706; Nihit, Manish, Rahul, Ved – full edit) and **OS – CG** (vendor 221499; Nihit, Pintu). Firebase `airplaza/v1`.
- One line per invoice: PO, invoice, GE (from the discrepancy-note PDF), qty DN, GRC, rate diff (wrong-margin note, else Inv − GRC − DN, flagged), Airplaza CN, Sanya CNs (several), final diff, Paypro payments, open in books, status bucket, days, documents, remark/follow-up.
- Status buckets: Kumud CN asked · PI error · GRC done payment pending · GE done GRC pending · CN to issue · No GE/GRC (POD / reversal) · Short paid · Closed.
- GE keyed with a wrong invoice no. is re-linked by PO (GRC) or invoice amount and flagged.
- **✉ Scan mail** (devices with the rb@ bridge set up) reads rb@sanyapharma.com from 01-Apr-2024 through `mail-bridge/Code.gs` actions `apList` / `apGet` (bridge v2 – redeploy needed) and parses the PDFs in the browser; evidence PDFs of open items are saved (≤500 KB). System OS (Excel/CSV) upload and Excel download.
- v1.35: CN asked = latest Kumud ask per invoice (repeat reminders flagged, not added).

## v1.38 (26 Dec 2026) – Airplaza register: delivery confirmations, FY split, brands
- Reads Vishal "Confirmation on delivery of goods" mails (doc type `gec`) as gate entries; GE records merged per gate entry (confirmation + discrepancy note).
- Invoice series that restart each FY (GSS…, WS…) are split per FY; payments go to the latest instance dated on/before the payment.
- Brand from invoice prefix (HELIN Reckitt, GSS/WS McNroe, EJWA Colgate, DIBL Dabur, MLB Marico); Paypro "B.N-" wrapped invoice numbers fixed; flag "Paid more than invoice amount".
- mail-bridge v3: apGet uses the Gmail advanced API (higher limits); manifest adds script.send_mail.

## v1.39 · 26 Dec 2026 – Airplaza margin DN & claim route
- New Firebase node `airplaza/v1/mmap`: one row per Vishal "Wrong Margin by Vendor" DN line from Nihit's Invoice Map (Consol Margin Issue tracker, DNs up to 03.11.2026). Matched on gate entry first, then invoice no.
- Rate diff now comes only from the margin DN (rate part = DN − Qty CN) and shows the DN no. The computed Inv − GRC − DN is shown greyed as "GRC gap (check)" and no longer adds to Airplaza CN / CN to issue.
- Claim route tag on each margin-DN invoice: B (brand claim), A (Airplaza reversal), BA, I (ignored/settled), P (CG pending), N (margin DN mail, no claim yet), G (GRC gap, no margin DN). Filter + Excel columns + Summary sheet section.
- Kumud's 18-Dec CN list stored as `inv/{key}/ask` (counts as CN asked); Manish's 24-Dec CN copies loaded as Sanya CNs with the PDF attached (compressed). "CN vs Kumud ask" status: matches / short / more.
- FY split fixed: only series that restart every FY (GSS, WS, HELIN) split by GRC date; DIBL/MLB invoices are no longer split when the GRC or payment falls in the next FY.

## v1.40 · 26 Dec 2026
- Airplaza reversal asked (from the margin DN Invoice Map) is treated as disputed: excluded from Airplaza CN / Final diff / CN to issue, shown as "reversal pending" (KPI, detail sheet, Excel column).

## v1.41 · 28 Dec 2026 – BE margin calculator
- New page `/margin/` (`margin/index.html`): brand category, scheme, customer discount and qty give the live margin on MRP, net result, maximum discount and working (buy all pcs, sell all pcs, FOC / CN back from BE).
- Opens for anyone with the link (no login, not indexed by search engines). Linked from the BE group for Nihit, Manish and Nitish. v1.42: anyone with the link can edit / add schemes; delete only for the Nihit, Manish and Nitish logins. Every change keeps the old version in `bemargin/v1/log`.
- Schemes and margin rates are in Firebase `bemargin/v1` (`cfg`, `schemes`), not in this repo.

## v1.46 · 02 Jan 2027 – BE margin calculator: Sanya and Shivit separately
- `/margin/` now also shows Sanya (super), Shivit (DB) and total profit side by side, for the selected discount and for every discount. Sanya earns only on pcs billed to Shivit; the two always add up to the combined net result.

## v1.47 · 02 Jan 2027 – BE margin calculator: working of CN and recovery, best scheme table
- New table **Best scheme**: ranks all schemes of the selected category at the selected discount.
- The working and Best scheme tables are collapsed by default; links in the net cost and sale tables open them. The saved image includes only open tables.
- `/margin/` shows how the flat / kit CN or the BE recovery is worked out, only for the scheme types where it applies. Sections are numbered automatically, and the working is also in the saved image.
