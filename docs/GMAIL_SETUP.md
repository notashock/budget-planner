# Setting up bank emails (Gmail)

Bank emails (ADR 0105) stay hidden until the server has Google credentials. This is done once,
by the owner, in the [Google Cloud console](https://console.cloud.google.com/).

1. Create a project, for example "Budget Planner", with the Google account whose mail will be read.
2. **APIs & Services > Library**: find **Gmail API** and enable it.
3. **Google Auth Platform**: fill in the app name and support email, and choose the audience:
   - **Personal** (also called Personal Mode): only the account that created the project can connect. No verification, no
     warning screen, and access doesn't run out after a week. It can't be changed later.
   - **External**: for other people too. In *Testing*, access runs out after 7 days and each person
     has to be listed. *In production* without verification shows a warning, for at most 100 people.
4. **Clients > Create client > Web application**. Add this authorised redirect URI:
   `https://budget-planner-mu-plum.vercel.app/api/v1/gmail/callback`
   (for local development also `http://localhost:3000/api/v1/gmail/callback`, with
   `APP_URL=http://localhost:3000` in `.env`).
   Copy the client ID and secret now: Google shows the full secret only once.
5. In Vercel, **Settings > Environment Variables**, Production only, add `GOOGLE_CLIENT_ID` and
   `GOOGLE_CLIENT_SECRET` with the values from step 4, then redeploy. Never put the secret in the
   repository or in a chat.
6. In the app: You > Detected transactions > Connect (web), or Settings > Bank emails (Android).

To stop: Disconnect in the app, or remove the app at <https://myaccount.google.com/connections>.
