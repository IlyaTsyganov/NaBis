import Foundation
import CryptoKit
import Network
import Darwin

// Keep the original .app in the same filesystem until the replacement's first
// complete WebKit startup. No files in a live bundle are individually patched.
final class MacInstall {
    static let id = "io.github.ilyatsyganov.nabis.sidebar"
    enum Failure: Error { case unsupported, invalid, failed, timedOut }
    private struct Pending: Codable {
        var previous, next: String
        var tried: Bool
    }
    private let files = FileManager.default
    let app, root: URL
    var slot: URL { root.appendingPathComponent("Swap.app") }
    var transaction: URL { root.appendingPathComponent("pending.json") }
    var rejectedFile: URL { root.appendingPathComponent("rejected") }
    var rejected: String? { try? String(contentsOf:rejectedFile, encoding:.utf8) }
    var pending: Bool { files.fileExists(atPath:transaction.path) }
    let version: String
    private var lock: Int32 = -1

    init(app: URL, support: URL) throws {
        self.app = app.standardizedFileURL.resolvingSymlinksInPath()
        version = try Self.version(self.app)
        let name = SHA256.hash(data:Data(self.app.path.utf8)).prefix(12).map {String(format:"%02x",$0)}.joined()
        root = support.appendingPathComponent("Updates").appendingPathComponent(name, isDirectory:true)
        guard !self.app.path.contains("/AppTranslocation/"),
              !self.app.path.hasPrefix("/Volumes/"),
              files.isWritableFile(atPath:self.app.deletingLastPathComponent().path),
              files.isWritableFile(atPath:self.app.path) else { throw Failure.unsupported }
        try files.createDirectory(at:root,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        let fd = open(root.appendingPathComponent("lock").path,O_CREAT | O_RDWR | O_NOFOLLOW | O_CLOEXEC,0o600)
        guard fd >= 0 else { throw Failure.unsupported }
        guard flock(fd,LOCK_EX | LOCK_NB) == 0 else { close(fd); throw Failure.unsupported }
        lock = fd
    }
    deinit { if lock >= 0 { close(lock) } }

    static func version(_ url: URL) throws -> String {
        let plist = url.appendingPathComponent("Contents/Info.plist")
        let data = try Data(contentsOf:plist)
        guard let p = try PropertyListSerialization.propertyList(from:data,format:nil) as? [String:Any],
              p["CFBundleIdentifier"] as? String == id, p["CFBundleExecutable"] as? String == "NaBis",
              let v = p["CFBundleShortVersionString"] as? String,
              v.range(of:#"^[0-9]+\.[0-9]+\.[0-9]+$"#,options:.regularExpression) != nil,
              try url.resourceValues(forKeys:[.isSymbolicLinkKey]).isSymbolicLink == false
        else { throw Failure.invalid }
        return v
    }
    private func readPending() throws -> Pending {
        try JSONDecoder().decode(Pending.self,from:Data(contentsOf:transaction))
    }
    private func write(_ state: Pending) throws {
        try JSONEncoder().encode(state).write(to:transaction,options:.atomic)
    }
    private func swap() throws {
        // No fallback to a two-step move. On EXDEV, EACCES or ENOSPC the
        // installed path remains intact.
        guard renamex_np(app.path,slot.path,UInt32(RENAME_SWAP)) == 0 else { throw Failure.failed }
    }
    func commit(_ next: String) throws {
        guard !pending, try Self.version(app) == version, try Self.version(slot) == next,
              version.compare(next, options:.numeric) == .orderedAscending else { throw Failure.invalid }
        try write(Pending(previous:version,next:next,tried:false))
        do { try swap() }
        catch { try? files.removeItem(at:transaction); throw error }
    }
    // true means the last process crashed before reporting a ready interface.
    func beginBoot() throws -> Bool {
        guard pending else { return false }
        var state = try readPending()
        if state.previous == version {
            // Interruption before swap or after rollback. The old build is intact.
            try files.removeItem(at:transaction)
            return false
        }
        guard state.next == version, try Self.version(slot) == state.previous else { throw Failure.invalid }
        if state.tried { try rollback(); return true }
        state.tried = true
        try write(state)
        return false
    }
    func confirmBoot() throws {
        guard pending else { return }
        let state = try readPending()
        guard state.tried, try Self.version(app) == state.next, version == state.next,
              try Self.version(slot) == state.previous else { throw Failure.invalid }
        try files.removeItem(at:transaction)
        try? files.removeItem(at:rejectedFile)
    }
    func rollback() throws {
        let state = try readPending()
        guard try Self.version(app) == state.next, try Self.version(slot) == state.previous else { throw Failure.invalid }
        try swap()
        try? Data(state.next.utf8).write(to:rejectedFile, options:.atomic)
        try? files.removeItem(at:transaction)
    }
    func clean() {
        guard !pending else { return }
        try? files.removeItem(at:slot)
        // Only remove our own interrupted, unmounted downloads.
        for d in (try? files.contentsOfDirectory(at:root,includingPropertiesForKeys:nil)) ?? [] {
            guard UUID(uuidString:d.lastPathComponent) != nil,
                  (try? d.resourceValues(forKeys:[.isSymbolicLinkKey]).isSymbolicLink) == false else { continue }
            let mount = d.appendingPathComponent("mount")
            // An attach error can leave an empty directory. rmdir refuses
            // to remove a mounted volume or non-empty directory.
            if rmdir(mount.path) == 0 || errno == ENOENT { try? files.removeItem(at:d) }
        }
    }
    // Exit statuses, not strings in arbitrary stdout, authorize the next step.
    static func run(_ executable: URL, _ args: [String], env: [String:String] = [:], timeout: Double = 120) throws {
        let p = Process(), done = DispatchSemaphore(value:0)
        p.executableURL = executable
        p.arguments = args
        p.environment = ProcessInfo.processInfo.environment.merging(env) { _,new in new }
        p.standardInput = FileHandle.nullDevice
        p.standardOutput = FileHandle.nullDevice
        p.standardError = FileHandle.nullDevice
        p.terminationHandler = { _ in done.signal() }
        try p.run()
        if done.wait(timeout:.now()+timeout) == .timedOut {
            if p.isRunning { p.terminate() }
            if done.wait(timeout:.now()+4) == .timedOut && p.isRunning { kill(p.processIdentifier,SIGKILL) }
            throw Failure.timedOut
        }
        guard p.terminationStatus == 0 else { throw Failure.failed }
    }
    func prepare(image: URL, next: String) throws {
        let dir = image.deletingLastPathComponent(), mount = dir.appendingPathComponent("mount")
        let disk = URL(fileURLWithPath:"/usr/bin/hdiutil")
        try files.createDirectory(at:mount,withIntermediateDirectories:false)
        try Self.run(disk,["attach","-readonly","-nobrowse","-noautoopen","-mountpoint",mount.path,image.path])
        defer {
            try? Self.run(disk,["detach",mount.path],timeout:20)
            _ = rmdir(mount.path)
        }
        let source = mount.appendingPathComponent("NaBis Sidebar.app")
        guard !pending, try Self.version(source) == next,
              let available = try root.resourceValues(forKeys:[.volumeAvailableCapacityKey]).volumeAvailableCapacity,
              let imageBytes = try mount.resourceValues(forKeys:[.volumeTotalCapacityKey]).volumeTotalCapacity,
              available > imageBytes + 128*1024*1024 else { throw Failure.unsupported }
        try files.copyItem(at:source,to:slot)
        try verifyStaged(next:next, profile:dir.appendingPathComponent("profile"))
    }
    func verifyStaged(next: String, profile: URL) throws {
        guard try Self.version(slot) == next else { throw Failure.invalid }
        try Self.run(URL(fileURLWithPath:"/usr/bin/codesign"),["--verify","--strict","--deep",slot.path])
        try files.createDirectory(at:profile,withIntermediateDirectories:true)
        try Self.run(slot.appendingPathComponent("Contents/MacOS/NaBis"),["--self-test","--update-probe"],
                     env:["NABIS_HOME":profile.path,"NABIS_TEST_PORT":String(Int.random(in:49152...65535))])
    }
}

// The UI never waits for a network response, disk image or candidate launch.
// Only the final atomic exchange is performed during a normal, confirmed quit.
@MainActor final class MacUpdates {
    static let shared = MacUpdates()
    private let network = NWPathMonitor()
    private var install: MacInstall?
    private var checking: Task<Void,Never>?
    private var lastCheck = Date.distantPast
    private var staged: String?
    private var timer: Timer?
    private var watching = false
    private var booting = false
    private var failedBoot = false
    private var finishing = false

    func launch() {
        guard let base = FileManager.default.urls(for:.applicationSupportDirectory,in:.userDomainMask).first,
              let job = try? MacInstall(app:Bundle.main.bundleURL,support:base.appendingPathComponent("NaBis Sidebar"))
        else { return }
        do {
            if try job.beginBoot() { relaunch(job); return }
            booting = job.pending
            install = job
        } catch { return }
    }
    private func relaunch(_ job: MacInstall) {
        let exe = job.app.appendingPathComponent("Contents/MacOS/NaBis")
        execv(exe.path,CommandLine.unsafeArgv)
    }
    func ready() {
        guard let job = install, !watching, !finishing else { return }
        if booting {
            do { try job.confirmBoot(); booting = false } catch { return }
        }
        watching = true
        Task.detached(priority:.utility) {
            job.clean()
            await MacUpdates.shared.monitor()
        }
    }
    private func monitor() {
        guard !finishing else { return }
        network.pathUpdateHandler = { path in
            guard path.status == .satisfied else { return }
            Task { @MainActor in MacUpdates.shared.check() }
        }
        network.start(queue:DispatchQueue(label:"NaBis.Network",qos:.utility))
        timer = Timer.scheduledTimer(withTimeInterval:3600,repeats:true) { _ in
            Task { @MainActor in MacUpdates.shared.check() }
        }
    }
    private func check() {
        guard !finishing, let job = install, checking == nil, staged == nil,
              network.currentPath.status == .satisfied,
              !network.currentPath.isConstrained, !network.currentPath.isExpensive,
              Date().timeIntervalSince(lastCheck) > 1800,
              let repo = Bundle.main.object(forInfoDictionaryKey:"NaBisUpdateRepository") as? String,
              let pub = Bundle.main.object(forInfoDictionaryKey:"NaBisUpdateKey") as? String,
              let key = Data(base64Encoded:pub), key.count == 32 else { return }
        lastCheck = Date()
        checking = Task.detached(priority:.utility) {
            let dir = job.root.appendingPathComponent(UUID().uuidString,isDirectory:true)
            var ready: String?
            do {
                try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:false)
                if let item = try await SidebarFeed.fetch(current:job.version,repository:repo,
                        publicKey:key,into:dir,excluding:job.rejected), !Task.isCancelled {
                    try job.prepare(image:item.dmg,next:item.version)
                    ready = item.version
                }
            } catch {
                NSLog("NaBis: update unavailable (%@)", String(describing:type(of:error)))
            }
            if !FileManager.default.fileExists(atPath:dir.appendingPathComponent("mount").path) {
                try? FileManager.default.removeItem(at:dir)
            }
            if ready == nil { job.clean() }
            await MacUpdates.shared.checked(ready)
        }
    }
    private func checked(_ version: String?) {
        staged = version
        checking = nil
    }
    func startupFailed() -> Bool {
        failedBoot = booting
        return failedBoot
    }
    func stop() {
        finishing = true
        checking?.cancel()
        timer?.invalidate()
        network.cancel()
        guard let job = install else { return }
        if booting {
            do {
                try job.rollback()
                if failedBoot { relaunch(job) }
            } catch { NSLog("NaBis: could not restore previous version") }
        } else if let version = staged {
            do { try job.commit(version) }
            catch { NSLog("NaBis: could not install update, current version retained") }
        }
    }
}
