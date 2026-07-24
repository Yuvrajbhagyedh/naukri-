# Naukri Profile Refresher

Keeps your Naukri profile looking "recently active" for recruiter search ranking by
automatically re-saving your name and re-uploading `resume.pdf` on a schedule.

## First-time setup

1. **Test it locally first** (recommended, since Naukri's edit-profile modal structure
   is guessed defensively and hasn't been verified against a live login):
   ```
   npm install
   npx playwright install chromium
   set NAUKRI_EMAIL=your@email.com
   set NAUKRI_PASSWORD=yourpassword
   set HEADLESS=false
   node refreshProfile.js
   ```
   Watch the browser window. Check `screenshots/` afterwards — if `name-edit-modal-opened.png`
   or `after-name-save.png` don't look right, the selectors in `refreshProfile.js`
   (`refreshName` function) need adjusting to match what you actually see.

2. **Push this folder to a private GitHub repo:**
   ```
   git init
   git add .
   git commit -m "Naukri profile refresher"
   git branch -M main
   git remote add origin <your-private-repo-url>
   git push -u origin main
   ```

3. **Add secrets** — on GitHub: repo → Settings → Secrets and variables → Actions → New repository secret:
   - `NAUKRI_EMAIL`
   - `NAUKRI_PASSWORD`
   - `NAUKRI_FIRST_NAME` (optional, defaults to "Yuvraj")
   - `NAUKRI_LAST_NAME` (optional, defaults to "K")

4. Done — it runs daily at 9:00 AM IST automatically (edit the cron line in
   `.github/workflows/refresh.yml` to change frequency/time). You can also trigger
   it manually anytime from the GitHub mobile app: repo → Actions → "Refresh Naukri
   Profile" → Run workflow.

## Notes

- Screenshots from every run are uploaded as a workflow artifact (Actions tab → the
  run → Artifacts) so you can confirm it's actually working, since there's no
  interactive output from a scheduled run.
- If Naukri ever shows a CAPTCHA or OTP prompt on login from GitHub's IP range, this
  will fail — check the artifact screenshots to confirm.
