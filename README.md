# os-sanya

OS database for professional salons – overdue reminders, full OS statements and WhatsApp send queue for Sanya Pharma (O3 Plus, Wella) and Shivit Corporation (Defab).

Live at https://os.sanyapharma.com

- Single-file app (`index.html`), no build step.
- Data is stored in Firebase Realtime Database under `salonos/v1` (reports, sent, settings). No party data is kept in this repo.
- Upload the SwilERP "Agewise/Partywise/Billwise Outstanding" PDFs from the Update data tab; each upload replaces that brand's data.
