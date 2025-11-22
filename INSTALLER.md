## macOS Installer

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Prepare assets (optional)**

   - Place dark/light icons, license, or other resources that should be bundled inside `build/`.
   - If you need a custom `dmg` background, add it as `build/background.png`.

3. **Build the app**

   ```bash
   npm run dist
   ```

   This runs `electron-builder --mac` and emits both a `.dmg` and `.zip` under `dist/mac/`. The `.dmg` is ready to ship, but you must sign it yourself if you want to distribute outside a controlled environment.

4. **Code signing + notarization (optional but required for App Store / Gatekeeper)**

   - Set `CSC_LINK`, `CSC_KEY_PASSWORD`, and `APPLE_ID` env vars before running the build, or configure `electron-builder` to point to your `.p12` and `.provisionprofile`.
   - For local testing you can skip signing; Gatekeeper will warn about unidentified developers unless you install via `sudo spctl --master-disable`.

5. **Distribution**

   - Distribute the `.dmg` or `.zip` from `dist/mac/`.
   - You can automate uploads by piping the artifacts into your release pipeline (GitHub Releases, etc.).

### Notes

- The installer currently does not include automatic updates.
- If you change the bundle ID, keep it in sync with `appId` in `package.json`.

