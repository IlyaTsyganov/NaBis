import AppKit

final class Host: NSObject, NSApplicationDelegate, NSWindowDelegate {
    let task = Process()
    let input = Pipe()
    var window: NSWindow!
    var ending = false
    let address = URL(string: "http://127.0.0.1:8765/")!

    func applicationDidFinishLaunching(_ note: Notification) {
        window = NSWindow(contentRect: NSRect(x:0,y:0,width:440,height:225),
                          styleMask:[.titled,.closable,.miniaturizable], backing:.buffered, defer:false)
        window.title = "На бис"
        window.delegate = self
        window.isReleasedWhenClosed = false
        window.appearance = NSAppearance(named: .darkAqua)
        window.backgroundColor = NSColor(srgbRed:0.067,green:0.067,blue:0.078,alpha:1)
        let label = NSTextField(labelWithString: "на бис")
        label.font = .systemFont(ofSize:34,weight:.bold)
        label.textColor = NSColor(srgbRed:0.83,green:0.99,blue:0.42,alpha:1)
        label.frame = NSRect(x:26,y:152,width:380,height:48)
        window.contentView!.addSubview(label)
        let body = NSTextField(wrappingLabelWithString: "Караоке откроется в браузере. Оставь это окно открытым. Перед выходом сохрани нужные песни.")
        body.frame = NSRect(x:28,y:69,width:382,height:78)
        body.font = .systemFont(ofSize:15)
        window.contentView!.addSubview(body)
        let open = NSButton(title:"Открыть караоке",target:self,action:#selector(show))
        open.frame = NSRect(x:20,y:20,width:180,height:36)
        let stop = NSButton(title:"Завершить",target:self,action:#selector(quit))
        stop.frame = NSRect(x:272,y:20,width:146,height:36)
        window.contentView!.addSubview(open)
        window.contentView!.addSubview(stop)
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
        let root = Bundle.main.resourceURL!
        task.executableURL = root.appendingPathComponent("runtime/bin/python3.12")
        task.currentDirectoryURL = root.appendingPathComponent("app")
        task.arguments = ["-E","-s","-B","-X","utf8","server.py","--desktop"]
        var env = ProcessInfo.processInfo.environment
        env["SSL_CERT_FILE"] = root.appendingPathComponent("runtime/lib/python3.12/site-packages/certifi/cacert.pem").path
        task.environment = env
        task.standardInput = input
        task.terminationHandler = { _ in
            DispatchQueue.main.async {
                if !self.ending { self.fail() }
            }
        }
        do { try task.run() } catch { fail() }
    }

    func fail() {
        let alert = NSAlert()
        alert.messageText = "Сервер караоке остановлен"
        alert.informativeText = "Если другая копия «На бис» уже работает, открой её в браузере. Иначе переустанови приложение."
        alert.runModal()
        NSApp.terminate(nil)
    }
    @objc func show() { NSWorkspace.shared.open(address) }
    @objc func quit() { NSApp.terminate(nil) }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ note: Notification) {
        ending = true
        input.fileHandleForWriting.closeFile()
        if task.isRunning { task.waitUntilExit() }
    }
}

let app = NSApplication.shared
let delegate = Host()
app.setActivationPolicy(.regular)
app.delegate = delegate
let menu = NSMenu()
let item = menu.addItem(withTitle:"На бис",action:nil,keyEquivalent:"")
let sub = NSMenu()
sub.addItem(withTitle:"Завершить «На бис»",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q")
item.submenu = sub
app.mainMenu = menu
app.run()
