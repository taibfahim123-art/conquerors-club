# Achievers’ Club · Manikganj

Monthly leaderboard for the bKash Manikganj territory: DSO, DSS team and OM scores, built from the daily reports.
It's a static site on GitHub Pages, with the data stored in Supabase behind locked tables.

Live site (after step 5): `https://taibfahim123-art.github.io/achievers-club-manikganj/`
Admin page: `…/achievers-club-manikganj/admin.html`

## How it works

| Piece | What it does |
|---|---|
| `admin.html` | You sign in, drop in the daily Excel reports, check the numbers, then publish. Files are read **in your browser**. Only the computed scores go to Supabase, never the raw files. |
| `engine.js` | Turns the reports into one month snapshot (see *Data mapping* below). Also holds the scoring rules. |
| `index.html` | Login (ID + 6-digit PIN), then the leaderboard. |
| `supabase/migrations/…sql` | Tables, locked with RLS, plus the only functions the site can call. |

**Security**
- No table can be read with the public key. All tables have RLS on with no policies, and `anon` has no grants.
- People log in with their ID and a 6-digit PIN. PINs are stored as bcrypt hashes. Five wrong tries locks that ID for 15 minutes.
- The leaderboard data sent to the browser has **every wallet number removed**: RA and MA wallets are stripped on the server.
- Only Supabase Auth users listed in `ac_admins` can publish data or reset PINs.
- This repo contains **no business data**. Never commit the Excel files or the PIN CSV.

Login IDs:

| Who | Login ID |
|---|---|
| DSO | RA wallet number (01XXXXXXXXX) |
| DSS | DSS ID from the target file (e.g. DSOSUP083-1845) |
| OM | Distributor MA wallet number |
| Territory manager | `MANIKGANJ-TM` |

## One-time setup

1. **Run the SQL.** Supabase → SQL Editor → paste all of `supabase/migrations/20261108_achievers_club.sql` → Run. It's safe to run again later, and it doesn't touch other tables or functions in the project.
2. **Create your admin login.** Supabase → Authentication → Users → *Add user* → enter your email and a strong password, and tick *Auto confirm*.
3. **Turn off public sign-ups.** Authentication → Sign In / Providers → turn off *Allow new users to sign up*. Admin access also needs step 4, but this keeps the user list clean.
4. **Make that user an admin.** In the SQL Editor:
   ```sql
   insert into public.ac_admins (user_id, email)
   select id, email from auth.users where email = 'YOUR_ADMIN_EMAIL';
   ```
5. **Turn on GitHub Pages.** Repo → Settings → Pages → *Deploy from a branch* → `main`, folder `/ (root)` → Save.
6. `config.js` already holds the project URL and the **publishable** key. Never put a `service_role` or secret key there.

## Every day (or whenever reports arrive)

1. Open `admin.html` and sign in.
2. Drop in these 7 reports (the Live Agent Service report is optional and not scored):
   RA/DSO/DSS Target uploader · Daily Transaction Report (Agent wise) · Daily Acquisition Report (Agent wise) · Assisted Bill Pay (Agent wise) · A2M Report · D2C Report · Savings Referral Report.
   File names don't matter; each report is recognised by its column headers.
3. Click **রিপোর্ট যাচাই করুন**, check the totals, warnings and top 5, then **লিডারবোর্ডে প্রকাশ করুন**.
4. The first time each person appears, they get a PIN. It is shown **once**: download the CSV and give each person their own PIN privately.
   Uploading again in the same month replaces that month and keeps everyone's PIN.
   People missing from the newest upload lose access automatically.

Forgotten PIN: Admin → *লগইন ও পিন* → *নতুন পিন দিন*. People can also change their own PIN from the leaderboard.
Team names and colours: Admin → *টিমের নাম*.

## Data mapping

| KPI | Achievement source | Target source |
|---|---|---|
| TRX | Transaction report: MTD CI AMT + MTD CO AMT, per RA | Target file → Transaction |
| REG | Acquisition report: MTD Registration, per RA | Target file → Registration |
| UBP | Bill pay report: MTD count, per agent → RA (LMTD used for growth) | Target file → Bill Pay |
| SAV-VOL | Savings report detail: instalment volume of new-customer accounts, per agent → RA | Target file → Savings New Customer |
| SAV-CNT | Savings report detail: count of new-customer accounts | MA-wise *Total New Customer Count Target*, split across each MA's DSOs by their SAV-VOL target |
| A2M | A2M report TRX_AMT, per agent → RA | Target file → A2M |
| BZP (OM only) | A2M + D2C amount | Target file → A2M |

Agents are linked to their RA through the Daily Transaction Report. DSS team targets come from the **DSS** sheet of the target file.
Not used: Agent Performance and Remittance Count targets (no matching report), and the Live Agent Service report.

**Scoring** is the same as Gazipur Central (`LEVELS` in `engine.js`). MTD targets are prorated to the report date; TTL targets use the full month.

| Level | TRX | REG | SAV-VOL | SAV-CNT | UBP | A2M/BZP |
|---|---|---|---|---|---|---|
| DSO | 30 (cap 130%) | 30 (150%) | 10 (200%) | 10 (200%) | 20 (200%) | – |
| DSS | 30 | 20 | 10 (130%) | 10 (220%) | 25 | 5 (110%) |
| OM | 30 | 20 | 5 (110%) | 5 (150%) | 20 | 20 |

## Credits
Excel parsing by [SheetJS Community Edition](https://sheetjs.com) 0.18.5, vendored in `vendor/` (Apache-2.0).
