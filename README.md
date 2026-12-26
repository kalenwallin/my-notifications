![MyNotifications cover art](.github/readme/cover.png)

# MyNotifications

Filter Android notifications on your phone and search your history on a Mac. Create, edit, pause or delete rules on either device. The phone syncs directly with the Mac over Tailscale.

![MyNotifications screenshots](.github/readme/screenshots.png)

## How it works

- The Expo app uses an Android NotificationListenerService and SQLite. Filtering continues offline. This requires a native build, so Expo Go cannot run it.
- Choose an entire app, any phrase, all phrases or none of the phrases. Start from a history entry to fill in its Android package and use the title and message as separate editable phrases. Remove either phrase with ×. A new rule matches any phrase by default. If that notification is still active, saving the rule dismisses it and marks it as matched. Normal notifications are dismissed after posting and may still make a sound. Android does not let apps dismiss ongoing notifications, so rules can snooze them for 24 hours instead. This is on by default for rules created from an ongoing notification.
- The TanStack Start dashboard and Node server use a local SQLite database. The dashboard listens on http://127.0.0.1:3019. The sync endpoint listens on the Mac's Tailscale IPv4 address at port 3028 and checks the phone's Tailscale IP and a bearer token. Tailscale provides transport encryption.
- While Android keeps the process running, the phone polls about every 30 seconds. New alerts and removals sync immediately. Pending phone changes take precedence on reconnect. Use Sync for an immediate refresh. Device sleep and battery restrictions can delay updates.

If the dashboard says **Check Tailscale on this Mac**, the Mac lacks its paired address or the sync port is unavailable. Run `tailscale status` even if macOS shows a connected VPN. USB alone does not carry sync traffic.

On Macs with the standalone Tailscale app, run `touch ~/.my-notifications/recover-tailscale` to enable startup recovery. If the sync address is still unavailable after ten seconds, the server checks once for a connected macOS Tailscale VPN with a stopped backend and the paired IP. Only then does it run `tailscale up` with existing preferences. Remove that file to disable recovery.

## Active notifications

History pins active notifications first. Select **Active** to see only the latest known notification shade contents. The Mac shows the last synced state. When the listener reconnects, it reconciles the Android snapshot without replaying dismissal rules. Removed notifications remain searchable in history.

Repeated posts with the same Android key and content share an entry while active. Changed messages retain their own history. Samsung charging countdowns update in place. For older builds without notification keys, the list groups consecutive unmatched Samsung charging updates within two minutes of each other. Gmail also posts a group header that copies a lone email, so the list shows only one of the two. Original rows and FilterBox imports remain intact.

Tap a notification in the Android app and choose **Open** to go where the original would have taken you, even if it was dismissed. Android only lets the app keep these links in memory, so it holds the most recent 200 until its process restarts. Active notifications get theirs back when the listener reconnects. For anything older, Open launches the app that sent it.

## Mac notifications

MyNotifications.app sits in the menu bar and shows phone notifications in macOS once your rules have run, so filtered ones never appear. Clicking, closing or clearing one on the Mac dismisses it on the phone, and removing it on the phone removes it from the Mac. Open the dashboard from the menu bar icon. If the server or phone is unreachable, dismissals wait until it returns.

If the phone hasn't synced for 15 minutes while the Mac is awake, the Mac shows one warning and adds a "!" to the menu bar icon. Both clear at the next sync. The usual cause is Tailscale being disconnected on either device.

Ongoing notifications such as media, downloads and calls in progress stay on the phone. So do group headers. Notifications from silent channels arrive without a sound. The app needs the server below.

```sh
mac/build.sh
```

This needs Xcode. It installs to /Applications, opens at login and asks for notification permission on first launch. It signs with your Apple Development certificate if there is one. If you have several, put `SIGN_IDENTITY=<hash>` in `mac/signing.local`. For notifications that stay on screen until dismissed, choose the persistent alert style in its notification settings.

Exempt the Android app from battery optimization so alerts arrive while the phone sleeps. Use its battery settings, or run the following.

```sh
adb shell dumpsys deviceidle whitelist +com.kalenwallin.mynotifications
```

## Icons and images

History shows each app's icon plus the avatar, album art or picture attached to a notification. The phone copies images when a notification arrives because Android removes them with it. App icons also apply to older entries while the app remains installed. Older pictures cannot be recovered. Copies are WebP files of at most 1024 pixels, kept in app-private storage on Android and in ~/.my-notifications/images on the Mac.

## Google backup

Android backs up rules and history to the phone's Google account about once a day. This needs backup turned on in Android settings and a screen lock, which encrypts the backup. Android allows 5 MB per app, so only the newest images that fit are included. If the history alone outgrows that, the oldest part is left out. The Mac keeps everything. To back up now, run `adb shell bmgr backupnow com.kalenwallin.mynotifications`. Android restores the backup when the app is installed again with the same signing key.

## Set up one phone and one Mac

Use Node 24, npm, Android SDK 36, JDK 17, ADB and Tailscale on both devices. Run from the project root.

```sh
npm ci --prefix web
npm ci --prefix mobile
node pair.mjs MAC_TAILSCALE_IPV4 PHONE_TAILSCALE_IPV4
npm run build --prefix web
npm start --prefix web
```

Pairing generates a fresh secret. Rebuild the app and restart the server after rotating it. Keep the paired APK private. The local build uses a debug signing key. Use your own signing configuration for distribution. If needed, generate the standard Android debug keystore with Android Studio first.

In another terminal, build for an ARM64 phone and install over USB.

```sh
cd mobile/android
NODE_ENV=production ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a
adb install -r app/build/outputs/apk/release/app-release.apk
```

Open MyNotifications and grant notification access. The native project is checked in. Running Expo prebuild with --clean will erase the custom Android service.

## FilterBox migration

Use FilterBox Settings → Import & export to export custom rules as JSON and history as CSV. Keep both files outside the checkout. For a one-time import run the following on the Mac.

```sh
node web/import.mjs /path/to/rules.json /path/to/history.csv
```

The importer targets single-app dismissal rules with no schedule or delay. It supports app-wide rules, any/all/none text conditions and imported ALL regex conditions on title, text, big text and channel ID. Regex conditions are read-only in the editors. Importing again replaces rules with matching IDs. Overlapping CSVs with different row orders can duplicate history.

Notification text may contain sensitive information. History is stored in app-private storage on Android and under ~/.my-notifications on the Mac. Both databases retain history until removed. Other local processes on the Mac can access the loopback dashboard. Do not expose it through a proxy.

Run the database tests with `node --test web/*.test.mjs`.
