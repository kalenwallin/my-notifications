import AppKit
import ServiceManagement
import UserNotifications

let server = URL(string: "http://127.0.0.1:3019")!
/// Warn after this many seconds without a phone sync. The phone normally syncs every 30 seconds.
let syncLimit = 15.0 * 60
/// Identifies the sync warning, which has no matching Android key.
let syncWarning = "sync-warning"

struct Alert: Decodable {
    let id, activeKey, pkg: String
    let app, title, body, image, avatar: String?
    let time: Double
    let silent: Bool?
}

struct State: Decodable {
    let version, lastSync: Double
    let alerts: [Alert]
}

@MainActor
final class App: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate {
    private let center = UNUserNotificationCenter.current()
    private let defaults = UserDefaults.standard
    private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    private let status = NSMenuItem(title: "Connecting…", action: nil, keyEquivalent: "")

    private var lastSync = 0.0
    /// Uptime when the last sync was seen. Uptime stops during sleep, so waking the Mac never looks like an outage.
    private var syncSeen = ProcessInfo.processInfo.systemUptime
    /// Whether this outage was announced. Prevents repeats until the phone syncs again.
    private var warned = false

    /// Alerts already shown, by Android key. Prevents repeats after a restart.
    private var shown: [String: String] {
        get { defaults.dictionary(forKey: "shown") as? [String: String] ?? [:] }
        set { defaults.set(newValue, forKey: "shown") }
    }
    /// Dismissals the server has not accepted yet.
    private var dismissed: [String] {
        get { defaults.stringArray(forKey: "dismissed") ?? [] }
        set { defaults.set(newValue, forKey: "dismissed") }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        // The logo keeps its colors. Its built-in margin leaves it about 18 points tall.
        let logo = NSImage(named: "AppIcon")
        logo?.size = NSSize(width: 22, height: 22)
        logo?.isTemplate = false
        logo?.accessibilityDescription = "MyNotifications"
        item.button?.image = logo
        let menu = NSMenu()
        menu.addItem(status)
        menu.addItem(.separator())
        menu.addItem(withTitle: "Open MyNotifications", action: #selector(openDashboard), keyEquivalent: "o").target = self
        menu.addItem(withTitle: "Notification Settings…", action: #selector(openSettings), keyEquivalent: ",").target = self
        menu.addItem(.separator())
        menu.addItem(withTitle: "Quit", action: #selector(NSApplication.terminate), keyEquivalent: "q")
        item.menu = menu

        center.delegate = self
        // Without this option macOS never reports that a notification was dismissed.
        center.setNotificationCategories([
            UNNotificationCategory(
                identifier: "phone", actions: [], intentIdentifiers: [], options: .customDismissAction)
        ])
        // Register once so turning it off in System Settings sticks.
        if !defaults.bool(forKey: "loginItem") {
            do {
                try SMAppService.mainApp.register()
                defaults.set(true, forKey: "loginItem")
            } catch { NSLog("Login item: \(error)") }
        }
        Task {
            do { _ = try await center.requestAuthorization(options: [.alert, .sound]) }
            catch { NSLog("Notification permission: \(error)") }
            await run()
        }
    }

    private func post(_ path: String, _ body: [String: Any]) async throws -> Data {
        var request = URLRequest(url: server.appending(path: path), timeoutInterval: 65)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let code = (response as? HTTPURLResponse)?.statusCode, 200..<300 ~= code else {
            throw URLError(.badServerResponse)
        }
        return data
    }

    /// The server answers when alerts change, or within 50 seconds.
    private func run() async {
        var version = 0.0
        // Left over from a previous launch. The timer starts again.
        center.removeDeliveredNotifications(withIdentifiers: [syncWarning])
        while true {
            do {
                try await sendDismissals()
                let state = try JSONDecoder().decode(State.self, from: await post("alerts", ["version": version]))
                await checkSync(state.lastSync)
                // Retry the same state if macOS rejected something.
                if await show(state.alerts) { version = state.version } else { try await Task.sleep(for: .seconds(30)) }
            } catch {
                await checkSync(nil)
                try? await Task.sleep(for: .seconds(5))
            }
        }
    }

    /// Updates the menu and warns when the phone stops syncing. Pass nil if the server did not answer.
    private func checkSync(_ latest: Double?) async {
        // The server reports 0 after it restarts, which is not a sync.
        if let latest, latest != 0, latest != lastSync {
            lastSync = latest
            syncSeen = ProcessInfo.processInfo.systemUptime
            if warned { center.removeDeliveredNotifications(withIdentifiers: [syncWarning]) }
            warned = false
        }
        let late = ProcessInfo.processInfo.systemUptime - syncSeen >= syncLimit
        let synced = Date(timeIntervalSince1970: lastSync / 1000)
        let time = synced.formatted(
            date: Calendar.current.isDateInToday(synced) ? .omitted : .abbreviated, time: .shortened)
        if latest == nil {
            status.title = "Server offline"
        } else if lastSync == 0 {
            status.title = "Waiting for phone"
        } else {
            status.title = (late ? "Phone hasn’t synced since " : "Phone synced ") + time
        }
        item.length = late ? NSStatusItem.variableLength : NSStatusItem.squareLength
        item.button?.imagePosition = late ? .imageLeading : .imageOnly
        item.button?.title = late ? "!" : ""
        item.button?.toolTip = late ? status.title : nil
        guard late, !warned else { return }
        let content = UNMutableNotificationContent()
        content.title = latest == nil ? "MyNotifications server is offline" : "Phone isn’t syncing"
        content.body = latest == nil
            ? "Phone notifications can’t reach this Mac until the server is running."
            : "No sync for \(Int(syncLimit / 60)) minutes. Check that Tailscale is connected on your phone and this Mac."
        content.sound = .default
        do {
            try await center.add(UNNotificationRequest(identifier: syncWarning, content: content, trigger: nil))
            warned = true
        } catch { NSLog("Could not show the sync warning: \(error)") }
    }

    private func sendDismissals() async throws {
        for id in dismissed {
            _ = try await post("dismiss", ["id": id])
            dismissed.removeAll { $0 == id }
        }
    }

    /// Makes Notification Center match the phone. Returns false if an alert could not be shown.
    private func show(_ alerts: [Alert]) async -> Bool {
        let pending = Set(dismissed)
        let current = Dictionary(
            alerts.filter { !pending.contains($0.id) }.map { ($0.activeKey, $0) }, uniquingKeysWith: { $1 })
        let stale = await center.deliveredNotifications().map(\.request.identifier)
            .filter { $0 != syncWarning && current[$0] == nil }
        center.removeDeliveredNotifications(withIdentifiers: stale)
        shown = shown.filter { current[$0.key] != nil }
        var complete = true
        for (key, alert) in current.sorted(by: { $0.value.time < $1.value.time }) where shown[key] != alert.id {
            let app = alert.app ?? alert.pkg
            let title = alert.title ?? ""
            let content = UNMutableNotificationContent()
            content.title = title.isEmpty ? app : title
            content.subtitle = title.isEmpty || title == app ? "" : app
            content.body = alert.body ?? ""
            content.threadIdentifier = alert.pkg
            content.categoryIdentifier = "phone"
            content.userInfo = ["id": alert.id]
            // Stay quiet for silent channels and when catching up after sleep.
            if alert.silent != true, Date().timeIntervalSince1970 - alert.time / 1000 < 120 { content.sound = .default }
            if let picture = await attachment(alert) { content.attachments = [picture] }
            do {
                try await center.add(UNNotificationRequest(identifier: key, content: content, trigger: nil))
                shown[key] = alert.id
            } catch {
                NSLog("Could not show a notification: \(error)")
                complete = false
            }
        }
        return complete
    }

    /// The picture, sender photo or app icon. macOS needs a PNG file, which it then takes ownership of.
    private func attachment(_ alert: Alert) async -> UNNotificationAttachment? {
        for id in [alert.image, alert.avatar, "app-" + alert.pkg].compactMap({ $0 }) {
            guard let (data, _) = try? await URLSession.shared.data(from: server.appending(path: "images/" + id)),
                let bitmap = NSBitmapImageRep(data: data),
                let png = bitmap.representation(using: .png, properties: [:])
            else { continue }
            let file = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString + ".png")
            guard (try? png.write(to: file)) != nil else { continue }
            if let result = try? UNNotificationAttachment(identifier: id, url: file) { return result }
            try? FileManager.default.removeItem(at: file)
        }
        return nil
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions { [.banner, .list, .sound] }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse
    ) async {
        let id = response.notification.request.content.userInfo["id"] as? String
        let action = response.actionIdentifier
        await respond(action, id)
    }

    private func respond(_ action: String, _ id: String?) async {
        // Clicking a notification dismisses it, the same as closing it.
        guard [UNNotificationDefaultActionIdentifier, UNNotificationDismissActionIdentifier].contains(action),
            let id
        else { return }
        dismissed.append(id)
        // If the server is down the main loop retries.
        try? await sendDismissals()
    }

    @objc private func openDashboard() { NSWorkspace.shared.open(server) }
    @objc private func openSettings() {
        let id = Bundle.main.bundleIdentifier ?? ""
        NSWorkspace.shared.open(
            URL(string: "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=" + id)!)
    }
}

MainActor.assumeIsolated {
    let app = NSApplication.shared
    let delegate = App()
    app.delegate = delegate
    app.setActivationPolicy(.accessory)
    // The app holds its delegate weakly.
    withExtendedLifetime(delegate) { app.run() }
}
