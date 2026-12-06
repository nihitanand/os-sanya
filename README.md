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
