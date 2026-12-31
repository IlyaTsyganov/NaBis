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

// Updates own the launch screen only. There is no update worker, timer,
// network observer or pending installation once the local server starts.
@MainActor final class MacUpdates {
    static let shared = MacUpdates()
    private enum Phase { case idle, checking, starting, ready, stopped }
    private var phase = Phase.idle
    private var install: MacInstall?
    private var booting = false
    private var failedBoot = false

    // Stop listening after the initial snapshot, including an offline one.
    private nonisolated static func online() async -> Bool {
        let monitor = NWPathMonitor()
        let (paths, signal) = AsyncStream<Bool>.makeStream()
        monitor.pathUpdateHandler = { path in
            signal.yield(path.status == .satisfied && !path.isConstrained && !path.isExpensive)
            signal.finish()
        }
        let queue = DispatchQueue(label:"NaBis.LaunchPath",qos:.utility)
        queue.asyncAfter(deadline:.now()+0.6) { signal.finish() }
        monitor.start(queue:queue)
        defer { monitor.cancel() }
        for await allowed in paths { return allowed }
        return false
    }

    private nonisolated static func prepare(_ job: MacInstall, progress: @escaping SidebarFeed.Progress) async throws -> String? {
        guard let repo = Bundle.main.object(forInfoDictionaryKey:"NaBisUpdateRepository") as? String,
              let pub = Bundle.main.object(forInfoDictionaryKey:"NaBisUpdateKey") as? String,
              let key = Data(base64Encoded:pub), key.count == 32 else { return nil }
        let dir = job.root.appendingPathComponent(UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:dir,withIntermediateDirectories:false)
        defer {
            if !FileManager.default.fileExists(atPath:dir.appendingPathComponent("mount").path) {
                try? FileManager.default.removeItem(at:dir)
            }
        }
        guard let item = try await SidebarFeed.fetch(current:job.version,repository:repo,
            publicKey:key,into:dir,excluding:job.rejected,progress:progress) else { return nil }
        try Task.checkCancellation()
        try job.prepare(image:item.dmg,next:item.version)
        return item.version
    }

    private static func relaunch(_ job: MacInstall) throws {
        let exe = job.app.appendingPathComponent("Contents/MacOS/NaBis")
        execv(exe.path,CommandLine.unsafeArgv)
        // A successful exec replaces this process and never returns.
        throw MacInstall.Failure.failed
    }

    func launch(progress: @escaping @MainActor (String, Int) -> Void) async -> Bool {
        guard phase == .idle else { return false }
        let base = FileManager.default.urls(for:.applicationSupportDirectory,in:.userDomainMask).first
        let job = base.flatMap { try? MacInstall(app:Bundle.main.bundleURL,
            support:$0.appendingPathComponent("NaBis Sidebar")) }
        return await start(job, online:Self.online, stage:{ job in
            try await Self.prepare(job) { version, percent in
                DispatchQueue.main.async {
                    if self.phase == .checking { progress(version,percent) }
                }
            }
        }, restart:Self.relaunch)
    }

    // Only the caller receiving true may open the library and begin a session.
    func start(_ job: MacInstall?, online: () async -> Bool,
               stage: (MacInstall) async throws -> String?,
               restart: (MacInstall) throws -> Void) async -> Bool {
        guard phase == .idle, !Task.isCancelled else { return false }
        phase = .checking
        guard let job else { phase = .starting; return true }
        install = job
        do {
            if try job.beginBoot() {
                try restart(job)
                return false
            }
            booting = job.pending
            // A just-installed build needs to prove it can start. Do not fetch
            // another update on its internal relaunch.
            if !booting {
                await Self.clean(job)
                if phase == .checking, !Task.isCancelled, await online(),
                   phase == .checking, !Task.isCancelled, let next = try await stage(job) {
                    guard phase == .checking, !Task.isCancelled else { return false }
                    try job.commit(next)
                    do { try restart(job); return false }
                    catch {
                        try job.rollback()
                        await Self.clean(job)
                    }
                }
            }
        } catch {
            if !job.pending { await Self.clean(job) }
            NSLog("NaBis: starting without an update (%@)", String(describing:type(of:error)))
        }
        guard phase == .checking, !Task.isCancelled else { return false }
        phase = .starting
        return true
    }

    private nonisolated static func clean(_ job: MacInstall) async { job.clean() }

    func ready() {
        guard phase == .starting else { return }
        phase = .ready
        if let job = install, booting {
            booting = false
            do {
                try job.confirmBoot()
                Task.detached(priority:.utility) { job.clean() }
            } catch { NSLog("NaBis: could not confirm startup") }
        }
    }

    func startupFailed() -> Bool {
        failedBoot = phase == .starting && booting
        return failedBoot
    }

    func stop() {
        let restore = phase == .starting && failedBoot
        phase = .stopped
        // Only a failed first boot can request recovery. A normal quit never
        // installs a package, even when the network has just become available.
        guard restore, let job = install else { return }
        do {
            try job.rollback()
            try Self.relaunch(job)
        } catch { NSLog("NaBis: could not relaunch the previous version") }
    }
}
