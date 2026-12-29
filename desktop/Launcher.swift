import AppKit
import WebKit
import Carbon
import UniformTypeIdentifiers
import CryptoKit
import LocalAuthentication
import Security

struct Configuration {
    let port: Int
    let dataDirectory: String
    let appDirectory: URL
    let node: String?

    init() throws {
        let environment = ProcessInfo.processInfo.environment
        let plist = Bundle.main.infoDictionary ?? [:]
        let argument = CommandLine.arguments.first { $0.hasPrefix("--url-port=") }.map { String($0.dropFirst("--url-port=".count)) }
        let portValue = argument ?? environment["PROMPT_KEEPER_PORT"] ?? plist["PromptKeeperPort"].map { String(describing: $0) } ?? "5179"
        guard let port = Int(portValue), (1...65535).contains(port) else { throw ConfigError.invalidPort }
        self.port = port
        let data = environment["PROMPT_KEEPER_DATA_DIR"] ?? (plist["PromptKeeperDataDirectory"] as? String) ?? "~/Library/Application Support/Prompt Keeper/data"
        guard !data.isEmpty, (data.hasPrefix("/") || data.hasPrefix("~/")) else { throw ConfigError.invalidDataDirectory }
        self.dataDirectory = (data as NSString).expandingTildeInPath
        self.appDirectory = Bundle.main.bundleURL.appendingPathComponent("Contents/Resources/prompt-keeper", isDirectory: true)
        let paths = [Bundle.main.bundleURL.appendingPathComponent("Contents/Resources/runtime/node").path,
                     NSHomeDirectory() + "/.local/bin/node", "/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"]
            + (environment["PATH"] ?? "").split(separator: ":").map { String($0) + "/node" }
        self.node = paths.first { FileManager.default.isExecutableFile(atPath: $0) }
    }
    var baseURL: URL { URL(string: "http://127.0.0.1:\(port)/")! }
    func windowURL(launcher: Bool) -> URL? {
        if !launcher { return baseURL }
        guard var components = URLComponents(url: baseURL, resolvingAgainstBaseURL: false) else { return nil }
        components.query = "launcher=1"
        return components.url
    }
    func trusted(_ url: URL?) -> Bool {
        guard let url = url, let parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return false }
        return parts.scheme?.lowercased() == "http" && parts.host == "127.0.0.1" && parts.port == port && parts.user == nil && parts.password == nil
    }
}
enum ConfigError: Error { case invalidPort, invalidDataDirectory }

// The stored handle is an opaque Secure Enclave key representation. Every use of
// its private key requires the currently enrolled biometrics on this Mac.
final class PrivateVaultDevice: NSObject, WKScriptMessageHandlerWithReply {
    let config: Configuration
    init(config: Configuration) { self.config = config }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, config.trusted(message.frameInfo.request.url),
              config.trusted(message.webView?.url), let body = message.body as? [String: Any],
              let action = body["action"] as? String else { reply(nil, "Untrusted request."); return }
        let context = LAContext()
        context.localizedReason = "Unlock private prompts in Prompt Keeper"
        context.localizedFallbackTitle = ""
        let available = SecureEnclave.isAvailable && context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
        if action == "available" { reply(available, nil); return }
        guard available, let id = body["id"] as? String, UUID(uuidString: id) != nil else {
            reply(nil, "Touch ID is unavailable. Use your password or PIN."); return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            do {
                let aad = Data(id.utf8)
                let privateKey: SecureEnclave.P256.KeyAgreement.PrivateKey
                let peer: P256.KeyAgreement.PublicKey
                if action == "enroll" {
                    guard let acl = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
                        [.privateKeyUsage, .biometryCurrentSet], nil) else { throw CocoaError(.featureUnsupported) }
                    privateKey = try SecureEnclave.P256.KeyAgreement.PrivateKey(accessControl: acl, authenticationContext: context)
                    peer = P256.KeyAgreement.PrivateKey().publicKey
                } else if action == "unlock", let handle = Self.data(body, "handle"), let peerBytes = Self.data(body, "peer") {
                    privateKey = try SecureEnclave.P256.KeyAgreement.PrivateKey(dataRepresentation: handle, authenticationContext: context)
                    peer = try P256.KeyAgreement.PublicKey(x963Representation: peerBytes)
                } else { throw CocoaError(.coderInvalidValue) }
                let shared = try privateKey.sharedSecretFromKeyAgreement(with: peer)
                let wrappingKey = shared.hkdfDerivedSymmetricKey(using: SHA256.self, salt: aad,
                    sharedInfo: Data("Prompt Keeper private vault v1".utf8), outputByteCount: 32)
                let result: Any
                if action == "enroll", let key = Self.data(body, "key"), key.count == 32 {
                    let box = try AES.GCM.seal(key, using: wrappingKey, authenticating: aad)
                    guard let sealed = box.combined else { throw CocoaError(.coderInvalidValue) }
                    result = ["handle": privateKey.dataRepresentation.base64EncodedString(),
                              "peer": peer.x963Representation.base64EncodedString(), "sealed": sealed.base64EncodedString()]
                } else if action == "unlock", let sealed = Self.data(body, "sealed") {
                    let box = try AES.GCM.SealedBox(combined: sealed)
                    result = try AES.GCM.open(box, using: wrappingKey, authenticating: aad).base64EncodedString()
                } else { throw CocoaError(.coderInvalidValue) }
                DispatchQueue.main.async { reply(result, nil) }
            } catch {
                DispatchQueue.main.async { reply(nil, "Touch ID could not unlock private prompts. Use your password or PIN.") }
            }
        }
    }

    private static func data(_ body: [String: Any], _ field: String) -> Data? {
        guard let string = body[field] as? String, string.utf8.count <= 8192 else { return nil }
        return Data(base64Encoded: string)
    }
}

final class Launcher: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, NSWindowDelegate {
    // Every format offered by Save must also be selectable for review and restore.
    static let libraryFileTypes: [String: UTType] = {
        var types = ["json": UTType.json]
        types["pkbackup"] = UTType(filenameExtension: "pkbackup", conformingTo: .data)
        return types
    }()

    let config: Configuration
    var mainWindow: NSWindow!
    var panel: NSPanel!
    var statusItem: NSStatusItem!
    var hotKey: EventHotKeyRef?
    var handler: EventHandlerRef?
    var shortcutStatusItem: NSMenuItem?
    var previousApp: NSRunningApplication?
    var server: Process?
    var escapeMonitor: Any?
    var serverAuthenticationKey: SymmetricKey?
    var documentChallenges = [ObjectIdentifier: String]()

    init(config: Configuration) { self.config = config }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        setupMainMenu()
        setupMenu()
        setupHotkey()
        createWindows()
        let workspaceEvents = NSWorkspace.shared.notificationCenter
        for name in [NSWorkspace.willSleepNotification, NSWorkspace.screensDidSleepNotification, NSWorkspace.sessionDidResignActiveNotification] {
            workspaceEvents.addObserver(self, selector: #selector(lockPrivatePrompts), name: name, object: nil)
        }
        escapeMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self = self, event.keyCode == UInt16(kVK_Escape), self.panel?.isVisible == true else { return event }
            self.dismiss()
            return nil
        }
        startServer { [weak self] ready in
            guard let self = self else { return }
            if ready {
                guard let mainURL = self.config.windowURL(launcher: false), let launcherURL = self.config.windowURL(launcher: true), self.config.trusted(mainURL), self.config.trusted(launcherURL) else {
                    let alert = NSAlert()
                    alert.messageText = "Prompt Keeper could not construct its local URLs"
                    alert.runModal()
                    return
                }
                self.mainWindow.contentView = self.webView(url: mainURL)
                self.panel.contentView = self.webView(url: launcherURL)
                self.openLibrary()
            } else {
                let alert = NSAlert()
                alert.messageText = "Prompt Keeper could not start"
                alert.informativeText = "If you just replaced an older copy, restart your Mac once and reopen Prompt Keeper. For other startup problems, see ~/Library/Logs/Prompt Keeper/server.log."
                alert.runModal()
            }
        }
    }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool { openLibrary(); return true }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
    func applicationWillTerminate(_ notification: Notification) {
        NSWorkspace.shared.notificationCenter.removeObserver(self)
        if let escapeMonitor = escapeMonitor { NSEvent.removeMonitor(escapeMonitor) }
        if let hotKey = hotKey { UnregisterEventHotKey(hotKey) }
        if let handler = handler { RemoveEventHandler(handler) }
        // Keep the server available to other windows, but close its phone connection.
        // Send only a stop-specific credential, never the library control token.
        if let key = serverAuthenticationKey {
            let done = DispatchSemaphore(value: 0)
            var request = URLRequest(url: config.baseURL.appendingPathComponent("api/phone/stop"),
                                     cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 1)
            request.httpMethod = "POST"
            request.setValue(Self.mac("Prompt Keeper stop phone v1", key), forHTTPHeaderField: "X-Prompt-Keeper-Stop-Phone")
            URLSession.shared.dataTask(with: request) { _, _, _ in done.signal() }.resume()
            _ = done.wait(timeout: .now() + 1)
        }
    }

    func setupMainMenu() {
        let mainMenu = NSMenu()
        let appItem = NSMenuItem()
        let appMenu = NSMenu()
        let quick = NSMenuItem(title: "Quick launcher", action: #selector(showLauncher), keyEquivalent: " ")
        quick.keyEquivalentModifierMask = [.control, .option]
        quick.target = self
        appMenu.addItem(quick)
        let library = NSMenuItem(title: "Open library", action: #selector(openLibrary), keyEquivalent: "")
        library.target = self
        appMenu.addItem(library)
        let shortcutStatus = NSMenuItem(title: "Global shortcut: checking", action: nil, keyEquivalent: "")
        shortcutStatus.isEnabled = false
        appMenu.addItem(shortcutStatus)
        shortcutStatusItem = shortcutStatus
        appMenu.addItem(.separator())
        appMenu.addItem(NSMenuItem(title: "Quit Prompt Keeper", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"))
        appItem.submenu = appMenu
        mainMenu.addItem(appItem)

        let editItem = NSMenuItem()
        let editMenu = NSMenu(title: "Edit")
        editItem.submenu = editMenu
        mainMenu.addItem(editItem)
        editMenu.addItem(NSMenuItem(title: "Undo", action: Selector(("undo:")), keyEquivalent: "z"))
        let redo = NSMenuItem(title: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        editMenu.addItem(redo)
        editMenu.addItem(.separator())
        editMenu.addItem(NSMenuItem(title: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x"))
        editMenu.addItem(NSMenuItem(title: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c"))
        editMenu.addItem(NSMenuItem(title: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v"))
        editMenu.addItem(NSMenuItem(title: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a"))
        NSApp.mainMenu = mainMenu
    }
    func setupMenu() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        statusItem.button?.image = Self.menuBarIcon()
        statusItem.button?.imagePosition = .imageOnly
        statusItem.button?.toolTip = "Prompt Keeper"
        statusItem.button?.setAccessibilityLabel("Prompt Keeper")
        let menu = NSMenu()
        let quick = NSMenuItem(title: "Quick launcher", action: #selector(showLauncher), keyEquivalent: "")
        quick.target = self
        menu.addItem(quick)
        let library = NSMenuItem(title: "Open library", action: #selector(openLibrary), keyEquivalent: "")
        library.target = self
        menu.addItem(library)
        menu.addItem(.separator())
        let quit = NSMenuItem(title: "Quit Prompt Keeper", action: #selector(quitApp), keyEquivalent: "q")
        quit.target = self
        menu.addItem(quit)
        statusItem.menu = menu
    }
    static func menuBarIcon() -> NSImage? {
        let symbol = NSImage(systemSymbolName: "terminal", accessibilityDescription: "Prompt Keeper")
        let image = symbol?.withSymbolConfiguration(.init(pointSize: 15, weight: .medium))
        image?.isTemplate = true
        return image
    }
    @objc func quitApp() { NSApp.terminate(nil) }
    func setupHotkey() {
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        let callback: EventHandlerUPP = { _, event, context in
            guard let event = event, let context = context else { return OSStatus(eventNotHandledErr) }
            var identifier = EventHotKeyID()
            let status = GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil, MemoryLayout<EventHotKeyID>.size, nil, &identifier)
            guard status == noErr, identifier.signature == OSType(0x504B4859), identifier.id == 1 else { return OSStatus(eventNotHandledErr) }
            fputs("Prompt Keeper: global hotkey fired\n", stderr)
            Unmanaged<Launcher>.fromOpaque(context).takeUnretainedValue().showLauncher()
            return noErr
        }
        let installed = InstallEventHandler(GetApplicationEventTarget(), callback, 1, &spec, Unmanaged.passUnretained(self).toOpaque(), &handler)
        let registered = installed == noErr ? RegisterEventHotKey(UInt32(kVK_Space), UInt32(controlKey | optionKey), EventHotKeyID(signature: OSType(0x504B4859), id: 1), GetApplicationEventTarget(), 0, &hotKey) : installed
        fputs("Prompt Keeper: global hotkey registration OSStatus \(registered)\n", stderr)
        shortcutStatusItem?.title = registered == noErr ? "Global shortcut: Control+Option+Space" : "Global shortcut: unavailable"
        if registered != noErr {
            let item = NSMenuItem(title: "Ctrl+Option+Space unavailable", action: nil, keyEquivalent: "")
            item.isEnabled = false
            statusItem.menu?.insertItem(item, at: 1)
        }
    }
    func createWindows() {
        mainWindow = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1100, height: 760), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        mainWindow.title = "Prompt Keeper"
        mainWindow.minSize = NSSize(width: 720, height: 500)
        mainWindow.isReleasedWhenClosed = false
        mainWindow.delegate = self
        mainWindow.center()
        panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 680, height: 560), styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
        panel.title = "Quick launcher"
        panel.minSize = NSSize(width: 360, height: 400)
        panel.isReleasedWhenClosed = false
        panel.level = .floating
        panel.delegate = self
        panel.center()
    }
    func webView(url: URL) -> WKWebView {
        let controller = WKUserContentController()
        if let key = serverAuthenticationKey {
            let access = Self.mac("Prompt Keeper local control v1", key)
            controller.addUserScript(WKUserScript(source: "Object.defineProperty(window, 'promptKeeperNativeAccess', {value:'\(access)'});", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        controller.add(self, name: "promptKeeper")
        controller.addScriptMessageHandler(PrivateVaultDevice(config: config), contentWorld: .page, name: "privateVaultDevice")
        let settings = WKWebViewConfiguration()
        settings.userContentController = controller
        let view = WKWebView(frame: .zero, configuration: settings)
        view.navigationDelegate = self
        view.uiDelegate = self
        loadDocument(view, url)
        return view
    }
    static func mac(_ message: String, _ key: SymmetricKey) -> String {
        HMAC<SHA256>.authenticationCode(for: Data(message.utf8), using: key).map { String(format: "%02x", $0) }.joined()
    }
    static func nonce() -> String { UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased() }
    func loadDocument(_ view: WKWebView, _ url: URL) {
        let challenge = Self.nonce()
        documentChallenges[ObjectIdentifier(view)] = challenge
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.setValue(challenge, forHTTPHeaderField: "X-Prompt-Keeper-Challenge")
        view.load(request)
    }
    @objc func showLauncher() {
        guard panel != nil else { return }
        if NSWorkspace.shared.frontmostApplication?.processIdentifier != ProcessInfo.processInfo.processIdentifier {
            previousApp = NSWorkspace.shared.frontmostApplication
        }
        NSApp.activate(ignoringOtherApps: true)
        panel.center()
        panel.makeKeyAndOrderFront(nil)
        (panel.contentView as? WKWebView)?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('promptKeeperLauncherShown'))", completionHandler: nil)
    }
    @objc func openLibrary() {
        showLibrary(promptID: "")
    }
    func showLibrary(promptID: String) {
        guard mainWindow != nil else { return }
        panel?.orderOut(nil)
        previousApp = nil
        NSApp.activate(ignoringOtherApps: true)
        mainWindow.makeKeyAndOrderFront(nil)
        notifyLibraryShown(promptID: promptID)
    }
    func notifyLibraryShown(promptID: String) {
        let detail = ["promptId": promptID]
        guard let json = try? JSONSerialization.data(withJSONObject: detail), let encoded = String(data: json, encoding: .utf8) else { return }
        (mainWindow.contentView as? WKWebView)?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('promptKeeperLibraryShown',{detail:\(encoded)}))", completionHandler: nil)
    }
    func dismiss() {
        panel.orderOut(nil)
        previousApp?.activate(options: [.activateIgnoringOtherApps])
        previousApp = nil
    }
    func windowWillClose(_ notification: Notification) {
        guard let window = notification.object as? NSWindow else { return }
        if window === panel { dismiss() }
        if window === mainWindow { lockPrivatePrompts() }
    }
    @objc func lockPrivatePrompts() {
        (mainWindow.contentView as? WKWebView)?.evaluateJavaScript("window.dispatchEvent(new Event('promptKeeperLockPrivate'))", completionHandler: nil)
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "promptKeeper", message.frameInfo.isMainFrame, config.trusted(message.frameInfo.request.url), let webView = message.webView, config.trusted(webView.url), let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        switch type {
        case "openChat":
            let sites = ["ChatGPT": "https://chatgpt.com/", "Claude": "https://claude.ai/new", "Gemini": "https://gemini.google.com/app", "Grok": "https://grok.com/"]
            if let provider = body["provider"] as? String, let site = sites[provider], let url = URL(string: site) { NSWorkspace.shared.open(url) }
        case "showExtension":
            let folder = Bundle.main.bundleURL.appendingPathComponent("Contents/Resources/Browser Extension", isDirectory: true)
            NSWorkspace.shared.open(folder)
        case "appearance":
            let appearance: NSAppearance?
            switch body["mode"] as? String {
            case "day": appearance = NSAppearance(named: .aqua)
            case "dark": appearance = NSAppearance(named: .darkAqua)
            case "system": appearance = nil
            default: return
            }
            mainWindow.appearance = appearance
            panel.appearance = appearance
        case "dismiss": if webView === panel.contentView { dismiss() }
        case "openLibrary":
            guard body["promptId"] == nil || body["promptId"] is String else { return }
            let promptID = body["promptId"] as? String ?? ""
            guard promptID.count <= 120 else { return }
            showLibrary(promptID: promptID)
        case "copy":
            guard let text = body["text"] as? String, text.utf8.count <= 1_048_576, let requestID = body["requestId"] as? String, requestID.count <= 120 else { return }
            let pasteboard = NSPasteboard.general
            pasteboard.clearContents()
            let ok = pasteboard.setString(text, forType: .string)
            if ok, body["clearPrivate"] as? Bool == true {
                let copied = pasteboard.changeCount
                DispatchQueue.main.asyncAfter(deadline: .now() + 60) {
                    if NSPasteboard.general.changeCount == copied { NSPasteboard.general.clearContents() }
                }
            }
            let detail: [String: Any] = ["requestId": requestID, "ok": ok]
            if let json = try? JSONSerialization.data(withJSONObject: detail), let string = String(data: json, encoding: .utf8) {
                webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('promptKeeperCopy',{detail:\(string)}))", completionHandler: nil)
            }
        case "chooseBackupFolder":
            let panel = NSOpenPanel()
            panel.canChooseDirectories = true
            panel.canChooseFiles = false
            panel.canCreateDirectories = true
            panel.allowsMultipleSelection = false
            panel.begin { response in
                guard response == .OK, let path = panel.url?.path else { return }
                webView.callAsyncJavaScript("document.getElementById('backupFolder').value = folder", arguments: ["folder": path], in: nil, in: .page) { _ in }
            }
        case "export":
            guard let requestID = body["requestId"] as? String, requestID.count <= 120 else { return }
            guard let text = body["text"] as? String, text.utf8.count <= 512 * 1024 * 1024,
                  let filename = body["filename"] as? String, !filename.isEmpty, filename.utf8.count <= 255,
                  filename == (filename as NSString).lastPathComponent, filename != ".", filename != "..",
                  !filename.contains("/"), !filename.contains(":"), !filename.contains("\\"),
                  let fileType = Self.libraryFileTypes[(filename as NSString).pathExtension.lowercased()] else {
                exportAcknowledgment(webView, requestID: requestID, status: "failed")
                return
            }
            let savePanel = NSSavePanel()
            savePanel.nameFieldStringValue = filename
            savePanel.allowedContentTypes = [fileType]
            savePanel.allowsOtherFileTypes = false
            savePanel.begin { response in
                guard response == .OK, let url = savePanel.url else {
                    self.exportAcknowledgment(webView, requestID: requestID, status: "cancelled")
                    return
                }
                DispatchQueue.global(qos: .userInitiated).async {
                    do {
                        guard let data = text.data(using: .utf8) else { throw CocoaError(.fileWriteInapplicableStringEncoding) }
                        try data.write(to: url, options: .atomic)
                        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
                        DispatchQueue.main.async { self.exportAcknowledgment(webView, requestID: requestID, status: "saved") }
                    } catch {
                        DispatchQueue.main.async { self.exportAcknowledgment(webView, requestID: requestID, status: "failed") }
                    }
                }
            }
        default: break
        }
    }
    func exportAcknowledgment(_ webView: WKWebView, requestID: String, status: String) {
        guard config.trusted(webView.url), let data = try? JSONSerialization.data(withJSONObject: ["requestId": requestID, "status": status]), let json = String(data: data, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('promptKeeperExport',{detail:\(json)}))", completionHandler: nil)
    }
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard frame.isMainFrame, config.trusted(frame.request.url), config.trusted(webView.url) else { completionHandler(nil); return }
        let openPanel = NSOpenPanel()
        openPanel.canChooseFiles = true
        openPanel.canChooseDirectories = false
        openPanel.allowsMultipleSelection = parameters.allowsMultipleSelection
        openPanel.allowedContentTypes = Array(Self.libraryFileTypes.values)
        openPanel.begin { response in completionHandler(response == .OK ? openPanel.urls : nil) }
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if config.trusted(url) {
            guard action.targetFrame?.isMainFrame == true, url.path == "/" || url.path == "/index.html" || url.path.isEmpty else { decisionHandler(.cancel); return }
            if let expected = documentChallenges[ObjectIdentifier(webView)], action.request.value(forHTTPHeaderField: "X-Prompt-Keeper-Challenge") == expected {
                decisionHandler(.allow)
            } else {
                decisionHandler(.cancel)
                loadDocument(webView, url)
            }
            return
        }
        decisionHandler(.cancel)
        if action.navigationType == .linkActivated, ["http", "https"].contains(url.scheme?.lowercased() ?? "") { NSWorkspace.shared.open(url) }
    }
    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        guard response.isForMainFrame, config.trusted(response.response.url), let key = serverAuthenticationKey,
              let nonce = documentChallenges.removeValue(forKey: ObjectIdentifier(webView)),
              let http = response.response as? HTTPURLResponse, http.statusCode == 200,
              http.value(forHTTPHeaderField: "X-Prompt-Keeper-Proof") == Self.mac("Prompt Keeper listener v1 " + nonce, key) else {
            decisionHandler(.cancel); return
        }
        decisionHandler(.allow)
    }
    func healthy() -> Bool {
        let semaphore = DispatchSemaphore(value: 0)
        var result = false
        let file = URL(fileURLWithPath: config.dataDirectory).appendingPathComponent(".local-access-\(config.port).key")
        guard let raw = try? Data(contentsOf: file), raw.count == 32 else { return false }
        let key = SymmetricKey(data: raw), nonce = Self.nonce()
        var request = URLRequest(url: config.baseURL.appendingPathComponent("api/health"), cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 1)
        request.setValue(nonce, forHTTPHeaderField: "X-Prompt-Keeper-Challenge")
        URLSession.shared.dataTask(with: request) { data, response, _ in
            defer { semaphore.signal() }
            guard let response = response as? HTTPURLResponse, response.statusCode == 200, response.url == self.config.baseURL.appendingPathComponent("api/health"),
                  response.value(forHTTPHeaderField: "X-Prompt-Keeper-Proof") == Self.mac("Prompt Keeper listener v1 " + nonce, key),
                  let data = data, let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return }
            guard json["mode"] as? String == "private-desktop", let release = json["release"] as? [String: Any],
                  let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
                  let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String else { return }
            result = release["version"] as? String == version && (release["build"] as? NSNumber)?.stringValue == build
        }.resume()
        _ = semaphore.wait(timeout: .now() + 2)
        if result { serverAuthenticationKey = key }
        return result
    }
    func startServer(completion: @escaping (Bool) -> Void) {
        DispatchQueue.global(qos: .userInitiated).async {
            if self.healthy() { DispatchQueue.main.async { completion(true) }; return }
            let serverPath = self.config.appDirectory.appendingPathComponent("server.mjs").path
            guard FileManager.default.fileExists(atPath: serverPath), let node = self.config.node else { DispatchQueue.main.async { completion(false) }; return }
            do {
                let logs = NSHomeDirectory() + "/Library/Logs/Prompt Keeper"
                try FileManager.default.createDirectory(atPath: self.config.dataDirectory, withIntermediateDirectories: true)
                try FileManager.default.createDirectory(atPath: logs, withIntermediateDirectories: true)
                let logPath = logs + "/server.log"
                if !FileManager.default.fileExists(atPath: logPath) { FileManager.default.createFile(atPath: logPath, contents: nil) }
                let log = try FileHandle(forWritingTo: URL(fileURLWithPath: logPath))
                log.seekToEndOfFile()
                let process = Process()
                process.executableURL = URL(fileURLWithPath: node)
                process.arguments = [serverPath]
                process.currentDirectoryURL = self.config.appDirectory
                var env = ProcessInfo.processInfo.environment
                env["PATH"] = [NSHomeDirectory() + "/.local/bin", "/opt/homebrew/bin", "/usr/local/bin", env["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin"].joined(separator: ":")
                env["PROMPT_KEEPER_HOST"] = "127.0.0.1"
                env["PORT"] = String(self.config.port)
                env["PROMPT_KEEPER_PORT"] = String(self.config.port)
                env["PROMPT_KEEPER_DATA_DIR"] = self.config.dataDirectory
                env["PROMPT_KEEPER_WORKDIR"] = NSHomeDirectory()
                process.environment = env
                process.standardOutput = log
                process.standardError = log
                try process.run()
                self.server = process
                for _ in 0..<50 {
                    if self.healthy() { DispatchQueue.main.async { completion(true) }; return }
                    if !process.isRunning { break }
                    Thread.sleep(forTimeInterval: 0.1)
                }
            } catch { }
            DispatchQueue.main.async { completion(false) }
        }
    }
}

do {
    umask(0o077)
    let config = try Configuration()
    if CommandLine.arguments.contains("--self-test") {
        guard Launcher.libraryFileTypes.count == 2, Launcher.libraryFileTypes["json"] == .json,
              Launcher.libraryFileTypes["pkbackup"]?.preferredFilenameExtension == "pkbackup" else {
            fputs("Could not register the library backup file types.\n", stderr)
            exit(1)
        }
        guard let icon = Launcher.menuBarIcon(), icon.isTemplate, icon.size.width > 0, icon.size.height > 0 else { exit(1) }
        guard let mainURL = config.windowURL(launcher: false), let launcherURL = config.windowURL(launcher: true), mainURL == config.baseURL, config.trusted(mainURL), config.trusted(launcherURL), URLComponents(url: launcherURL, resolvingAgainstBaseURL: false)?.query == "launcher=1", !config.trusted(URL(string: "https://127.0.0.1:\(config.port)/")), !config.trusted(URL(string: "http://localhost:\(config.port)/")) else { exit(1) }
        print("Configuration valid: port=\(config.port), data=\(config.dataDirectory), bundle=\(config.appDirectory.path), node=\(config.node == nil ? "missing" : "available")")
        exit(0)
    }
    let app = NSApplication.shared
    let delegate = Launcher(config: config)
    app.delegate = delegate
    app.run()
} catch {
    fputs("Invalid Prompt Keeper configuration: \(error)\n", stderr)
    exit(2)
}
