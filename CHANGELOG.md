# Version history: website and dashboard

One entry per version, newest first. Each version has a branch with the same name (`app-1.4`, `app-1.3`, ...) here and in the till app repository.

## 1.5 (1 January 2027): each company picks its own colours
- New Colours page for the owner: main, background and text colour, with a live preview. The whole dashboard follows them, for everyone in that company.
- Black and green stays the default, and one button goes back to it.
- Any colours can be saved. Hard-to-read ones show a warning, and the way back always stays readable.
- The till app receives the company's colours with its settings.
- Database: run migration `0025_company_colours` before deploying this version.
- Not on the live site yet.

## 1.4 (1 January 2027): full-width black-and-green dashboard
Black and green is now the default look.
- The dashboard fills the whole screen. Pages no longer sit in a narrow column in the middle.
- Home has a 7-day sales chart with the best day in green, and the top 5 products, in place of the plain link boxes. Point at a bar for that day's total, or click it to open the day's report.
- Home's three figures always show, with thousands separators (1,482.50).
- Every item in the side menu has an icon.
- The New product and Edit product forms stay narrower so the text boxes are easy to use.

## 1.3 (29 December 2026): black-and-green design
- New black-and-green look for the dashboard, sign-in and sign-up pages, matching the SnakeCodes website.

## 1.2 (27 December 2026)
- No website changes. This version redesigned the till app.

## 1.1 (23 December 2026): first live version
- Redesigned dashboard, sign-in and sign-up pages (navy and coral), with faster page changes.
- New companies need approval, and the master panel has its own sign-in.
- Security updates, including Next.js 16.5.3.
- Forms work behind CloudPanel and Cloudflare.
