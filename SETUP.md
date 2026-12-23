# Switching on real logins (Firebase)

About 15 minutes. You need a Google account. The free Spark plan is enough.

1. Go to https://console.firebase.google.com and click **Create a project**. Name it, for example `fremont-tasks`. You can turn Google Analytics off.
2. **Build > Authentication > Get started.** Under Sign-in method, pick **Email/Password**, switch it on and save.
3. **Build > Firestore Database > Create database.** Pick a location close to the team (for example `me-central2` Dammam or `europe-west1`), then **Start in production mode**.
4. In Firestore, open the **Rules** tab. Delete what is there, paste everything from `firestore.rules` in this repo, then click **Publish**.
5. **Project settings** (gear icon) > **Your apps** > the web icon `</>`. Register the app (no hosting needed). Firebase shows a `firebaseConfig` block.
6. Open `js/config.js` and replace `export const firebaseConfig = null;` with that block, for example:

   ```js
   export const firebaseConfig = {
     apiKey: 'AIza...',
     authDomain: 'fremont-tasks.firebaseapp.com',
     projectId: 'fremont-tasks',
     storageBucket: 'fremont-tasks.appspot.com',
     messagingSenderId: '...',
     appId: '1:...:web:...',
   };
   ```

   These values are safe to publish. The security rules from step 4 protect the data.
7. **Authentication > Settings > Authorized domains.** Add `roystan-passanha.github.io` (or wherever the site is hosted).
8. Open the site and use **Create account** with your own email. You will see "Waiting for approval".
9. Make yourself the first admin: in **Firestore Database > Data > users**, open your document and change `role` to `admin` and `status` to `active`. Reload the site.
10. From now on, new people sign up themselves and you approve them under **People**, choosing their role.

## Notes

- To make someone a project manager, set their role to "Project manager" under People.
- Switching someone off blocks them from all data straight away.
- Forgotten passwords: delete the user in Authentication and their document in Firestore, then they sign up again. A "forgot password" email can be added later.
