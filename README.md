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
- NOC tab is a placeholder until the NOC tracker is built (v1.3).
