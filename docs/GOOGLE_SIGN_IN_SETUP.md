# Setting up "Continue with Google"

The button (ADR 0107) stays hidden until the server has its Google credentials. This is done once,
in the [Google Cloud console](https://console.cloud.google.com/).

Use a **new project**, not the one for bank emails. That one has the *Personal* audience, which lets
only its owner in and can't be changed later. Everyone else would be refused.

1. Create a project, for example "Budget Planner sign-in".
2. **Google Auth Platform**: fill in the app name and support email, and choose the audience **External**.
3. **Data access**: add nothing beyond `openid` and `email`, and do not enable the Gmail API here.
   With only these, there is no warning screen, no list of test users and no yearly security assessment.
4. **Audience > Publish app**, so its status is *In production*.
5. **Clients > Create client > Web application** (Android uses this one too). Authorised redirect URI:
   `https://budget-planner-mu-plum.vercel.app/api/auth/google/callback`
   (for local development also `http://localhost:3000/api/auth/google/callback`, with
   `APP_URL=http://localhost:3000` in `.env`).
   Copy the client ID and secret now: Google shows the full secret only once.
6. In Vercel, **Settings > Environment Variables**, Production only, add `GOOGLE_SIGNIN_CLIENT_ID` and
   `GOOGLE_SIGNIN_CLIENT_SECRET`, then redeploy. Never put the secret in the repository or in a chat.

A logo on Google's page is optional and needs Google's brand verification.

Bank emails for other people are a separate step: `gmail.readonly` is a restricted permission, so
that project would have to be External and pass Google's verification and a yearly security assessment.
