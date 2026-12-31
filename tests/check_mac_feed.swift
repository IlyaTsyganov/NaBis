// swiftc -swift-version 5 tools/mac_feed.swift tests/check_mac_feed.swift -o /tmp/check-feed && /tmp/check-feed
import Foundation
import CryptoKit

// Intercept every request, including requests to unexpected URLs. Never contact GitHub.
private final class Stub: URLProtocol, @unchecked Sendable {
    static let lock = NSLock()
    static var replies = [String: Data]()
    static var requests = [String]()
    static var percentages = [Int]()

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        precondition(request.value(forHTTPHeaderField: "Authorization") == nil)
        let url = request.url!
        let payload = Self.lock.withLock {
            Self.requests.append(url.absoluteString)
            return Self.replies[url.absoluteString]
        }
        guard let payload else {
            client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
            return
        }
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: nil)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        for i in stride(from: 0, to: payload.count, by: 16384) {
            client?.urlProtocol(self, didLoad: payload.subdata(in: i..<min(i + 16384, payload.count)))
        }
        client?.urlProtocolDidFinishLoading(self)
    }
}

@main private struct CheckFeed {
    typealias JSON = [String: Any]
    static let repo = "IlyaTsyganov/NaBis"
    static let base = "https://github.com/" + repo + "/releases/download/"
    static let host = base + "nabis-v1.10.0/"
    static let api = "https://api.github.com/repos/" + repo + "/releases?per_page=100"
    static let key = Curve25519.Signing.PrivateKey()
    static let image = Data(repeating: 71, count: 650031)
    static let filename = "NaBis-1.10.0-macOS-arm64.dmg"

    static func hex(_ bytes: Data) -> String {
        SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
    }
    static func release(_ number: String, draft: Bool = false, beta: Bool = false, signed: Bool = true,
                        tag: String? = nil, origin: String? = nil, size: Int = image.count, digest: String? = nil,
                        sigDigest: String? = nil) -> JSON {
        let name = "NaBis-\(number)-macOS-arm64.dmg"
        let tag = tag ?? "nabis-v" + number
        let origin = origin ?? base + tag + "/"
        var file: JSON = ["name": name, "browser_download_url": origin + name, "size": size]
        var sig: JSON = ["name": name + ".sig", "browser_download_url": origin + name + ".sig", "size": 64]
        file["digest"] = digest
        sig["digest"] = sigDigest
        return ["draft": draft, "prerelease": beta, "tag_name": tag, "assets": signed ? [file, sig] : [file]]
    }

    static func main() async throws {
        let manager = FileManager.default
        let folder = manager.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try manager.createDirectory(at: folder, withIntermediateDirectories: false)
        defer { try? manager.removeItem(at: folder) }
        let signature = try key.signature(for: Data("\(filename)\n\(image.count)\n\(hex(image))\n".utf8))
        func check(_ feed: [JSON], current: String = "1.9.9", expected: String = "1.10.0",
                   downloads: Int, succeeds: Bool = false, fails: Bool = false,
                   rejected: String? = nil, sig: Data? = nil, bytes: Data? = nil) async throws {
            let body = try JSONSerialization.data(withJSONObject: feed)
            let filename = "NaBis-\(expected)-macOS-arm64.dmg"
            let host = base + "nabis-v" + expected + "/"
            // Reuse the exact signature whose bytes are hashed in the digest fixture.
            let signed = filename == Self.filename ? signature :
                try key.signature(for: Data("\(filename)\n\(image.count)\n\(hex(image))\n".utf8))
            Stub.lock.withLock {
                Stub.requests = []
                Stub.percentages = []
                Stub.replies = [api: body, host + filename + ".sig": sig ?? signed, host + filename: bytes ?? image]
            }
            let config = URLSessionConfiguration.ephemeral
            config.protocolClasses = [Stub.self]
            do {
                let result = try await SidebarFeed.resolve(current: current, repository: repo,
                    publicKey: key.publicKey.rawRepresentation, into: folder, excluding: rejected, configuration: config) {
                    version, percent in
                    precondition(version == expected)
                    Stub.lock.withLock { Stub.percentages.append(percent) }
                }
                precondition(!fails && (result != nil) == succeeds)
                if let result {
                    let stored = try Data(contentsOf: result.dmg)
                    precondition(result.version == expected && result.dmg.lastPathComponent == filename && stored == image)
                    let values = Stub.lock.withLock { Stub.percentages }
                    precondition(values.first == 0 && values.last == 100 && values == Set(values).sorted())
                    try manager.removeItem(at: result.dmg)
                }
            } catch {
                if !fails { throw error }
            }
            let files = try manager.contentsOfDirectory(atPath: folder.path)
            let requests = Stub.lock.withLock { Stub.requests }
            precondition(files.isEmpty && requests.count == downloads + 1, "Leftovers or unexpected requests: \(files), \(requests)")
        }
        let latest = release("1.10.0")
        try await check([release("1.6.0", tag: "v1.6.0"), release("1.6.0", tag: "mac-test"),
                         release("1.0.0"), release("1.6.0", origin: base + "v1.6.0/"),
                         release("1.6.0", tag: "nabis-v1.0.1")], current: "1.0.0", downloads: 0)
        try await check([release("1.6.0", tag: "v1.6.0"), latest], current: "1.0.0", downloads: 2, succeeds: true)
        try await check([release("1.6.0", tag: "v1.6.0"), release("1.0.1")],
                        current:"1.0.0", expected:"1.0.1", downloads:2, succeeds:true)
        try await check([release("1.9.9"), release("1.9.8"), release("2.0.0", draft: true),
                         release("2.0.0", beta: true), release("2.0.0", signed: false), release("v2.0.1"),
                         release("1.10.0-beta.1"), release("02.0.0"), release("1.9.10.8"),
                         release("1.10.0", origin: "http://github.com/" + repo + "/releases/download/x/"),
                         release("1.10.0", origin: host.replacingOccurrences(of: "github.com", with: "github.com.invalid")),
                         release("1.10.0", origin: host.replacingOccurrences(of: repo, with: "other/NaBis")),
                         release("1.10.0", size: 2_500_000_000)], downloads: 0)
        try await check([latest, release("1.9.10")], downloads: 0, rejected: "1.10.0")
        try await check([release("1.9.10"), latest, release("2.0.0", beta: true)], downloads: 2, succeeds: true)
        try await check([release("1.10.0", digest: "sha256:" + hex(image), sigDigest: "sha256:" + hex(signature))],
                        downloads: 2, succeeds: true)
        try await check([release("1.10.0", digest: "sha256:" + hex(Data()))], downloads: 1, fails: true)
        try await check([release("1.10.0", sigDigest: "sha256:" + hex(Data()))], downloads: 1, fails: true)
        try await check([latest], downloads: 1, fails: true, sig: signature.dropLast())
        try await check([latest], downloads: 2, fails: true, sig: Data(repeating: 0, count: 64))
        try await check([latest], downloads: 2, fails: true, bytes: image.dropLast())
        try await check([latest], downloads: 2, fails: true, bytes: image + Data([71]))
        try await check([latest], downloads: 2, fails: true, bytes: Data(repeating: 77, count: image.count))
        let cdn = "https://release-assets.githubusercontent.com"
        precondition(SidebarFeed.allowedRedirect(URL(string: cdn + "/a?b=c")!, hops: 1))
        precondition(!SidebarFeed.allowedRedirect(URL(string: cdn + "/a")!, hops: 4))
        for host in [cdn + ".invalid", cdn + "@example.org", cdn + ":444", "http://objects.githubusercontent.com"] {
            precondition(!SidebarFeed.allowedRedirect(URL(string: host + "/a")!, hops: 1))
        }
        print("OK: offline release selection, digest, mandatory Ed25519, bounded stream, cleanup and redirects")
    }
}
