# Registration numbering setup

This feature uses the existing Supabase project and the existing `reservation-form-template.docx`. The original `RESERVATION FORM.docx` remains unchanged. Only the blank paragraph above the existing title in the generator copy receives the registration number.

## 1. Apply the database migration

In the Supabase project used by the website, open **SQL Editor**, create a new query, paste all of [`registration-system.sql`](registration-system.sql), and run it. This creates the shared sequence, registration records, immutable correction snapshots, audit events, row-level security policies, and the RPC functions used by the website.

On its first execution, the sequence starts at `0001`. Re-running the migration does not reset it. It uses a minimum width of four digits, so it continues as `10000` after `9999` rather than wrapping or reusing a number.

## 2. Authorize each admin account

The registration tables require the authenticated user's trusted `app_metadata.registration_admin` claim to be `true`. For each admin account, replace the sample emails with the exact emails in **Authentication → Users**, then run this in the SQL Editor:

```sql
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
    || '{"registration_admin": true}'::jsonb
where email in ('admin1@example.com', 'admin2@example.com')
returning id, email, raw_app_meta_data;
```

Check that each intended account is returned with `registration_admin: true`. Each admin must sign out and sign back in so Supabase issues a fresh token with the claim. Do not put a service-role key in the website. The migration uses the signed-in user's token and database policies for all browser requests.

To remove registration access from an account, run:

```sql
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) - 'registration_admin'
where email = 'admin@example.com';
```

## 3. Deploy the website files

Publish `index.html`, `admin-dashboard.js`, `admin-dashboard.css`, `reservation-form.js`, `registration-system.js`, `registration-system.css`, and the updated `reservation-form-template.docx` together. Keep the existing DOCX libraries in `vendor/` and the existing Supabase configuration as they are. The SQL and this guide are setup material; they are not executed by GitHub Pages.

For the Reservation History delete button, run [`reservation-history-delete.sql`](reservation-history-delete.sql) once in the same Supabase SQL Editor after the main registration setup. This adds only a protected database function; it does not create tables or change rental data. Deleting a reservation permanently removes that reservation and its saved versions and audit entries. The reference number remains consumed and is never reused.

## Data and numbering behavior

- The `create_registration` database function validates the required fields, reserves a sequence value, and inserts the registration under a unique request ID in one database transaction. Concurrent admins share this PostgreSQL sequence.
- Renter form data, the assigning admin's user ID and email, status, timestamps, and reprint count are stored centrally. No DOCX file is uploaded to Supabase.
- Correction snapshots and generated, corrected, voided, and reprinted actions are retained in their own tables. Tables have no browser delete or write grants; changes go through the protected RPC functions. An authorized admin can permanently delete an entire reservation and its linked history using the separate delete function.
- Voiding requires a reason and never removes a row or returns its number to the sequence.
- Reprinting logs the action and downloads the existing number with a `REPRINTED COPY` mark beside the number. Corrections keep the same number, retain the previous data version, and mark the document as a corrected version beside the number.
- If number reservation succeeds but template loading or document creation fails, the number and renter record remain in history. The admin can reprint it after resolving the issue; the number is never reclaimed.

If the migration or admin claim has not been applied, registration history and generation will show the Supabase access error. Rental and public catalog tables are not changed by this migration.
